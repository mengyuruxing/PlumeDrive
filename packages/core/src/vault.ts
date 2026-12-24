/**
 * PlumeDrive Vault — 本地加密凭证与设置存储
 * - <dataDir>/vault.json 原子写入（先写 .tmp 再 rename）
 * - 账号 secret 使用 AES-256-GCM 加密存储；主密钥保存在 <dataDir>/.vault-key
 *   若提供 Electron safeStorage，则主密钥优先由 safeStorage 加密后落盘
 * - 支持带密码的 scrypt + AES-256-GCM 加密备份导出/导入
 * License: AGPL-3.0-or-later
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { StoredAccount } from "./types.js";

export interface SafeStorageLike {
  encryptString(s: string): string;
  decryptString(s: string): string;
}

interface SecretEnvelope {
  iv: string;
  tag: string;
  data: string;
}

interface DiskAccount extends Omit<StoredAccount, "secret"> {
  secretEnc?: SecretEnvelope;
  /** 兼容旧格式（明文 secret，仅在读取时容错，写盘始终加密） */
  secret?: Record<string, string>;
}

interface DiskVault {
  version: number;
  accounts: DiskAccount[];
  settings: Record<string, unknown>;
}

interface KeyFile {
  version?: number;
  encBySafeStorage?: boolean;
  key?: string;
  data?: string;
}

interface BackupEnvelope {
  v: number;
  app: string;
  kdf: string;
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

interface BackupPayload {
  app?: string;
  version?: number;
  exportedAt?: number;
  accounts: unknown[];
}

const VAULT_VERSION = 1;

function atomicWriteFileSync(filePath: string, content: string | Buffer, mode?: number): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
  try {
    if (mode !== undefined) {
      fs.writeFileSync(tmp, content, { mode });
    } else {
      fs.writeFileSync(tmp, content);
    }
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw err;
  }
  if (mode !== undefined) {
    try { fs.chmodSync(filePath, mode); } catch {}
  }
}

function cloneValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") return value;
  try {
    return structuredClone(value);
  } catch {
    try { return JSON.parse(JSON.stringify(value)) as T; } catch { return value; }
  }
}

function normalizeSecretRecord(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === "string" ? v : String(v);
  }
  return out;
}

export class Vault {
  private readonly dataDir: string;
  private readonly safeStorage: SafeStorageLike | null;
  private readonly vaultFile: string;
  private readonly keyPath: string;
  private readonly key: Buffer;
  private accounts: StoredAccount[] = [];
  private settings: Record<string, unknown> = {};
  /** 解密失败账号的原始磁盘记录：写盘时原样保留，避免密钥异常时二次破坏数据 */
  private opaque = new Map<string, DiskAccount>();

  constructor(dataDir: string, safeStorage?: SafeStorageLike | null) {
    this.dataDir = dataDir;
    this.safeStorage = safeStorage || null;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.vaultFile = path.join(this.dataDir, "vault.json");
    this.keyPath = path.join(this.dataDir, ".vault-key");
    this.key = this.loadOrCreateKey();
    this.loadVault();
    if (!fs.existsSync(this.vaultFile)) {
      try { this.persist(); } catch {}
    }
  }

  // ---------- 密钥管理 ----------

  private loadOrCreateKey(): Buffer {
    if (!fs.existsSync(this.keyPath)) {
      const key = crypto.randomBytes(32);
      this.writeKeyFile(key);
      return key;
    }
    const raw = fs.readFileSync(this.keyPath, "utf8").trim();
    let parsed: KeyFile | null = null;
    try {
      const j = JSON.parse(raw);
      if (j && typeof j === "object") parsed = j as KeyFile;
    } catch {
      parsed = null;
    }
    if (parsed && parsed.encBySafeStorage) {
      if (!this.safeStorage) {
        if (!fs.existsSync(this.vaultFile)) {
          // 尚未生成任何凭证，重新创建一个本机密钥
          const key = crypto.randomBytes(32);
          this.writeKeyFile(key);
          return key;
        }
        throw new Error("Vault 密钥由系统安全存储（safeStorage）加密，当前运行环境无法解密。请在 PlumeDrive 桌面客户端中启动。");
      }
      let decrypted: string;
      try {
        decrypted = this.safeStorage.decryptString(String(parsed.data || ""));
      } catch {
        throw new Error("Vault 密钥解密失败：系统安全存储（safeStorage）不可用或密钥已失效，请重新登录账号。");
      }
      const key = Buffer.from(decrypted, "base64");
      if (key.length !== 32) {
        throw new Error("Vault 密钥文件已损坏（主密钥长度不正确）。");
      }
      return key;
    }
    const base64Key = parsed && typeof parsed.key === "string" ? parsed.key : raw;
    const key = Buffer.from(base64Key, "base64");
    if (key.length === 32) {
      // 本机密钥文件为明文 base64；若当前环境有 safeStorage，顺手升级为受保护存储
      if (this.safeStorage && !parsed?.encBySafeStorage) {
        this.tryWriteSafeStorageKey(key);
      }
      return key;
    }
    if (fs.existsSync(this.vaultFile)) {
      throw new Error("Vault 密钥文件已损坏，无法解密已保存的账号凭证。");
    }
    const fresh = crypto.randomBytes(32);
    this.writeKeyFile(fresh);
    return fresh;
  }

  private tryWriteSafeStorageKey(key: Buffer): boolean {
    if (!this.safeStorage) return false;
    try {
      const data = this.safeStorage.encryptString(key.toString("base64"));
      if (typeof data !== "string" || !data) return false;
      const payload: KeyFile = { version: 1, encBySafeStorage: true, data };
      atomicWriteFileSync(this.keyPath, JSON.stringify(payload), 0o600);
      return true;
    } catch {
      return false;
    }
  }

  private writeKeyFile(key: Buffer): void {
    if (this.tryWriteSafeStorageKey(key)) return;
    const payload: KeyFile = { version: 1, encBySafeStorage: false, key: key.toString("base64") };
    atomicWriteFileSync(this.keyPath, JSON.stringify(payload), 0o600);
  }

  // ---------- 加解密 ----------

  private encryptSecret(secret: Record<string, string>): SecretEnvelope {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv, { authTagLength: 16 });
    const data = Buffer.concat([cipher.update(JSON.stringify(secret), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { iv: iv.toString("base64"), tag: tag.toString("base64"), data: data.toString("base64") };
  }

  private decryptSecret(env: SecretEnvelope): string {
    const iv = Buffer.from(String(env.iv || ""), "base64");
    const tag = Buffer.from(String(env.tag || ""), "base64");
    const data = Buffer.from(String(env.data || ""), "base64");
    if (iv.length !== 12 || tag.length !== 16) throw new Error("invalid envelope");
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  }

  // ---------- 读写 vault.json ----------

  private loadVault(): void {
    this.accounts = [];
    this.settings = {};
    this.opaque.clear();
    if (!fs.existsSync(this.vaultFile)) return;
    let raw: string;
    try {
      raw = fs.readFileSync(this.vaultFile, "utf8");
    } catch {
      return;
    }
    let parsed: Partial<DiskVault> | null = null;
    try {
      const j = JSON.parse(raw);
      if (j && typeof j === "object") parsed = j as Partial<DiskVault>;
    } catch {
      parsed = null;
    }
    if (!parsed) {
      // 损坏的 vault.json 备份保留后以空库启动，避免静默覆盖用户数据
      try {
        const bak = `${this.vaultFile}.corrupt-${Date.now()}.bak`;
        fs.renameSync(this.vaultFile, bak);
        console.error(`[PlumeDrive] vault.json 解析失败，已备份为 ${bak} 并以空配置启动。`);
      } catch {}
      return;
    }
    this.settings = parsed.settings && typeof parsed.settings === "object" && !Array.isArray(parsed.settings)
      ? (parsed.settings as Record<string, unknown>)
      : {};
    const list = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    for (const disk of list) {
      if (!disk || typeof disk !== "object" || typeof disk.id !== "string" || !disk.id) continue;
      const { secretEnc, secret: legacySecret, ...meta } = disk as DiskAccount;
      let secret: Record<string, string> | null = null;
      if (secretEnc) {
        try {
          const json = this.decryptSecret(secretEnc);
          const obj = JSON.parse(json) as unknown;
          if (obj && typeof obj === "object" && !Array.isArray(obj)) {
            secret = normalizeSecretRecord(obj);
          }
        } catch {
          secret = null;
        }
      } else if (legacySecret && typeof legacySecret === "object") {
        secret = normalizeSecretRecord(legacySecret);
      } else {
        secret = {};
      }
      if (secret === null) {
        // 解密失败：保留原始记录并在内存中标记为异常账号
        this.opaque.set(disk.id, { ...(disk as DiskAccount) });
        const account: StoredAccount = {
          ...(meta as Omit<StoredAccount, "secret">),
          provider: meta.provider,
          label: typeof meta.label === "string" && meta.label ? meta.label : `${String(meta.provider || "unknown")} 账号`,
          maskedCredential: typeof meta.maskedCredential === "string" && meta.maskedCredential ? meta.maskedCredential : "凭证无法解密",
          authMethod: meta.authMethod || "cookie",
          createdAt: Number(meta.createdAt) || Date.now(),
          updatedAt: Number(meta.updatedAt) || Date.now(),
          status: "expired",
          statusMessage: "凭证无法解密（Vault 密钥可能已变更），请重新登录账号",
          secret: {},
        };
        this.accounts.push(account);
      } else {
        this.accounts.push({
          ...(meta as Omit<StoredAccount, "secret">),
          provider: meta.provider,
          label: typeof meta.label === "string" && meta.label ? meta.label : `${String(meta.provider || "unknown")} 账号`,
          maskedCredential: typeof meta.maskedCredential === "string" ? meta.maskedCredential : "",
          authMethod: meta.authMethod || "cookie",
          createdAt: Number(meta.createdAt) || Date.now(),
          updatedAt: Number(meta.updatedAt) || Date.now(),
          secret,
        });
      }
    }
  }

  private persist(): void {
    const accounts: DiskAccount[] = [];
    for (const acc of this.accounts) {
      const opaque = this.opaque.get(acc.id);
      if (opaque) {
        accounts.push(opaque);
        continue;
      }
      const { secret, ...info } = acc;
      accounts.push({ ...info, secretEnc: this.encryptSecret(secret || {}) });
    }
    const disk: DiskVault = { version: VAULT_VERSION, accounts, settings: this.settings };
    atomicWriteFileSync(this.vaultFile, JSON.stringify(disk, null, 2), 0o600);
  }

  // ---------- 账号 ----------

  listAccounts(): StoredAccount[] {
    return this.accounts.map((acc) => ({
      ...acc,
      extra: acc.extra ? cloneValue(acc.extra) : undefined,
      secret: { ...acc.secret },
    }));
  }

  saveAccount(acc: StoredAccount): void {
    const copy: StoredAccount = {
      ...acc,
      extra: acc.extra ? cloneValue(acc.extra) : undefined,
      secret: normalizeSecretRecord(acc.secret),
    };
    const idx = this.accounts.findIndex((a) => a.id === copy.id);
    if (idx >= 0) this.accounts[idx] = copy;
    else this.accounts.push(copy);
    this.opaque.delete(copy.id);
    this.persist();
  }

  deleteAccount(id: string): void {
    const before = this.accounts.length;
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.opaque.delete(id);
    if (this.accounts.length !== before || fs.existsSync(this.vaultFile)) this.persist();
  }

  // ---------- 设置 ----------

  getSetting<T>(key: string, fallback: T): T {
    if (Object.prototype.hasOwnProperty.call(this.settings, key)) {
      return cloneValue(this.settings[key]) as T;
    }
    return fallback;
  }

  setSetting(key: string, value: unknown): void {
    this.settings[key] = cloneValue(value);
    this.persist();
  }

  // ---------- 加密备份 ----------

  exportEncryptedBackup(passphrase: string): string {
    if (!passphrase || !String(passphrase).trim()) {
      throw new Error("请设置备份密码");
    }
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(String(passphrase), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    const payload: BackupPayload = {
      app: "PlumeDrive",
      version: VAULT_VERSION,
      exportedAt: Date.now(),
      accounts: this.listAccounts(),
    };
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    const data = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const envelope: BackupEnvelope = {
      v: 1,
      app: "PlumeDrive",
      kdf: "scrypt",
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: data.toString("base64"),
    };
    return Buffer.from(JSON.stringify(envelope), "utf8").toString("base64");
  }

  importEncryptedBackup(blob: string, passphrase: string): number {
    if (!passphrase || !String(passphrase).trim()) {
      throw new Error("请设置备份密码");
    }
    const rawBlob = String(blob ?? "").trim();
    if (!rawBlob) throw new Error("备份内容为空，无法导入");
    let envelope: BackupEnvelope;
    try {
      const text = Buffer.from(rawBlob, "base64").toString("utf8");
      const j = JSON.parse(text);
      if (!j || typeof j !== "object") throw new Error("bad envelope");
      envelope = j as BackupEnvelope;
    } catch {
      throw new Error("备份数据格式无效，无法导入");
    }
    if (!envelope.salt || !envelope.iv || !envelope.tag || !envelope.data) {
      throw new Error("备份数据格式无效，无法导入");
    }
    let payload: BackupPayload;
    try {
      const salt = Buffer.from(envelope.salt, "base64");
      const iv = Buffer.from(envelope.iv, "base64");
      const tag = Buffer.from(envelope.tag, "base64");
      const data = Buffer.from(envelope.data, "base64");
      if (salt.length < 8 || iv.length !== 12 || tag.length !== 16) throw new Error("bad envelope fields");
      const key = crypto.scryptSync(String(passphrase), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
      decipher.setAuthTag(tag);
      const json = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as BackupPayload).accounts)) {
        throw new Error("bad payload");
      }
      payload = parsed as BackupPayload;
    } catch {
      throw new Error("备份解密失败：备份密码错误或备份文件已损坏");
    }

    let imported = 0;
    for (const item of payload.accounts) {
      if (!item || typeof item !== "object") continue;
      const raw = item as Record<string, unknown>;
      if (typeof raw.id !== "string" || !raw.id) continue;
      if (typeof raw.provider !== "string" || !raw.provider) continue;
      const secret = normalizeSecretRecord(raw.secret);
      if (!Object.keys(secret).length) continue;
      const account: StoredAccount = {
        id: raw.id,
        provider: raw.provider as StoredAccount["provider"],
        label: typeof raw.label === "string" && raw.label.trim() ? raw.label : `${raw.provider} 账号`,
        maskedCredential: typeof raw.maskedCredential === "string" && raw.maskedCredential
          ? raw.maskedCredential
          : (secret.cookie ? "Cookie（已导入）" : "凭证（已导入）"),
        authMethod: (typeof raw.authMethod === "string" ? raw.authMethod : (secret.cookie ? "cookie" : "token")) as StoredAccount["authMethod"],
        createdAt: Number(raw.createdAt) || Date.now(),
        updatedAt: Number(raw.updatedAt) || Date.now(),
        status: (typeof raw.status === "string" ? raw.status : "unknown") as StoredAccount["status"],
        secret,
      };
      if (typeof raw.nickname === "string") account.nickname = raw.nickname;
      if (typeof raw.avatar === "string") account.avatar = raw.avatar;
      if (raw.lastVerifiedAt !== undefined && Number.isFinite(Number(raw.lastVerifiedAt))) account.lastVerifiedAt = Number(raw.lastVerifiedAt);
      if (typeof raw.statusMessage === "string") account.statusMessage = raw.statusMessage;
      if (raw.extra && typeof raw.extra === "object" && !Array.isArray(raw.extra)) account.extra = raw.extra as Record<string, unknown>;

      const idx = this.accounts.findIndex((a) => a.id === account.id);
      if (idx >= 0) this.accounts[idx] = account;
      else this.accounts.push(account);
      this.opaque.delete(account.id);
      imported++;
    }
    if (imported > 0) this.persist();
    return imported;
  }
}
