/// <reference types="vite/client" />
import type { DesktopBridge } from "../../core/src/types";

declare global {
  interface Window {
    plumeDesktop?: DesktopBridge;
    plumeDesktopEnv?: { apiBase: string };
  }
}

export {};
