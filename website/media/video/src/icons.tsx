import React from "react";
import { LINE } from "./theme";

export type IconKind =
  | "person"
  | "chat"
  | "crown"
  | "board"
  | "wrench"
  | "checker"
  | "binoculars"
  | "eye"
  | "clock"
  | "file"
  | "gate"
  | "question"
  | "note"
  | "tick"
  | "cross"
  | "folder"
  | "tests"
  | "merge";

// Every icon is drawn once here, on a 24 x 24 grid, as thin lines.
const SHAPES: Record<IconKind, React.ReactNode> = {
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5" />
    </>
  ),
  chat: <path d="M4 5h16v11h-9l-4 4v-4H4z" />,
  crown: <path d="M4 18L3 7l5 4.5L12 4l4 7.5L21 7l-1 11z" />,
  board: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="1.5" />
      <rect x="5.5" y="6.5" width="3.5" height="5" />
      <rect x="10.2" y="6.5" width="3.5" height="8" />
      <rect x="14.9" y="6.5" width="3.5" height="3.5" />
    </>
  ),
  wrench: (
    <path d="M15.5 4.5a4 4 0 0 0-3.8 5.3L4.6 16.9a1.9 1.9 0 0 0 2.6 2.6l7.1-7.1a4 4 0 0 0 5.3-3.8l-2.6 2.2-2.2-.4-.5-2.2z" />
  ),
  checker: (
    <>
      <circle cx="10" cy="10" r="6" />
      <path d="M14.5 14.5L20 20" />
      <path d="M8.5 6.8l2 3-2.2 1.8 2 3.2" />
    </>
  ),
  binoculars: (
    <>
      <circle cx="7" cy="15.5" r="3.5" />
      <circle cx="17" cy="15.5" r="3.5" />
      <path d="M4 15.5L6 6h3l1 4.5h4L15 6h3l2 9.5" />
      <path d="M10 14h4" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12c3-5 6.5-7 10-7s7 2 10 7c-3 5-6.5 7-10 7s-7-2-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.2 2" />
    </>
  ),
  file: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 12h6M9 15.5h6" />
    </>
  ),
  gate: (
    <>
      <path d="M5 20V9a7 7 0 0 1 14 0v11" />
      <path d="M5 13h14M9 9v11M15 9v11" />
    </>
  ),
  question: (
    <>
      <path d="M8.8 9a3.2 3.2 0 1 1 4.5 2.9c-1 .5-1.3 1.2-1.3 2.4" />
      <circle cx="12" cy="18" r="0.6" />
    </>
  ),
  note: (
    <>
      <rect x="5" y="4" width="14" height="16" rx="1.5" />
      <path d="M8 9h8M8 12.5h8M8 16h5" />
    </>
  ),
  tick: <path d="M5.5 12.5l4 4 9-9.5" />,
  cross: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  folder: (
    <>
      <path d="M3 7h6l2 2h10v10H3z" />
      <path d="M6 11h12" />
    </>
  ),
  tests: (
    <>
      <path d="M9 3h6M10 3v6L5 19a1.5 1.5 0 0 0 1.3 2h11.4A1.5 1.5 0 0 0 19 19l-5-10V3" />
      <path d="M7.5 15h9" />
    </>
  ),
  merge: (
    <>
      <circle cx="6" cy="5.5" r="2" />
      <circle cx="6" cy="18.5" r="2" />
      <circle cx="18" cy="12" r="2" />
      <path d="M6 7.5v9M6 8c0 4 4 4 10 4" />
    </>
  ),
};

/** A bare thin-line icon (no circle). */
export const Icon: React.FC<{ kind: IconKind; size: number; color?: string }> = ({
  kind,
  size,
  color = LINE,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={1.1}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {SHAPES[kind]}
  </svg>
);

/** A thin-line icon inside a circle. `r` is the circle radius in pixels. */
export const CircleIcon: React.FC<{ kind: IconKind; r: number; color?: string }> = ({
  kind,
  r,
  color = LINE,
}) => (
  <div style={{ position: "relative", width: r * 2, height: r * 2 }}>
    <svg width={r * 2} height={r * 2} style={{ position: "absolute", left: 0, top: 0 }}>
      <circle cx={r} cy={r} r={r - 1} fill="#1a1d21" stroke={color} strokeWidth={1.5} />
    </svg>
    <div style={{ position: "absolute", left: r * 0.4, top: r * 0.4 }}>
      <Icon kind={kind} size={r * 1.2} color={color} />
    </div>
  </div>
);
