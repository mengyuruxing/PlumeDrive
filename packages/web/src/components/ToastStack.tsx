/**
 * 右上角玻璃 Toast 堆叠通知
 * License: AGPL-3.0-or-later
 */
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useApp, type ToastItem } from "../store";
import { useI18n } from "../i18n/context";

const ICONS: Record<ToastItem["level"], React.ReactNode> = {
  success: <CheckCircle2 size={15} />,
  error: <XCircle size={15} />,
  warning: <AlertTriangle size={15} />,
  info: <Info size={15} />,
};

export function ToastStack() {
  const { toasts, dismissToast } = useApp();
  const { t } = useI18n();
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      <AnimatePresence initial={false}>
        {toasts.map((item) => (
          <motion.div
            key={item.id}
            layout
            className="toast-item"
            initial={{ opacity: 0, x: 36, scale: 0.92, filter: "blur(6px)" }}
            animate={{ opacity: 1, x: 0, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, x: 30, scale: 0.9, filter: "blur(5px)" }}
            transition={{ type: "spring", stiffness: 460, damping: 32, mass: 0.75 }}
            role={item.level === "error" ? "alert" : "status"}
          >
            <div className={`toast-icon ${item.level}`}>{ICONS[item.level]}</div>
            <div className="toast-msg">
              {item.title && <div className="toast-title">{item.title}</div>}
              <div>{item.message}</div>
            </div>
            <button type="button" className="icon-btn sm" onClick={() => dismissToast(item.id)} aria-label={t("toast.closeNotification")}>
              <X size={13} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
