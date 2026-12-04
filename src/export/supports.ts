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

// How much weighing has been done: the columns looked at, the faces tried
// against them and the columns looked to for a hold, all told
let weighed = 0;
/** The weighing done so far, in steps: the same for the same objects on any
 * machine, to stop a search that takes too long */
export const weighingDone = () => weighed;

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
 * another. `each`, when given, is filled with how much of each body does,
 * by its place among the object's parts */
export function hangingArea(group: Body[], columns = 40_000, each?: number[]): number {
  // Its parts only, as overhangs() weighs them
  const parts = group.filter((b) => b.kind === 'part');
  return objectOverhang(parts, 1, columns, each)?.area ?? 0;
}

function objectOverhang(
  group: Body[],
  slope: number,
  columns = MAX_COLUMNS,
  each?: number[],
): Overhang | null {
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
  const near = Math.max(1, Math.ceil(LEDGE / r));
  // Where each column's ray crosses a face: its height, +1 going into a
  // solid (a face turned down), -1 coming out, and the body
  const hitColumn: number[] = [];
  const hitZ: number[] = [];
  const hitDir: number[] = [];
  const hitBody: number[] = [];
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
      if (i1 >= i0 && j1 >= j0) weighed += (i1 - i0 + 1) * (j1 - j0 + 1);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const px = cx(i) - ax;
          const py = cy(j) - ay;
          // The column's point in the triangle's own terms
          const u = (px * dy - py * dx) / nz;
          const v = (bx * py - by * px) / nz;
          if (u < 0 || v < 0 || u + v > 1) continue;
          hitColumn.push(i * ny + j);
          hitZ.push(az + u * bz + v * dz);
          hitDir.push(dir);
          hitBody.push(bi);
        }
    }
  });
  // The hits column by column, in the order they were found: where each
  // column's begin, and which they are
  const count = nx * ny;
  weighed += count;
  const first = new Int32Array(count + 1);
  for (const c of hitColumn) first[c + 1]++;
  for (let c = 0; c < count; c++) first[c + 1] += first[c];
  const byColumn = new Int32Array(hitColumn.length);
  const filled = first.slice(0, count);
  for (let h = 0; h < hitColumn.length; h++) byColumn[filled[hitColumn[h]]++] = h;
  // Each column's runs of solid, the parts' runs joined where they overlap
  // or nearly meet: where each column's begin, and each run's bottom, top
  // and the body whose face it starts on
  const firstRun = new Int32Array(count + 1);
  const bottoms: number[] = [];
  const tops: number[] = [];
  const bodies: number[] = [];
  for (let c = 0; c < count; c++) {
    firstRun[c] = bottoms.length;
    if (first[c] === first[c + 1]) continue;
    const [from, to] = [first[c], first[c + 1]];
    // Lowest first, and where two meet the one going in first
    for (let m = from + 1; m < to; m++) {
      const h = byColumn[m];
      let k = m - 1;
      while (
        k >= from &&
        (hitZ[byColumn[k]] > hitZ[h] ||
          (hitZ[byColumn[k]] === hitZ[h] && hitDir[byColumn[k]] < hitDir[h]))
      ) {
        byColumn[k + 1] = byColumn[k];
        k--;
      }
      byColumn[k + 1] = h;
    }
    let depth = 0;
    for (let m = from; m < to; m++) {
      const h = byColumn[m];
      const z = hitZ[h];
      if (hitDir[h] > 0) {
        if (depth === 0) {
          const last = bottoms.length - 1;
          if (last >= firstRun[c] && z - tops[last] <= GAP) depth = 1;
          else {
            bottoms.push(z);
            tops.push(z);
            bodies.push(hitBody[h]);
            depth = 1;
          }
          continue;
        }
        depth++;
      } else if (depth > 0) {
        depth--;
        if (depth === 0) tops[tops.length - 1] = z;
      }
    }
  }
  firstRun[count] = bottoms.length;
  const widest = Math.max(r * Math.SQRT2, LEDGE) + 1e-9;
  const parts = new Set<string>();
  let cells = 0;
  let lowest = Infinity;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (let run = firstRun[i * ny + j]; run < firstRun[i * ny + j + 1]; run++) {
        const z = bottoms[run];
        if (z <= GAP) continue;
        // Held up by a column near it, within a ledge's width, that reaches
        // lower and comes up to no further below than the steepest
        // printable slope drops over the distance
        let held = false;
        weighed += (2 * near + 1) ** 2;
        for (let di = -near; di <= near && !held; di++)
          for (let dj = -near; dj <= near && !held; dj++) {
            if (!di && !dj) continue;
            const ni = i + di;
            const nj = j + dj;
            if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
            const d = Math.hypot(di, dj) * r;
            if (d > widest) continue;
            const reach = d * slope + GAP;
            const end = firstRun[ni * ny + nj + 1];
            for (let o = firstRun[ni * ny + nj]; o < end && !held; o++)
              held = bottoms[o] < z - 1e-6 && tops[o] >= z - reach;
          }
        if (held) continue;
        cells++;
        lowest = Math.min(lowest, z);
        parts.add(group[bodies[run]].name);
        if (each) each[bodies[run]] = (each[bodies[run]] ?? 0) + r * r;
      }
  if (!cells) return null;
  return {
    object: group[0].object ?? group[0].name,
    parts: [...parts],
    area: Math.round(cells * r * r),
    height: Math.round(lowest * 10) / 10,
  };
}
