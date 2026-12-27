/**
 * 通用玻璃 UI 组件：毛玻璃卡片、鼠标跟随微光、开关、进度条、分段控件、弹窗壳、空状态
 * License: AGPL-3.0-or-later
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "../utils";
import { useI18n } from "../i18n/context";

export const SPRING_SOFT = { type: "spring", stiffness: 360, damping: 28, mass: 0.8 } as const;
export const SPRING_CRISP = { type: "spring", stiffness: 500, damping: 35 } as const;

/** 绑定鼠标位置到 CSS 变量 --mx/--my（DOM 直写，不触发 React 重渲染） */
export function useMouseGlow<T extends HTMLElement>(): RefObject<T | null> {
  return useRef<T | null>(null);
}
interface GlassCardProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  variant?: "glass" | "glass-strong" | "glass-soft";
  glow?: boolean;
  sheen?: boolean;
  onClick?: () => void;
  title?: string;
}

export function GlassCard({ children, className, style, variant = "glass", glow, sheen, onClick, title }: GlassCardProps) {
  const ref = useMouseGlow<HTMLDivElement>();
  const Tag = onClick ? "div" : "div";
  return (
    <Tag
      ref={ref}
      title={title}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={cn(variant, glow && "glow-border", onClick && "glass-interactive", className)}
      style={style}
    >
      {children}
    </Tag>
  );
}

/** iOS 风格拨动开关 */
export function Toggle({
  checked,
  onChange,
  disabled,
  size = "md",
  ariaLabel,
  loading,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  size?: "md" | "lg";
  ariaLabel?: string;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled || loading}
      className={cn("switch", checked && "on", size === "lg" && "lg")}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
    />
  );
}

/** 渐变发光进度条（scaleX 变换，不触发布局） */
export function ProgressBar({
  value,
  tone = "accent",
  striped,
  className,
  thin,
}: {
  value: number;
  tone?: "accent" | "green" | "red" | "amber";
  striped?: boolean;
  className?: string;
  thin?: boolean;
}) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={cn("progress", thin && "thin", className)}>
      <div
        className={cn("progress-fill", tone !== "accent" && tone, striped && "progress-stripes")}
        style={{ transform: `scaleX(${(pct / 100).toFixed(4)})` }}
      />
    </div>
  );
}

/** 分段控件（layoutId 滑动高亮） */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  layoutId,
  full,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean }>;
  onChange: (v: T) => void;
  layoutId: string;
  full?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("segmented", full && "full", className)} role="tablist">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            className={cn("segmented-item", active && "active")}
            onClick={() => onChange(opt.value)}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="segmented-thumb"
                transition={{ type: "spring", stiffness: 520, damping: 38 }}
              />
            )}
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 弹窗壳：毛玻璃遮罩 + 弹性进入/模糊退出 */
export function ModalShell({
  open,
  onClose,
  children,
  className,
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  labelledBy?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            className={cn("modal-panel", className)}
            initial={{ opacity: 0, scale: 0.96, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 8 }}
            transition={{ type: "spring", stiffness: 480, damping: 34, mass: 0.7 }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ModalCloseButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="icon-btn" onClick={onClick} aria-label={t("common.close")}>
      <X size={17} />
    </button>
  );
}

/** 精美空状态 */
export function EmptyState({
  icon,
  title,
  desc,
  action,
  compact,
}: {
  icon: ReactNode;
  title: string;
  desc?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="empty-state" style={compact ? { padding: "22px 16px" } : undefined}>
      <div className="empty-orb">{icon}</div>
      <div style={{ fontSize: 14.5, fontWeight: 680, color: "var(--text-1)", letterSpacing: "-0.015em" }}>{title}</div>
      {desc && <div style={{ fontSize: 12.5, color: "var(--text-3)", maxWidth: 360, lineHeight: 1.6 }}>{desc}</div>}
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

/** 读取「减少动效」偏好 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    try {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      setReduced(mq.matches);
      const on = () => setReduced(mq.matches);
      mq.addEventListener("change", on);
      return () => mq.removeEventListener("change", on);
    } catch {
      return undefined;
    }
  }, []);
  return reduced || (typeof document !== "undefined" && document.documentElement.dataset.motion === "off");
}

/** 阻止事件冒泡的小工具（在按钮点击里使用） */
export function stop(e: ReactMouseEvent | React.SyntheticEvent) {
  e.stopPropagation();
  e.preventDefault();
}

/** 行内错误横幅 */
export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n();
  if (!message) return null;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "9px 12px",
        borderRadius: 12,
        background: "rgba(248,113,113,0.12)",
        border: "1px solid rgba(248,113,113,0.3)",
        color: "#fca5a5",
        fontSize: 12.5,
        lineHeight: 1.5,
      }}
    >
      <span style={{ flex: 1, minWidth: 0, wordBreak: "break-word" }}>{message}</span>
      {onRetry && (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          {t("common.retry")}
        </button>
      )}
    </div>
  );
}
