// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

import {
  area as polyArea,
  clipLines,
  difference,
  intersection,
  pieces,
  type Bend,
  type Fold,
  type Poly,
} from './geometry.js';

export type Vec3 = [number, number, number];

export interface Placement {
  at: Vec3;
  rotate: Vec3;
  // A full 4x4 matrix, row by row, when the placement is composed with
  // place(): it wins over at and rotate
  matrix?: number[];
}

// How a part moves when the model is opened in a 3D view: a turn about the
// line from `from` to `to` by `angle` degrees (right-handed about that
// direction), or a slide by a vector, both in assembled coordinates. A
// part's moves apply in order, the innermost hinge() or slide() first.
// `span` is when in the opening it moves, from 0 closed to 1 open: a
// hinge() or slide() round others waits for them. Without it, all along.
export type Move = ({ turn: { from: Vec3; to: Vec3; angle: number } } | { slide: Vec3 }) & {
  span?: [number, number];
};

export interface AssemblyPart {
  name: string;
  copy: number;
  thickness: number;
  // The sheet's material name, as $material gives it
  material?: string;
  // Painted this colour, "#rrggbb", which 3D views show over the material
  paint?: string;
  // Its print group: in the print layout, the parts with one print name
  // are one object, as the assembly places them
  print?: string;
  // Its print object lies on this part's back or front face
  printOn?: 'back' | 'front' | 'auto';
  // Its print object stays whole, even where it needs supports
  printWhole?: boolean;
  matrix: number[];
  outline: Poly[];
  placed: boolean;
  // Living hinge bends along the part's x, applied after matrix's
  // placement: see bendPoint()
  bends?: Bend[];
  // Folds along any line, applied after matrix's placement: see
  // foldPanels()
  folds?: Fold[];
  // The assembly step that adds it: 0 when the program has no steps
  step?: number;
  // Glued in a stack of this many layers
  stack?: number;
  // The index in the assembly of the part this one is glued on: the host
  // of glue =, or for a layer of a stack after the first, the first
  glued?: number;
  // Pressed into the part it is glued on, as an inlay: they may overlap
  pressFit?: boolean;
  // Meant to touch nothing: left out of the check for parts in mid air
  free?: boolean;
  // What is engraved and scored on it, in its own coordinates, for 3D views
  marks?: Mark[];
  // How it moves when the model is opened: see Move
  moves?: Move[];
}

export interface Mark {
  layer: string;
  mode: 'fill' | 'line';
  color: string;
  side: 'front' | 'back';
  regions: Poly[];
  lines: Poly[];
  // The cuts of a living hinge: left out of a part made to print, which
  // is made in its bent shape
  hinge?: boolean;
}

const RAD = Math.PI / 180;

export function multiply(a: number[], b: number[]): number[] {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++)
      for (let k = 0; k < 4; k++) out[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
  return out;
}

function rotation(axis: 0 | 1 | 2, degrees: number): number[] {
  const c = Math.cos(degrees * RAD);
  const s = Math.sin(degrees * RAD);
  if (axis === 0) return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
  if (axis === 1) return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

const clean = (n: number) => (Math.abs(n) < 1e-12 ? 0 : n);

export function placementMatrix(p: Placement): number[] {
  if (p.matrix) return p.matrix.map(clean);
  const [ax, ay, az] = p.rotate;
  const r = multiply(rotation(2, az), multiply(rotation(1, ay), rotation(0, ax)));
  r[3] = p.at[0];
  r[7] = p.at[1];
  r[11] = p.at[2];
  return r.map(clean);
}

function apply(m: number[], x: number, y: number, z: number): Vec3 {
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ];
}

function invertRigid(m: number[]): number[] {
  const [tx, ty, tz] = [m[3], m[7], m[11]];
  const r = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
  return [
    r[0],
    r[1],
    r[2],
    -(r[0] * tx + r[1] * ty + r[2] * tz),
    r[3],
    r[4],
    r[5],
    -(r[3] * tx + r[4] * ty + r[5] * tz),
    r[6],
    r[7],
    r[8],
    -(r[6] * tx + r[7] * ty + r[8] * tz),
    0,
    0,
    0,
    1,
  ];
}

type Vec2 = [number, number];

function bounds2(regions: Poly[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of regions)
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return [x0, y0, x1, y1];
}

export function worldBox(p: AssemblyPart): [Vec3, Vec3] {
  const [x0, y0, x1, y1] = bounds2(p.outline);
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [x0, x1])
    for (const y of [y0, y1])
      for (const z of [0, p.thickness]) {
        const w = apply(p.matrix, x, y, z);
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], w[k]);
          hi[k] = Math.max(hi[k], w[k]);
        }
      }
  return [lo, hi];
}

export function besideAssembly(
  placed: AssemblyPart[],
  loose: AssemblyPart[],
  gap = 10,
): AssemblyPart[] {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [a, b] of placed.map(worldBox))
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], a[k]);
      hi[k] = Math.max(hi[k], b[k]);
    }
  const sizes = loose.map((p) => bounds2(p.outline));
  const limit = sizes.reduce((w, [x0, , x1]) => Math.max(w, x1 - x0), hi[0] - lo[0]);
  let x = 0;
  let y = 0;
  let row = 0;
  return loose.map((p, i) => {
    const [x0, y0, x1, y1] = sizes[i];
    if (x > 0 && x + x1 - x0 > limit) {
      x = 0;
      y += row + gap;
      row = 0;
    }
    const matrix = [
      1,
      0,
      0,
      hi[0] + gap + x - x0,
      0,
      1,
      0,
      lo[1] + y - y0,
      0,
      0,
      1,
      lo[2],
      0,
      0,
      0,
      1,
    ];
    x += x1 - x0 + gap;
    row = Math.max(row, y1 - y0);
    return { ...p, matrix: matrix.map(clean) };
  });
}

const overlaps = (a: [Vec3, Vec3], b: [Vec3, Vec3], eps: number) =>
  [0, 1, 2].every((k) => a[0][k] < b[1][k] - eps && b[0][k] < a[1][k] - eps);

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const normal = (m: number[]): Vec3 => [m[2], m[6], m[10]];
const origin = (m: number[]): Vec3 => [m[3], m[7], m[11]];
const turn = (m: number[], v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[4] * v[0] + m[5] * v[1] + m[6] * v[2],
  m[8] * v[0] + m[9] * v[1] + m[10] * v[2],
];

function spans(regions: Poly[], from: Vec2, dir: Vec2): number[] {
  const len = dir[0] * dir[0] + dir[1] * dir[1];
  const hits: number[] = [];
  for (const ring of regions)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j];
      const b = ring[i];
      const da = dir[0] * (a[1] - from[1]) - dir[1] * (a[0] - from[0]);
      const db = dir[0] * (b[1] - from[1]) - dir[1] * (b[0] - from[0]);
      if (da > 0 === db > 0) continue;
      const f = da / (da - db);
      const x = a[0] + (b[0] - a[0]) * f - from[0];
      const y = a[1] + (b[1] - a[1]) * f - from[1];
      hits.push((x * dir[0] + y * dir[1]) / len);
    }
  return hits.sort((p, q) => p - q);
}

// The length two sets of spans along a line share, and the middle and
// length of the longest shared run, to say where they overlap
function shared(
  a: number[],
  b: number[],
  eps: number,
): { total: number; mid: number; run: number } {
  let total = 0,
    mid = 0,
    run = 0;
  let i = 0;
  let j = 0;
  while (i + 1 < a.length && j + 1 < b.length) {
    const from = Math.max(a[i], b[j]);
    const length = Math.min(a[i + 1], b[j + 1]) - from;
    if (length > eps) {
      total += length;
      if (length > run) {
        run = length;
        mid = from + length / 2;
      }
    }
    if (a[i + 1] < b[j + 1]) i += 2;
    else j += 2;
  }
  return { total, mid, run };
}

// Whether a point in the world lies in a part's material
function holds(part: AssemblyPart, p: Vec3): boolean {
  const [x, y, z] = apply(invertRigid(part.matrix), p[0], p[1], p[2]);
  if (z < 0 || z > part.thickness) return false;
  let inside = false;
  for (const ring of part.outline)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j],
        [bx, by] = ring[i];
      if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
    }
  return inside;
}

// Where two parts overlap: of the sampled shared runs' middles, the one
// nearest their centre, weighted by length, so a point inside the overlap
// and central to it even where the overlap is not convex
class Witness {
  private seen: [Vec3, number][] = [];
  // The centre itself when it lies in both parts, as it does where the
  // overlap is convex
  constructor(private parts: AssemblyPart[] = []) {}
  see(run: number, at: () => Vec3) {
    if (run > 0) this.seen.push([at(), run]);
  }
  get at(): Vec3 {
    let sum = 0;
    const c: Vec3 = [0, 0, 0];
    for (const [p, w] of this.seen) {
      for (let k = 0; k < 3; k++) c[k] += p[k] * w;
      sum += w;
    }
    for (let k = 0; k < 3; k++) c[k] /= sum;
    if (this.parts.length && this.parts.every((p) => holds(p, c))) return c;
    let best = this.seen[0][0],
      d = Infinity;
    for (const [p] of this.seen) {
      const e = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
      if (e < d) [best, d] = [p, e];
    }
    return best;
  }
}

function steps(lo: number, hi: number, eps: number, pitch: number): { at: number[]; size: number } {
  const from = lo + eps;
  const to = hi - eps;
  if (to <= from) return { at: [], size: 0 };
  const n = Math.max(4, Math.ceil((to - from) / pitch));
  return {
    at: Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 0.5)) / n),
    size: (to - from) / n,
  };
}

function localLine(inverse: number[], at: Vec3, dir: Vec3): [Vec2, Vec2] {
  const p = apply(inverse, at[0], at[1], at[2]);
  const d = turn(inverse, dir);
  return [
    [p[0], p[1]],
    [d[0], d[1]],
  ];
}

function crossing(
  A: AssemblyPart,
  B: AssemblyPart,
  invA: number[],
  invB: number[],
  eps: number,
  pitch: number,
  volume: number,
  full = false,
): Vec3 | undefined {
  const nA = normal(A.matrix);
  const nB = normal(B.matrix);
  const raw = cross(nA, nB);
  const size = Math.hypot(...raw);
  const line: Vec3 = [raw[0] / size, raw[1] / size, raw[2] / size];
  const side = cross(line, nA);
  const tilt = dot(nB, side);
  const oA = origin(A.matrix);
  const bLevel = dot(nB, origin(B.matrix));
  // Only through the depth of A that B reaches, so a shallow intrusion
  // is sampled as finely as a deep one
  let lo = Infinity,
    hi = -Infinity;
  for (const ring of B.outline)
    for (const [x, y] of ring)
      for (const w of [0, B.thickness]) {
        const p = apply(B.matrix, x, y, w);
        const d = dot(nA, [p[0] - oA[0], p[1] - oA[1], p[2] - oA[2]]);
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
  const depths = steps(Math.max(0, lo), Math.min(A.thickness, hi), eps, pitch);
  // And only across the part of B's slab that A's outline reaches
  let aLo = Infinity,
    aHi = -Infinity;
  for (const ring of A.outline)
    for (const [x, y] of ring) {
      const p = apply(A.matrix, x, y, 0);
      const d = dot(side, [p[0] - oA[0], p[1] - oA[1], p[2] - oA[2]]);
      if (d < aLo) aLo = d;
      if (d > aHi) aHi = d;
    }
  let total = 0;
  const w = new Witness([A, B]);
  for (const depth of depths.at) {
    const base = add(oA, nA, depth);
    const b0 = (bLevel - dot(nB, base)) / tilt;
    const b1 = (bLevel + B.thickness - dot(nB, base)) / tilt;
    const alongs = steps(
      Math.max(aLo, Math.min(b0, b1)),
      Math.min(aHi, Math.max(b0, b1)),
      eps,
      pitch,
    );
    for (const along of alongs.at) {
      const at = add(base, side, along);
      const [fromA, dirA] = localLine(invA, at, line);
      const [fromB, dirB] = localLine(invB, at, line);
      const s = shared(spans(A.outline, fromA, dirA), spans(B.outline, fromB, dirB), eps);
      total += s.total * depths.size * alongs.size;
      w.see(s.run, () => add(at, line, s.mid));
      if (total > volume && !full) return w.at;
    }
  }
  return total > volume ? w.at : undefined;
}

function stacked(
  A: AssemblyPart,
  B: AssemblyPart,
  invA: number[],
  eps: number,
  pitch: number,
  volume: number,
  full = false,
): Vec3 | undefined {
  const rel = [0, 1, 2, 3].flatMap((r) =>
    [0, 1, 2, 3].map((c) => {
      let v = 0;
      for (let k = 0; k < 4; k++) v += invA[r * 4 + k] * B.matrix[k * 4 + c];
      return v;
    }),
  );
  const z0 = rel[11];
  const z1 = rel[11] + rel[10] * B.thickness;
  const depth = Math.min(A.thickness, Math.max(z0, z1)) - Math.max(0, Math.min(z0, z1));
  if (depth <= eps) return undefined;
  const zMid = Math.max(0, Math.min(z0, z1)) + depth / 2;
  const w = new Witness([A, B]);
  const moved: Poly[] = B.outline.map((ring) =>
    ring.map(
      ([x, y]) => [rel[0] * x + rel[1] * y + rel[3], rel[4] * x + rel[5] * y + rel[7]] as Vec2,
    ),
  );
  const [ax0, ay0, ax1, ay1] = bounds2(A.outline);
  const [bx0, by0, bx1, by1] = bounds2(moved);
  const rows = steps(Math.max(ay0, by0), Math.min(ay1, by1), eps, pitch);
  let across = 0;
  for (const y of rows.at) {
    const s = shared(spans(A.outline, [0, y], [1, 0]), spans(moved, [0, y], [1, 0]), eps);
    across += s.total * rows.size * depth;
    w.see(s.run, () => apply(A.matrix, s.mid, y, zMid));
    if (across > volume && !full) return w.at;
  }
  const columns = steps(Math.max(ax0, bx0), Math.min(ax1, bx1), eps, pitch);
  let down = 0;
  for (const x of columns.at) {
    const s = shared(spans(A.outline, [x, 0], [0, 1]), spans(moved, [x, 0], [0, 1]), eps);
    down += s.total * columns.size * depth;
    w.see(s.run, () => apply(A.matrix, x, s.mid, zMid));
    if (down > volume && !full) return w.at;
  }
  return across > volume || down > volume ? w.at : undefined;
}

export function collisions(
  parts: AssemblyPart[],
  maxPairs = Infinity,
  eps = 0.05,
  pitch = 0.25,
  volume = 0.1,
  // Only the pairs this says to check, when given
  only?: (a: AssemblyPart, b: AssemblyPart) => boolean,
): { found: [AssemblyPart, AssemblyPart, Vec3][]; complete: boolean } {
  const boxes = parts.map(worldBox);
  const inverses = parts.map((p) => invertRigid(p.matrix));
  const order = parts.map((_, i) => i).sort((i, j) => boxes[i][0][0] - boxes[j][0][0]);
  // Each pair with a point inside their overlap
  const found: [AssemblyPart, AssemblyPart, Vec3][] = [];
  let checked = 0;
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++) {
      const a = order[i];
      const b = order[j];
      if (boxes[b][0][0] >= boxes[a][1][0] - eps) break;
      if (!overlaps(boxes[a], boxes[b], eps)) continue;
      const [A, B] = a < b ? [parts[a], parts[b]] : [parts[b], parts[a]];
      if (only && !only(A, B)) continue;
      if (++checked > maxPairs) return { found, complete: false };
      const [invA, invB] = a < b ? [inverses[a], inverses[b]] : [inverses[b], inverses[a]];
      const parallel = Math.hypot(...cross(normal(A.matrix), normal(B.matrix))) < 1e-9;
      const hit = parallel
        ? stacked(A, B, invA, eps, pitch, volume)
        : crossing(A, B, invA, invB, eps, pitch, volume);
      if (hit) found.push([A, B, hit]);
    }
  return { found, complete: true };
}

// A point central to where two colliding parts overlap, from sampling the
// whole overlap (collisions() stops sampling as soon as it is sure)
export function overlapPoint(
  a: AssemblyPart,
  b: AssemblyPart,
  eps = 0.05,
  pitch = 0.25,
  volume = 0.1,
): Vec3 | undefined {
  const parallel = Math.hypot(...cross(normal(a.matrix), normal(b.matrix))) < 1e-9;
  const invA = invertRigid(a.matrix);
  return parallel
    ? stacked(a, b, invA, eps, pitch, volume, true)
    : crossing(a, b, invA, invertRigid(b.matrix), eps, pitch, volume, true);
}

export function translation(x: number, y: number, z: number): number[] {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
}

export const IDENTITY4 = translation(0, 0, 0);

export function invert(m: number[]): number[] {
  return invertRigid(m);
}

// One bend: the part beyond x1 turns `angle` degrees about an axis along
// y, its middle layer bending round a radius that makes the hinge's
// length. A positive angle folds the far end up, towards the top face.
function bendAt(b: Bend, t: number, a = b.angle, x = b.x1): number[] {
  const L = x - b.x0;
  if (!a || !(L > 0)) return translation(0, 0, 0);
  const R = (b.x1 - b.x0) / ((b.angle * Math.PI) / 180);
  const cz = t / 2 + R;
  return multiply(
    translation(b.x0, 0, cz),
    multiply(rotation(1, -a), translation(-b.x0 - L, 0, -cz)),
  );
}

export function sortedBends(bends: Bend[]): Bend[] {
  return [...bends].sort((a, b) => a.x0 - b.x0);
}

// A mirrored copy's bends are the unmirrored part's: it bends as the mirror
// image of that part, left to right
const isMirrored = (bends: Bend[]) => bends.length > 0 && bends.every((b) => b.mirrored);
const MIRROR_X = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const flipX = (m: number[]) => multiply(MIRROR_X, multiply(m, MIRROR_X));
/** Where each bend lies along the part's own x, as [from, to] */
export function bendSpans(bends: Bend[]): [number, number][] {
  return sortedBends(bends).map((b) => (b.mirrored ? [-b.x1, -b.x0] : [b.x0, b.x1]));
}

// The matrices for the flat runs between bends, in the part's own
// coordinates: the first is the identity, the run after bend k is the
// product of the first k bends
export function bendRuns(bends: Bend[], t: number): number[][] {
  const out = [translation(0, 0, 0)];
  for (const b of sortedBends(bends)) out.push(multiply(out[out.length - 1], bendAt(b, t)));
  return isMirrored(bends) ? out.map(flipX) : out;
}

// Where a point of a bent part goes, in the part's own coordinates
export function bendPoint(bends: Bend[], t: number, p: Vec3): Vec3 {
  if (isMirrored(bends)) {
    const q = bendPoint(
      bends.map(({ mirrored: _, ...b }) => b),
      t,
      [-p[0], p[1], p[2]],
    );
    return [-q[0], q[1], q[2]];
  }
  const list = sortedBends(bends);
  const runs = bendRuns(list, t);
  for (let k = list.length - 1; k >= 0; k--) {
    const b = list[k];
    if (p[0] >= b.x1) return apply(runs[k + 1], ...p);
    if (p[0] > b.x0) {
      const part = (p[0] - b.x0) / (b.x1 - b.x0);
      const m = multiply(runs[k], bendAt(b, t, b.angle * part, p[0]));
      return apply(m, ...p);
    }
  }
  return p;
}

// Which flat run a point along x is on
export function runOf(bends: Bend[], x: number): number {
  const at = isMirrored(bends) ? -x : x;
  return sortedBends(bends).filter((b) => (b.x0 + b.x1) / 2 < at).length;
}

// A bent part as rigid pieces, the hinges left out, to check for
// collisions
export function bentPieces(p: AssemblyPart): AssemblyPart[] {
  if (p.folds?.length)
    return foldPanels(p.outline, p.folds, p.thickness).map((f) => ({
      ...p,
      outline: f.outline,
      folds: undefined,
      matrix: multiply(p.matrix, f.matrix),
    }));
  if (!p.bends?.length) return [p];
  const list = sortedBends(p.bends);
  const runs = bendRuns(p.bends, p.thickness);
  const flip = isMirrored(p.bends);
  const BIG = 1e7;
  const out: AssemblyPart[] = [];
  for (let k = 0; k <= list.length; k++) {
    const a = k === 0 ? -BIG : list[k - 1].x1;
    const b = k === list.length ? BIG : list[k].x0;
    if (!(b > a)) continue;
    // A mirrored copy's runs lie at -x
    const [from, to] = flip ? [-b, -a] : [a, b];
    const band: Poly = [
      [from, -BIG],
      [to, -BIG],
      [to, BIG],
      [from, BIG],
    ];
    const outline = intersection(p.outline, [band]);
    if (outline.length)
      out.push({ ...p, outline, bends: undefined, matrix: multiply(p.matrix, runs[k]) });
  }
  return out;
}

// A turn of `deg` degrees about the axis through `at` along unit `u`
function turnAbout(at: Vec3, u: Vec3, deg: number): number[] {
  const a = (deg * Math.PI) / 180;
  const [c, s, k] = [Math.cos(a), Math.sin(a), 1 - Math.cos(a)];
  const [x, y, z] = u;
  const r = [
    c + x * x * k,
    x * y * k - z * s,
    x * z * k + y * s,
    y * x * k + z * s,
    c + y * y * k,
    y * z * k - x * s,
    z * x * k - y * s,
    z * y * k + x * s,
    c + z * z * k,
  ];
  return [
    r[0],
    r[1],
    r[2],
    at[0] - (r[0] * at[0] + r[1] * at[1] + r[2] * at[2]),
    r[3],
    r[4],
    r[5],
    at[1] - (r[3] * at[0] + r[4] * at[1] + r[5] * at[2]),
    r[6],
    r[7],
    r[8],
    at[2] - (r[6] * at[0] + r[7] * at[1] + r[8] * at[2]),
    0,
    0,
    0,
    1,
  ];
}

/**
 * Where a part is when the model is opened by `t`, 0 closed and 1 fully
 * open: the matrix to put before its placement. Its moves, from hinge() and
 * slide(), apply innermost first, each as far as it has gone by `t` in its
 * span: a move with span [0.5, 1] waits till half open, then goes all the way.
 */
export function moveMatrix(moves: Move[], t: number): number[] {
  let m = translation(0, 0, 0);
  for (const move of moves) {
    const [s0, s1] = move.span ?? [0, 1];
    const f = s1 > s0 ? Math.min(1, Math.max(0, (t - s0) / (s1 - s0))) : t >= s1 ? 1 : 0;
    if (f === 0) continue;
    if ('slide' in move) {
      const [x, y, z] = move.slide;
      m = multiply(translation(x * f, y * f, z * f), m);
    } else {
      const { from, to, angle } = move.turn;
      const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const l = Math.hypot(...d);
      if (l === 0) continue;
      m = multiply(turnAbout(from, [d[0] / l, d[1] / l, d[2] / l], angle * f), m);
    }
  }
  return m;
}

/**
 * How far a point of a part goes, at most, when the model opens: for
 * choosing how finely to follow it. `box` is where the part is closed.
 */
export function moveTravel(moves: Move[], box: [Vec3, Vec3]): number {
  const [lo, hi] = box;
  const corners: Vec3[] = [];
  for (const x of [lo[0], hi[0]])
    for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) corners.push([x, y, z]);
  let far = 0;
  for (const move of moves) {
    if ('slide' in move) far += Math.hypot(...move.slide);
    else {
      const { from, to, angle } = move.turn;
      const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const l = Math.hypot(...d) || 1;
      const u: Vec3 = [d[0] / l, d[1] / l, d[2] / l];
      // The corner furthest from the line, and how far it swings
      const r = Math.max(...corners.map((c) => Math.hypot(...cross(add(c, from, -1), u))));
      far += r * Math.abs(angle) * RAD;
    }
  }
  return far;
}

const insideAny = (rings: Poly[], [x, y]: Vec2) => {
  let inside = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (
        r[i][1] > y !== r[j][1] > y &&
        x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]
      )
        inside = !inside;
  return inside;
};

/** A folded part's panels, each its outline and the 4 x 4 matrix that
 * folds it, in the part's own coordinates. The folds cut the part into
 * panels; the panel at the origin (else the biggest) stays flat, and each
 * other one turns about the folds between it and that one, towards the
 * top face for an angle more than 0, hinged on the face it folds towards.
 * `unused` lists the folds that do not divide the part. */
export function foldPanels(
  outline: Poly[],
  folds: Fold[],
  thickness: number,
): { outline: Poly[]; matrix: number[] }[] & { unused?: number[] } {
  // Each fold's line, a little longer, cut out thin
  const cuts: Poly[] = folds.map((f) => {
    const [dx, dy] = [f.to[0] - f.from[0], f.to[1] - f.from[1]];
    const l = Math.hypot(dx, dy);
    const [ux, uy] = [dx / l, dy / l];
    const [nx, ny] = [-uy * 0.005, ux * 0.005];
    const [a, b]: Vec2[] = [
      [f.from[0] - ux * 0.02, f.from[1] - uy * 0.02],
      [f.to[0] + ux * 0.02, f.to[1] + uy * 0.02],
    ];
    return [
      [a[0] - nx, a[1] - ny],
      [b[0] - nx, b[1] - ny],
      [b[0] + nx, b[1] + ny],
      [a[0] + nx, a[1] + ny],
    ];
  });
  const panels = pieces(difference(outline, cuts));
  const out = [] as unknown as { outline: Poly[]; matrix: number[] }[] & { unused?: number[] };
  if (!panels.length) return out;
  const which = (pt: Vec2) => panels.findIndex((g) => insideAny(g, pt));
  // The panels each fold joins, [left, right] of its line, sampled along
  // it: a fold across a pop-up's slits joins a pair on each side of them
  const sides = folds.map((f) => {
    const [dx, dy] = [f.to[0] - f.from[0], f.to[1] - f.from[1]];
    const l = Math.hypot(dx, dy);
    const [nx, ny] = [(-dy / l) * 0.05, (dx / l) * 0.05];
    const found: [number, number][] = [];
    for (let i = 0; i < 25; i++) {
      const t = (i + 0.5) / 25;
      const m: Vec2 = [f.from[0] + dx * t, f.from[1] + dy * t];
      const left = which([m[0] + nx, m[1] + ny]);
      const right = which([m[0] - nx, m[1] - ny]);
      if (
        left >= 0 &&
        right >= 0 &&
        left !== right &&
        !found.some(([a, b]) => a === left && b === right)
      )
        found.push([left, right]);
    }
    return found;
  });
  const area = (g: Poly[]) => g.reduce((s, r) => s + Math.abs(polyArea(r)), 0);
  let root = which([0, 0]);
  if (root < 0) root = panels.map(area).reduce((best, a, i, all) => (a > all[best] ? i : best), 0);
  const matrices: (number[] | undefined)[] = panels.map(() => undefined);
  matrices[root] = translation(0, 0, 0);
  const queue = [root];
  while (queue.length) {
    const k = queue.shift()!;
    folds.forEach((f, i) =>
      sides[i].forEach((s) => {
        if (!s.includes(k)) return;
        const other = s[0] === k ? s[1] : s[0];
        if (matrices[other]) return;
        const [dx, dy] = [f.to[0] - f.from[0], f.to[1] - f.from[1]];
        const l = Math.hypot(dx, dy);
        // The far panel turns up for an angle more than 0, whichever side of
        // the line it is on, hinged on the top face (or the bottom, folding
        // down) so the faces that close up meet
        const sign = other === s[0] ? 1 : -1;
        const hinge = f.angle > 0 ? thickness : 0;
        const turn = turnAbout([f.from[0], f.from[1], hinge], [dx / l, dy / l, 0], sign * f.angle);
        matrices[other] = multiply(matrices[k]!, turn);
        queue.push(other);
      }),
    );
  }
  panels.forEach((g, i) => out.push({ outline: g, matrix: matrices[i] ?? translation(0, 0, 0) }));
  const unused = folds.flatMap((_, i) => (sides[i].length ? [] : [i]));
  if (unused.length) out.unused = unused;
  return out;
}

/** The marks on one panel of a folded part: fills clipped to it, lines
 * (and the outlines of line marks) cut where they leave it */
export function panelMarks(marks: Mark[], panel: Poly[]): Mark[] {
  return marks.flatMap((m) => {
    const lines = clipLines(
      m.mode === 'line' ? [...m.lines, ...m.regions.map((r) => [...r, r[0]])] : m.lines,
      panel,
      'inside',
    );
    const regions = m.mode === 'fill' ? intersection(m.regions, panel) : [];
    return regions.length || lines.length ? [{ ...m, regions, lines }] : [];
  });
}

/** The most bands a part's bends are cut into for a 3D view */
export const MAX_BENT_BANDS = 2000;

// Areas of a part cut up for a 3D view: each piece its outline and then
// its holes. Where the part bends, the pieces are bands `step` wide across
// the hinge, so bendPoint() can curve them smoothly.
export function meshPieces(regions: Poly[], bends?: Bend[], step = 2): Poly[][] {
  if (!bends?.length) return pieces(regions);
  const BIG = 1e7;
  // Bands only where there is material, and at most MAX_BENT_BANDS of them
  // however wide the bends: a bend's width comes from the program
  let lo = Infinity,
    hi = -Infinity;
  for (const r of regions)
    for (const [x] of r) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  const spans = bendSpans(bends)
    .map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)])
    .filter(([a, b]) => b > a);
  const total = spans.reduce((t, [a, b]) => t + (b - a), 0);
  const width = Math.max(step, total / MAX_BENT_BANDS);
  const cuts: number[] = [];
  for (const [a, b] of spans) {
    const n = Math.max(1, Math.ceil((b - a) / width));
    for (let i = 0; i <= n; i++) cuts.push(a + ((b - a) * i) / n);
  }
  // No cut at the very edge of the material: the band beyond it would be
  // a sliver, or nothing
  const inside = cuts.filter((x) => x > lo + 1e-3 && x < hi - 1e-3);
  const xs = [-BIG, ...inside.sort((a, b) => a - b), BIG];
  const out: Poly[][] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    if (!(xs[i + 1] > xs[i])) continue;
    const band: Poly = [
      [xs[i], -BIG],
      [xs[i + 1], -BIG],
      [xs[i + 1], BIG],
      [xs[i], BIG],
    ];
    for (const p of pieces(intersection(regions, [band]))) out.push(p);
  }
  return out;
}
