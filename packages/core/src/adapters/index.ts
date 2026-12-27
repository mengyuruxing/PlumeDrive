import type { ProviderId, ProviderMeta } from "../types.js";
import type { NetdiskAdapter } from "./base.js";
import { DirectAdapter } from "./direct.js";
import { OpenListAdapter } from "./openlist.js";
import { WebDavAdapter } from "./webdav.js";

export * from "./base.js";

async function tryLoad(label: string, loader: () => Promise<NetdiskAdapter | undefined>): Promise<NetdiskAdapter | null> {
  try {
    const ad = await loader();
    return ad || null;
  } catch (e: any) {
    console.error(`[PlumeDrive] 适配器「${label}」加载失败：${e?.message || e}`);
    return null;
  }
}

export function createAdapterRegistrySync(): Map<ProviderId, NetdiskAdapter> {
  const map = new Map<ProviderId, NetdiskAdapter>();
  // 直链适配器不依赖网络/外部模块，同步注册即可；OpenList / WebDAV 仍保持原来的同步注册顺序
  for (const ad of [new DirectAdapter(), new OpenListAdapter(), new WebDavAdapter()]) map.set(ad.meta.id, ad);
  return map;
}

/**
 * 容错异步构建注册表：某个网盘适配器模块若暂时缺失或导入异常，仅跳过该模块，
 * 保证其余网盘、OpenList/WebDAV、UI 与 MCP 服务正常可用。
 */
export async function createAdapterRegistry(): Promise<Map<ProviderId, NetdiskAdapter>> {
  const map = createAdapterRegistrySync();
  const add = (ad: NetdiskAdapter | null) => {
    if (ad) map.set(ad.meta.id, ad);
  };

  const results = await Promise.all([
    tryLoad("quark", async () => new (await import("./quark.js")).QuarkAdapter()),
    tryLoad("uc", async () => new (await import("./quark.js")).UcAdapter()),
    tryLoad("pan123", async () => new (await import("./pan123.js")).Pan123Adapter()),
    tryLoad("pan115", async () => new (await import("./pan115.js")).Pan115Adapter()),
    tryLoad("baidu", async () => new (await import("./baidu.js")).BaiduAdapter()),
    tryLoad("xunlei", async () => new (await import("./xunlei.js")).XunleiAdapter()),
    tryLoad("c139", async () => new (await import("./c139.js")).C139Adapter()),
    tryLoad("lanzou", async () => new (await import("./lanzou.js")).LanzouAdapter()),
    tryLoad("ilanzou", async () => new (await import("./lanzou.js")).ILanzouAdapter()),
    tryLoad("guangya", async () => new (await import("./guangya.js")).GuangyaAdapter()),
    tryLoad("aliyun", async () => new (await import("./aligo.js")).AliyunAdapter()),
    tryLoad("aligo", async () => new (await import("./telecom189.js")).Telecom189Adapter()),
    tryLoad("gdrive", async () => new (await import("./gdrive.js")).GoogleDriveAdapter()),
    tryLoad("onedrive", async () => new (await import("./onedrive.js")).OneDriveAdapter()),
  ]);
  results.forEach(add);
  return map;
}

export function listProviderMetas(registry: Map<ProviderId, NetdiskAdapter>): ProviderMeta[] {
  const order: ProviderId[] = [
    "quark", "baidu", "aliyun", "pan123", "pan115", "xunlei", "uc", "aligo", "c139", "lanzou", "ilanzou", "guangya",
    "gdrive", "onedrive", "openlist", "webdav", "direct",
  ];
  const metas = order
    .map((id) => registry.get(id)?.meta)
    .filter((m): m is ProviderMeta => Boolean(m));
  // 注册表里若出现 order 未列出的 provider（未来新增但忘记排序），也要展示，避免「实现了却被藏起来」
  for (const [id, ad] of registry) {
    if (!order.includes(id)) metas.push(ad.meta);
  }
  return metas;
}
