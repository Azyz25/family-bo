import * as React from "react";

/* ============================================================================
 * FamilyTree v2 — "Authentic Sculpted Tree" (TypeScript + pure SVG)
 * ----------------------------------------------------------------------------
 * Re-engineered around three mathematical systems:
 *
 *  A) MIHRAB BOUNDARY FUNCTION — the canopy silhouette is a closed analytic
 *     region (ogee dome, shoulders, narrowed waist, lower bulge) defined by a
 *     Catmull-Rom half-width profile W(t). The layout is boundary-DRIVEN:
 *     leaves are distributed by ARC LENGTH along this perimeter, so the
 *     silhouette is identical whether the family has 40 or 150+ names — the
 *     foliage densifies / rescales instead of deforming the shape.
 *
 *  B) ORGANIC WOOD CONTINUITY — trunk and every branch are filled shapes in a
 *     single paint group with one userSpaceOnUse bark pattern and ZERO
 *     internal strokes. Limbs are tapered cubic Beziers whose start points
 *     live INSIDE the parent wood with axis-tangent control points, so unions
 *     read as one continuous organism (no joint cuts).
 *
 *  C) NAME-IN-LEAF GLYPHS — every descendant is an organic leaf path with the
 *     name auto-fitted inside the blade belly; the stem is the twig's true
 *     endpoint. Leaves always point outward; a mirror rule keeps the text
 *     within ±90° of horizontal.
 *
 * Phases stay strictly separated: computeLayout() (pure, testable) → render.
 * ========================================================================== */

/* ------------------------------ Public types ----------------------------- */

export interface FamilyNode {
  id: string;
  name: string;
  children?: FamilyNode[];
  meta?: Record<string, unknown>;
}

export type TrunkTheme = "oak" | "athel" | "smooth";
export type TrunkSelection = "auto" | TrunkTheme;

export interface TrunkProfile {
  theme: TrunkTheme;
  height: number;
  baseHalfWidth: number;
  topHalfWidth: number;
  flare: number;
  dense: boolean;
}

/** Typography is fully owned by the host platform: pass the family stack and
 *  weights you ship (Tajawal, Cairo, …). Only the defaults live here. */
export interface TreeTypography {
  fontFamily?: string;
  /** Weight of descendant names inside the leaves. */
  leafWeight?: number | string;
  /** Weight of ancestor names inside the trunk rings. */
  ringWeight?: number | string;
  /** Weight of the founding-ancestor (root) ring. */
  rootWeight?: number | string;
}

export const DEFAULT_TYPOGRAPHY: Required<TreeTypography> = {
  fontFamily:
    "'Tajawal','Cairo','Noto Kufi Arabic','Noto Naskh Arabic',system-ui,sans-serif",
  leafWeight: 700,
  ringWeight: 600,
  rootWeight: 700,
};

/** Default DOM id of the rendered <svg> — the print/export anchor. */
export const SVG_ELEMENT_ID = "arabic-family-tree-svg";

export interface ArabicFamilyTreeProps {
  /** Root = oldest ancestor (bottom of the trunk). */
  data: FamilyNode;
  trunkSelection?: TrunkSelection;
  trunkOverrides?: Partial<TrunkProfile>;
  /** Fired when a leaf OR an ancestor ring is clicked / keyboard-activated.
   *  Its presence also enables hover affordances (scale + brightness). */
  onNodeClick?: (node: FamilyNode) => void;
  /** Faint dashed guide of the mihrab boundary (debug / art proofing). */
  showBoundary?: boolean;
  /** DOM id of the <svg> (default: SVG_ELEMENT_ID). Override when mounting
   *  several trees on one page. */
  id?: string;
  typography?: TreeTypography;
  className?: string;
  style?: React.CSSProperties;
  label?: string;
}

/** @deprecated Use ArabicFamilyTreeProps. */
export type FamilyTreeProps = ArabicFamilyTreeProps;

/* ---------------------------- Geometry helpers ---------------------------- */

interface Pt {
  x: number;
  y: number;
}

const DEG = Math.PI / 180;
const f = (n: number): number => Math.round(n * 100) / 100;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));
const dist = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);

/** Polar → cartesian in SVG space (y grows downward, angle in math degrees). */
const polar = (o: Pt, r: number, deg: number): Pt => ({
  x: o.x + r * Math.cos(deg * DEG),
  y: o.y - r * Math.sin(deg * DEG),
});

/** Math angle (deg) of p as seen from origin o. */
const angleOf = (o: Pt, p: Pt): number =>
  Math.atan2(-(p.y - o.y), p.x - o.x) / DEG;

function radialUnit(origin: Pt, p: Pt): Pt {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  const d = Math.hypot(dx, dy) || 1;
  return { x: dx / d, y: dy / d };
}

/** Deterministic pseudo-random in [0,1) from a string seed (FNV-1a). */
export function hash01(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function cubicPoint(p0: Pt, c0: Pt, c1: Pt, p1: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * c0.x + 3 * u * t * t * c1.x + t * t * t * p1.x,
    y: u * u * u * p0.y + 3 * u * u * t * c0.y + 3 * u * t * t * c1.y + t * t * t * p1.y,
  };
}

function cubicTangent(p0: Pt, c0: Pt, c1: Pt, p1: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: 3 * u * u * (c0.x - p0.x) + 6 * u * t * (c1.x - c0.x) + 3 * t * t * (p1.x - c1.x),
    y: 3 * u * u * (c0.y - p0.y) + 6 * u * t * (c1.y - c0.y) + 3 * t * t * (p1.y - c1.y),
  };
}

/** Tapered cubic ribbon emitted with SMOOTH cubic edges (not sampled line
 *  segments). We build a dense centerline+normal table, then fit each side with
 *  quadratic/cubic segments so the outline itself is curved — no polygonal
 *  faceting. Width interpolates smoothly w(t)=lerp(w0,w1,t^0.85). */
/** Tapered cubic ribbon with SMOOTH cubic edges. Two organic refinements make
 *  the wood read as a single grown structure rather than stacked polygons:
 *   • BASE FLARE: near t=0 the half-width is scaled up by `baseFlare` and eased
 *     back to normal, so the branch root widens into a fillet that melts into
 *     the parent body (no flat square shoulder).
 *   • POINTED TIP: the tip converges to a near-zero point (not a fat rounded
 *     cap), so a twig can vanish under a leaf base instead of poking out.
 *  Width interpolates smoothly w(t)=lerp(w0,w1,t^0.85). */
export function taperedCubicPath(
  p0: Pt,
  c0: Pt,
  c1: Pt,
  p1: Pt,
  w0: number,
  w1: number,
  steps = 28,
  baseFlare = 1.0,
  tipSharp = 0.14
): string {
  const cen: Pt[] = [];
  const nrm: Pt[] = [];
  const wid: number[] = [];
  let lastTan: Pt = { x: 0, y: -1 };
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = cubicPoint(p0, c0, c1, p1, t);
    let tg = cubicTangent(p0, c0, c1, p1, t);
    const len = Math.hypot(tg.x, tg.y);
    tg = len < 1e-6 ? lastTan : { x: tg.x / len, y: tg.y / len };
    lastTan = tg;
    cen.push(p);
    nrm.push({ x: -tg.y, y: tg.x });
    // base flare: extra width concentrated in the first ~18% then eased out
    const flare = baseFlare > 1 ? 1 + (baseFlare - 1) * Math.pow(1 - Math.min(t / 0.18, 1), 2.2) : 1;
    // tip taper: pull only the last stretch toward the tip width
    const tipK = t > 0.86 ? lerp(1, tipSharp, (t - 0.86) / 0.14) : 1;
    wid.push((lerp(w0, w1, Math.pow(t, 0.85)) * flare * tipK) / 2);
  }
  const L = cen.map((p, i) => ({ x: p.x + nrm[i].x * wid[i], y: p.y + nrm[i].y * wid[i] }));
  const R = cen.map((p, i) => ({ x: p.x - nrm[i].x * wid[i], y: p.y - nrm[i].y * wid[i] }));

  // Catmull-Rom → cubic Bézier segments for a smooth edge through pts.
  const edgeCurves = (pts: Pt[]): string => {
    let d = "";
    for (let i = 0; i < pts.length - 1; i++) {
      const p_1 = pts[i - 1] ?? pts[i];
      const p2 = pts[i];
      const p3 = pts[i + 1];
      const p4 = pts[i + 2] ?? pts[i + 1];
      const cp1 = { x: p2.x + (p3.x - p_1.x) / 6, y: p2.y + (p3.y - p_1.y) / 6 };
      const cp2 = { x: p3.x - (p4.x - p2.x) / 6, y: p3.y - (p4.y - p2.y) / 6 };
      d += ` C ${f(cp1.x)} ${f(cp1.y)} ${f(cp2.x)} ${f(cp2.y)} ${f(p3.x)} ${f(p3.y)}`;
    }
    return d;
  };

  // Sharp tip: converge both edges to a single point slightly past p1 for a
  // clean merge (no fat semicircle cap).
  const tip: Pt = { x: p1.x + lastTan.x * Math.max(1.5, w1 * 0.5), y: p1.y + lastTan.y * Math.max(1.5, w1 * 0.5) };
  const Rrev = R.slice().reverse();
  return (
    `M ${f(L[0].x)} ${f(L[0].y)}` +
    edgeCurves(L) +
    ` L ${f(tip.x)} ${f(tip.y)}` + // converge to the point
    ` L ${f(Rrev[0].x)} ${f(Rrev[0].y)}` +
    edgeCurves(Rrev) +
    " Z"
  );
}

/** Centripetal-ish Catmull-Rom point through `pts` at global t ∈ [0,1]. */
export function splinePoint(pts: Pt[], t: number): Pt {
  if (pts.length === 1) return pts[0];
  const segs = pts.length - 1;
  const tt = clamp(t, 0, 0.99999) * segs;
  const i = Math.floor(tt);
  const u = tt - i;
  const P = (k: number): Pt => pts[clamp(k, 0, pts.length - 1)];
  const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
  const cr = (a: number, b: number, c: number, d: number): number =>
    0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u);
  return { x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y) };
}

/** Tapered Catmull-Rom spline emitted as a closed filled path — the organic
 *  generalization of taperedCubicPath for multi-waypoint twigs. */
export function taperedSplinePath(pts: Pt[], w0: number, w1: number, samples = 22): string {
  const left: Pt[] = [];
  const right: Pt[] = [];
  let lastTan: Pt = { x: 0, y: -1 };
  let prev = splinePoint(pts, 0);
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pNow = splinePoint(pts, t);
    const ahead = splinePoint(pts, Math.min(1, t + 1 / samples));
    let tg = { x: ahead.x - prev.x, y: ahead.y - prev.y };
    const len = Math.hypot(tg.x, tg.y);
    tg = len < 1e-6 ? lastTan : { x: tg.x / len, y: tg.y / len };
    lastTan = tg;
    prev = pNow;
    const n: Pt = { x: -tg.y, y: tg.x };
    const w = lerp(w0, w1, Math.pow(t, 0.9)) / 2;
    left.push({ x: pNow.x + n.x * w, y: pNow.y + n.y * w });
    right.push({ x: pNow.x - n.x * w, y: pNow.y - n.y * w });
  }
  const end = splinePoint(pts, 1);
  const tip: Pt = { x: end.x + lastTan.x * w1 * 0.8, y: end.y + lastTan.y * w1 * 0.8 };
  let d = `M ${f(left[0].x)} ${f(left[0].y)}`;
  for (let i = 1; i <= samples; i++) d += ` L ${f(left[i].x)} ${f(left[i].y)}`;
  d += ` Q ${f(tip.x)} ${f(tip.y)} ${f(right[samples].x)} ${f(right[samples].y)}`;
  for (let i = samples - 1; i >= 0; i--) d += ` L ${f(right[i].x)} ${f(right[i].y)}`;
  return d + " Z";
}

/** Oriented-rectangle overlap (Separating Axis Theorem on 4 axes). */
export function orientedRectsOverlap(
  cA: Pt, wA: number, hA: number, rotA: number,
  cB: Pt, wB: number, hB: number, rotB: number,
  margin = 0
): boolean {
  const corners = (c: Pt, w: number, h: number, rot: number): Pt[] => {
    const ca = Math.cos(rot * DEG);
    const sa = Math.sin(rot * DEG);
    const hw = w / 2 + margin / 2;
    const hh = h / 2 + margin / 2;
    return [
      { x: c.x + ca * hw - sa * hh, y: c.y + sa * hw + ca * hh },
      { x: c.x - ca * hw - sa * hh, y: c.y - sa * hw + ca * hh },
      { x: c.x - ca * hw + sa * hh, y: c.y - sa * hw - ca * hh },
      { x: c.x + ca * hw + sa * hh, y: c.y + sa * hw - ca * hh },
    ];
  };
  const A = corners(cA, wA, hA, rotA);
  const B = corners(cB, wB, hB, rotB);
  const axes: Pt[] = [];
  for (const R of [A, B]) {
    for (let i = 0; i < 2; i++) {
      const e = { x: R[(i + 1) % 4].x - R[i].x, y: R[(i + 1) % 4].y - R[i].y };
      const l = Math.hypot(e.x, e.y) || 1;
      axes.push({ x: -e.y / l, y: e.x / l });
    }
  }
  for (const ax of axes) {
    let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
    for (const p of A) { const d0 = p.x * ax.x + p.y * ax.y; aMin = Math.min(aMin, d0); aMax = Math.max(aMax, d0); }
    for (const p of B) { const d0 = p.x * ax.x + p.y * ax.y; bMin = Math.min(bMin, d0); bMax = Math.max(bMax, d0); }
    if (aMax < bMin || bMax < aMin) return false;
  }
  return true;
}

/* ----------------------- A) Mihrab boundary function ---------------------- */

/**
 * Half-width factor profile of the mihrab silhouette, top (t=0) → bottom
 * (t=1): ogee tip → shoulders → narrowed waist → lower bulge → base opening.
 * Interpolated with a Catmull-Rom spline for C1-smooth sides.
 */
const MIHRAB_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.10],
  [0.04, 0.32],
  [0.09, 0.55],
  [0.14, 0.66],
  [0.22, 0.70],
  [0.30, 0.80],
  [0.38, 0.88],
  [0.46, 0.94],
  [0.54, 0.95],
  [0.62, 0.97],
  [0.70, 0.96],
  [0.78, 0.94],
  [0.85, 0.86],
  [0.92, 0.62],
  [1.0, 0.20],
];

export function mihrabHalfWidthFactor(t: number): number {
  const P = MIHRAB_PROFILE;
  const tt = clamp(t, 0, 1);
  let i = 0;
  while (i < P.length - 2 && tt > P[i + 1][0]) i++;
  const p0 = P[Math.max(0, i - 1)];
  const p1 = P[i];
  const p2 = P[i + 1];
  const p3 = P[Math.min(P.length - 1, i + 2)];
  const u = (tt - p1[0]) / (p2[0] - p1[0] || 1);
  const y =
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * u +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u * u +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u * u * u);
  return Math.max(0.02, y);
}

export interface MihrabSpec {
  topY: number;
  bottomY: number;
  height: number;
  maxHalfWidth: number;
  /** Layout pole (trunk crown) — the polar origin of the canopy. */
  pole: Pt;
}

export function mihrabContains(m: MihrabSpec, p: Pt, tol = 0): boolean {
  if (p.y < m.topY - tol || p.y > m.bottomY + tol) return false;
  const t = (p.y - m.topY) / m.height;
  return Math.abs(p.x) <= m.maxHalfWidth * mihrabHalfWidthFactor(t) + tol;
}

/** Distance from the pole to the boundary along direction `deg` (ray cast +
 *  bisection — the region is star-shaped from the pole). */
export function mihrabBoundaryRadius(m: MihrabSpec, deg: number): number {
  const dir = { x: Math.cos(deg * DEG), y: -Math.sin(deg * DEG) };
  const inside = (s: number): boolean =>
    mihrabContains(m, { x: m.pole.x + dir.x * s, y: m.pole.y + dir.y * s });
  const sMax = m.height * 1.8;
  let last = 0;
  let s = 6;
  while (s < sMax && inside(s)) {
    last = s;
    s += 6;
  }
  let lo = last;
  let hi = Math.min(s, sMax);
  for (let k = 0; k < 22; k++) {
    const mid = (lo + hi) / 2;
    if (inside(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Closed SVG path of the mihrab silhouette (for guides / proofing). */
export function mihrabPath(m: MihrabSpec, samples = 90): string {
  const right: Pt[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const y = m.topY + t * m.height;
    right.push({ x: m.maxHalfWidth * mihrabHalfWidthFactor(t), y });
  }
  let d = `M 0 ${f(m.topY)}`;
  for (const p of right) d += ` L ${f(p.x)} ${f(p.y)}`;
  for (let i = samples; i >= 0; i--) d += ` L ${f(-right[i].x)} ${f(right[i].y)}`;
  return d + " Z";
}

/* ---- Family-tree structural helpers (kept from the original core) ---- */

export function extractSpine(root: FamilyNode): {
  spine: FamilyNode[];
  branchRoots: FamilyNode[];
} {
  const spine: FamilyNode[] = [root];
  let cur = root;
  while (cur.children && cur.children.length === 1) {
    cur = cur.children[0];
    spine.push(cur);
  }
  return { spine, branchRoots: cur.children ?? [] };
}

export function subtreeWeights(root: FamilyNode): Map<string, number> {
  const w = new Map<string, number>();
  const walk = (n: FamilyNode): number => {
    const kids = n.children ?? [];
    const v = kids.length ? kids.reduce((s, k) => s + walk(k), 0) : 1;
    w.set(n.id, v);
    return v;
  };
  walk(root);
  return w;
}

export function resolveTrunkProfile(
  selection: TrunkSelection,
  spineCount: number,
  overrides?: Partial<TrunkProfile>
): TrunkProfile {
  const dense = spineCount > 5;
  const theme: TrunkTheme =
    selection !== "auto" ? selection : dense ? "oak" : spineCount >= 3 ? "athel" : "smooth";
  const base: TrunkProfile = {
    theme,
    dense,
    height: 260,
    baseHalfWidth: dense ? 38 : 50,
    topHalfWidth: dense ? 24 : 31,
    flare: dense ? 24 : 34,
  };
  return { ...base, ...overrides };
}

/* -------------------------------- Theming -------------------------------- */

interface ThemeSpec {
  key: TrunkTheme;
  barkBase: string;
  barkRidge: string;
  barkRidgeSoft: string;
  barkLight: string;
}

const THEMES: Record<TrunkTheme, ThemeSpec> = {
  oak: { key: "oak", barkBase: "#4E4328", barkRidge: "#3A3120", barkRidgeSoft: "#443A24", barkLight: "#6E603C" },
  athel: { key: "athel", barkBase: "#5C5030", barkRidge: "#443A24", barkRidgeSoft: "#4E4328", barkLight: "#847349" },
  smooth: { key: "smooth", barkBase: "#7A6B44", barkRidge: "#5C5030", barkRidgeSoft: "#6B5D3A", barkLight: "#AC9569" },
};

/** Leaf blade tints, cycled by canopy depth. */
const LEAF_TINTS: { fill: string; stroke: string; text: string }[] = [
  { fill: "#B4C994", stroke: "#6E8352", text: "#22301A" },
  { fill: "#C9D6A6", stroke: "#7C8F5A", text: "#2A3520" },
  { fill: "#EBDFAF", stroke: "#AC9569", text: "#3E3418" },
  { fill: "#D8E0BC", stroke: "#8A9A67", text: "#2B3620" },
];

const RING_GOLD = { outer: "#AC9569", stroke: "#6E603C", inner: "#FBF7EA", text: "#3A3120" };

/** Leaf glyph template box (unscaled): blade length along axis × breadth. */
export const TRUNK_FRAC = 0.15;

/** Polar frame for the crossing-free sector layout (set by computeLayout). */
let SECTOR_POLE: Pt = { x: 0, y: 0 };
let SECTOR_RMIN = 0, SECTOR_RMAX = 1;

/** Clamp a node back INSIDE its own angular sector and radial band. This is
 *  what makes the no-crossing guarantee survive the de-clumping passes. */
function clampToSector(n: LeafNodeLayout): void {
  const a = angleOf(SECTOR_POLE, n.pos);
  const r = clamp(dist(SECTOR_POLE, n.pos), SECTOR_RMIN, SECTOR_RMAX);
  const lo = Math.min(n.aLo, n.aHi) + 0.5, hi = Math.max(n.aLo, n.aHi) - 0.5;
  const ca = hi > lo ? clamp(a, lo, hi) : (lo + hi) / 2;
  n.pos = polar(SECTOR_POLE, r, ca);
  n.stem = n.pos;
}

export const LEAF_LEN = 92;
export const LEAF_BREADTH = 44;

export interface SpineAnchor {
  node: FamilyNode;
  pos: Pt;
  r: number;
  isRoot: boolean;
}

export interface LeafNodeLayout {
  node: FamilyNode;
  depth: number;
  pos: Pt;
  angle: number;
  scale: number;
  stem: Pt;
  isLeaf: boolean;
  weight: number;
  radius: number;
  aLo: number;
  aHi: number;
  parentId: string | null;
  /** For internal nodes: de-clumped label position (wood stays at `pos`). */
  labelPos?: Pt;
}

export interface BranchSeg {
  id: string;
  depth: number;
  d: string;
  pts: Pt[];
  /** Taper params kept so the path can be rebuilt after collision-relaxation. */
  w0?: number;
  w1?: number;
  tipSharp?: number;
}

export interface TreeLayout {
  profile: TrunkProfile;
  mihrab: MihrabSpec;
  boundaryD: string;
  trunkD: string;
  spine: SpineAnchor[];
  nodes: LeafNodeLayout[];
  branches: BranchSeg[];
  leafScale: number;
  rows: number;
  viewBox: { x: number; y: number; w: number; h: number };
}

/* ============================================================================
 * SPACE-COLONIZATION LAYOUT — SHARED-TRUNK / FORK-LATE ARCHITECTURE
 * ----------------------------------------------------------------------------
 * The tangle in the old build came from every leaf owning an independent curve
 * from a central origin to its scattered position: N curves to N targets from
 * one origin MUST cross. This engine fixes that structurally:
 *
 *   1. Blue-noise (Poisson-disc) LEAF TARGETS are scattered across the arch.
 *   2. Each terminal family member is assigned one target (Hungarian-ish greedy
 *      by angular order so siblings stay spatially grouped).
 *   3. Every INTERNAL node is placed at the CENTROID of its subtree's leaf
 *      targets, pulled down toward the trunk by depth. => a subtree rides ONE
 *      shared limb and only forks where its children's centroids separate
 *      (fork-late). Ten cousins share one thick branch.
 *   4. Branch geometry follows the family topology parent->child (NO leaf has a
 *      private path to the origin). Width = da Vinci sqrt(subtree leaves).
 *   5. Upward tropism in the control handles; leaves oriented outward+up.
 *   6. Branch collision-relax + leaf/label de-clump; clamp to the Mihrab arch.
 * ========================================================================== */

function makeRng(seedStr: string): () => number {
  let s = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) { s ^= seedStr.charCodeAt(i); s = Math.imul(s, 16777619); }
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return (s >>> 0) / 4294967296; };
}

/* ---- blue-noise leaf targets across the arch (Poisson-disc, Bridson) ---- */
function poissonTargets(m: MihrabSpec, targetCount: number, rng: () => number): Pt[] {
  const wMax = m.maxHalfWidth;
  // canopy region: from just above the low first-bifurcation up to the crown
  const canopyTop = m.topY + m.height * 0.02;
  const canopyBot = m.bottomY - m.height * (TRUNK_FRAC + 0.02);
  const canopyH = canopyBot - canopyTop;
  const area = wMax * 2 * canopyH;
  let radius = Math.sqrt(area / Math.max(1, targetCount) / Math.PI) * 1.02;
  radius = clamp(radius, 9, 64);
  const cell = radius / Math.SQRT2;
  const gw = Math.ceil((wMax * 2) / cell) + 1;
  const gh = Math.ceil(canopyH / cell) + 1;
  const grid: number[] = new Array(gw * gh).fill(-1);
  const pts: Pt[] = [];
  const active: number[] = [];
  const gi = (p: Pt): number => Math.floor((p.y - canopyTop) / cell) * gw + Math.floor((p.x + wMax) / cell);
  const inside = (p: Pt): boolean => p.y >= canopyTop && p.y <= canopyBot && mihrabContains(m, p, -6);
  const far = (p: Pt): boolean => {
    const gx = Math.floor((p.x + wMax) / cell), gy = Math.floor((p.y - canopyTop) / cell);
    for (let yy = Math.max(0, gy - 2); yy <= Math.min(gh - 1, gy + 2); yy++)
      for (let xx = Math.max(0, gx - 2); xx <= Math.min(gw - 1, gx + 2); xx++) {
        const idx = grid[yy * gw + xx];
        if (idx >= 0 && dist(pts[idx], p) < radius) return false;
      }
    return true;
  };
  const add = (p: Pt): void => { const i = pts.length; pts.push(p); grid[gi(p)] = i; active.push(i); };
  let seed = { x: 0, y: canopyTop + canopyH * 0.32 };
  let g = 0; while (!inside(seed) && g++ < 300) seed = { x: (rng() - 0.5) * wMax, y: canopyTop + rng() * canopyH };
  add(seed);
  while (active.length && pts.length < targetCount * 1.6) {
    const ai = Math.floor(rng() * active.length);
    const c = pts[active[ai]];
    let placed = false;
    for (let t = 0; t < 30; t++) {
      const ang = rng() * Math.PI * 2, rr = radius * (1 + rng());
      const cand = { x: c.x + Math.cos(ang) * rr, y: c.y + Math.sin(ang) * rr };
      if (!inside(cand) || !far(cand)) continue;
      add(cand); placed = true; break;
    }
    if (!placed) active.splice(ai, 1);
  }
  return pts;
}

interface GNode {
  fam: FamilyNode;
  parent: GNode | null;
  children: GNode[];
  depth: number;
  maxDepth: number;       // deepest depth in subtree
  leaves: number;         // terminal count in subtree (da Vinci mass)
  pos: Pt;                // final position
  dir: Pt;                // outgoing direction (unit) toward this node from parent
  isLeaf: boolean;
  targetIdx: number;      // assigned leaf target (leaves only)
}

/* ---- build the GNode tree mirroring the family topology ---- */
function buildGTree(
  data: FamilyNode,
  weights: Map<string, number>
): { root: GNode; all: GNode[]; leaves: GNode[]; spine: GNode[] } {
  const all: GNode[] = [];
  const leaves: GNode[] = [];
  const leafCount = (n: FamilyNode): number => weights.get(n.id) ?? 1;
  const make = (fam: FamilyNode, parent: GNode | null, depth: number): GNode => {
    const kids = fam.children ?? [];
    const g: GNode = {
      fam, parent, children: [], depth, maxDepth: depth,
      leaves: leafCount(fam), pos: { x: 0, y: 0 }, dir: { x: 0, y: -1 },
      isLeaf: kids.length === 0, targetIdx: -1,
    };
    all.push(g);
    if (kids.length === 0) leaves.push(g);
    for (const k of kids) {
      const cg = make(k, g, depth + 1);
      g.children.push(cg);
      g.maxDepth = Math.max(g.maxDepth, cg.maxDepth);
    }
    return g;
  };
  const root = make(data, null, 0);
  // spine = single-child ancestor chain from root
  const spine: GNode[] = [];
  let cur: GNode | null = root;
  while (cur && cur.children.length === 1) { spine.push(cur); cur = cur.children[0]; }
  if (cur) spine.push(cur);
  return { root, all, leaves, spine };
}

/* ---- greedy angular assignment of leaves to blue-noise targets ---- */
/* Keeps sibling subtrees spatially grouped: we recurse the tree, and for each
 * internal node we partition the still-unassigned targets among its children by
 * angular sectors, so each subtree claims a contiguous spatial cluster. */
function assignTargets(
  root: GNode,
  leavesG: GNode[],
  targets: Pt[],
  m: MihrabSpec,
  branchRootCount: number
): void {
  const used = new Array(targets.length).fill(false);
  const centreX = 0;
  const apex = { x: 0, y: m.topY + m.height * 0.12 }; // reference for angular sort

  // recursively assign a set of target indices to a subtree, splitting among
  // children by x-position so contiguous clusters map to sibling subtrees.
  const assignSet = (node: GNode, pool: number[]): void => {
    if (node.isLeaf) {
      // pick the pool target closest to the canopy-centre-ish preferred slot
      if (pool.length === 0) { node.targetIdx = -1; return; }
      // choose the median target by y then x for stability
      let best = pool[0];
      node.targetIdx = best;
      used[best] = true;
      return;
    }
    const kids = node.children;
    // sort this pool by x so we can slice contiguous spatial bands per child
    pool.sort((a, b) => targets[a].x - targets[b].x);
    // allocate pool size to each child proportional to its leaf count
    const totalLeaves = kids.reduce((s, k) => s + k.leaves, 0) || 1;
    let cursor = 0;
    kids.forEach((k, idx) => {
      const share = idx === kids.length - 1
        ? pool.length - cursor
        : Math.round(pool.length * (k.leaves / totalLeaves));
      const slice = pool.slice(cursor, cursor + share);
      cursor += share;
      assignSet(k, slice);
    });
  };

  // top level: all targets, sorted, sliced among the root's branch structure.
  const allIdx = targets.map((_, i) => i);
  assignSet(root, allIdx);

  // any leaf that failed to get a target (pool underflow) — fallback: nearest
  // free target to its parent's assigned cluster centroid.
  for (const lf of leavesG) {
    if (lf.targetIdx >= 0) continue;
    let best = -1, bd = Infinity;
    for (let i = 0; i < targets.length; i++) {
      if (used[i]) continue;
      const d = Math.abs(targets[i].x - centreX) + (targets[i].y - apex.y);
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) { lf.targetIdx = best; used[best] = true; }
  }
}

/* ---- position every node: leaves at targets, internals at subtree centroid
 *      pulled toward the trunk by depth (=> shared limbs, fork-late) ---- */
function positionNodes(root: GNode, spine: GNode[], m: MihrabSpec, targets: Pt[],
                       wedges: Map<string, [number, number]>): void {
  const baseY = m.bottomY - 6;
  const trunkTopY = m.bottomY - m.height * TRUNK_FRAC;
  spine.forEach((g, i2) => {
    const t = spine.length === 1 ? 1 : i2 / (spine.length - 1);
    g.pos = { x: 0, y: lerp(baseY, trunkTopY, t) };
  });
  const trunkTop = spine[spine.length - 1];

  // ---- CROSSING-FREE SECTOR SUBDIVISION -------------------------------
  // Each subtree owns a disjoint angular sector about a pole below the crown.
  // Children partition the parent's sector (by leaf mass) with a small gap, and
  // every node sits at the midpoint of its own sector at a radius that grows
  // with depth. An angular sector is convex, so a curve between two points of
  // one sector stays inside it -> branches of different subtrees can never
  // cross. Ordering by mean leaf-target x keeps the left/right reading natural.
  const pole = { x: 0, y: trunkTopY + m.height * 0.10 };
  SECTOR_POLE = pole;
  const maxD = (function md(g: GNode): number {
    let x = g.depth; for (const c of g.children) x = Math.max(x, md(c)); return x;
  })(root) - trunkTop.depth;
  const rMin = dist(pole, trunkTop.pos);
  const rMax = (m.bottomY - m.topY) * 0.92 - rMin;
  SECTOR_RMIN = rMin * 0.9; SECTOR_RMAX = rMin + rMax * 1.02;
  const radiusAt = (d: number): number =>
    rMin + rMax * (0.30 + 0.70 * (maxD <= 1 ? 1 : d / maxD));

  const meanX = (g: GNode): number => {
    let sx = 0, n2 = 0; const st = [g];
    while (st.length) {
      const x = st.pop()!;
      if (x.isLeaf) { const t = targets[x.targetIdx]; if (t) { sx += t.x; n2++; } }
      else for (const c of x.children) st.push(c);
    }
    return n2 ? sx / n2 : 0;
  };

  const assign = (g: GNode, aLo: number, aHi: number, d: number): void => {
    wedges.set(g.fam.id, [aLo, aHi]);
    g.pos = polar(pole, radiusAt(d), (aLo + aHi) / 2);
    const kids = g.children;
    if (!kids.length) return;
    const km = kids.map((k) => ({ k, mx: meanX(k), w: Math.max(1, k.leaves) }));
    km.sort((p2, q) => p2.mx - q.mx);
    const tot = km.reduce((a, b) => a + b.w, 0) || 1;
    const gap = Math.min(2.2, (aHi - aLo) * 0.05);
    const span = (aHi - aLo) - gap * km.length;
    let cur = aLo + gap * 0.5;
    for (const e of km) {
      const w = Math.max(1.5, span * (e.w / tot));
      assign(e.k, cur, cur + w, d + 1);
      cur += w + gap;
    }
  };

  const kids0 = trunkTop.children;
  if (kids0.length) {
    const km = kids0.map((k) => ({ k, mx: meanX(k), w: Math.max(1, k.leaves) }));
    km.sort((p2, q) => p2.mx - q.mx);
    const tot = km.reduce((a, b) => a + b.w, 0) || 1;
    const A_LO = 14, A_HI = 166, gap = 2.0;
    const span = (A_HI - A_LO) - gap * km.length;
    let cur = A_LO + gap * 0.5;
    for (const e of km) {
      const w = Math.max(2, span * (e.w / tot));
      assign(e.k, cur, cur + w, 0);
      cur += w + gap;
    }
  }

  const setDir = (g: GNode): void => {
    if (g.parent) {
      const dx = g.pos.x - g.parent.pos.x, dy = g.pos.y - g.parent.pos.y;
      const dl = Math.hypot(dx, dy) || 1;
      g.dir = { x: dx / dl, y: dy / dl };
    }
    for (const c of g.children) setDir(c);
  };
  setDir(root);
}

/* ---- da Vinci tapered cubic branch, parent->child, upward-biased handles --- */
function makeBranch(g: GNode, rootLeaves: number, trunkBaseW: number): BranchSeg {
  const parent = g.parent!;
  const p0 = parent.pos, p1 = g.pos;
  // Build the curve in POLAR space about the sector pole: both control points
  // are kept inside the angular span [a0,a1] and radial span [r0,r1] of this
  // edge. Since a0,a1 both lie in this subtree's sector and a sector is convex,
  // the whole curve stays inside the sector -> branches of different subtrees
  // can never cross. (This replaces the old cartesian handles whose upward bias
  // bulged the curve out of its sector.)
  const r0 = dist(SECTOR_POLE, p0), r1 = dist(SECTOR_POLE, p1);
  const a0 = angleOf(SECTOR_POLE, p0), a1raw = angleOf(SECTOR_POLE, p1);
  let a1 = a1raw;
  while (a1 - a0 > 180) a1 -= 360;
  while (a0 - a1 > 180) a1 += 360;
  const c0 = polar(SECTOR_POLE, r0 + (r1 - r0) / 3, a0 + (a1 - a0) / 3);
  const c1 = polar(SECTOR_POLE, r1 - (r1 - r0) / 3, a1 - (a1 - a0) / 3);
  const wOf = (n: number): number => Math.max(2.4, trunkBaseW * Math.sqrt(n / rootLeaves));
  const w0 = wOf(parent.leaves), w1 = wOf(g.leaves);
  const tipSharp = g.isLeaf ? 0.42 : 0.92;
  const wBase = Math.max(w0, w1 + 0.4), wTip = Math.max(2.2, w1);
  return {
    id: g.fam.id, depth: g.depth, pts: [p0, c0, c1, p1],
    w0: wBase, w1: wTip, tipSharp,
    d: taperedCubicPath(p0, c0, c1, p1, wBase, wTip, 30, 1.0, tipSharp),
  };
}

/* ---- tall portrait trunk silhouette ---- */
function tallTrunkPath(m: MihrabSpec, profile: TrunkProfile): string {
  const wb = profile.baseHalfWidth, flare = profile.flare, wt = profile.topHalfWidth;
  const y0 = m.bottomY;
  const yTop = m.bottomY - m.height * TRUNK_FRAC;
  const H = y0 - yTop;
  return [
    `M ${f(-wb - flare)} ${f(y0)}`,
    `C ${f(-wb * 0.9)} ${f(y0 - H * 0.1)}, ${f(-wb * 0.78)} ${f(y0 - H * 0.28)}, ${f(-wb * 0.8)} ${f(y0 - H * 0.5)}`,
    `C ${f(-wb * 0.82)} ${f(y0 - H * 0.72)}, ${f(-wt * 1.1)} ${f(y0 - H * 0.9)}, ${f(-wt)} ${f(yTop)}`,
    `Q 0 ${f(yTop - 12)} ${f(wt)} ${f(yTop)}`,
    `C ${f(wt * 1.1)} ${f(y0 - H * 0.9)}, ${f(wb * 0.82)} ${f(y0 - H * 0.72)}, ${f(wb * 0.8)} ${f(y0 - H * 0.5)}`,
    `C ${f(wb * 0.78)} ${f(y0 - H * 0.28)}, ${f(wb * 0.9)} ${f(y0 - H * 0.1)}, ${f(wb + flare)} ${f(y0)}`,
    `Q 0 ${f(y0 + 9)} ${f(-wb - flare)} ${f(y0)}`,
    "Z",
  ].join(" ");
}

/* ---- leaf glyph collision box centre (blade grows outward from joint) ---- */
function glyphCenter(n: LeafNodeLayout): Pt {
  const out = LEAF_LEN * n.scale * 0.5;
  return { x: n.pos.x + Math.cos(n.angle * DEG) * out, y: n.pos.y - Math.sin(n.angle * DEG) * out };
}

/* ---- leaf/label de-clump: SAT separation clamped inside the arch ---- */
function declumpLeaves(nodes: LeafNodeLayout[], m: MihrabSpec, iterations = 200): void {
  const leaves = nodes.filter((n) => n.isLeaf);
  const clampInside = (n: LeafNodeLayout): void => {
    let gc = glyphCenter(n), guard = 0;
    while (!mihrabContains(m, gc, -2) && guard++ < 12) {
      n.pos = { x: n.pos.x * 0.95, y: lerp(n.pos.y, m.topY + m.height * 0.42, 0.05) };
      gc = glyphCenter(n);
    }
    n.stem = n.pos;
  };
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < leaves.length; i++)
      for (let j = i + 1; j < leaves.length; j++) {
        const a = leaves[i], b = leaves[j];
        const ca = glyphCenter(a), cb = glyphCenter(b);
        if (Math.abs(ca.x - cb.x) > 130 || Math.abs(ca.y - cb.y) > 130) continue;
        if (!orientedRectsOverlap(ca, LEAF_LEN * a.scale, LEAF_BREADTH * a.scale, -a.angle, cb, LEAF_LEN * b.scale, LEAF_BREADTH * b.scale, -b.angle, 3)) continue;
        moved = true;
        let dx = cb.x - ca.x, dy = cb.y - ca.y;
        const d0 = Math.hypot(dx, dy) || 1; dx /= d0; dy /= d0;
        // bias outward-from-centre + slightly up so foliage spreads & lifts
        const outward = ca.x <= cb.x ? 1 : -1;
        dx = dx * 0.7 + outward * 0.3; dy = dy * 0.85 - 0.15;
        const nl = Math.hypot(dx, dy) || 1; dx /= nl; dy /= nl;
        const push = clamp((LEAF_LEN * (a.scale + b.scale) / 2 + 8 - d0) * 0.4, 2, 11);
        a.pos = { x: a.pos.x - dx * push, y: a.pos.y - dy * push };
        b.pos = { x: b.pos.x + dx * push, y: b.pos.y + dy * push };
        clampInside(a); clampInside(b); clampToSector(a); clampToSector(b); clampToSector(a); clampToSector(b);
      }
    if (!moved) break;
  }
  for (let pass = 0; pass < 45; pass++) {
    let any = false;
    for (let i = 0; i < leaves.length; i++)
      for (let j = i + 1; j < leaves.length; j++) {
        const a = leaves[i], b = leaves[j];
        if (orientedRectsOverlap(glyphCenter(a), LEAF_LEN * a.scale, LEAF_BREADTH * a.scale, -a.angle, glyphCenter(b), LEAF_LEN * b.scale, LEAF_BREADTH * b.scale, -b.angle, 1)) {
          a.scale = Math.max(0.28, a.scale * 0.9); b.scale = Math.max(0.28, b.scale * 0.9); any = true;
        }
      }
    if (!any) break;
  }
}

/* ---- internal-label de-clump: separates labels WITHOUT moving the wood ----
 * Each internal node's label starts at its wood position, then is nudged into a
 * free slot so no two labels (or a label and a leaf) overlap. Only `labelPos`
 * changes; branch geometry is untouched, so the wood stays clean. A short
 * connector isn't drawn — the label sits near its node, just de-piled. */
function declumpLabels(nodes: LeafNodeLayout[], m: MihrabSpec, iterations = 400): void {
  const internals = nodes.filter((n) => !n.isLeaf);
  const leaves = nodes.filter((n) => n.isLeaf);
  // label box (upright) sized from name length
  const labBox = (n: LeafNodeLayout): { c: Pt; w: number; h: number } => {
    const len = Math.max(2, n.node.name.length);
    const fs = clamp(52 / (len * 0.56), 6.5, 12) * clamp(n.scale * 1.15, 0.7, 1.15);
    return { c: n.labelPos ?? n.pos, w: len * fs * 0.62 + 8, h: fs + 6 };
  };
  const leafBox = (n: LeafNodeLayout) => ({ c: glyphCenter(n), w: LEAF_LEN * n.scale, h: LEAF_BREADTH * n.scale, ang: -n.angle });
  // initialise labelPos at wood pos
  for (const n of internals) n.labelPos = { x: n.pos.x, y: n.pos.y };
  const home = new Map(internals.map((n) => [n.node.id, { x: n.pos.x, y: n.pos.y }]));

  for (let it = 0; it < iterations; it++) {
    let moved = false;
    // label ↔ label separation
    for (let i = 0; i < internals.length; i++)
      for (let j = i + 1; j < internals.length; j++) {
        const a = internals[i], b = internals[j];
        const ba = labBox(a), bb = labBox(b);
        if (Math.abs(ba.c.x - bb.c.x) > 120 || Math.abs(ba.c.y - bb.c.y) > 60) continue;
        if (!orientedRectsOverlap(ba.c, ba.w, ba.h, 0, bb.c, bb.w, bb.h, 0, 2)) continue;
        moved = true;
        let dx = bb.c.x - ba.c.x, dy = bb.c.y - ba.c.y;
        const d0 = Math.hypot(dx, dy) || 1; dx /= d0; dy /= d0;
        const push = clamp(((ba.w + bb.w) / 4 + 4 - d0) * 0.5, 1.5, 9);
        a.labelPos = { x: ba.c.x - dx * push, y: ba.c.y - dy * push };
        b.labelPos = { x: bb.c.x + dx * push, y: bb.c.y + dy * push };
      }
    // label ↔ leaf separation (labels yield to leaves, which are anchored art)
    for (const a of internals) {
      const ba = labBox(a);
      for (const lf of leaves) {
        const bl = leafBox(lf);
        if (Math.abs(ba.c.x - bl.c.x) > 120 || Math.abs(ba.c.y - bl.c.y) > 90) continue;
        if (!orientedRectsOverlap(ba.c, ba.w, ba.h, 0, bl.c, bl.w, bl.h, bl.ang, 2)) continue;
        moved = true;
        let dx = ba.c.x - bl.c.x, dy = ba.c.y - bl.c.y;
        const d0 = Math.hypot(dx, dy) || 1; dx /= d0; dy /= d0;
        const push = clamp((bl.w / 3 + 6 - d0) * 0.5, 1.5, 8);
        a.labelPos = { x: ba.c.x + dx * push, y: ba.c.y + dy * push };
      }
    }
    // spring back toward home so labels don't drift too far from their node
    for (const n of internals) {
      const h = home.get(n.node.id)!;
      const lp = n.labelPos!;
      n.labelPos = { x: lerp(lp.x, h.x, 0.015), y: lerp(lp.y, h.y, 0.015) };
      // keep inside the arch
      let guard = 0;
      while (!mihrabContains(m, n.labelPos, -2) && guard++ < 8) {
        n.labelPos = { x: n.labelPos.x * 0.95, y: lerp(n.labelPos.y, m.topY + m.height * 0.45, 0.05) };
      }
    }
    if (!moved) break;
  }
  // Final guarantee: shrink any labels that still collide until they don't.
  // Combined with the de-clump above this drives label overlaps to zero.
  const scaleOf = new Map<string, number>(internals.map((n) => [n.node.id, 1]));
  const boxWith = (n: LeafNodeLayout, sc: number): { c: Pt; w: number; h: number } => {
    const len = Math.max(2, n.node.name.length);
    const fs = clamp(52 / (len * 0.56), 6.5, 12) * clamp(n.scale * 1.15, 0.7, 1.15) * sc;
    return { c: n.labelPos ?? n.pos, w: len * fs * 0.62 + 6, h: fs + 4 };
  };
  for (let pass = 0; pass < 80; pass++) {
    let any = false;
    for (let i = 0; i < internals.length; i++)
      for (let j = i + 1; j < internals.length; j++) {
        const a = internals[i], b = internals[j];
        const sa = scaleOf.get(a.node.id)!, sb = scaleOf.get(b.node.id)!;
        const ba = boxWith(a, sa), bb = boxWith(b, sb);
        if (Math.abs(ba.c.x - bb.c.x) < (ba.w + bb.w) / 2 && Math.abs(ba.c.y - bb.c.y) < (ba.h + bb.h) / 2) {
          // shrink both
          scaleOf.set(a.node.id, Math.max(0.4, sa * 0.9));
          scaleOf.set(b.node.id, Math.max(0.4, sb * 0.9));
          // AND nudge apart (handles near-coincident labels that shrinking alone
          // can't separate). Push vertically if x is coincident, else along dx.
          let dx = bb.c.x - ba.c.x, dy = bb.c.y - ba.c.y;
          const d0 = Math.hypot(dx, dy);
          if (d0 < 1) { dx = 0; dy = 1; } else { dx /= d0; dy /= d0; }
          const push = 3;
          a.labelPos = { x: ba.c.x - dx * push, y: ba.c.y - dy * push };
          b.labelPos = { x: bb.c.x + dx * push, y: bb.c.y + dy * push };
          any = true;
        }
      }
    if (!any) break;
  }
  // fold the shrink factor into each node's scale so InternalLabel renders it
  for (const n of internals) n.scale *= scaleOf.get(n.node.id)!;
}

/* ---- final leaf settle: separate blades using their CURRENT folded angles,
 *      without recomputing angle (so anti-droop orientation is preserved and the
 *      final glyph boxes are overlap-free). The leaf base covers the twig tip so
 *      a tiny wood/blade angle mismatch is invisible. */
function settleLeavesKeepingAngle(nodes: LeafNodeLayout[], m: MihrabSpec, iterations = 260): void {
  const leaves = nodes.filter((n) => n.isLeaf);
  const clampInside = (n: LeafNodeLayout): void => {
    let gc = glyphCenter(n), guard = 0;
    while (!mihrabContains(m, gc, -2) && guard++ < 12) {
      n.pos = { x: n.pos.x * 0.95, y: lerp(n.pos.y, m.topY + m.height * 0.42, 0.05) };
      gc = glyphCenter(n);
    }
    n.stem = n.pos;
  };
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < leaves.length; i++)
      for (let j = i + 1; j < leaves.length; j++) {
        const a = leaves[i], b = leaves[j];
        const ca = glyphCenter(a), cb = glyphCenter(b);
        if (Math.abs(ca.x - cb.x) > 130 || Math.abs(ca.y - cb.y) > 130) continue;
        if (!orientedRectsOverlap(ca, LEAF_LEN * a.scale, LEAF_BREADTH * a.scale, -a.angle, cb, LEAF_LEN * b.scale, LEAF_BREADTH * b.scale, -b.angle, 2)) continue;
        moved = true;
        let dx = cb.x - ca.x, dy = cb.y - ca.y;
        const d0 = Math.hypot(dx, dy) || 1; dx /= d0; dy /= d0;
        const outward = ca.x <= cb.x ? 1 : -1;
        dx = dx * 0.7 + outward * 0.3; dy = dy * 0.9 - 0.1;
        const nl = Math.hypot(dx, dy) || 1; dx /= nl; dy /= nl;
        const push = clamp((LEAF_LEN * (a.scale + b.scale) / 2 + 6 - d0) * 0.45, 2, 12);
        a.pos = { x: a.pos.x - dx * push, y: a.pos.y - dy * push };
        b.pos = { x: b.pos.x + dx * push, y: b.pos.y + dy * push };
        clampInside(a); clampInside(b); clampToSector(a); clampToSector(b); clampToSector(a); clampToSector(b);
      }
    if (!moved) break;
  }
  for (let pass = 0; pass < 40; pass++) {
    let any = false;
    for (let i = 0; i < leaves.length; i++)
      for (let j = i + 1; j < leaves.length; j++) {
        const a = leaves[i], b = leaves[j];
        if (orientedRectsOverlap(glyphCenter(a), LEAF_LEN * a.scale, LEAF_BREADTH * a.scale, -a.angle, glyphCenter(b), LEAF_LEN * b.scale, LEAF_BREADTH * b.scale, -b.angle, 1)) {
          a.scale = Math.max(0.26, a.scale * 0.9); b.scale = Math.max(0.26, b.scale * 0.9); any = true;
        }
      }
    if (!any) break;
  }
}

/* ---- branch collision-relaxation: separate close non-adjacent branch pairs ----
 * Samples interior points along each pair; where two non-adjacent branches come
 * close, bows their interior control points apart. Endpoints (weld/topology) are
 * fixed, only curvature bends. Reduces visible crossings in the dense interior. */
function relaxBranches(branches: BranchSeg[], nodesById: Map<string, LeafNodeLayout>, passes = 14): void {
  const at = (b: BranchSeg, t: number): Pt => {
    const [p0, c0, c1, p1] = b.pts;
    const u = 1 - t;
    return {
      x: u*u*u*p0.x + 3*u*u*t*c0.x + 3*u*t*t*c1.x + t*t*t*p1.x,
      y: u*u*u*p0.y + 3*u*u*t*c0.y + 3*u*t*t*c1.y + t*t*t*p1.y,
    };
  };
  // adjacency: skip parent-child pairs (they share an endpoint by design)
  const adjacent = (A: BranchSeg, B: BranchSeg): boolean => {
    const na = nodesById.get(A.id), nb = nodesById.get(B.id);
    return !!(na && nb && (na.parentId === B.id || nb.parentId === A.id));
  };
  const ts = [0.35, 0.5, 0.65, 0.8]; // interior sample params (skip the shared base)
  const thresh = 15;
  for (let pass = 0; pass < passes; pass++) {
    let moved = false;
    for (let i = 0; i < branches.length; i++)
      for (let j = i + 1; j < branches.length; j++) {
        const A = branches[i], B = branches[j];
        if (adjacent(A, B)) continue;
        // find the closest pair of interior samples
        let bd = Infinity, ba: Pt | null = null, bb: Pt | null = null;
        for (const ta of ts) {
          const pa = at(A, ta);
          for (const tb of ts) {
            const pb = at(B, tb);
            const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
            if (d < bd) { bd = d; ba = pa; bb = pb; }
          }
        }
        if (bd >= thresh || !ba || !bb) continue;
        moved = true;
        let dx = bb.x - ba.x, dy = bb.y - ba.y;
        const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        const push = (thresh - bd) * 0.35;
        // bow each branch's interior controls away from the other
        A.pts[1] = { x: A.pts[1].x - dx * push, y: A.pts[1].y - dy * push };
        A.pts[2] = { x: A.pts[2].x - dx * push, y: A.pts[2].y - dy * push };
        B.pts[1] = { x: B.pts[1].x + dx * push, y: B.pts[1].y + dy * push };
        B.pts[2] = { x: B.pts[2].x + dx * push, y: B.pts[2].y + dy * push };
      }
    if (!moved) break;
  }
  // rebuild the `d` strings from the mutated control points
  for (const b of branches) {
    const [p0, c0, c1, p1] = b.pts;
    const w0 = b.w0 ?? 8, w1 = b.w1 ?? 3, ts2 = b.tipSharp ?? 0.9;
    b.d = taperedCubicPath(p0, c0, c1, p1, w0, w1, 30, 1.0, ts2);
  }
}

/* ------------------------------ main entry ------------------------------- */
export function computeLayout(
  data: FamilyNode,
  selection: TrunkSelection = "auto",
  overrides?: Partial<TrunkProfile>
): TreeLayout {
  const { spine: spineFams } = extractSpine(data);
  const weights = subtreeWeights(data);
  const nLeaves = weights.get(data.id) ?? 1;
  const profileBase = resolveTrunkProfile(selection, spineFams.length, overrides);

  // Portrait Mihrab envelope (~0.65:1). Height scales with leaf count.
  const maxHalfWidth = clamp(160 + Math.sqrt(nLeaves) * 24, 200, 860);
  const height = (maxHalfWidth * 2) / 0.65;
  const bottomY = -34;
  const m: MihrabSpec = {
    topY: bottomY - height, bottomY, height, maxHalfWidth,
    pole: { x: 0, y: bottomY - height * 0.5 },
  };
  const profile: TrunkProfile = { ...profileBase, height: overrides?.height ?? height };

  const rng = makeRng(`${data.id}:${nLeaves}:${spineFams.length}`);
  const { root, all, leaves, spine } = buildGTree(data, weights);
  const terminals = leaves.length;
  const targets = poissonTargets(m, Math.max(terminals, 12), rng);
  assignTargets(root, leaves, targets, m, root.children.length);
  const wedges = new Map<string, [number, number]>();
  positionNodes(root, spine, m, targets, wedges);

  const spineSet = new Set(spine.map((s) => s.fam.id));
  const rootLeaves = Math.max(1, nLeaves);
  const trunkBaseW = profile.baseHalfWidth * 2;

  // render nodes (skip spine — drawn as AncestorRings)
  const nodes: LeafNodeLayout[] = [];
  for (const g of all) {
    if (spineSet.has(g.fam.id)) continue;
    const angle = Math.atan2(-g.dir.y, g.dir.x) / DEG; // math degrees; blade points along growth
    nodes.push({
      node: g.fam, depth: g.depth, pos: g.pos, angle, scale: 1, stem: g.pos,
      isLeaf: g.isLeaf, weight: g.leaves, radius: dist(m.pole, g.pos),
      aLo: (wedges.get(g.fam.id) ?? [angle - 8, angle + 8])[0],
      aHi: (wedges.get(g.fam.id) ?? [angle - 8, angle + 8])[1],
      parentId: g.parent ? g.parent.fam.id : null,
    });
  }

  // Iterate de-clump ↔ angle-fold to convergence: fold angles from final wood
  // directions, then de-clump the (re-oriented) glyph boxes. Repeat so the LAST
  // operation leaves the final blade boxes overlap-free.
  const gById = new Map(all.map((g) => [g.fam.id, g]));
  const nodeById = new Map(nodes.map((n) => [n.node.id, n]));
  const syncAngles = (): void => {
    for (const n of nodes) {
      const g = gById.get(n.node.id); if (!g) continue;
      g.pos = n.pos;
      if (!g.parent) continue;
      const dx = n.pos.x - g.parent.pos.x, dy = n.pos.y - g.parent.pos.y;
      const dl = Math.hypot(dx, dy) || 1;
      g.dir = { x: dx / dl, y: dy / dl };
      let ang = Math.atan2(-g.dir.y, g.dir.x) / DEG; // math degrees (up = +90)
      if (n.isLeaf) {
        // Leaves must never droop: fold any blade pointing below the horizon up
        // into the outward-upward hemisphere, kept within an up-and-out cone.
        let a = ((ang % 360) + 360) % 360;
        if (a > 180) a = 360 - a; // fold lower hemisphere → upper mirror
        a = clamp(a, 14, 166);
        ang = a;
      }
      n.angle = ang;
      n.stem = n.pos;
    }
  };
  syncAngles();
  declumpLeaves(nodes, m);
  syncAngles();
  declumpLeaves(nodes, m);
  syncAngles();
  declumpLeaves(nodes, m);
  // one more fold WITHOUT a following declump would re-introduce overlap, so the
  // final fold is done, then a light position-only settle that preserves angles.
  syncAngles();
  settleLeavesKeepingAngle(nodes, m);
  // sync settled leaf POSITIONS back to their GNodes (keep the folded angle),
  // so branches weld to the final leaf joints.
  for (const n of nodes) {
    const g = gById.get(n.node.id);
    if (g) g.pos = n.pos;
  }

  // build branches from final positions (topology-following, shared trunks)
  const branches: BranchSeg[] = [];
  for (const g of all) {
    if (!g.parent) continue;
    branches.push(makeBranch(g, rootLeaves, trunkBaseW));
  }
  // separate any mid-branch overlaps (endpoints fixed, only curvature bends)
  // relaxBranches intentionally NOT run: the sector layout is already
  // crossing-free, and bowing control points would push curves out of sector.

  // de-clump internal-node labels (moves only labelPos, wood stays put)
  declumpLabels(nodes, m);

  // spine anchors (ancestor rings on the trunk)
  const spineAnchorsOut: SpineAnchor[] = spine.map((g, i) => ({
    node: g.fam, pos: g.pos,
    r: i === 0 ? Math.min(30, profile.baseHalfWidth * 0.62) : Math.min(20, profile.topHalfWidth * 0.85),
    isRoot: i === 0,
  }));

  const pad = 30;
  return {
    profile, mihrab: m,
    boundaryD: mihrabPath(m),
    trunkD: tallTrunkPath(m, profile),
    spine: spineAnchorsOut,
    nodes, branches,
    leafScale: 1, rows: 1,
    viewBox: { x: f(-maxHalfWidth - pad), y: f(m.topY - pad), w: f(2 * (maxHalfWidth + pad)), h: f(m.height + 2 * pad) },
  };
}

/* ---------------------------- Render components --------------------------- */

const TextureDefs: React.FC<{ uid: string }> = ({ uid }) => (
  <defs>
    <pattern id={`${uid}-oak`} width="26" height="34" patternUnits="userSpaceOnUse">
      <rect width="26" height="34" fill={THEMES.oak.barkBase} />
      <path d="M4 0 C 6 8 2 14 4 22 C 6 28 3 31 4 34" stroke={THEMES.oak.barkRidge} strokeWidth="2.2" fill="none" />
      <path d="M12 0 C 10 9 14 15 12 24 C 10 29 13 32 12 34" stroke={THEMES.oak.barkRidgeSoft} strokeWidth="1.6" fill="none" />
      <path d="M20 0 C 22 7 18 16 20 23 C 22 29 19 31 20 34" stroke={THEMES.oak.barkRidge} strokeWidth="2" fill="none" />
      <path d="M8 0 C 9 10 7 20 8 34" stroke={THEMES.oak.barkLight} strokeWidth="0.9" fill="none" opacity="0.8" />
      <path d="M24 0 C 25 12 23 22 24 34" stroke={THEMES.oak.barkLight} strokeWidth="0.8" fill="none" opacity="0.7" />
      <ellipse cx="17" cy="17" rx="2.6" ry="3.8" fill="none" stroke="#2E1D0C" strokeWidth="1.1" />
      <ellipse cx="17" cy="17" rx="1.1" ry="1.8" fill="#2E1D0C" />
    </pattern>
    <pattern id={`${uid}-athel`} width="30" height="24" patternUnits="userSpaceOnUse">
      <rect width="30" height="24" fill={THEMES.athel.barkBase} />
      <path d="M0 5 q 8 -4 15 0 t 15 0" stroke={THEMES.athel.barkRidge} strokeWidth="1.8" fill="none" />
      <path d="M0 13 q 7 4 15 0 t 15 0" stroke={THEMES.athel.barkRidgeSoft} strokeWidth="1.5" fill="none" />
      <path d="M0 20 q 8 -3 15 0 t 15 0" stroke={THEMES.athel.barkRidge} strokeWidth="1.6" fill="none" />
      <path d="M3 8 h6 M19 16 h7 M9 23 h6" stroke={THEMES.athel.barkLight} strokeWidth="1" opacity="0.75" />
    </pattern>
    <pattern id={`${uid}-smooth`} width="40" height="60" patternUnits="userSpaceOnUse">
      <rect width="40" height="60" fill={THEMES.smooth.barkBase} />
      <path d="M10 0 C 12 20 8 40 10 60" stroke={THEMES.smooth.barkRidge} strokeWidth="1" fill="none" opacity="0.6" />
      <path d="M26 0 C 24 18 28 42 26 60" stroke={THEMES.smooth.barkLight} strokeWidth="1" fill="none" opacity="0.55" />
      <path d="M36 0 C 37 25 35 45 36 60" stroke={THEMES.smooth.barkRidge} strokeWidth="0.8" fill="none" opacity="0.4" />
      <path d="M3 0 C 4 22 2 44 3 60" stroke={THEMES.smooth.barkLight} strokeWidth="0.7" fill="none" opacity="0.4" />
    </pattern>
    <linearGradient id={`${uid}-shade`} x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stopColor="#000" stopOpacity="0.28" />
      <stop offset="0.25" stopColor="#000" stopOpacity="0.04" />
      <stop offset="0.5" stopColor="#fff" stopOpacity="0.09" />
      <stop offset="0.75" stopColor="#000" stopOpacity="0.04" />
      <stop offset="1" stopColor="#000" stopOpacity="0.3" />
    </linearGradient>
  </defs>
);

/** Organic leaf blade whose PETIOLE base is a small width (not a knife point)
 *  at the origin — matching the incoming twig tip so wood and blade read as one
 *  continuous growth — widening to the belly then tapering to the leaf point at
 *  (LEAF_LEN, 0). Origin (0,0) is welded to the branch tip. */
const BLADE_D = (() => {
  const Ln = LEAF_LEN;
  const B = LEAF_BREADTH / 2; // 22
  const base = LEAF_BREADTH * 0.24; // half-width of the petiole where it meets wood
  return (
    `M ${-2} ${-base}` + // start slightly BEHIND origin, at petiole width
    ` C ${Ln * 0.14} ${-B * 0.86}, ${Ln * 0.36} ${-B}, ${Ln * 0.72} ${-B * 0.52}` +
    ` C ${Ln * 0.9} ${-B * 0.26}, ${Ln * 0.97} ${-B * 0.08}, ${Ln} 0` +
    ` C ${Ln * 0.97} ${B * 0.08}, ${Ln * 0.9} ${B * 0.26}, ${Ln * 0.72} ${B * 0.52}` +
    ` C ${Ln * 0.36} ${B}, ${Ln * 0.14} ${B * 0.86}, ${-2} ${base}` +
    ` Q ${-6} 0 ${-2} ${-base} Z` // rounded petiole heel that wraps the wood tip
  );
})();

/** Belly center of the blade along its axis (for text placement). */
const BLADE_MID = LEAF_LEN * 0.52;

interface GlyphInteraction {
  onClick?: (node: FamilyNode) => void;
  hoverClass: string;
}

const activate = (
  onClick: ((node: FamilyNode) => void) | undefined,
  node: FamilyNode
): { onClick?: () => void; onKeyDown?: (e: React.KeyboardEvent) => void; tabIndex?: number; role?: string } =>
  onClick
    ? {
        onClick: () => onClick(node),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick(node);
          }
        },
        tabIndex: 0,
        role: "button",
      }
    : {};

/** Internal-node name rendered as text embedded ON the wood (never a blade).
 *  Kept short, upright, with a soft dark stroke halo so it reads against bark. */
const InternalLabel: React.FC<{ n: LeafNodeLayout; typo: Required<TreeTypography> } & GlyphInteraction> = ({ n, typo, onClick, hoverClass }) => {
  const len = Math.max(2, n.node.name.length);
  const fs = clamp(52 / (len * 0.56), 6.5, 12) * clamp(n.scale * 1.15, 0.7, 1.15);
  const lp = n.labelPos ?? n.pos;
  // if the label was nudged away from its wood node, draw a faint tether so the
  // reader can still associate the name with its branch point.
  const dx = lp.x - n.pos.x, dy = lp.y - n.pos.y;
  const far = Math.hypot(dx, dy) > 14;
  return (
    <g className={onClick ? hoverClass : undefined} aria-label={n.node.name} {...activate(onClick, n.node)}>
      {far ? (
        <line
          x1={f(n.pos.x)} y1={f(n.pos.y)} x2={f(lp.x)} y2={f(lp.y)}
          stroke="#3A2614" strokeWidth="0.8" opacity="0.42"
        />
      ) : null}
      <g data-hover-target="" transform={`translate(${f(lp.x)} ${f(lp.y)})`}>
        <text
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={fs}
          fontWeight={typo.leafWeight}
          fill="#F3E7CE"
          stroke="#2A1A0C"
          strokeWidth={fs * 0.16}
          paintOrder="stroke"
          strokeLinejoin="round"
          style={{ direction: "rtl", unicodeBidi: "plaintext" as const }}
        >
          {n.node.name}
        </text>
      </g>
    </g>
  );
};


const NameLeaf: React.FC<{ n: LeafNodeLayout; typo: Required<TreeTypography> } & GlyphInteraction> = ({ n, typo, onClick, hoverClass }) => {
  const tint = LEAF_TINTS[n.depth % LEAF_TINTS.length];
  // Screen rotation so the blade axis points OUTWARD along the node bearing.
  // (SVG y is down, so screen angle = -mathAngle.)
  const rot = -n.angle;
  // When the outward direction points to the left half, the text would be
  // upside down — rotate just the text 180° about the blade belly to keep it
  // upright. The blade itself always grows outward from the welded base.
  const a = ((n.angle % 360) + 360) % 360;
  const textFlip = a > 90 && a < 270;
  const len = Math.max(2, n.node.name.length);
  const fs = clamp(58 / (len * 0.56), 7, 14.5);
  const tl = len * 0.56 * fs;
  const maxTL = LEAF_LEN * 0.74;
  return (
    <g
      transform={`translate(${f(n.pos.x)} ${f(n.pos.y)}) rotate(${f(rot)}) scale(${f(n.scale)})`}
      className={onClick ? hoverClass : undefined}
      aria-label={n.node.name}
      {...activate(onClick, n.node)}
    >
      <g data-hover-target="">
        <path
          d={BLADE_D}
          fill={tint.fill}
          stroke={tint.stroke}
          strokeWidth={n.isLeaf ? 1.4 : 2}
          strokeLinejoin="round"
        />
        {/* midrib from the welded base to the tip */}
        <path
          d={`M 3 0 Q ${BLADE_MID} -2 ${LEAF_LEN - 6} 0`}
          fill="none"
          stroke={tint.stroke}
          strokeWidth="0.8"
          opacity="0.5"
        />
        <text
          x={BLADE_MID}
          y={0}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={fs}
          fontWeight={typo.leafWeight}
          fill={tint.text}
          textLength={tl > maxTL ? maxTL : undefined}
          lengthAdjust={tl > maxTL ? "spacingAndGlyphs" : undefined}
          transform={textFlip ? `rotate(180 ${BLADE_MID} 0)` : undefined}
          style={{ direction: "rtl", unicodeBidi: "plaintext" as const }}
        >
          {n.node.name}
        </text>
      </g>
    </g>
  );
};

const AncestorRing: React.FC<{ anchor: SpineAnchor; typo: Required<TreeTypography> } & GlyphInteraction> = ({ anchor, typo, onClick, hoverClass }) => {
  const { pos, r, node, isRoot } = anchor;
  const fontSize = clamp(((r * 2 - 6) / Math.max(2, node.name.length)) * 1.7, 8.5, isRoot ? 15 : 12.5);
  return (
    <g
      transform={`translate(${f(pos.x)} ${f(pos.y)})`}
      className={onClick ? hoverClass : undefined}
      aria-label={node.name}
      {...activate(onClick, node)}
    >
      <g data-hover-target="">
        <circle r={r + 4} fill="none" stroke={RING_GOLD.outer} strokeWidth="1.2" strokeDasharray="2.5 3" opacity="0.9" />
        <circle r={r} fill={RING_GOLD.outer} stroke={RING_GOLD.stroke} strokeWidth="1.6" />
        <circle r={r * 0.74} fill={RING_GOLD.inner} stroke={RING_GOLD.stroke} strokeWidth="0.8" />
        <text
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={fontSize}
          fontWeight={isRoot ? typo.rootWeight : typo.ringWeight}
          fill={RING_GOLD.text}
          style={{ direction: "rtl", unicodeBidi: "plaintext" as const }}
        >
          {node.name}
        </text>
      </g>
    </g>
  );
};

/* -------------------------------- Component ------------------------------- */

export const FamilyTree: React.FC<ArabicFamilyTreeProps> = ({
  data,
  trunkSelection = "auto",
  trunkOverrides,
  onNodeClick,
  showBoundary = false,
  id = SVG_ELEMENT_ID,
  typography,
  className,
  style,
  label,
}) => {
  const layout = React.useMemo(
    () => computeLayout(data, trunkSelection, trunkOverrides),
    [data, trunkSelection, trunkOverrides]
  );
  const reactId = React.useId();
  const uid = React.useMemo(() => `ft${reactId.replace(/[^a-zA-Z0-9]/g, "")}`, [reactId]);
  const typo = React.useMemo(
    () => ({ ...DEFAULT_TYPOGRAPHY, ...typography }),
    [typography]
  );
  const theme = THEMES[layout.profile.theme];
  const barkFill = `url(#${uid}-${theme.key})`;
  const hoverClass = `${uid}-node`;
  const { viewBox } = layout;

  return (
    <svg
      id={id}
      xmlns="http://www.w3.org/2000/svg"
      xmlnsXlink="http://www.w3.org/1999/xlink"
      viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label ?? "Family tree"}
      className={className}
      style={{
        display: "block",
        width: "100%",
        height: "auto",
        fontFamily: typo.fontFamily,
        ...style,
      }}
    >
      {label ? <title>{label}</title> : null}
      {onNodeClick ? (
        <style>{`
          .${hoverClass} { cursor: pointer; }
          .${hoverClass} > [data-hover-target] {
            transition: transform 0.18s ease, filter 0.18s ease;
            transform-box: fill-box;
            transform-origin: center;
          }
          .${hoverClass}:hover > [data-hover-target],
          .${hoverClass}:focus-visible > [data-hover-target] {
            transform: scale(1.07);
            filter: brightness(1.08) saturate(1.06);
          }
          .${hoverClass}:focus { outline: none; }
        `}</style>
      ) : null}
      <TextureDefs uid={uid} />

      {/* ONE bark body: trunk + every limb/twig share a single fill and zero
          internal strokes — userSpaceOnUse keeps the texture phase-aligned
          across shapes, so the wood reads as one continuous organism. */}
      <g fill={barkFill} stroke="none">
        <path d={layout.trunkD} />
        {layout.branches
          .slice()
          .sort((a, b) => a.depth - b.depth)
          .map((b) => (
            <path key={b.id} d={b.d} />
          ))}
      </g>
      <path d={layout.trunkD} fill={`url(#${uid}-shade)`} />

      <g>
        {layout.spine.map((a) => (
          <AncestorRing key={a.node.id} anchor={a} typo={typo} onClick={onNodeClick} hoverClass={hoverClass} />
        ))}
      </g>

      {/* Internal nodes: embedded text on the wood — NEVER leaf blades. */}
      <g>
        {layout.nodes
          .filter((n) => !n.isLeaf)
          .map((n) => (
            <InternalLabel key={n.node.id} n={n} typo={typo} onClick={onNodeClick} hoverClass={hoverClass} />
          ))}
      </g>

      {/* Terminal nodes only: true leaf blades. */}
      <g>
        {layout.nodes
          .filter((n) => n.isLeaf)
          .map((n) => (
            <NameLeaf key={n.node.id} n={n} typo={typo} onClick={onNodeClick} hoverClass={hoverClass} />
          ))}
      </g>

      {showBoundary && (
        <path
          d={layout.boundaryD}
          fill="none"
          stroke="#8F6320"
          strokeWidth="1.6"
          strokeDasharray="7 6"
          opacity="0.55"
        />
      )}
    </svg>
  );
};

/** Extract the rendered tree as a clean, standalone SVG string (for high-res
 *  printing / PDF pipelines). Returns null outside the browser or when the
 *  element is missing. */
export function getFamilyTreeSvgString(id: string = SVG_ELEMENT_ID): string | null {
  if (typeof document === "undefined") return null;
  const el = document.getElementById(id);
  if (!el || el.tagName.toLowerCase() !== "svg") return null;
  const clone = el.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  return new XMLSerializer().serializeToString(clone);
}

export default FamilyTree;
