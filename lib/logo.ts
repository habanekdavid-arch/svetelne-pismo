import type { SignSize } from "@/lib/useSignSize";

// A logo instead of a text — what the configurator turns a customer's file
// into (lib/logo-trace.ts), and what the 3D preview extrudes and the price
// is worked out from, exactly like the letters of a text.
//
// Plain data on purpose: no three.js here, so the configurator can hold a
// logo without pulling the 3D chunk into the page. letterGeometry.ts turns
// the outlines into shapes.

/**
 * Files the configurator can draw and trace — anything the browser can paint,
 * and PDF (its first page, drawn by pdf.js). An .ai file is tried as a PDF
 * too: Illustrator saves one inside it unless told not to.
 */
export const LOGO_ACCEPT =
  ".svg,.png,.jpg,.jpeg,.webp,.gif,.pdf,.ai,image/svg+xml,image/png,image/jpeg,image/webp,image/gif,application/pdf";
export const LOGO_HINT = "PDF, SVG, PNG, JPG alebo WEBP — najlepšie logo na čistom pozadí";

/**
 * The logo file travels with the consultation request, through one Vercel
 * function whose body limit is 4.5 MB — with the preview picture and the
 * form beside it, 3 MB is what is left for the file.
 */
export const MAX_LOGO_BYTES = 3 * 1024 * 1024;

const LOGO_EXTENSIONS = ["svg", "png", "jpg", "jpeg", "webp", "gif", "pdf", "ai"];

/** A file the configurator draws through pdf.js. */
export function isPdfLike(name: string): boolean {
  return /\.(pdf|ai)$/i.test(name);
}

export function isLogoFile(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot >= 0 && LOGO_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

/** A point, then straight lines and quadratic curves back round to it. */
export type LogoSegment =
  | { t: "L"; x: number; y: number }
  | { t: "Q"; cx: number; cy: number; x: number; y: number };

export type LogoContour = { x: number; y: number; segments: LogoSegment[] };

/** One separate piece of the logo — what a letter is to a text. */
export type LogoPart = { outer: LogoContour; holes: LogoContour[] };

export type LogoOutline = {
  /**
   * In logo heights: y runs 0 (bottom) to 1 (top), x from 0 to `aspect`.
   * The ordered height of the sign is the height of the whole logo.
   */
  parts: LogoPart[];
  /** Width over height. */
  aspect: number;
  /** Share of the logo's own box that is actually the logo, 0–1. */
  inkRatio: number;
  /** Every part's own rectangle, added up — in logo heights squared. */
  partsArea: number;
  /** The biggest single part, in logo heights. */
  maxPartW: number;
  maxPartH: number;
};

/** A box in logo heights — x from x0 to x1, y from y0 (bottom) to y1. */
export type LogoBox = { x0: number; y0: number; x1: number; y1: number };

/** One way of making the sign from a logo file. */
export type LogoVersion = {
  outline: LogoOutline;
  /**
   * Object URL of the artwork cropped to the outline — what the face shows
   * when it is printed with the design. Null if it could not be made.
   */
  faceUrl: string | null;
  /**
   * The box the face picture covers, in the outline's own units. Left out it
   * is the outline's box, 0…aspect × 0…1 — a panel round the logo (a
   * projecting sign) is bigger than the logo, and its picture with it.
   */
  faceBox?: LogoBox;
  /**
   * The panel made to fit the logo either way round — its outline together
   * with its own mirror image, about the logo's centre. A double-sided
   * projecting sign shows the logo the right way round on both faces, and
   * from behind its shape is mirrored, so only a panel symmetric like this
   * takes the artwork on both. Plate only.
   */
  outlineBoth?: LogoOutline;
};

/**
 * How a logo is made: cut out on its own, or — when it came on a coloured
 * background — as a light box, the whole picture one lit rectangle with the
 * artwork printed on its face.
 */
export type LogoShape = "cut" | "box" | "blade" | "neon";

/**
 * A projecting sign (svetelná vystrčka) — a light box standing out from the
 * wall on a bracket, its face printed with the logo: shaped round the logo
 * itself, or a circle or a rectangle round it.
 */
export type BladeForm = "logo" | "circle" | "rect";
/** Printed and lit on both faces (seen from both ways along the street), or on one. */
export type BladeSides = 2 | 1;

/** The customer's logo as the configurator holds it. */
export type LogoAsset = {
  file: File;
  /** Object URL of the file, for the thumbnail. */
  url: string;
  /** The logo cut out on its own — null when it could not be traced. */
  cut: LogoVersion | null;
  /** The light box — only for a logo on a coloured background. */
  box: LogoVersion | null;
  /**
   * The logo's silhouette grown outward into one panel, holes closed, with
   * the artwork on a white face — the shape of a projecting sign and of the
   * clear acrylic a neon sits on. Its outline is in the cut logo's units, so
   * the two line up; `faceBox` is big enough for a circle or a rectangle round
   * the logo too. Null when the logo could not be traced.
   */
  plate: LogoVersion | null;
};

/** Every point of an outline's contours (curve handles included) — its rough box. */
export function outlineBounds(outline: LogoOutline): LogoBox {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number) => {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  };
  for (const part of outline.parts) {
    for (const c of [part.outer, ...part.holes]) {
      take(c.x, c.y);
      for (const s of c.segments) {
        if (s.t === "Q") take(s.cx, s.cy);
        take(s.x, s.y);
      }
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: outline.aspect, y1: 1 };
}

function moveContour(c: LogoContour, f: (x: number, y: number) => [number, number]): LogoContour {
  const [x, y] = f(c.x, c.y);
  return {
    x,
    y,
    segments: c.segments.map((s): LogoSegment => {
      const [px, py] = f(s.x, s.y);
      if (s.t === "Q") {
        const [cx, cy] = f(s.cx, s.cy);
        return { t: "Q", cx, cy, x: px, y: py };
      }
      return { t: "L", x: px, y: py };
    }),
  };
}

/**
 * Moves and scales an outline (and the boxes that go with it) so that `frame`
 * becomes 0…aspect × 0…1: the ordered height is then the height of `frame` —
 * the whole projecting sign, not the logo printed on it.
 */
export function reframe(
  outline: LogoOutline,
  frame: LogoBox,
  boxes: LogoBox[] = [],
): { outline: LogoOutline; boxes: LogoBox[] } {
  const h = Math.max(1e-6, frame.y1 - frame.y0);
  const f = (x: number, y: number): [number, number] => [(x - frame.x0) / h, (y - frame.y0) / h];
  const k = 1 / (h * h);
  const parts = outline.parts.map((p) => ({ outer: moveContour(p.outer, f), holes: p.holes.map((c) => moveContour(c, f)) }));
  return {
    outline: {
      parts,
      aspect: (frame.x1 - frame.x0) / h,
      inkRatio: outline.inkRatio,
      partsArea: outline.partsArea * k,
      maxPartW: outline.maxPartW / h,
      maxPartH: outline.maxPartH / h,
    },
    boxes: boxes.map((b) => {
      const [bx0, by0] = f(b.x0, b.y0);
      const [bx1, by1] = f(b.x1, b.y1);
      return { x0: bx0, y0: by0, x1: bx1, y1: by1 };
    }),
  };
}

/** A solid outline that is one closed contour — a circle or a rectangle. */
function singlePart(outer: LogoContour, frame: LogoBox, inkRatio: number): LogoOutline {
  const w = frame.x1 - frame.x0;
  const h = frame.y1 - frame.y0;
  return { parts: [{ outer, holes: [] }], aspect: w / h, inkRatio, partsArea: w * h, maxPartW: w, maxPartH: h };
}

/** A circle through `frame`'s middle, as eight quadratic arcs. */
export function circleOutline(cx: number, cy: number, r: number): LogoOutline {
  const n = 8;
  const segments: LogoSegment[] = [];
  const k = r / Math.cos(Math.PI / n);
  for (let i = 1; i <= n; i++) {
    const a = (i * 2 * Math.PI) / n;
    const m = ((i - 0.5) * 2 * Math.PI) / n;
    segments.push({ t: "Q", cx: cx + k * Math.cos(m), cy: cy + k * Math.sin(m), x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  const frame = { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
  return singlePart({ x: cx + r, y: cy, segments }, frame, Math.PI / 4);
}

/** A rectangle with rounded corners of radius `r`. */
export function roundedRectOutline(b: LogoBox, r: number): LogoOutline {
  const rr = Math.max(0, Math.min(r, (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2));
  const segments: LogoSegment[] = [
    { t: "L", x: b.x1 - rr, y: b.y0 },
    { t: "Q", cx: b.x1, cy: b.y0, x: b.x1, y: b.y0 + rr },
    { t: "L", x: b.x1, y: b.y1 - rr },
    { t: "Q", cx: b.x1, cy: b.y1, x: b.x1 - rr, y: b.y1 },
    { t: "L", x: b.x0 + rr, y: b.y1 },
    { t: "Q", cx: b.x0, cy: b.y1, x: b.x0, y: b.y1 - rr },
    { t: "L", x: b.x0, y: b.y0 + rr },
    { t: "Q", cx: b.x0, cy: b.y0, x: b.x0 + rr, y: b.y0 },
  ];
  return singlePart({ x: b.x0 + rr, y: b.y0, segments }, b, 1);
}

/** What each way of making a logo is called — on the sheet, in e-mails and in the admin. */
export const LOGO_SHAPE_LABEL: Record<LogoShape, string> = {
  cut: "Logo vyrezané bez pozadia",
  box: "Svetelný box — celý obrázok aj s farebným pozadím",
  blade: "Svetelná vystrčka",
  neon: "Neón plex — LED neón na čírom plexiskle",
};

export const BLADE_FORM_LABEL: Record<BladeForm, string> = {
  logo: "tvar podľa loga",
  circle: "kruh",
  rect: "obdĺžnik",
};

/**
 * How far a projecting sign's panel, or a neon's clear acrylic, reaches past
 * the logo — in logo heights.
 */
export const PLATE_MARGIN = 0.09;

/**
 * The square the plate's face picture covers: big enough for a circle round
 * the whole logo (circle centred on the logo, through its corners, plus the
 * margin) — and so for the panel and a rectangle too.
 */
export function plateFaceBox(aspect: number): LogoBox {
  const r = plateCircleRadius(aspect);
  const cx = aspect / 2;
  return { x0: cx - r, y0: 0.5 - r, x1: cx + r, y1: 0.5 + r };
}

/** A circular projecting sign: through the logo's corners, plus the margin. */
export function plateCircleRadius(aspect: number): number {
  return Math.hypot(aspect / 2, 0.5) + PLATE_MARGIN;
}

/** A light box's outline: one rectangle, the whole picture. */
export function logoBoxOutline(aspect: number): LogoOutline {
  const a = Math.max(0.01, aspect);
  return {
    parts: [{
      outer: { x: 0, y: 0, segments: [{ t: "L", x: a, y: 0 }, { t: "L", x: a, y: 1 }, { t: "L", x: 0, y: 1 }, { t: "L", x: 0, y: 0 }] },
      holes: [],
    }],
    aspect: a,
    inkRatio: 1,
    partsArea: a,
    maxPartW: a,
    maxPartH: 1,
  };
}

/**
 * How big the sign comes out with this logo `heightMm` tall — the same
 * measurements a text sign gets from lib/useSignSize.ts, so the price list
 * bills a logo exactly like letters: each separate piece by its own
 * rectangle, and solid print by the material that is really printed.
 */
export function logoSignSize(outline: LogoOutline, heightMm: number): SignSize {
  return {
    widthMm: outline.aspect * heightMm,
    heightMm,
    inkRatio: outline.inkRatio,
    letterAreaM2: (outline.partsArea * heightMm * heightMm) / 1_000_000,
    maxLetterWidthMm: outline.maxPartW * heightMm,
    maxLetterHeightMm: outline.maxPartH * heightMm,
  };
}

/**
 * What the rules of the price list that look at the TEXT (lib/options.ts —
 * alurol is made in capitals or in lower case) should read for a logo: the
 * capitals' build, which is the one made for shapes rather than words.
 */
export const LOGO_RULE_TEXT = "LOGO";
