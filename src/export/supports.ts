// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

// Where a model laid out to 3D print hangs over air. Each object is cut
// into upright columns on a grid; down each column, the solid starts and
// stops where the ray through it crosses the parts' faces. Where solid
// starts above the bed with nothing under it, and no column beside it
// reaches low enough to hold it up at the steepest printable angle, it
// needs support.

import type { Body } from './mesh.js';

export interface Overhang {
  /** The object: its print group, or the first part in it */
  object: string;
  /** The parts whose faces hang over air, by name */
  parts: string[];
  /** How much hangs over air, seen from below, in mm² */
  area: number;
  /** The lowest of it above the bed, in mm */
  height: number;
}

export interface OverhangOptions {
  /** The steepest overhang that prints without support, in degrees from
   * upright: 45 by default */
  angle?: number;
  /** Less than this over air is left out, in mm²: 20 by default */
  minArea?: number;
}

// A gap this small under a face, as a slot's clearance, holds it up
const GAP = 0.3;
// A ledge this wide prints over air, as a ring of a vase a little wider
// than the one under it
const LEDGE = 1.5;
// Most columns an object is cut into
const MAX_COLUMNS = 250_000;

interface Run {
  bottom: number;
  top: number;
  // The body whose face the run starts on
  body: number;
}

/** The objects of a model laid out to 3D print (meshBodies() with layout
 * "print") that hang over air: solid above the bed with nothing of the
 * object under it, steeper than `angle` from upright. A bridge between two
 * walls counts too; short ones often print without support. Each object
 * with more than `minArea` mm² of it, the most first. */
export function overhangs(bodies: Body[], options: OverhangOptions = {}): Overhang[] {
  const slope = Math.tan(((options.angle ?? 45) * Math.PI) / 180);
  const minArea = options.minArea ?? 20;
  const objects = new Map<string | number, Body[]>();
  bodies.forEach((b, i) => {
    if (b.kind !== 'part') return;
    const key = b.instance ?? `b${i}`;
    objects.set(key, [...(objects.get(key) ?? []), b]);
  });
  const out: Overhang[] = [];
  for (const group of objects.values()) {
    const found = objectOverhang(group, slope);
    if (found && found.area >= minArea) out.push(found);
  }
  return out.sort((x, y) => y.area - x.area);
}

/** How much of one object's bodies hangs over air, in mm², on a grid of
 * at most `columns` columns: for weighing one way of laying it against
 * another */
export function hangingArea(group: Body[], columns = 40_000): number {
  // Its parts only, as overhangs() weighs them
  const parts = group.filter((b) => b.kind === 'part');
  return objectOverhang(parts, 1, columns)?.area ?? 0;
}

function objectOverhang(group: Body[], slope: number, columns = MAX_COLUMNS): Overhang | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of group)
    for (let i = 0; i < b.positions.length; i += 3) {
      x0 = Math.min(x0, b.positions[i]);
      x1 = Math.max(x1, b.positions[i]);
      y0 = Math.min(y0, b.positions[i + 1]);
      y1 = Math.max(y1, b.positions[i + 1]);
    }
  if (!(x1 > x0 && y1 > y0)) return null;
  // Columns 0.5 mm across, or wider for a big object
  const r = Math.max(0.5, Math.sqrt(((x1 - x0) * (y1 - y0)) / columns));
  const nx = Math.ceil((x1 - x0) / r) + 1;
  const ny = Math.ceil((y1 - y0) / r) + 1;
  // A column's centre, a little off the grid so it misses the edges of
  // faces drawn on round numbers
  const cx = (i: number) => x0 + (i + 0.5013) * r;
  const cy = (j: number) => y0 + (j + 0.4987) * r;
  // Where each column's ray crosses a face: its height, +1 going into a
  // solid (a face turned down), -1 coming out, and the body
  const hits: number[][] = Array.from({ length: nx * ny }, () => []);
  group.forEach((b, bi) => {
    const p = b.positions;
    const ix = b.indices;
    for (let t = 0; t < ix.length; t += 3) {
      const [a, c, d] = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
      const ax = p[a],
        ay = p[a + 1],
        az = p[a + 2];
      const bx = p[c] - ax,
        by = p[c + 1] - ay,
        bz = p[c + 2] - az;
      const dx = p[d] - ax,
        dy = p[d + 1] - ay,
        dz = p[d + 2] - az;
      // The normal's z: 0 for an upright face, which no column crosses
      const nz = bx * dy - by * dx;
      if (Math.abs(nz) < 1e-12) continue;
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + bx, ax + dx) - x0) / r - 0.6));
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, ax + bx, ax + dx) - x0) / r));
      const j0 = Math.max(0, Math.floor((Math.min(ay, ay + by, ay + dy) - y0) / r - 0.6));
      const j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, ay + by, ay + dy) - y0) / r));
      const dir = nz < 0 ? 1 : -1;
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const px = cx(i) - ax;
          const py = cy(j) - ay;
          // The column's point in the triangle's own terms
          const u = (px * dy - py * dx) / nz;
          const v = (bx * py - by * px) / nz;
          if (u < 0 || v < 0 || u + v > 1) continue;
          hits[i * ny + j].push(az + u * bz + v * dz, dir, bi);
        }
    }
  });
  // Each column's runs of solid, the parts' runs joined where they overlap
  // or nearly meet
  const runs: Run[][] = hits.map((h) => {
    if (!h.length) return [];
    const order = Array.from({ length: h.length / 3 }, (_, k) => k).sort(
      (m, n) => h[m * 3] - h[n * 3] || h[n * 3 + 1] - h[m * 3 + 1],
    );
    const col: Run[] = [];
    let depth = 0;
    for (const k of order) {
      const [z, dir, body] = [h[k * 3], h[k * 3 + 1], h[k * 3 + 2]];
      if (dir > 0) {
        if (depth === 0) {
          const last = col[col.length - 1];
          if (last && z - last.top <= GAP) depth = 1;
          else {
            col.push({ bottom: z, top: z, body });
            depth = 1;
          }
          continue;
        }
        depth++;
      } else if (depth > 0) {
        depth--;
        if (depth === 0) col[col.length - 1].top = z;
      }
    }
    return col;
  });
  const near = Math.max(1, Math.ceil(LEDGE / r));
  const parts = new Set<string>();
  let cells = 0;
  let lowest = Infinity;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (const run of runs[i * ny + j]) {
        const z = run.bottom;
        if (z <= GAP) continue;
        // Held up by a column near it, within a ledge's width, that reaches
        // lower and comes up to no further below than the steepest
        // printable slope drops over the distance
        let held = false;
        for (let di = -near; di <= near && !held; di++)
          for (let dj = -near; dj <= near && !held; dj++) {
            if (!di && !dj) continue;
            const ni = i + di;
            const nj = j + dj;
            if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
            const d = Math.hypot(di, dj) * r;
            if (d > Math.max(r * Math.SQRT2, LEDGE) + 1e-9) continue;
            const reach = d * slope + GAP;
            held = runs[ni * ny + nj].some((o) => o.bottom < z - 1e-6 && o.top >= z - reach);
          }
        if (held) continue;
        cells++;
        lowest = Math.min(lowest, z);
        parts.add(group[run.body].name);
      }
  if (!cells) return null;
  return {
    object: group[0].object ?? group[0].name,
    parts: [...parts],
    area: Math.round(cells * r * r),
    height: Math.round(lowest * 10) / 10,
  };
}
