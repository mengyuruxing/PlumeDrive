/**
 * 网盘品牌图标：圆角方形渐变底 + 手绘 SVG 标识（17 个 Provider 全覆盖）
 * License: AGPL-3.0-or-later
 */
import { useId } from "react";
import type { CSSProperties } from "react";

interface Brand {
  from: string;
  to: string;
  glyph: React.ReactNode;
}

const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', 'PingFang SC', sans-serif";

const BRANDS: Record<string, Brand> = {
  quark: {
    from: "#3b82f6",
    to: "#1d4ed8",
    glyph: (
      <g>
        <path d="M24 11.5c-7.2 0-12.5 5.3-12.5 12.3 0 7 5.3 12.2 12.5 12.2 2.6 0 5-.7 6.9-1.9l3.4 3.1 2.6-2.8-3.2-3c1.5-2.2 2.3-4.8 2.3-7.6 0-7-5.2-12.3-12-12.3zm0 5.4c3.7 0 6.4 2.8 6.4 6.9 0 4.1-2.7 6.8-6.4 6.8s-6.9-2.7-6.9-6.8c0-4.1 3.2-6.9 6.9-6.9z" fill="#fff" />
      </g>
    ),
  },
  baidu: {
    from: "#4f8dfd",
    to: "#1c46c9",
    glyph: (
      <g fill="#fff">
        <circle cx="12.8" cy="19.6" r="2.9" />
        <circle cx="19.4" cy="14.2" r="3.1" />
        <circle cx="28.6" cy="14.2" r="3.1" />
        <circle cx="35.2" cy="19.6" r="2.9" />
        <path d="M24 21.4c-5.2 0-9.8 3.8-9.8 8.3 0 3.1 2.3 4.8 4.7 4.8 1.8 0 3.3-.9 5.1-.9s3.3.9 5.1.9c2.4 0 4.7-1.7 4.7-4.8 0-4.5-4.6-8.3-9.8-8.3z" />
      </g>
    ),
  },
  pan123: {
    from: "#3cc8ff",
    to: "#0b7fd6",
    glyph: (
      <text x="24" y="29.4" textAnchor="middle" fontSize="16.5" fontWeight="800" fontFamily={FONT} fill="#fff" letterSpacing="-0.9">
        123
      </text>
    ),
  },
  pan115: {
    from: "#4272f7",
    to: "#1f2c9c",
    glyph: (
      <text x="24" y="29.4" textAnchor="middle" fontSize="16.5" fontWeight="800" fontFamily={FONT} fill="#fff" letterSpacing="-0.9">
        115
      </text>
    ),
  },
  xunlei: {
    from: "#4f8cff",
    to: "#17389f",
    glyph: <path d="M27.4 8.6 13.2 27.3h7.7L19.4 39.4 34.8 20h-8.2l.8-11.4z" fill="#fff" />,
  },
  uc: {
    from: "#ffa94d",
    to: "#ee5514",
    glyph: (
      <g>
        <text x="24" y="29.2" textAnchor="middle" fontSize="15.5" fontWeight="800" fontFamily={FONT} fill="#fff" letterSpacing="-0.6">
          UC
        </text>
        <path d="M12.5 34.6c4.6 1.9 18.6 1.9 23 0" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" opacity="0.55" />
      </g>
    ),
  },
  c139: {
    from: "#3fe0f2",
    to: "#0a86c2",
    glyph: (
      <g>
        <path
          d="M16.2 33.8h15.2c3.8 0 6.8-2.8 6.8-6.4 0-3.4-2.6-6.1-6-6.4-.9-4.3-4.7-7.4-9.1-7.4-5 0-9.1 3.8-9.5 8.6-3.2.4-5.7 3-5.7 6.1 0 3.3 2.9 5.5 8.3 5.5z"
          fill="#fff"
        />
        <text x="23.6" y="29.6" textAnchor="middle" fontSize="9.4" fontWeight="800" fontFamily={FONT} fill="#0a8fc4">
          139
        </text>
      </g>
    ),
  },
  lanzou: {
    from: "#4d9bff",
    to: "#1272e2",
    glyph: (
      <g>
        <path
          d="M13.8 33.4h19.6c4.2 0 7.4-3 7.4-6.9 0-3.7-3-6.6-6.8-6.9-.8-4.6-4.9-8-9.8-8-5.4 0-9.9 3.9-10.3 9-3.5.4-6.2 3.1-6.2 6.4 0 3.6 2.9 6.4 6.1 6.4z"
          fill="#fff"
        />
        <path d="M24 19.8v9.6m0 0-3.7-3.7M24 29.4l3.7-3.7" fill="none" stroke="#1476e8" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    ),
  },
  ilanzou: {
    from: "#9aa5ff",
    to: "#5246e5",
    glyph: (
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15.5 15.5 24 24l8.5-8.5" strokeWidth="3.2" />
        <path d="M15.5 24.5 24 33l8.5-8.5" strokeWidth="3.2" opacity="0.72" />
        <path d="M15.5 32.5 24 41l8.5-8.5" strokeWidth="3.2" opacity="0.4" />
      </g>
    ),
  },
  guangya: {
    from: "#ffd166",
    to: "#f97316",
    glyph: (
      <g>
        <path d="M13.6 36.6c1.2-6.8 6.6-11 13.6-11 6.4 0 10.8 3.5 10.8 8.9 0 1.3-.3 2.4-.8 3.3H14.6c-.6-.4-1-.7-1-1.2z" fill="#fff" />
        <circle cx="25.6" cy="21.4" r="7.8" fill="#fff" />
        <path d="M32.6 20.2 39 22.6l-6.6 2.8z" fill="#ffe08a" />
        <circle cx="27.8" cy="19.8" r="1.55" fill="#f59e0b" />
      </g>
    ),
  },
  aliyun: {
    from: "#a78bfa",
    to: "#5b21b6",
    glyph: (
      <g>
        <path d="M24 12.4 34.4 30.6H13.6L24 12.4z" fill="#fff" opacity="0.95" />
        <path d="M17.2 34.4h13.6" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      </g>
    ),
  },
  aligo: {
    from: "#fb7185",
    to: "#be123c",
    glyph: (
      <g>
        <path d="M24 10.8c4.6 4.2 6.9 8.6 6.9 13.2 0 4.6-2.3 9-6.9 13.2-4.6-4.2-6.9-8.6-6.9-13.2 0-4.6 2.3-9 6.9-13.2z" fill="#fff" />
        <path d="M24 17.6v17.2" fill="none" stroke="#be123c" strokeWidth="2.2" strokeLinecap="round" opacity="0.6" />
      </g>
    ),
  },
  direct: {
    from: "#38bdf8",
    to: "#0369a1",
    glyph: (
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18.6 29.4a5.6 5.6 0 0 1 0-11.2h3.2" strokeWidth="2.8" />
        <path d="M29.4 18.2a5.6 5.6 0 0 1 0 11.2h-3.2" strokeWidth="2.8" />
        <path d="M19.6 24h8.8" strokeWidth="2.8" />
      </g>
    ),
  },
  gdrive: {
    from: "#4285f4",
    to: "#0b57d0",
    glyph: (
      <g>
        <path d="M24 10.6 35.2 30.2H12.8L24 10.6z" fill="#fff" opacity="0.95" />
        <path d="M17.4 34.6h13.2" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        <path d="M20.4 30.2h7.2" fill="none" stroke="#0b57d0" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
      </g>
    ),
  },
  onedrive: {
    from: "#2b88d8",
    to: "#005a9e",
    glyph: (
      <g fill="#fff">
        <path d="M15.2 32.8c-3 0-5.2-2.1-5.2-4.8 0-2.5 1.9-4.5 4.4-4.8.6-4.2 4.1-7.4 8.4-7.4 3.9 0 7.2 2.6 8.2 6.2 3.4.3 6 3 6 6.4 0 2.5-1.4 4.4-4.2 4.4H15.2z" />
        <path d="M29.4 27.4c1.2-1.5 1.8-3.3 1.8-5.2 2.3.4 4.1 2.3 4.1 4.7 0 1.9-1.3 3.3-3.4 3.3h-1.2" fill="#cfe8ff" opacity="0.75" />
      </g>
    ),
  },
  openlist: {
    from: "#4cc9fb",
    to: "#0b8ad2",
    glyph: (
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path d="M24 11.2 37.6 18.4 24 25.6 10.4 18.4 24 11.2z" fill="#fff" stroke="none" />
        <path d="M12 25.4 24 31.6l12-6.2" strokeWidth="3" opacity="0.86" />
        <path d="M12 32 24 38.2 36 32" strokeWidth="3" opacity="0.55" />
      </g>
    ),
  },
  webdav: {
    from: "#b9a2ff",
    to: "#6a3ce0",
    glyph: (
      <g fill="none" stroke="#fff" strokeLinecap="round">
        <circle cx="24" cy="24" r="12.4" strokeWidth="2.6" />
        <ellipse cx="24" cy="24" rx="5.5" ry="12.4" strokeWidth="2.1" />
        <path d="M11.8 24h24.4M13.6 17.6h20.8M13.6 30.4h20.8" strokeWidth="2.1" />
      </g>
    ),
  },
};

const FALLBACK: Brand = {
  from: "#94a3b8",
  to: "#475569",
  glyph: (
    <path d="M17 33.4h14.4c3.6 0 6.4-2.7 6.4-6.1 0-3.2-2.5-5.8-5.8-6.1-.9-4.1-4.6-7-9-7-4.8 0-8.7 3.6-9.1 8.3-3 .5-5.1 2.8-5.1 5.8 0 3.1 2.6 5.1 8.2 5.1z" fill="#fff" />
  ),
};

export function ProviderIcon({ id, size = 36, className, style }: { id: string; size?: number; className?: string; style?: CSSProperties }) {
  const uid = useId().replace(/[:]/g, "");
  const brand = BRANDS[id] || FALLBACK;
  const gid = `pg${uid}`;
  const cid = `pc${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className}
      style={{ flex: "none", display: "block", ...style }}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={brand.from} />
          <stop offset="1" stopColor={brand.to} />
        </linearGradient>
        <clipPath id={cid}>
          <rect x="2" y="2" width="44" height="44" rx="14" />
        </clipPath>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="14" fill={`url(#${gid})`} />
      <g clipPath={`url(#${cid})`}>
        <ellipse cx="24" cy="4.5" rx="24" ry="11" fill="#fff" opacity="0.2" />
        <ellipse cx="24" cy="46" rx="26" ry="9" fill="#000" opacity="0.12" />
      </g>
      {brand.glyph}
      <rect x="2.5" y="2.5" width="43" height="43" rx="13.5" fill="none" stroke="#fff" strokeOpacity="0.26" strokeWidth="1" />
    </svg>
  );
}

export function providerGradientStyle(id: string, fallback: [string, string] = ["#38bdf8", "#6366f1"]): CSSProperties {
  const b = BRANDS[id];
  const from = b?.from || fallback[0];
  const to = b?.to || fallback[1];
  return { background: `linear-gradient(135deg, ${from}, ${to})` };
}
