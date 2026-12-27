import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { WifiOff } from "lucide-react";
import { AppProvider, useApp } from "./store";
import { I18nProvider, useI18n } from "./i18n/context";
import { Titlebar } from "./components/Titlebar";
import { Sidebar } from "./components/Sidebar";
import { CommandPalette } from "./components/CommandPalette";
import { ToastStack } from "./components/ToastStack";
import { DashboardPage } from "./pages/DashboardPage";

// 非首屏模块按需懒加载，减小首屏 JS 解析与渲染开销
const ParsePage = lazy(() => import("./pages/ParsePage").then((m) => ({ default: m.ParsePage })));
const FilesPage = lazy(() => import("./pages/FilesPage").then((m) => ({ default: m.FilesPage })));
const AccountsPage = lazy(() => import("./pages/AccountsPage").then((m) => ({ default: m.AccountsPage })));
const TransfersPage = lazy(() => import("./pages/TransfersPage").then((m) => ({ default: m.TransfersPage })));
const DownloadsPage = lazy(() => import("./pages/DownloadsPage").then((m) => ({ default: m.DownloadsPage })));
const McpCenterPage = lazy(() => import("./pages/McpCenterPage").then((m) => ({ default: m.McpCenterPage })));
const ToolsPage = lazy(() => import("./pages/ToolsPage").then((m) => ({ default: m.ToolsPage })));
const AddAccountModal = lazy(() => import("./components/AddAccountModal").then((m) => ({ default: m.AddAccountModal })));

function Shell() {
  const { page, navParams, backendOnline, commandOpen, setCommandOpen, accountModal } = useApp();
  const { t } = useI18n();
  const [modalEverOpened, setModalEverOpened] = useState(false);
  if (accountModal.open && !modalEverOpened) setModalEverOpened(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen(!commandOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commandOpen, setCommandOpen]);

  return (
    <>
      <div className="app-bg" aria-hidden="true">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
        <div className="orb orb-3" />
        <div className="orb orb-4" />
        <div className="orb orb-5" />
        <div className="app-noise" />
      </div>

      <div className="app-shell">
        <Titlebar />
        <div className="app-body">
          <Sidebar />
          <main className="main-area">
            {!backendOnline && (
              <div className="offline-bar flex items-center gap-2">
                <WifiOff size={14} />
                <span>{t("app.offlineBanner")}</span>
              </div>
            )}
            <div className="main-scroll">
              <motion.div
                key={page}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.12, ease: "easeOut" }}
              >
                <Suspense fallback={<div className="page-wrap text-sm text-3" style={{ paddingTop: 40, textAlign: "center" }}>{t("common.loading")}</div>}>
                  {page === "dashboard" && <DashboardPage />}
                  {page === "parse" && <ParsePage key={navParams.nonce || "parse"} />}
                  {page === "files" && <FilesPage key={navParams.nonce || "files"} />}
                  {page === "accounts" && <AccountsPage />}
                  {page === "transfers" && <TransfersPage />}
                  {page === "downloads" && <DownloadsPage />}
                  {page === "mcp" && <McpCenterPage />}
                  {page === "tools" && <ToolsPage />}
                </Suspense>
              </motion.div>
            </div>
          </main>
        </div>
      </div>

      {modalEverOpened && (
        <Suspense fallback={null}>
          <AddAccountModal />
        </Suspense>
      )}
      <CommandPalette />
      <ToastStack />
    </>
  );
}

export default function App() {
  return (
    <AppProvider>
      <I18nProvider>
        <Shell />
      </I18nProvider>
    </AppProvider>
  );
}
