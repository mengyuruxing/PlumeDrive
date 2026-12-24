/**
 * PlumeDrive 原创品牌标志「羽锋」：几何折纸飞翼切面（区别于任何花结/圆环/叶片造型）
 * License: AGPL-3.0-or-later
 */
import { useId } from "react";

export function BrandLogo({ size = 40, className, glow = false }: { size?: number; className?: string; glow?: boolean }) {
  const uid = useId().replace(/[:]/g, "");
  const g = `plg${uid}`;
  const gi = `plgi${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className}
      style={{ flex: "none", display: "block", filter: glow ? "drop-shadow(0 6px 14px rgba(99,102,241,0.32))" : undefined }}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4f46e5" />
          <stop offset="0.55" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#9333ea" />
        </linearGradient>
        <linearGradient id={gi} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2e2491" />
          <stop offset="1" stopColor="#4c1d95" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="12" fill={`url(#${g})`} />
      {/* 主翼面：硬朗折纸飞翼 */}
      <path d="M10.5 24.2 L37.6 10.4 L27.4 36.4 L22.8 26.8 Z" fill="#ffffff" />
      {/* 折面分棱：内折翼切角 */}
      <path d="M22.8 26.8 L37.6 10.4" stroke={`url(#${gi})`} strokeWidth="2.1" strokeLinecap="round" />
      <path d="M22.8 26.8 L17.6 31.6 L22.4 32.6 Z" fill="#ffffff" opacity="0.88" />
      <rect x="2.75" y="2.75" width="42.5" height="42.5" rx="11.25" fill="none" stroke="#fff" strokeOpacity="0.22" strokeWidth="1.5" />
    </svg>
  );
}

export const BRAND_SVG_RAW = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 48 48">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f46e5"/><stop offset="0.55" stop-color="#7c5cff"/><stop offset="1" stop-color="#9333ea"/></linearGradient></defs>
  <rect x="1" y="1" width="46" height="46" rx="12" fill="url(#g)"/>
  <path d="M10.5 24.2 L37.6 10.4 L27.4 36.4 L22.8 26.8 Z" fill="#ffffff"/>
  <path d="M22.8 26.8 L37.6 10.4" stroke="#3b1d86" stroke-width="2" stroke-linecap="round"/>
  <path d="M22.8 26.8 L17.6 31.6 L22.4 32.6 Z" fill="#ffffff" opacity="0.88"/>
</svg>`;
