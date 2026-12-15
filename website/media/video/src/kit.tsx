import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { CircleIcon, IconKind } from "./icons";
import { BG, BODY_FONT, BOX, BRIGHT, HEADING_FONT, LINE, TEXT } from "./theme";

/** Seconds since the start of the current scene. */
export const useSec = (): number => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return frame / fps;
};

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0 before `t`, 1 after `t + dur`, a calm ease in between. */
export const useProgress = (t: number, dur: number): number => {
  const sec = useSec();
  return interpolate(sec, [t, t + dur], [0, 1], { ...clamp, easing: Easing.inOut(Easing.ease) });
};

/** Fades its children in (with a small rise) at second `t` of the scene. */
export const At: React.FC<{ t: number; dim?: number; children: React.ReactNode }> = ({
  t,
  dim = 1,
  children,
}) => {
  const p = useProgress(t, 0.7);
  if (p <= 0) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: "100%",
        height: "100%",
        opacity: p * dim,
        transform: `translateY(${(1 - p) * 10}px)`,
        pointerEvents: "none",
      }}
    >
      {children}
    </div>
  );
};

/** Text centred on (x, y). */
export const Label: React.FC<{
  x: number;
  y: number;
  t: number;
  color?: string;
  size?: number;
  dim?: number;
  w?: number;
  children: React.ReactNode;
}> = ({ x, y, t, color = TEXT, size = 24, dim, w = 560, children }) => (
  <At t={t} dim={dim}>
    <div
      style={{
        position: "absolute",
        left: x - w / 2,
        top: y - size,
        width: w,
        height: size * 2,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        fontFamily: BODY_FONT,
        fontSize: size,
        color,
      }}
    >
      {children}
    </div>
  </At>
);

/** A thin-line icon in a circle, centred on (x, y), with an optional label under it. */
export const Node: React.FC<{
  x: number;
  y: number;
  kind: IconKind;
  t: number;
  label?: string;
  color?: string;
  labelColor?: string;
  dim?: number;
  r?: number;
}> = ({ x, y, kind, t, label, color = LINE, labelColor = TEXT, dim, r = 56 }) => (
  <>
    <At t={t} dim={dim}>
      <div style={{ position: "absolute", left: x - r, top: y - r }}>
        <CircleIcon kind={kind} r={r} color={color} />
      </div>
    </At>
    {label ? (
      <Label x={x} y={y + r + 28} t={t} color={labelColor} dim={dim} size={r < 45 ? 20 : 24}>
        {label}
      </Label>
    ) : null}
  </>
);

/** A small dark rounded box with a 1px border, centred on (x, y). */
export const Box: React.FC<{
  x: number;
  y: number;
  w: number;
  h: number;
  t: number;
  color?: string;
  textColor?: string;
  dim?: number;
  size?: number;
  children?: React.ReactNode;
}> = ({ x, y, w, h, t, color = LINE, textColor = TEXT, dim, size = 24, children }) => (
  <At t={t} dim={dim}>
    <div
      style={{
        position: "absolute",
        left: x - w / 2,
        top: y - h / 2,
        width: w,
        height: h,
        boxSizing: "border-box",
        background: BOX,
        border: `1px solid ${color}`,
        borderRadius: 12,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        fontFamily: BODY_FONT,
        fontSize: size,
        color: textColor,
        overflow: "hidden",
      }}
    >
      {children}
    </div>
  </At>
);

type Pt = readonly [number, number];

/** A thin line that draws itself from `a` to `b`. */
export const Line: React.FC<{
  a: Pt;
  b: Pt;
  t: number;
  dur?: number;
  color?: string;
  dashed?: boolean;
  arrow?: boolean;
  dim?: number;
}> = ({ a, b, t, dur = 0.9, color = LINE, dashed, arrow, dim = 1 }) => {
  const p = useProgress(t, dur);
  if (p <= 0) return null;
  const ex = a[0] + (b[0] - a[0]) * p;
  const ey = a[1] + (b[1] - a[1]) * p;
  const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  return (
    <svg
      width={1920}
      height={1080}
      style={{ position: "absolute", left: 0, top: 0, opacity: dim, pointerEvents: "none" }}
    >
      <line
        x1={a[0]}
        y1={a[1]}
        x2={ex}
        y2={ey}
        stroke={color}
        strokeWidth={1.5}
        strokeDasharray={dashed ? "3 7" : undefined}
        strokeLinecap="round"
      />
      {arrow ? (
        <polygon
          points="0,0 -11,-5.5 -11,5.5"
          fill={color}
          transform={`translate(${ex} ${ey}) rotate(${angle})`}
        />
      ) : null}
    </svg>
  );
};

/** A thin curved line (an SVG path) that draws itself, with an arrow head at the end. */
export const Curve: React.FC<{
  d: string;
  head: readonly [number, number, number];
  t: number;
  dur?: number;
  color?: string;
}> = ({ d, head, t, dur = 1.4, color = LINE }) => {
  const p = useProgress(t, dur);
  if (p <= 0) return null;
  return (
    <svg
      width={1920}
      height={1080}
      style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
    >
      <path
        d={d}
        pathLength={1}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeDasharray={1}
        strokeDashoffset={1 - p}
      />
      {p >= 0.98 ? (
        <polygon
          points="0,0 -11,-5.5 -11,5.5"
          fill={color}
          transform={`translate(${head[0]} ${head[1]}) rotate(${head[2]})`}
        />
      ) : null}
    </svg>
  );
};

/** Moves its children between points over time. `times` are scene seconds. */
export const Mover: React.FC<{
  times: number[];
  xs: number[];
  ys: number[];
  op?: number[];
  children: React.ReactNode;
}> = ({ times, xs, ys, op, children }) => {
  const sec = useSec();
  const ease = { ...clamp, easing: Easing.inOut(Easing.ease) };
  const x = interpolate(sec, times, xs, ease);
  const y = interpolate(sec, times, ys, ease);
  const o = op
    ? interpolate(sec, times, op, clamp)
    : interpolate(sec, [times[0], times[0] + 0.4], [0, 1], clamp);
  if (o <= 0) return null;
  return (
    <div style={{ position: "absolute", left: x, top: y, opacity: o, pointerEvents: "none" }}>
      <div style={{ position: "absolute", left: 0, top: 0, transform: "translate(-50%, -50%)" }}>
        {children}
      </div>
    </div>
  );
};

/** A small task card (a smaller box that slides along lines). */
export const TaskCard: React.FC<{ color?: string; w?: number; h?: number }> = ({
  color = BRIGHT,
  w = 56,
  h = 36,
}) => (
  <div
    style={{
      width: w,
      height: h,
      boxSizing: "border-box",
      border: `1px solid ${color}`,
      borderRadius: 6,
      background: BOX,
      padding: "7px 8px",
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
    }}
  >
    <div style={{ height: 1.5, background: color, width: "80%" }} />
    <div style={{ height: 1.5, background: color, width: "55%" }} />
  </div>
);

/** A thin progress bar. `value` is 0 to 1. */
export const Progress: React.FC<{
  x: number;
  y: number;
  w: number;
  t: number;
  value: number;
  color?: string;
}> = ({ x, y, w, t, value, color = TEXT }) => (
  <At t={t}>
    <div
      style={{
        position: "absolute",
        left: x - w / 2,
        top: y - 3,
        width: w,
        height: 6,
        borderRadius: 3,
        border: `1px solid ${LINE}`,
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      <div style={{ width: `${value * 100}%`, height: "100%", background: color }} />
    </div>
  </At>
);

/** Short grey lines, like a stack of text or code. */
export const GreyLines: React.FC<{ widths: number[]; color?: string; gap?: number }> = ({
  widths,
  color = LINE,
  gap = 14,
}) => (
  <div style={{ display: "flex", flexDirection: "column", gap, alignItems: "flex-start" }}>
    {widths.map((w, i) => (
      <div key={i} style={{ height: 2, width: w, background: color, opacity: 0.8 }} />
    ))}
  </div>
);

/** The scene's heading, top left. */
export const Heading: React.FC<{ text: string }> = ({ text }) => {
  const p = useProgress(0.1, 0.8);
  return (
    <div
      style={{
        position: "absolute",
        left: 96,
        top: 56,
        fontFamily: HEADING_FONT,
        fontWeight: 600,
        fontSize: 84,
        letterSpacing: 3,
        color: BRIGHT,
        opacity: p,
        transform: `translateY(${(1 - p) * 10}px)`,
      }}
    >
      {text}
    </div>
  );
};

/**
 * The narration as subtitles. Each sentence shows in turn, with time shared
 * out by its length.
 */
export const Subtitles: React.FC<{ text: string; start: number; clip: number }> = ({ text, start, clip }) => {
  const sec = useSec();
  const sentences = text.split(/(?<=[.!?])\s+/);
  const end = start + clip;
  const total = sentences.reduce((n, s) => n + s.length, 0);
  let at = start;
  let shown = "";
  let from = start;
  let to = end;
  for (const s of sentences) {
    const len = ((end - start) * s.length) / total;
    if (sec >= at && sec < at + len) {
      shown = s;
      from = at;
      to = at + len;
    }
    at += len;
  }
  if (!shown) return null;
  const f = Math.min(0.3, (to - from) / 4);
  const o = interpolate(sec, [from, from + f, to - f, to], [0, 1, 1, 0], clamp);
  return (
    <div
      style={{
        position: "absolute",
        left: 160,
        width: 1600,
        bottom: 56,
        textAlign: "center",
        fontFamily: BODY_FONT,
        fontWeight: 500,
        fontSize: 34,
        lineHeight: 1.35,
        color: BRIGHT,
        opacity: o,
        textShadow: "0 2px 10px #15171a",
      }}
    >
      {shown}
    </div>
  );
};

/** One scene's frame: background, heading and subtitles, with the drawing in between. */
export const SceneFrame: React.FC<{
  heading: string;
  narration: string;
  start: number;
  clip: number;
  children: React.ReactNode;
}> = ({ heading, narration, start, clip, children }) => (
  <AbsoluteFill style={{ background: BG }}>
    <Heading text={heading} />
    {children}
    <Subtitles text={narration} start={start} clip={clip} />
  </AbsoluteFill>
);
