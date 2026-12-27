import { startPlumeServer } from "./server.js";

export { startPlumeServer };
export type { StartPlumeServerOptions } from "./server.js";
export type * from "./types.js";
export type { CoreFacade } from "./facade.js";
export { detectLinks, extractPwd, stripToShareUrl } from "./detector.js";
export { setHttpContext, getHttpContext, runWithHttpContext } from "./http.js";
export { APP_LANGUAGES, isAppLanguage, normalizeAppLanguage, resolveLanguageSetting } from "./language.js";
export type { AppLanguage } from "./language.js";
export type { HttpContext } from "./http.js";
export { Updater, compareVersions, pickAppAsset, extractZip, DEFAULT_VERSION, APPLY_DOWNLOAD_TOTAL_BUDGET_MS, APPLY_MAX_BACKEND_DURATION_MS } from "./services/updater.js";
export type { UpdateInfo, UpdateMode, UpdateApplyResult, UpdaterOptions } from "./services/updater.js";

export const main = startPlumeServer;
