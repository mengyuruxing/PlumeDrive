/**
 * 文件图标 / 速度曲线 SVG 等可视化小组件
 * License: AGPL-3.0-or-later
 */
import { useId } from "react";
import { File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, Folder } from "lucide-react";
import type { RemoteFile } from "../../../core/src/types";
import { fileKind, type FileKind } from "../utils";

const KIND_META: Record<FileKind, { cls: string; icon: React.ReactNode }> = {
  folder: { cls: "ft-folder", icon: <Folder size={15} fill="currentColor" fillOpacity={0.24} /> },
  video: { cls: "ft-video", icon: <FileVideo size={15} /> },
  archive: { cls: "ft-archive", icon: <FileArchive size={15} /> },
  doc: { cls: "ft-doc", icon: <FileText size={15} /> },
  image: { cls: "ft-image", icon: <FileImage size={15} /> },
  audio: { cls: "ft-audio", icon: <FileAudio size={15} /> },
  code: { cls: "ft-code", icon: <FileCode size={15} /> },
  file: { cls: "ft-file", icon: <File size={15} /> },
};

export function FileKindIcon({ file, size = 28 }: { file: Pick<RemoteFile, "name" | "isDir" | "mimeType">; size?: number }) {
  const kind = fileKind(file);
  const m = KIND_META[kind] || KIND_META.file;
  return (
    <span className={`file-ico ${m.cls}`} style={{ width: size, height: size, borderRadius: size * 0.32 }}>
      {m.icon}
    </span>
  );
}

export function kindOf(file: Pick<RemoteFile, "name" | "isDir" | "mimeType">): FileKind {
  return fileKind(file);
}

/** 迷你速度曲线（平滑折线 + 渐变面积） */
export function Sparkline({ data, color = "#38bdf8", color2 = "#a855f7", height = 36 }: { data: number[]; color?: string; color2?: string; height?: number }) {
  const uid = useId().replace(/[:]/g, "");
  const gradId = `spg${uid}`;
  const fillId = `spf${uid}`;
  const W = 130;
  const H = height;
  const padY = 4;

  // 取最近 40 个采样
  const series = (data || []).slice(-40).map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  if (series.length < 2) {
    return (
      <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" y1={H - padY} x2={W} y2={H - padY} stroke="currentColor" strokeOpacity="0.16" strokeWidth="1.4" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }

  const max = Math.max(...series, 1);
  const n = series.length;
  const pts = series.map((v, i) => {
    const x = (i / (n - 1)) * W;
    const y = H - padY - (v / max) * (H - padY * 2);
    return [x, y] as const;
  });

  // Catmull-Rom → 三次贝塞尔平滑
  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  const area = `${d} L ${W} ${H} L 0 ${H} Z`;
  const last = pts[n - 1];

  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={color} />
          <stop offset="1" stopColor={color2} />
        </linearGradient>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.32" />
          <stop offset="0.7" stopColor={color2} stopOpacity="0.06" />
          <stop offset="1" stopColor={color2} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${fillId})`} />
      <path d={d} fill="none" stroke={`url(#${gradId})`} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={last[0]} cy={last[1]} r="2.4" fill={color2} stroke="#fff" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** 轻量 JSON 语法着色（不引第三方库） */
export function JsonHighlight({ value, maxLength = 6000 }: { value: unknown; maxLength?: number }) {
  let text = "";
  try {
    text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  const clipped = text.length > maxLength ? `${text.slice(0, maxLength)}\n…` : text;
  const tokens: React.ReactNode[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],:])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(clipped))) {
    if (m.index > last) {
      tokens.push(<span key={`p${k++}`}>{clipped.slice(last, m.index)}</span>);
    }
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        tokens.push(<span key={`k${k++}`} className="tok-key">{m[1]}</span>);
        tokens.push(<span key={`c${k++}`} className="tok-punc">{m[2]}</span>);
      } else {
        tokens.push(<span key={`s${k++}`} className="tok-str">{m[1]}</span>);
      }
    } else if (m[3] !== undefined) {
      tokens.push(<span key={`b${k++}`} className="tok-bool">{m[3]}</span>);
    } else if (m[4] !== undefined) {
      tokens.push(<span key={`n${k++}`} className="tok-num">{m[4]}</span>);
    } else if (m[5] !== undefined) {
      tokens.push(<span key={`u${k++}`} className="tok-punc">{m[5]}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < clipped.length) tokens.push(<span key={`e${k++}`}>{clipped.slice(last)}</span>);
  return <code>{tokens}</code>;
}
