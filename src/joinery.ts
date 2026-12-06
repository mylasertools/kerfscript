// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

import { difference, type Poly, type Pt } from './geometry.js';

export type Edge = 'out' | 'in' | 'flat';

export function fingerCount(length: number, finger: number): number {
  let n = Math.round(length / finger);
  if (n % 2 === 0) n += length / finger > n ? 1 : -1;
  return Math.max(3, n);
}

const rect = (x0: number, y0: number, x1: number, y1: number): Poly => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

function edgeNotches(length: number, edge: Edge, t: number, finger: number): Poly[] {
  if (edge === 'flat') return [];
  const n = fingerCount(length, finger);
  const seg = length / n;
  const out: Poly[] = [];
  for (let k = 0; k < n; k++) {
    const notch = edge === 'out' ? k % 2 === 1 : k % 2 === 0;
    if (notch) out.push(rect(k * seg, -1, (k + 1) * seg, t));
  }
  return out;
}

export function fingerRect(w: number, h: number, edges: Edge[], t: number, finger: number): Poly[] {
  const place: ((p: Pt) => Pt)[] = [
    ([x, y]) => [x, y],
    ([x, y]) => [w - y, x],
    ([x, y]) => [w - x, h - y],
    ([x, y]) => [y, h - x],
  ];
  const lengths = [w, h, w, h];
  const notches: Poly[] = [];
  edges.forEach((e, i) => {
    for (const n of edgeNotches(lengths[i], e, t, finger)) notches.push(n.map(place[i]));
  });
  return difference([rect(0, 0, w, h)], notches);
}

export function fingerHoles(length: number, edge: Edge, t: number, finger: number): Poly[] {
  const n = fingerCount(length, finger);
  const seg = length / n;
  const out: Poly[] = [];
  for (let k = 0; k < n; k++) {
    const tab = edge === 'out' ? k % 2 === 0 : k % 2 === 1;
    if (tab) out.push(rect(k * seg, -t / 2, (k + 1) * seg, t / 2));
  }
  return out;
}

export function tslot(
  d: number,
  length: number,
  nutW: number,
  nutH: number,
  nutAt: number,
): Poly[] {
  const slot = rect(-d / 2, -1, d / 2, length);
  const nut = rect(-nutW / 2, nutAt, nutW / 2, nutAt + nutH);
  return [slot, nut];
}

export const HINGE_PATTERNS = ['straight', 'wave', 'chevron', 'lattice', 'loop'] as const;
export type HingePattern = (typeof HINGE_PATTERNS)[number];

// How far apart the lines of cuts are: patterns that cut openings leave
// strips `spacing` wide between openings as wide
export function hingePitch(spacing: number, pattern: HingePattern): number {
  return pattern === 'lattice' || pattern === 'loop' ? 2 * spacing : spacing;
}

// How long living_hinge() makes its cuts when not told: two to a line, or
// one where two would leave the strips between a bridge and the next
// shorter than a thickness and a half, too short to twist without cracking
export function hingeCut(h: number, bridge: number, t: number): number {
  const two = (h - 3 * bridge) / 2;
  if ((two - bridge) / 2 >= 1.5 * t) return two;
  const one = h - 2 * bridge;
  return one >= 2 * bridge ? one : Math.max(bridge * 2, two);
}

// How many waves a "wave" hinge's line makes over one cut and bridge
export function hingeWaves(spacing: number, bridge: number, cut: number): number {
  return Math.max(1, Math.round((cut + bridge) / (8 * spacing)));
}

// The cuts of a living hinge over [w, h], bending about a line along y.
// Lines of cuts run along y, each cut `cut` long with `bridge` uncut
// between them, every other line half a step along so the bridges of one
// sit beside the middles of the next's cuts. Those lines run out through
// the top and bottom edges. What is left is strips joined by the bridges,
// which twist to let the sheet bend.
//
// "straight" cuts lines; "wave" and "chevron" bend every line the same way,
// so the strips keep their width; "lattice" opens each cut into a diamond
// and "loop" into two rounded loops that meet in its middle.
export function livingHinge(
  w: number,
  h: number,
  spacing: number,
  bridge: number,
  cut: number,
  pattern: HingePattern = 'straight',
): Poly[] {
  const lines: Poly[] = [];
  const pitch = cut + bridge;
  const step = hingePitch(spacing, pattern);
  // How far a line strays to each side of its place
  const sway =
    pattern === 'wave'
      ? Math.min(spacing, pitch / Math.max(1, Math.round(pitch / (8 * spacing))) / 10)
      : pattern === 'chevron'
        ? Math.min(2 * spacing, pitch / 8)
        : pattern === 'straight'
          ? 0
          : spacing / 2;
  const cols = Math.floor((w - 2 * sway) / step);
  if (cols < 0) return lines;
  const x0 = (w - cols * step) / 2;
  // Where a line is at height y, for the patterns that bend their lines
  const waves = hingeWaves(spacing, bridge, cut);
  const mid = bridge + cut / 2;
  const shift = (y: number): number => {
    if (pattern === 'wave') return sway * Math.sin((2 * Math.PI * waves * (y - bridge)) / pitch);
    if (pattern === 'chevron') {
      // A point at the middle of each cut, the next line's pointing back
      const u = ((((y - mid) / pitch) % 1) + 1) % 1;
      return sway * (1 - 4 * Math.abs(u - 0.5));
    }
    return 0;
  };
  // The half width of an opening, `u` from -1 at one end of its cut to 1
  const open = (u: number): number =>
    pattern === 'lattice'
      ? (spacing / 2) * (1 - Math.abs(u))
      : spacing * Math.abs(u) * Math.sqrt(Math.max(0, 1 - u * u));
  for (let i = 0; i <= cols; i++) {
    const x = x0 + i * step;
    const even = i % 2 === 0;
    const offset = even ? bridge : bridge - pitch / 2;
    for (let y = offset; y < h; y += pitch) {
      // An even line keeps a bridge at each edge; an odd one runs out
      const a = Math.max(y, even ? bridge : 0);
      const b = Math.min(y + cut, h - (even ? bridge : 0));
      if (b - a < bridge / 2) continue;
      if (pattern === 'straight') {
        lines.push([
          [x, a],
          [x, b],
        ]);
      } else if (pattern === 'wave' || pattern === 'chevron') {
        const ys = [a];
        if (pattern === 'wave') {
          const n = Math.max(2, Math.ceil(((b - a) / pitch) * waves * 16));
          for (let k = 1; k < n; k++) ys.push(a + ((b - a) * k) / n);
        } else {
          // The corners: the points and the turns half way between them
          for (let k = Math.ceil((a - mid) / (pitch / 2)); mid + (k * pitch) / 2 < b; k++) {
            const c = mid + (k * pitch) / 2;
            if (c > a + 1e-9) ys.push(c);
          }
        }
        ys.push(b);
        lines.push(ys.map((v): Pt => [x + shift(v), v]));
      } else {
        // An opening over its whole cut, the ends at an edge of the sheet
        // left open: up one side and back down the other
        const y0 = even ? a : y;
        const y1 = even ? b : y + cut;
        const c = (y0 + y1) / 2;
        const half = (y1 - y0) / 2;
        const us: number[] = [];
        const n = pattern === 'lattice' ? 2 : 24;
        for (let k = 0; k <= n; k++) {
          // Closer together towards the round ends of a loop
          const u = pattern === 'lattice' ? -1 + (2 * k) / n : -Math.cos((Math.PI * k) / n);
          const v = c + half * u;
          if (v > a + 1e-9 && v < b - 1e-9) us.push(u);
        }
        const ua = (a - c) / half;
        const ub = (b - c) / half;
        const all = [ua, ...us, ub];
        const up = all.map((u): Pt => [x + open(u), c + half * u]);
        const down = all
          .slice()
          .reverse()
          .map((u): Pt => [x - open(u), c + half * u]);
        const whole = open(ua) < 1e-9 && open(ub) < 1e-9;
        // A closed opening ends where it starts; its two tips are one point each
        lines.push(whole ? [...up, ...down.slice(1, -1), up[0]] : [...up, ...down]);
      }
    }
  }
  return lines;
}
