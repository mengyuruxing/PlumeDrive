/**
 * PlumeDrive AccountStore — 账号管理的业务层封装（负责剥离 secret、生成掩码、维护默认账号）
 * License: AGPL-3.0-or-later
 */
import crypto from "node:crypto";
import type { AccountInfo, AccountStatus, AuthKind, ProviderId, StoredAccount } from "./types.js";
import { maskSecret } from "./http.js";
import type { Vault } from "./vault.js";

function toPublic(acc: StoredAccount): AccountInfo {
  const { secret: _secret, ...rest } = acc;
  return rest;
}

function buildMaskedCredential(secret: Record<string, string>, authMethod: AuthKind): string {
  const cookie = secret.cookie?.trim();
  if (cookie) return `Cookie (${maskSecret(cookie, 4)})`;
  const token = (secret.accessToken || secret.token || "").trim();
  if (token) {
    if (authMethod === "oauth") return `OAuth Token (${maskSecret(token, 4)})`;
    return `Token (${maskSecret(token, 4)})`;
  }
  const password = (secret.password || "").trim();
  if (password) {
    const username = (secret.username || secret.user || secret.email || "").trim();
    return username ? `账号密码 (${username} / ${maskSecret(password, 2)})` : `账号密码 (${maskSecret(password, 2)})`;
  }
  const firstEntry = Object.entries(secret).find(([, v]) => v && String(v).trim());
  if (firstEntry) return `${firstEntry[0]} (${maskSecret(String(firstEntry[1]), 4)})`;
  return "未设置凭证";
}

function deriveLabel(provider: ProviderId, label: string | undefined, extra?: Record<string, unknown>): string {
  const trimmed = (label || "").trim();
  if (trimmed) return trimmed;
  const host = typeof extra?.host === "string" ? extra.host.trim() : typeof extra?.baseUrl === "string" ? extra.baseUrl.trim() : "";
  if (host) {
    try { return `${new URL(host.includes("://") ? host : `https://${host}`).host}`; } catch { /* ignore */ }
  }
  return `${provider} 账号`;
}

export class AccountStore {
  private readonly vault: Vault;

  constructor(vault: Vault) {
    this.vault = vault;
  }

  /** 列出账号（公开信息，不含 secret） */
  list(provider?: string): AccountInfo[] {
    const all = this.vault.listAccounts();
    const filtered = provider ? all.filter((a) => a.provider === provider) : all;
    return filtered
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map(toPublic);
  }

  /** 获取完整存储账号（含 secret，仅后端内部使用） */
  get(id: string | undefined): StoredAccount | undefined {
    if (!id) return undefined;
    const found = this.vault.listAccounts().find((a) => a.id === id);
    return found ? { ...found, secret: { ...found.secret } } : undefined;
  }

  /** 找到某 provider 的默认账号：优先 preferAccountId，其次 active 状态、最近更新 */
  findDefault(provider: string, preferAccountId?: string): StoredAccount | undefined {
    const all = this.vault.listAccounts().filter((a) => a.provider === provider);
    if (!all.length) return undefined;
    if (preferAccountId) {
      const preferred = all.find((a) => a.id === preferAccountId);
      if (preferred) return { ...preferred, secret: { ...preferred.secret } };
    }
    const score = (a: StoredAccount): number => {
      let s = 0;
      if (a.status === "active") s += 100;
      else if (a.status === "unknown") s += 40;
      else if (a.status === "checking") s += 20;
      s += Math.min(50, (a.lastVerifiedAt || a.updatedAt || 0) / 1e12);
      return s;
    };
    const best = all.slice().sort((a, b) => score(b) - score(a) || (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    return { ...best, secret: { ...best.secret } };
  }

  /** 创建账号 */
  create(input: {
    provider: ProviderId;
    label: string;
    secret: Record<string, string>;
    authMethod: AuthKind;
    extra?: Record<string, unknown>;
  }): StoredAccount {
    const now = Date.now();
    const secret: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.secret || {})) {
      if (v === undefined || v === null) continue;
      secret[k] = typeof v === "string" ? v : String(v);
    }
    const account: StoredAccount = {
      id: crypto.randomUUID(),
      provider: input.provider,
      label: deriveLabel(input.provider, input.label, input.extra),
      maskedCredential: buildMaskedCredential(secret, input.authMethod),
      authMethod: input.authMethod,
      createdAt: now,
      updatedAt: now,
      status: "unknown",
      secret,
      extra: input.extra ? { ...input.extra } : undefined,
    };
    this.vault.saveAccount(account);
    return { ...account, secret: { ...account.secret } };
  }

  /** 更新账号（patch 中 secret 若非空则整体替换；maskedCredential 自动重算） */
  update(id: string, patch: Partial<StoredAccount>): StoredAccount | undefined {
    const existing = this.get(id);
    if (!existing) return undefined;
    const next: StoredAccount = {
      ...existing,
      ...patch,
      id: existing.id,
      provider: patch.provider ?? existing.provider,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    };
    // 清理 undefined 字段，避免覆盖掉已有值
    for (const key of Object.keys(patch) as (keyof StoredAccount)[]) {
      if (patch[key] === undefined) {
        if (key === "nickname" || key === "avatar" || key === "statusMessage" || key === "extra") {
          delete (next as unknown as Record<string, unknown>)[key];
        }
      }
    }
    if (patch.label !== undefined && !String(patch.label).trim()) {
      next.label = existing.label;
    }
    if (patch.secret && Object.keys(patch.secret).length) {
      next.secret = { ...patch.secret };
      next.maskedCredential = buildMaskedCredential(next.secret, next.authMethod || existing.authMethod);
    } else {
      next.secret = { ...existing.secret };
    }
    if (!next.status) next.status = (existing.status || "unknown") as AccountStatus;
    this.vault.saveAccount(next);
    return { ...next, secret: { ...next.secret } };
  }

  /** 删除账号 */
  remove(id: string): void {
    this.vault.deleteAccount(id);
  }
}
