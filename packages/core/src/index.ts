import { startPlumeServer } from "./server.js";

export { startPlumeServer };
export type { StartPlumeServerOptions } from "./server.js";
export type * from "./types.js";
export type { CoreFacade } from "./facade.js";
export { detectLinks, extractPwd, stripToShareUrl } from "./detector.js";

export const main = startPlumeServer;
