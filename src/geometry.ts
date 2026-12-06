// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

import type { Move, Placement } from './assembly.js';
import {
  Clipper64,
  ClipType,
  EndType,
  FillRule,
  JoinType,
  PolyTree64,
  inflatePaths,
  union as clipUnion,
  type Path64,
  type Paths64,
} from 'clipper2-ts';

export type Pt = [number, number];
export type Poly = Pt[];
export type Matrix = [number, number, number, number, number, number];

export interface Layer {
  regions: Poly[];
  lines: Poly[];
}

export interface PartShape {
  name: string;
  qty: number;
  layers: Map<string, Layer>;
  thickness: number;
  kerf: number;
  material: string;
  // Its colour in 3D views, as "#rrggbb", when it is painted
  paint?: string;
  // Its print group: in the print layout, the parts with one print name
  // are one object
  print?: string;
  // The face its print object lies on: this part's back or front
  printOn?: 'back' | 'front' | 'auto';
  // Its print object stays whole, even where it needs supports
  printWhole?: boolean;
  // How many separate pieces it is meant to cut into, or "any": a part of
  // loose pieces, as a pair of eyes, without a warning
  pieces?: number | 'any';
  // Round reliefs this big in its inside corners, cut after its slots
  relief?: number;
  placements?: Placement[];
  // Glued layers per placement, stacked along the part's own z
  stack?: number;
  // Living hinge bends, along the part's x: [x0, x1, angle]
  bends?: Bend[];
  // The cuts of its living hinges, among the lines of its cut layers
  hinge?: Poly[];
  // Folds along any line, for card and paper
  folds?: Fold[];
  // Cut into pieces no bigger than this, joined by jigsaw knobs: true for
  // the sheet less its margins
  split?: true | [number, number];
  // A piece of a split part: the pieces it joins
  joins?: string[];
  // Hanging from the point `at` (in its own coordinates) on a cord `cord`
  // mm long, or a ring or pin when 0: it swings until its weight is below
  hang?: { at: Pt; cord: number };
  // The part this one is glued to, so it moves with that part's bends
  on?: string;
  // Parts whose tabs pass through this one: slots cut where they meet it
  slots?: string[];
  clearance?: number;
  // Each slot swept this far in the part's own coordinates, for a part
  // that goes in through it and then drops (a pegboard hook)
  slotExtra?: [number, number];
  // Hardware rods passing through it, by label or kind: holes cut where
  // they cross it, `fit` mm wider than the rod (less than 0 for a press fit)
  bores?: string[];
  fit?: number;
  // Parts it crosses in a halving joint: both are slotted halfway
  halving?: string[];
  // The assembly step that adds it, 0 for none
  step?: number;
  // How it moves when the model is opened, from hinge() and slide()
  moves?: Move[];
  // Glued flat on another part's face, placed on it
  glue?: { host: string; face: 'top' | 'bottom' };
  // Pressed into the part it is glued to, as an inlay: they overlap on
  // purpose
  pressFit?: boolean;
  // Meant to touch nothing in the assembly: a ball, a loose piece
  free?: boolean;
  // Cut mirrored, left to right
  mirrored?: boolean;
  // Which of the part() call's copies these are, 1 up, when mirror per
  // copy split them: the others are a part of their own
  copies?: number[];
  // Layer k of the stack `part`, when its layers cut different slots and
  // became a part each: still that part by name, and one of its layers
  layerOf?: { part: PartShape; k: number };
}

// A fold along the line from `from` to `to`: the part beyond it turns
// `angle` degrees about it, towards the top face when more than 0
export interface Fold {
  from: Pt;
  to: Pt;
  angle: number;
}

export interface Bend {
  x0: number;
  x1: number;
  angle: number;
  // On a copy cut mirrored: x0 and x1 are where the unmirrored part bends,
  // and the copy bends as its mirror image, the end at -x folding
  mirrored?: boolean;
}

export interface Shape {
  layers: Map<string, Layer>;
  parts: PartShape[];
}

const SCALE = 10_000;

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function emptyShape(): Shape {
  return { layers: new Map(), parts: [] };
}

export function regionShape(regions: Poly[], layer = 'cut'): Shape {
  return { layers: new Map([[layer, { regions, lines: [] }]]), parts: [] };
}

export function lineShape(lines: Poly[], layer = 'cut'): Shape {
  return { layers: new Map([[layer, { regions: [], lines }]]), parts: [] };
}

// A living hinge's cuts: on the cut layer, and again on HINGE, so that
// what is made of the part can tell them from its other cuts
export function hingeShape(lines: Poly[]): Shape {
  return {
    layers: new Map([
      ['cut', { regions: [], lines }],
      [HINGE, { regions: [], lines: lines.map((l) => l.map(([x, y]): Pt => [x, y])) }],
    ]),
    parts: [],
  };
}

// Which of `lines` lie wholly along the lines `on`: every corner and the
// middle of every stretch within `tol` of one of them. It finds a hinge's
// cuts again after they are clipped to the part and joined end to end.
export function linesOn(lines: Poly[], on: Poly[], tol = 1e-3): boolean[] {
  if (!on.length) return lines.map(() => false);
  const CELL = 4;
  const grid = new Map<string, number[]>();
  const segs: number[] = [];
  for (const l of on)
    for (let i = 0; i + 1 < l.length; i++) {
      const [ax, ay] = l[i];
      const [bx, by] = l[i + 1];
      const n = segs.length / 4;
      segs.push(ax, ay, bx, by);
      const x0 = Math.floor((Math.min(ax, bx) - tol) / CELL);
      const x1 = Math.floor((Math.max(ax, bx) + tol) / CELL);
      const y0 = Math.floor((Math.min(ay, by) - tol) / CELL);
      const y1 = Math.floor((Math.max(ay, by) + tol) / CELL);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const k = `${x},${y}`;
          const cell = grid.get(k);
          if (cell) cell.push(n);
          else grid.set(k, [n]);
        }
    }
  const near = (px: number, py: number) => {
    const cell = grid.get(`${Math.floor(px / CELL)},${Math.floor(py / CELL)}`);
    if (!cell) return false;
    for (const n of cell) {
      const ax = segs[4 * n];
      const ay = segs[4 * n + 1];
      const dx = segs[4 * n + 2] - ax;
      const dy = segs[4 * n + 3] - ay;
      const len = dx * dx + dy * dy;
      const u = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
      if (Math.hypot(px - ax - u * dx, py - ay - u * dy) <= tol) return true;
    }
    return false;
  };
  return lines.map((l) => {
    if (l.length < 2) return false;
    for (let i = 0; i < l.length; i++) {
      if (!near(l[i][0], l[i][1])) return false;
      if (i + 1 < l.length && !near((l[i][0] + l[i + 1][0]) / 2, (l[i][1] + l[i + 1][1]) / 2))
        return false;
    }
    return true;
  });
}

export function isEmpty(s: Shape): boolean {
  if (s.parts.length) return false;
  for (const l of s.layers.values()) if (l.regions.length || l.lines.length) return false;
  return true;
}

const to64 = (polys: Poly[]): Paths64 =>
  polys.map((p) => p.map(([x, y]) => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) })));

// A closed outline without repeated points and without points on a
// straight line through their neighbours, such as the tip of a spike drawn
// out and back. The region is the same, and Clipper can run out of memory
// on some outlines that have them.
function ring(p: Path64): Path64 {
  const straight = (a: Path64[number], b: Path64[number], c: Path64[number]) =>
    (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) === 0;
  const out: Path64 = [];
  for (const q of p) {
    while (out.length >= 2 && straight(out[out.length - 2], out[out.length - 1], q)) out.pop();
    const last = out[out.length - 1];
    if (!last || last.x !== q.x || last.y !== q.y) out.push(q);
  }
  // Where the outline closes, back at its start
  for (let changed = true; changed && out.length >= 3; ) {
    const n = out.length;
    changed = true;
    if (out[n - 1].x === out[0].x && out[n - 1].y === out[0].y) out.pop();
    else if (straight(out[n - 2], out[n - 1], out[0])) out.pop();
    else if (straight(out[n - 1], out[0], out[1])) out.shift();
    else changed = false;
  }
  return out;
}

const rings = (polys: Poly[]): Paths64 => to64(polys).map(ring);

const from64 = (paths: Paths64): Poly[] =>
  paths.filter((p) => p.length >= 2).map((p) => p.map((q): Pt => [q.x / SCALE, q.y / SCALE]));

// Results of the slow outline operations, kept between renders by what
// went in: rendered again with one setting changed, as a name batch does,
// a program gets every outline the change does not reach back at once.
// Clipper sees the points rounded to SCALE, so two inputs that round the
// same give the same result. Each caller gets its own copy, since a host
// may change the outlines a render hands it. Kept outlines are packed into
// flat number arrays, about an eighth of the memory of one array per point.
const REUSE_POINTS = 2_000_000;
const reused = new Map<string, { out: Float64Array[]; points: number }>();
let reusedPoints = 0;

function fingerprint(op: string, ...groups: Poly[][]): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  let n = 0;
  const mix = (v: number) => {
    a = Math.imul(a ^ v, 0x01000193);
    b = Math.imul(b ^ v, 0x5bd1e995);
    b ^= b >>> 15;
  };
  for (const g of groups) {
    mix(g.length);
    for (const p of g) {
      mix(p.length);
      for (const [x, y] of p) {
        mix(Math.round(x * SCALE) | 0);
        mix(Math.round(y * SCALE) | 0);
      }
      n += p.length;
    }
  }
  return `${op}:${n}:${a >>> 0}:${b >>> 0}`;
}

const packed = (polys: Poly[]): Float64Array[] =>
  polys.map((p) => {
    const flat = new Float64Array(p.length * 2);
    for (let i = 0; i < p.length; i++) {
      flat[2 * i] = p[i][0];
      flat[2 * i + 1] = p[i][1];
    }
    return flat;
  });

const unpacked = (flats: Float64Array[]): Poly[] =>
  flats.map((flat) => {
    const p: Pt[] = new Array(flat.length / 2);
    for (let i = 0; i < p.length; i++) p[i] = [flat[2 * i], flat[2 * i + 1]];
    return p;
  });

function reuse(key: string, make: () => Poly[]): Poly[] {
  const hit = reused.get(key);
  if (hit) {
    reused.delete(key);
    reused.set(key, hit);
    return unpacked(hit.out);
  }
  const out = make();
  const points = out.reduce((sum, p) => sum + p.length, 1);
  if (points <= REUSE_POINTS / 8) {
    reused.set(key, { out: packed(out), points });
    reusedPoints += points;
    for (const [k, v] of reused) {
      if (reusedPoints <= REUSE_POINTS) break;
      reused.delete(k);
      reusedPoints -= v.points;
    }
  }
  return out;
}

// Forgets every kept result, for a host that wants its memory back
export function forgetReusedShapes(): void {
  reused.clear();
  reusedPoints = 0;
}

export function union(regions: Poly[], fill: 'nonzero' | 'evenodd' = 'nonzero'): Poly[] {
  if (!regions.length) return [];
  const rule = fill === 'evenodd' ? FillRule.EvenOdd : FillRule.NonZero;
  return reuse(fingerprint(`u${rule}`, regions), () =>
    from64(clipUnion(rings(regions), rule)).filter((p) => p.length >= 3),
  );
}

function boolean(type: ClipType, a: Poly[], b: Poly[]): Poly[] {
  if (!a.length) return [];
  return reuse(fingerprint(`b${type}`, a, b), () => {
    const c = new Clipper64();
    c.addSubject(rings(a));
    if (b.length) c.addClip(rings(b));
    const out: Paths64 = [];
    c.execute(type, FillRule.NonZero, out);
    return from64(out).filter((p) => p.length >= 3);
  });
}

export const difference = (a: Poly[], b: Poly[]) =>
  b.length ? boolean(ClipType.Difference, a, b) : union(a);
export const intersection = (a: Poly[], b: Poly[]) => boolean(ClipType.Intersection, a, b);
export const xor = (a: Poly[], b: Poly[]) => boolean(ClipType.Xor, a, b);

// Lines cut where they cross the edges of a region, keeping the pieces in
// it, or out of it. Clipper's clipping of open paths can add lines that
// were never there, or run out of memory, on some closed polylines, so the
// lines are cut here: each piece is kept or not by whether its middle is in
// the region. A piece along an edge is in neither: the edge is cut anyway.
export function clipLines(lines: Poly[], region: Poly[], keep: 'inside' | 'outside'): Poly[] {
  if (!lines.length) return [];
  if (!region.length) return keep === 'outside' ? lines : [];
  const edges: [Pt, Pt][] = [];
  for (const r of region)
    for (let i = 0; i < r.length; i++) {
      const a = r[i],
        b = r[(i + 1) % r.length];
      if (a[0] !== b[0] || a[1] !== b[1]) edges.push([a, b]);
    }
  if (!edges.length) return keep === 'outside' ? lines : [];
  const box = bounds(region)!;
  const size =
    Math.max(box[2] - box[0], box[3] - box[1], 1e-6) / Math.max(1, Math.sqrt(edges.length));
  const cell = (v: number) => Math.floor(v / size);
  // Edges by grid cell, for crossings, and by row, for the winding number
  const cells = new Map<string, number[]>();
  const rows = new Map<number, number[]>();
  const add = <K>(m: Map<K, number[]>, k: K, i: number) => {
    const l = m.get(k);
    if (!l) m.set(k, [i]);
    else if (l[l.length - 1] !== i) l.push(i);
  };
  edges.forEach(([a, b], i) => {
    const n = Math.max(1, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) / size) * 2));
    for (let k = 0; k <= n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n,
        y = a[1] + ((b[1] - a[1]) * k) / n;
      for (const dx of [-1, 0, 1])
        for (const dy of [-1, 0, 1]) add(cells, `${cell(x) + dx},${cell(y) + dy}`, i);
    }
    for (let y = cell(Math.min(a[1], b[1])); y <= cell(Math.max(a[1], b[1])); y++) add(rows, y, i);
  });
  const near = (from: Pt, to: Pt): Set<number> => {
    const out = new Set<number>();
    // Only the part of the segment over the region's box, a cell wider all
    // round, can meet an edge: a line far longer than the region is
    // looked at only where it crosses it
    let t0 = 0,
      t1 = 1;
    for (const k of [0, 1]) {
      const d = to[k] - from[k],
        lo = box[k] - size,
        hi = box[k + 2] + size;
      if (d === 0) {
        if (from[k] < lo || from[k] > hi) return out;
        continue;
      }
      const ta = (lo - from[k]) / d,
        tb = (hi - from[k]) / d;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (!(t0 <= t1)) return out;
    const a: Pt = [from[0] + (to[0] - from[0]) * t0, from[1] + (to[1] - from[1]) * t0];
    const b: Pt = [from[0] + (to[0] - from[0]) * t1, from[1] + (to[1] - from[1]) * t1];
    const n = Math.max(1, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) / size) * 2));
    for (let k = 0; k <= n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n,
        y = a[1] + ((b[1] - a[1]) * k) / n;
      for (const i of cells.get(`${cell(x)},${cell(y)}`) ?? []) out.add(i);
    }
    return out;
  };
  // On an edge: within half of Clipper's resolution, where outlines meet
  const edge = 0.5 / SCALE;
  const within = (p: Pt): boolean | undefined => {
    for (const i of cells.get(`${cell(p[0])},${cell(p[1])}`) ?? []) {
      const [a, b] = edges[i];
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
      );
      if (Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) <= edge) return undefined;
    }
    let wn = 0;
    for (const i of rows.get(cell(p[1])) ?? []) {
      const [a, b] = edges[i];
      const side = (b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1]);
      if (a[1] <= p[1]) {
        if (b[1] > p[1] && side > 0) wn++;
      } else if (b[1] <= p[1] && side < 0) wn--;
    }
    return wn !== 0;
  };
  const r4 = (v: number) => Math.round(v * SCALE) / SCALE;
  const out: Poly[] = [];
  for (const line of lines) {
    let cur: Poly | null = null;
    const flush = () => {
      if (cur && cur.length >= 2) out.push(cur);
      cur = null;
    };
    for (let k = 1; k < line.length; k++) {
      const s = line[k - 1],
        e = line[k];
      const dx = e[0] - s[0],
        dy = e[1] - s[1];
      if (!dx && !dy) continue;
      // Where the segment meets the region's edges, as fractions along it
      const ts = [0, 1];
      for (const i of near(s, e)) {
        const [a, b] = edges[i];
        const ex = b[0] - a[0],
          ey = b[1] - a[1];
        const den = dx * ey - dy * ex;
        if (Math.abs(den) > 1e-15) {
          const t = ((a[0] - s[0]) * ey - (a[1] - s[1]) * ex) / den;
          const u = ((a[0] - s[0]) * dy - (a[1] - s[1]) * dx) / den;
          if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
        } else {
          // Along the same line: where the edge's ends fall on the segment
          const l2 = dx * dx + dy * dy;
          for (const q of [a, b]) {
            const t = ((q[0] - s[0]) * dx + (q[1] - s[1]) * dy) / l2;
            const off = Math.abs((q[0] - s[0]) * dy - (q[1] - s[1]) * dx) / Math.sqrt(l2);
            if (t > 0 && t < 1 && off <= edge) ts.push(t);
          }
        }
      }
      ts.sort((x, y) => x - y);
      // Pieces shorter than Clipper's resolution are dropped, by length,
      // so a short piece of a very long segment is kept
      const len = Math.hypot(dx, dy);
      for (let j = 1; j < ts.length; j++) {
        if ((ts[j] - ts[j - 1]) * len < 1e-9 || ts[j] - ts[j - 1] < 1e-300) continue;
        const p0: Pt = [r4(s[0] + dx * ts[j - 1]), r4(s[1] + dy * ts[j - 1])];
        const p1: Pt = [r4(s[0] + dx * ts[j]), r4(s[1] + dy * ts[j])];
        const tm = (ts[j - 1] + ts[j]) / 2;
        const inside = within([s[0] + dx * tm, s[1] + dy * tm]);
        if (inside !== undefined && inside === (keep === 'inside')) {
          const last: Pt | undefined = cur ? cur[cur.length - 1] : undefined;
          if (cur && last && last[0] === p0[0] && last[1] === p0[1]) {
            if (p1[0] !== last[0] || p1[1] !== last[1]) cur.push(p1);
          } else {
            flush();
            cur = [p0, p1];
          }
        } else flush();
      }
    }
    flush();
  }
  return out;
}

export function offset(
  regions: Poly[],
  delta: number,
  join: 'round' | 'miter' | 'square' = 'round',
  arcTolerance = 0.01,
  // How far a mitred corner may reach, in deltas, before it is cut square
  miterLimit = 2,
): Poly[] {
  if (!regions.length) return [];
  if (delta === 0) return union(regions);
  const jt =
    join === 'round' ? JoinType.Round : join === 'square' ? JoinType.Square : JoinType.Miter;
  return reuse(fingerprint(`o${jt}:${delta}:${arcTolerance}:${miterLimit}`, regions), () => {
    const out = inflatePaths(
      rings(union(regions)),
      delta * SCALE,
      jt,
      EndType.Polygon,
      miterLimit,
      arcTolerance * SCALE,
    );
    return from64(out).filter((p) => p.length >= 3);
  });
}

export function strokeLines(lines: Poly[], width: number): Poly[] {
  if (!lines.length || width <= 0) return [];
  return reuse(fingerprint(`s${width}`, lines), () =>
    from64(
      inflatePaths(
        to64(lines),
        (width / 2) * SCALE,
        JoinType.Round,
        EndType.Round,
        2,
        0.01 * SCALE,
      ),
    ),
  );
}

export function pieces(regions: Poly[]): Poly[][] {
  if (!regions.length) return [];
  const tree = new PolyTree64();
  const c = new Clipper64();
  c.addSubject(rings(regions));
  c.execute(ClipType.Union, FillRule.NonZero, tree);
  const out: Poly[][] = [];
  const walk = (node: PolyTree64 | any) => {
    for (let i = 0; i < node.count; i++) {
      const child = node.child(i);
      const group: Path64[] = [child.poly];
      for (let k = 0; k < child.count; k++) {
        const hole = child.child(k);
        group.push(hole.poly);
        walk(hole);
      }
      out.push(from64(group));
    }
  };
  walk(tree);
  return out;
}

// The order to cut closed paths in: those inside the most others first, so
// a hole is cut before the outline round it and a part nested in another
// part's hole before that hole frees the stock it sits on. Paths equally
// deep keep their order.
export function cutOrder(rings: Poly[]): number[] {
  const n = rings.length;
  if (n < 2) return rings.map((_, i) => i);
  const box = rings.map((r) => bounds([r]) ?? [0, 0, 0, 0]);
  const size = rings.map((r) => Math.abs(area(r)));
  const inside = (p: Pt, r: Poly) => {
    let w = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, ay] = r[j],
        [bx, by] = r[i];
      if (ay > p[1] !== by > p[1] && p[0] < ax + ((p[1] - ay) * (bx - ax)) / (by - ay)) w = !w;
    }
    return w;
  };
  // A grid over the sheet: each path is listed in the cells its box covers,
  // or with the big ones if it covers many, so a path is only tested against
  // those whose box may hold it
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of box) {
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[2]);
    y1 = Math.max(y1, b[3]);
  }
  const k = Math.max(1, Math.ceil(Math.sqrt(n)));
  const cw = Math.max(x1 - x0, 1e-9) / k,
    ch = Math.max(y1 - y0, 1e-9) / k;
  const cell = (v: number, o: number, c: number) =>
    Math.min(k - 1, Math.max(0, Math.floor((v - o) / c)));
  const grid = new Map<number, number[]>();
  const big: number[] = [];
  box.forEach((b, i) => {
    const [i0, i1] = [cell(b[0], x0, cw), cell(b[2], x0, cw)];
    const [j0, j1] = [cell(b[1], y0, ch), cell(b[3], y0, ch)];
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 16) return big.push(i);
    for (let a = i0; a <= i1; a++)
      for (let c = j0; c <= j1; c++) {
        const key = a * k + c;
        const list = grid.get(key);
        if (list) list.push(i);
        else grid.set(key, [i]);
      }
  });
  const depth = rings.map((r, i) => {
    const b = box[i];
    if (!r.length) return 0;
    const p = r[0];
    let d = 0;
    const near = grid.get(cell(p[0], x0, cw) * k + cell(p[1], y0, ch)) ?? [];
    for (const j of [...near, ...big]) {
      const c = box[j];
      if (j === i || !(size[j] > size[i])) continue;
      if (c[0] > b[0] || c[1] > b[1] || c[2] < b[2] || c[3] < b[3]) continue;
      if (inside(p, rings[j])) d++;
    }
    return d;
  });
  return rings.map((_, i) => i).sort((a, b) => depth[b] - depth[a] || a - b);
}

export function area(p: Poly): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]);
  return -a / 2;
}

/** Round reliefs for the inside corners of `material` (rings as union()
 * gives them, the material on the left of each): a circle of radius `r`
 * through each corner that turns by `turn` degrees or more (75: square
 * corners, not those of a hexagon or a pentagon), its centre on
 * the bisector into the material, so a square corner pushed into it seats
 * and a brittle sheet does not crack from the corner. Curves, made of many
 * small turns, get none. */
export function cornerReliefs(material: Poly[], r: number, turn = 75): Poly[] {
  if (!(r > 0)) return [];
  const out: Poly[] = [];
  const sides = 16;
  // A hair under the angle given, so a corner of exactly that angle gets
  // one whichever way the part is turned
  const least = turn - 1e-6;
  for (const ring of material) {
    const n = ring.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const p = ring[(i + n - 1) % n];
      const v = ring[i];
      const q = ring[(i + 1) % n];
      let ax = v[0] - p[0],
        ay = v[1] - p[1],
        bx = q[0] - v[0],
        by = q[1] - v[1];
      const la = Math.hypot(ax, ay),
        lb = Math.hypot(bx, by);
      if (la < 1e-9 || lb < 1e-9) continue;
      ax /= la;
      ay /= la;
      bx /= lb;
      by /= lb;
      // A right turn, the material on the left: an inside corner, turning
      // by that many degrees
      const cross = ax * by - ay * bx;
      const dot = ax * bx + ay * by;
      if (!(cross < 0) || (Math.atan2(-cross, dot) * 180) / Math.PI < least) continue;
      let ux = ax - bx,
        uy = ay - by;
      const lu = Math.hypot(ux, uy);
      ux /= lu;
      uy /= lu;
      const cx = v[0] + ux * r,
        cy = v[1] + uy * r;
      const c: Poly = [];
      for (let k = 0; k < sides; k++) {
        const t = (2 * Math.PI * k) / sides;
        // A little bigger than r, so its flats still reach the corner
        const R = r / Math.cos(Math.PI / sides);
        c.push([cx + R * Math.cos(t), cy + R * Math.sin(t)]);
      }
      out.push(c);
    }
  }
  return out;
}

/** The area of regions (holes counting against it) and their centroid. */
export function regionMoments(regions: Poly[]): { area: number; centroid: [number, number] } {
  let a = 0,
    cx = 0,
    cy = 0;
  for (const p of regions) {
    if (p.length < 3) continue;
    // About the ring's first point, so far-off rings keep their precision
    const [ox, oy] = p[0];
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const xj = p[j][0] - ox,
        yj = p[j][1] - oy,
        xi = p[i][0] - ox,
        yi = p[i][1] - oy;
      const k = xj * yi - xi * yj;
      a += k / 2;
      cx += ((xj + xi) * k) / 6 + (ox * k) / 2;
      cy += ((yj + yi) * k) / 6 + (oy * k) / 2;
    }
  }
  return Math.abs(a) < 1e-12
    ? { area: 0, centroid: [0, 0] }
    : { area: Math.abs(a), centroid: [cx / a, cy / a] };
}

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function apply(m: Matrix, [x, y]: Pt): Pt {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function transformLayers(layers: Map<string, Layer>, m: Matrix): Map<string, Layer> {
  const flip = m[0] * m[3] - m[1] * m[2] < 0;
  const out = new Map<string, Layer>();
  for (const [k, l] of layers) {
    out.set(k, {
      regions: l.regions.map((p) => {
        const q = p.map((pt) => apply(m, pt));
        return flip ? q.reverse() : q;
      }),
      lines: l.lines.map((p) => p.map((pt) => apply(m, pt))),
    });
  }
  return out;
}

export function transform(s: Shape, m: Matrix): Shape {
  return {
    layers: transformLayers(s.layers, m),
    parts: s.parts.map((p) => ({
      ...p,
      layers: transformLayers(p.layers, m),
      ...(p.bends && { bends: transformBends(p, m) }),
      ...(p.folds && {
        folds: p.folds.map((f) => ({ ...f, from: apply(m, f.from), to: apply(m, f.to) })),
      }),
      ...(p.hang && { hang: { ...p.hang, at: apply(m, p.hang.at) } }),
    })),
  };
}

// A bent part's bends moved with its drawing: they lie across its x, so a
// move, a scale or a mirror keeps them there; a turn or a shear does not
function transformBends(p: PartShape, m: Matrix): Bend[] {
  const bends = p.bends!;
  const [sx, , , sy, tx] = [m[0], m[1], m[2], m[3], m[4]];
  if (Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9 || !(sx !== 0 && sy !== 0))
    throw new Error(
      `part "${p.name}" bends along its x, so it can be moved, scaled or mirrored but not turned: turn it with part(rotate = ...) instead`,
    );
  return bends.map((b) => {
    // Where it bends along x, and whether it bends as a mirror image
    const [a0, a1] = b.mirrored ? [-b.x1, -b.x0] : [b.x0, b.x1];
    const [c0, c1] = [sx * a0 + tx, sx * a1 + tx].sort((u, v) => u - v);
    const mirrored = !!b.mirrored !== sx < 0;
    const { mirrored: _, ...rest } = b;
    return mirrored ? { ...rest, x0: -c1, x1: -c0, mirrored: true } : { ...rest, x0: c0, x1: c1 };
  });
}

export function merge(shapes: Shape[]): Shape {
  const out = emptyShape();
  for (const s of shapes) {
    for (const [k, l] of s.layers) {
      const t = out.layers.get(k) ?? { regions: [], lines: [] };
      for (const p of l.regions) t.regions.push(p);
      for (const p of l.lines) t.lines.push(p);
      out.layers.set(k, t);
    }
    for (const p of s.parts) out.parts.push(p);
  }
  return out;
}

// The layer of hide(): areas occlude() uses and drops
export const HIDDEN = '\u0000hidden';
// The layer living_hinge() repeats its cuts on: never drawn or cut
export const HINGE = '\u0000hinge';

// Everything on one layer, except hide()'s areas, which stay hidden
function allOn(layers: Map<string, Layer>, layer: string): Map<string, Layer> {
  const all: Layer = { regions: [], lines: [] };
  for (const [k, l] of layers) {
    if (k === HIDDEN || k === HINGE) continue;
    for (const p of l.regions) all.regions.push(p);
    for (const p of l.lines) all.lines.push(p);
  }
  const out = new Map([[layer, all]]);
  const hidden = layers.get(HIDDEN);
  if (hidden && layer !== HIDDEN) out.set(HIDDEN, hidden);
  // A hinge moved to another layer is scored or engraved, not cut
  const hinge = layers.get(HINGE);
  if (hinge && layer === 'cut') out.set(HINGE, hinge);
  return out;
}

// Moves everything onto one layer. A whole part can only become a guide:
// on any other layer it would lose its cut outline.
export function retag(s: Shape, layer: string): Shape {
  if (s.parts.length && layer !== 'guide')
    throw new Error(
      `a part cannot go on the ${layer} layer as a whole. Put ${layer}() inside part() instead.`,
    );
  return {
    layers: allOn(s.layers, layer),
    parts: s.parts.map((p) => ({ ...p, layers: allOn(p.layers, layer) })),
  };
}

export function bounds(polys: Poly[]): [number, number, number, number] | null {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of polys)
    for (const [x, y] of p) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export function layerBounds(
  layers: Map<string, Layer>,
  skip?: (name: string) => boolean,
): [number, number, number, number] | null {
  const all: Poly[] = [];
  for (const [k, l] of layers) {
    if (skip?.(k)) continue;
    for (const p of [...l.regions, ...l.lines]) all.push(p);
  }
  return bounds(all);
}

export function hull(points: Pt[]): Poly {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0)
      lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0)
      upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

export function fragments(r: number, fn: number, fa: number, fs: number): number {
  if (r < 1e-9) return 3;
  if (fn > 0) return Math.max(Math.floor(fn), 3);
  return Math.max(Math.ceil(Math.min(360 / fa, (r * 2 * Math.PI) / fs)), 5);
}

export function ellipsePoly(rx: number, ry: number, n: number): Poly {
  const out: Poly = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push([rx * Math.cos(a), ry * Math.sin(a)]);
  }
  return out;
}

export function roundedRect(w: number, h: number, r: number, segs: (r: number) => number): Poly {
  r = Math.min(r, w / 2, h / 2);
  if (r <= 0)
    return [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ];
  const n = Math.max(1, Math.ceil(segs(r) / 4));
  const out: Poly = [];
  const corners: [number, number, number][] = [
    [w - r, r, -90],
    [w - r, h - r, 0],
    [r, h - r, 90],
    [r, r, 180],
  ];
  for (const [cx, cy, a0] of corners)
    for (let i = 0; i <= n; i++) {
      const a = ((a0 + (90 * i) / n) * Math.PI) / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  return out;
}

// Every island of material joined to the nearest other piece by a strip w
// wide, until it is all one piece: a dot over an i, an accent, the middle of
// a stencil O. Each strip runs from an island's nearest point, a little
// into both sides
export function joinIslands(regions: Poly[], w: number): Poly[] {
  let cur = union(regions);
  for (let round = 0; round < 100; round++) {
    const groups = pieces(cur);
    if (groups.length <= 1) return cur;
    const size = (g: Poly[]) => g.reduce((t, r) => t + area(r), 0);
    groups.sort((a, b) => size(b) - size(a));
    const bridges: Poly[] = [];
    for (let i = 1; i < groups.length; i++) {
      let best = Infinity;
      let from: Pt = [0, 0],
        to: Pt = [0, 0];
      for (const [px, py] of groups[i][0])
        for (let j = 0; j < groups.length; j++) {
          if (j === i) continue;
          for (const ring of groups[j])
            for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
              const [ax, ay] = ring[l],
                [bx, by] = ring[k];
              const dx = bx - ax,
                dy = by - ay;
              const len2 = dx * dx + dy * dy;
              const f = len2
                ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
                : 0;
              const qx = ax + f * dx,
                qy = ay + f * dy;
              const d = Math.hypot(px - qx, py - qy);
              if (d < best) [best, from, to] = [d, [px, py], [qx, qy]];
            }
        }
      if (!Number.isFinite(best)) continue;
      // Along the gap, w wide, reaching w / 2 into both pieces
      let ux = to[0] - from[0],
        uy = to[1] - from[1];
      const n = Math.hypot(ux, uy);
      if (n < 1e-9) [ux, uy] = [0, 1];
      else [ux, uy] = [ux / n, uy / n];
      const [nx, ny] = [-uy * (w / 2), ux * (w / 2)];
      const a: Pt = [from[0] - ux * (w / 2), from[1] - uy * (w / 2)];
      const b: Pt = [to[0] + ux * (w / 2), to[1] + uy * (w / 2)];
      const strip: Poly = [
        [a[0] - nx, a[1] - ny],
        [b[0] - nx, b[1] - ny],
        [b[0] + nx, b[1] + ny],
        [a[0] + nx, a[1] + ny],
      ];
      bridges.push(area(strip) < 0 ? strip.reverse() : strip);
    }
    if (!bridges.length) return cur;
    cur = union([...cur, ...bridges]);
  }
  return cur;
}
