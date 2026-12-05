// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

// A rendered model as solid bodies: each part extruded to its thickness and
// put where the assembly places it (or laid flat), each engraved or scored
// layer as a thin coloured body on its face, and the hardware as rods and
// balls. The file writers in this folder turn the bodies into GLB, 3MF and
// STL.

import {
  bendPoint,
  foldPanels,
  IDENTITY4,
  meshPieces,
  multiply,
  worldBox,
  type AssemblyPart,
  type Vec3,
} from '../assembly.js';
import type { HardwareItem } from '../evaluator.js';
import type { Light } from '../lights.js';
import {
  area,
  difference,
  intersection,
  offset,
  strokeLines,
  union,
  type Poly,
  type Pt,
} from '../geometry.js';
import { HARDWARE_COLORS, HARDWARE_KINDS } from '../hardware.js';
import { rodFrame } from '../bores.js';
import { triangulate } from './triangulate.js';
import { hangingArea, weighingDone } from './supports.js';

export interface Body {
  /** "Lid", "Lid engrave", "dowel" */
  name: string;
  kind: 'part' | 'mark' | 'hardware';
  /** The part a part or mark body belongs to, which copy, and which
   * placed part (the same number for a part and its marks) */
  part?: string;
  copy?: number;
  instance?: number;
  /** In the print layout, the print group (print = "body") it is part
   * of: the name of the object it prints in */
  object?: string;
  /** Where a part or mark body lies in the layout: a 4 x 4 matrix, row by
   * row as the assembly's, from the part's own coordinates (its outline in
   * x and y, z from 0 at its back to its thickness) to the body's. A part
   * bent on a living hinge has none: no one matrix places it */
  matrix?: number[];
  /** The material, as $material or a hardware kind, or the mark's layer */
  material: string;
  /** #rrggbb */
  color: string;
  metal?: boolean;
  clear?: boolean;
  /** Lets light through without being clear, as vellum or frosted acrylic */
  translucent?: boolean;
  /** Gives off light, as an LED or a flame */
  glow?: boolean;
  /** x, y, z of each vertex, in millimetres, z up */
  positions: number[];
  /** Three vertex indices per triangle, counter-clockwise seen from outside */
  indices: number[];
}

export interface MeshOptions {
  /** "assembled" puts each part where the program places it; "flat" lays
   * them side by side on the bed, front face up; "print" lays them out
   * as "flat" does, but each part with everything glued on it as one
   * object, its layers where the assembly has them */
  layout?: 'assembled' | 'flat' | 'print';
  /** How far engraving and scoring stand off the face, in mm; 0 leaves
   * them out */
  markHeight?: number;
  /** How wide a score line is drawn, in mm */
  lineWidth?: number;
  /** Hardware from hardware(), in the assembled layout */
  hardware?: boolean;
  /** Space between parts laid flat, in mm */
  gap?: number;
  /** How wide a cut inside a part (a living hinge's slits) is opened, in mm */
  slitWidth?: number;
  /** Whether a living hinge's cuts are opened. Without them a bent part is
   * solid, as it is printed: true, but false in the "print" layout */
  hinges?: boolean;
  /** In the "print" layout, whether a print group that would need support
   * is made as a few objects that each print without: true by default.
   * A number is how much may hang over air before it is, in mm²: 100
   * for true, which a short bridge or the end of a finger stays under */
  split?: boolean | number;
}

export interface MeshSource {
  assembly: AssemblyPart[];
  /** Every part flat, for the flat layout and for a model nothing places */
  flat?: AssemblyPart[];
  hardware?: HardwareItem[];
  /** Light sources, from tealights, LEDs, bulbs and light() */
  lights?: Light[];
  /** The layers, to tell cuts inside a part from marks on it */
  layers?: { name: string; mode: string }[];
}

// Sheet colours by material name, for the 3D views; anything else is a
// light wood
const MATERIALS: [RegExp, string][] = [
  [/frosted/i, '#e6eef0'],
  [/vellum|tracing|parchment|rice paper/i, '#f3efe2'],
  [/walnut|dark/i, '#7b5538'],
  [/cherry|mahogany|red/i, '#a0613f'],
  [/oak/i, '#c9a571'],
  [/mdf|hardboard/i, '#b4966c'],
  [/cork/i, '#c49a6c'],
  [/felt|leather/i, '#8a6a52'],
  [/card|paper/i, '#ece6d8'],
  [/black/i, '#2b2b2b'],
  [/white/i, '#f1f1ee'],
  [/green/i, '#4f8a4b'],
  [/blue/i, '#3f6fa8'],
  [/yellow/i, '#e3c13b'],
  [/orange/i, '#e07b2e'],
  [/purple|violet/i, '#7b4f9e'],
  [/pink/i, '#e58fae'],
  [/gr[ae]y|silver/i, '#9a9a9a'],
  [/gold/i, '#c9a227'],
  [/brown/i, '#7a5534'],
  [/clear|acrylic|perspex|glass/i, '#cfe6ee'],
];

/** The colour a 3D view gives a sheet material: a #rrggbb in its name,
 * else one for a wood, sheet or colour named in it, else a light wood */
export function materialColor(material: string): string {
  const hex = /#[0-9a-f]{6}(?![0-9a-f])/i.exec(material);
  if (hex) return hex[0].toLowerCase();
  return MATERIALS.find(([re]) => re.test(material))?.[1] ?? '#dcc39a';
}

const isClear = (material: string) =>
  /clear|acrylic|perspex|glass/i.test(material) && !isTranslucent(material);

/** Whether a sheet material lets light through without being clear:
 * vellum, tracing paper, parchment, rice paper, frosted acrylic, paper */
export const isTranslucent = (material: string) =>
  /vellum|tracing|parchment|rice paper|frosted|translucent|\bpaper\b/i.test(material);

// Overlap between a mark and the face it stands on, so the two never share
// a face
const OVERLAP = 0.01;

type Map3 = (p: Vec3) => Vec3;

const apply = (m: number[], [x, y, z]: Vec3): Vec3 => [
  m[0] * x + m[1] * y + m[2] * z + m[3],
  m[4] * x + m[5] * y + m[6] * z + m[7],
  m[8] * x + m[9] * y + m[10] * z + m[11],
];

const det3 = (m: number[]) =>
  m[0] * (m[5] * m[10] - m[6] * m[9]) -
  m[1] * (m[4] * m[10] - m[6] * m[8]) +
  m[2] * (m[4] * m[9] - m[5] * m[8]);

// A ring turned so it runs counter-clockwise (an outline) or clockwise (a
// hole)
const turned = (ring: Poly, ccw: boolean) => (area(ring) > 0 === ccw ? ring : [...ring].reverse());

// Walls by the places of their four corners, and what numbers the places
type Walls = Map<string, number[][]> & { place: (x: number, y: number, z: number) => number };

// Numbers points, giving two within a thousandth of a millimetre one number
function places(): (x: number, y: number, z: number) => number {
  const TOL = 1e-3;
  const cells = new Map<string, number[]>();
  const at: number[] = [];
  return (x, y, z) => {
    const [i, j, k] = [x, y, z].map((v) => Math.floor(v / TOL));
    for (let a = i - 1; a <= i + 1; a++)
      for (let c = j - 1; c <= j + 1; c++)
        for (let d = k - 1; d <= k + 1; d++)
          for (const n of cells.get(`${a},${c},${d}`) ?? [])
            if (Math.hypot(at[3 * n] - x, at[3 * n + 1] - y, at[3 * n + 2] - z) <= TOL) return n;
    const n = at.length / 3;
    at.push(x, y, z);
    cells.set(`${i},${j},${k}`, [...(cells.get(`${i},${j},${k}`) ?? []), n]);
    return n;
  };
}

// Adds a prism over a piece (its outline, then its holes) from z0 to z1 to
// the body, its points moved by `to`; `flip` when `to` mirrors
function prism(
  b: Body,
  piece: Poly[],
  z0: number,
  z1: number,
  to: Map3,
  flip: boolean,
  // A side that is no wall: the seam between two pieces of one solid
  seam?: (a: Pt, c: Pt) => boolean,
  // Given, the walls are kept here by where they stand, not added yet
  walls?: Walls,
) {
  const [outline, ...holes] = piece;
  if (!outline || outline.length < 3) return;
  const rings = [turned(outline, true), ...holes.map((h) => turned(h, false))];
  const flat = rings.flat();
  const tris = triangulate(rings[0], rings.slice(1));
  if (!tris.length) return;
  const n = flat.length;
  const base = b.positions.length / 3;
  for (const [x, y] of flat) b.positions.push(...to([x, y, z0]));
  for (const [x, y] of flat) b.positions.push(...to([x, y, z1]));
  const tri = (a: number, c: number, d: number) =>
    flip ? b.indices.push(a, d, c) : b.indices.push(a, c, d);
  for (const [i, j, k] of tris) {
    tri(base + n + i, base + n + j, base + n + k);
    tri(base + k, base + j, base + i);
  }
  let start = 0;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = base + start + i;
      const c = base + start + ((i + 1) % ring.length);
      if (seam?.(ring[i], ring[(i + 1) % ring.length])) continue;
      if (walls) {
        const k = [a, c, c + n, a + n]
          .map((v) =>
            walls.place(b.positions[3 * v], b.positions[3 * v + 1], b.positions[3 * v + 2]),
          )
          .sort((p, q) => p - q)
          .join(' ');
        walls.set(k, [...(walls.get(k) ?? []), [a, c, c + n, a + n]]);
        continue;
      }
      tri(a, c, c + n);
      tri(a, c + n, a + n);
    }
    start += ring.length;
  }
}

// Prisms over the pieces of one solid, as prism() makes them, joined into
// one closed surface. The bands a bent part is cut into meet along lines
// of constant x: where two of them meet there is no wall, and each has the
// other's corners along the line, so their faces join edge to edge.
function prisms(
  b: Body,
  parts: Poly[][],
  z0: number,
  z1: number,
  to: Map3,
  flip: boolean,
  // The pieces are bands of one bent area, to join; not areas apart
  joined: boolean,
) {
  if (parts.length < 2 || !joined) {
    for (const piece of parts) prism(b, piece, z0, z1, to, flip);
    return;
  }
  const key = (v: number) => Math.round(v * 1e6);
  const pieces = parts.map(([outline, ...holes]) =>
    outline ? [turned(outline, true), ...holes.map((h) => turned(h, false))] : [],
  );
  // The upright edges on each line of x: material is on the left of an
  // edge, so one going up bounds a piece on the line's left
  type Line = { up: [number, number][]; down: [number, number][] };
  const lines = new Map<number, Line>();
  for (const piece of pieces)
    for (const ring of piece)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const c = ring[(i + 1) % ring.length];
        if (key(a[0]) !== key(c[0]) || key(a[1]) === key(c[1])) continue;
        const line = lines.get(key(a[0])) ?? { up: [], down: [] };
        if (c[1] > a[1]) line.up.push([a[1], c[1]]);
        else line.down.push([c[1], a[1]]);
        lines.set(key(a[0]), line);
      }
  const breaks = new Map<number, number[]>();
  for (const [x, line] of lines)
    if (line.up.length && line.down.length)
      breaks.set(
        x,
        [...new Set([...line.up, ...line.down].flat().map(key))].sort((p, q) => p - q),
      );
  // Two walls in one place are the two ends of a strip bent round to meet
  // itself: no wall either
  const walls: Walls = Object.assign(new Map<string, number[][]>(), { place: places() });
  const close = () => {
    for (const at of walls.values()) {
      // The second of two takes the first's corners, so the faces round
      // them meet to the last digit
      if (at.length === 2)
        for (const v of at[1]) {
          const near = at[0].reduce((best, w) =>
            Math.hypot(...[0, 1, 2].map((d) => b.positions[3 * w + d] - b.positions[3 * v + d])) <
            Math.hypot(...[0, 1, 2].map((d) => b.positions[3 * best + d] - b.positions[3 * v + d]))
              ? w
              : best,
          );
          for (const d of [0, 1, 2]) b.positions[3 * v + d] = b.positions[3 * near + d];
        }
      if (at.length !== 1) continue;
      const [a, c, d, e] = at[0];
      if (flip) b.indices.push(a, d, c, a, e, d);
      else b.indices.push(a, c, d, a, d, e);
    }
  };
  if (!breaks.size) {
    for (const piece of parts) prism(b, piece, z0, z1, to, flip, undefined, walls);
    close();
    return;
  }
  const within = (list: [number, number][], y: number) => list.some(([p, q]) => y > p && y < q);
  const seam = (a: Pt, c: Pt) => {
    if (key(a[0]) !== key(c[0]) || !breaks.has(key(a[0]))) return false;
    const line = lines.get(key(a[0]))!;
    const y = (a[1] + c[1]) / 2;
    return within(line.up, y) && within(line.down, y);
  };
  for (const piece of pieces) {
    const cut = piece.map((ring) => {
      const out: Poly = [];
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const c = ring[(i + 1) % ring.length];
        out.push(a);
        const ys = key(a[0]) === key(c[0]) ? breaks.get(key(a[0])) : undefined;
        if (!ys) continue;
        const [lo, hi] = [Math.min(key(a[1]), key(c[1])), Math.max(key(a[1]), key(c[1]))];
        const between = ys.filter((y) => y > lo && y < hi);
        if (c[1] < a[1]) between.reverse();
        for (const y of between) out.push([a[0], y / 1e6]);
      }
      return out;
    });
    prism(b, cut, z0, z1, to, flip, seam, walls);
  }
  close();
}

const body = (
  name: string,
  kind: Body['kind'],
  material: string,
  color: string,
  extra: Partial<Body> = {},
): Body => ({ name, kind, material, color, positions: [], indices: [], ...extra });

// How far a corner is drawn in where two areas touch at it, in mm
const PINCH = 0.01;
// Half the width of the thinnest strip of an area that is made solid, in mm
const SLIVER = 0.002;

// Areas made ready to be solids whose every edge has two faces. Areas that
// touch at a corner, as the squares of a chessboard, would share an edge
// there, with four. Each corner at such a point is drawn in a little: an
// outline's into its area, so two areas stand apart, and a hole's into the
// hole, so the material between two holes, or a hole and the edge, joins.
function unpinch(drawn: Poly[]): Poly[] {
  // Without what is narrower than twice SLIVER, then on a grid of a
  // thousandth of a millimetre, and joined again: the files hold a tenth of
  // that, and areas or corners closer than they hold would fall on each
  // other there, leaving edges with no face or four
  const joined = union(
    offset(offset(drawn, -SLIVER, 'miter'), SLIVER, 'miter').map((ring) =>
      ring.map(([x, y]): Pt => [Math.round(x * 1e3) / 1e3, Math.round(y * 1e3) / 1e3]),
    ),
  );
  const key = (p: Pt) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  // Without the corners on a straight run, so that two ends of a strip
  // that meet when it is bent are cut alike
  const regions = joined
    .map((ring) =>
      ring.filter((p, i) => {
        const a = ring[(i + ring.length - 1) % ring.length];
        const c = ring[(i + 1) % ring.length];
        const cross = (p[0] - a[0]) * (c[1] - p[1]) - (p[1] - a[1]) * (c[0] - p[0]);
        const along = (p[0] - a[0]) * (c[0] - p[0]) + (p[1] - a[1]) * (c[1] - p[1]);
        return !(Math.abs(cross) < 1e-9 && along > 0);
      }),
    )
    .filter((ring) => ring.length >= 3);
  // Which rings pass each point: outlines and holes
  const seen = new Map<string, { outlines: number; holes: number }>();
  const hole = regions.map((ring) => area(ring) < 0);
  regions.forEach((ring, r) => {
    for (const p of ring) {
      const at = seen.get(key(p)) ?? { outlines: 0, holes: 0 };
      if (hole[r]) at.holes++;
      else at.outlines++;
      seen.set(key(p), at);
    }
  });
  let any = false;
  for (const at of seen.values()) if (at.outlines + at.holes > 1) any = true;
  if (!any) return regions;
  return regions.map((ring, r) => {
    const n = ring.length;
    return ring.map((p, i): Pt => {
      const at = seen.get(key(p))!;
      // Where a hole meets an outline the hole gives way, and the outline stays
      if (at.outlines + at.holes === 1 || (!hole[r] && at.holes > 0)) return p;
      let a = ring[(i + n - 1) % n];
      let c = ring[(i + 1) % n];
      // Past any neighbour at the same point
      for (let k = 2; k < n && key(a) === key(p); k++) a = ring[(i + n - k) % n];
      for (let k = 2; k < n && key(c) === key(p); k++) c = ring[(i + k) % n];
      // The material is on the left of a ring, the hole on a hole's right
      const left = (u: Pt, v: Pt): Pt => {
        const d = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1;
        return [-(v[1] - u[1]) / d, (v[0] - u[0]) / d];
      };
      const [n0, n1] = [left(a, p), left(p, c)];
      let [x, y] = [n0[0] + n1[0], n0[1] + n1[1]];
      const d = Math.hypot(x, y);
      if (d < 1e-6) [x, y] = n0;
      else [x, y] = [x / d, y / d];
      const way = hole[r] ? -PINCH : PINCH;
      return [p[0] + way * x, p[1] + way * y];
    });
  });
}

// The marks on one face of a part, by layer: fills as they are, lines as
// strips `width` wide, all inside the part
function markAreas(
  p: AssemblyPart,
  outline: Poly[],
  width: number,
  cuts: Set<string>,
): { layer: string; color: string; side: 'front' | 'back'; regions: Poly[] }[] {
  const out = [];
  for (const m of p.marks ?? []) {
    if (cuts.has(m.layer)) continue;
    const lines = m.mode === 'line' ? [...m.lines, ...m.regions.map((r) => [...r, r[0]])] : m.lines;
    const all = union([...(m.mode === 'fill' ? m.regions : []), ...strokeLines(lines, width)]);
    const regions = intersection(all, outline);
    if (regions.length) out.push({ layer: m.layer, color: m.color, side: m.side, regions });
  }
  return out;
}

// What hides a face's marks: null hides them all, else the areas of the
// parts against it, in the part's own coordinates
type Cover = (side: 'front' | 'back') => Poly[][] | null;

function partBodies(
  p: AssemblyPart,
  matrix: number[],
  o: Required<MeshOptions>,
  bent: boolean,
  cuts: Set<string>,
  instance: number,
  cover?: Cover,
  // A panel of a folded part: its marks only within it
  panel?: Poly[],
): Body[] {
  const t = p.thickness;
  // Cuts inside the part, as a living hinge's slits, go through it
  const slits = (p.marks ?? []).filter(
    (m) => cuts.has(m.layer) && m.side === 'front' && (o.hinges || !m.hinge),
  );
  const outline = slits.length
    ? difference(
        p.outline,
        strokeLines(
          slits.flatMap((m) => m.lines),
          o.slitWidth,
        ),
      )
    : p.outline;
  // A folded part, assembled: each panel folded as a part of its own
  if (bent && p.folds?.length) {
    const panels = foldPanels(outline, p.folds, t);
    return panels.flatMap((f) =>
      partBodies(
        { ...p, folds: undefined, outline: f.outline, marks: p.marks?.map((m) => ({ ...m })) },
        multiply(matrix, f.matrix),
        o,
        bent,
        cuts,
        instance,
        cover,
        f.outline,
      ),
    );
  }
  const bends = bent ? p.bends : undefined;
  const to: Map3 = (q) => apply(matrix, bends?.length ? bendPoint(bends, t, q) : q);
  const flip = det3(matrix) < 0;
  const material = p.material ?? 'material';
  const out: Body[] = [];
  const solid = body(p.name, 'part', material, p.paint ?? materialColor(material), {
    part: p.name,
    copy: p.copy,
    instance,
    clear: !p.paint && isClear(material),
    translucent: !p.paint && isTranslucent(material),
    ...(!bends?.length && { matrix: [...matrix] }),
  });
  prisms(solid, meshPieces(unpinch(outline), bends), 0, t, to, flip, !!bends?.length);
  out.push(solid);
  if (o.markHeight > 0)
    for (const m of markAreas(p, panel ?? outline, o.lineWidth, cuts)) {
      // Laid flat, the back face is on the bed: nothing can stand under it
      if (m.side === 'back' && o.layout === 'flat') continue;
      const hidden = cover?.(m.side);
      if (hidden === null) continue;
      for (const h of hidden ?? []) m.regions = difference(m.regions, h);
      if (!m.regions.length) continue;
      const [z0, z1] =
        m.side === 'front' ? [t - OVERLAP, t + o.markHeight] : [-o.markHeight, OVERLAP];
      const mark = body(`${p.name} ${m.layer}`, 'mark', m.layer, m.color, {
        part: p.name,
        copy: p.copy,
        instance,
        ...(!bends?.length && { matrix: [...matrix] }),
      });
      prisms(mark, meshPieces(unpinch(m.regions), bends), z0, z1, to, flip, !!bends?.length);
      if (mark.indices.length) out.push(mark);
    }
  return out;
}

// A rod from `from` to `to` with a round or [w, h] section, or a ball
function hardwareBody(h: HardwareItem): Body | null {
  const look = HARDWARE_KINDS[h.kind];
  const color = HARDWARE_COLORS[h.kind] ?? look?.color ?? '#c8c8c8';
  const b = body(h.label ?? h.kind, 'hardware', h.kind, color, {
    metal: look?.metal,
    clear: h.kind === 'glass',
    ...(look?.glow && { glow: true }),
    ...(look?.translucent && { translucent: true }),
  });
  const d = h.to.map((v, k) => v - h.from[k]) as Vec3;
  const length = Math.hypot(...d);
  const size = Array.isArray(h.size) ? h.size : [h.size, h.size];
  if (h.sides === 0 && !Array.isArray(h.size) && h.size > 0) {
    // A ball of diameter size, centred at from
    const r = h.size / 2;
    const rows = 12;
    const cols = 24;
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j < cols; j++) {
        const th = (Math.PI * i) / rows;
        const ph = (2 * Math.PI * j) / cols;
        b.positions.push(
          h.from[0] + r * Math.sin(th) * Math.cos(ph),
          h.from[1] + r * Math.sin(th) * Math.sin(ph),
          h.from[2] + r * Math.cos(th),
        );
      }
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const a = i * cols + j;
        const c = i * cols + ((j + 1) % cols);
        b.indices.push(a, a + cols, c + cols, a, c + cols, c);
      }
    return b;
  }
  if (!(length > 0) || !(size[0] > 0)) return null;
  // The rod's axes as its bores have them: w along u, h along v (`up`),
  // a polygon's first corner on v, so a rod fits the hole cut for it
  const { axis: z, u: x, v: y } = rodFrame(h);
  const n = Array.isArray(h.size) ? 4 : Math.min(128, Math.max(3, Math.floor(h.sides) || 24));
  const section: Poly = Array.isArray(h.size)
    ? [
        [-size[0] / 2, -size[1] / 2],
        [size[0] / 2, -size[1] / 2],
        [size[0] / 2, size[1] / 2],
        [-size[0] / 2, size[1] / 2],
      ]
    : Array.from({ length: n }, (_, i) => {
        const a = (2 * Math.PI * i) / n;
        return [(size[0] / 2) * Math.sin(a), (size[0] / 2) * Math.cos(a)] as [number, number];
      });
  const to: Map3 = ([u, v, w]) => [
    h.from[0] + u * x[0] + v * y[0] + w * z[0],
    h.from[1] + u * x[1] + v * y[1] + w * z[1],
    h.from[2] + u * x[2] + v * y[2] + w * z[2],
  ];
  prism(b, [section], 0, length, to, false);
  return b;
}

// The [x0, y0, x1, y1] round a part's outline
const outlineBox = (p: AssemblyPart) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of p.outline)
    for (const [x, y] of r) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return [x0, y0, x1, y1];
};

// Where each part goes when they are laid flat: rows across, the tallest
// first, each at its outline's corner
function flatMatrices(parts: AssemblyPart[], gap: number): number[][] {
  return packed(parts.map(outlineBox), gap);
}

// Moves that pack boxes [x0, y0, x1, y1] in rows across, the tallest first
function packed(boxes: number[][], gap: number): number[][] {
  const total = boxes.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0 + gap) * (y1 - y0 + gap), 0);
  const rowWidth = Math.max(Math.sqrt(total) * 1.3, ...boxes.map(([x0, , x1]) => x1 - x0));
  const order = boxes
    .map((_, i) => i)
    .sort((a, b) => boxes[b][3] - boxes[b][1] - (boxes[a][3] - boxes[a][1]));
  const out: number[][] = new Array(boxes.length);
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const i of order) {
    const [x0, y0, x1, y1] = boxes[i];
    if (x > 0 && x + (x1 - x0) > rowWidth) {
      x = 0;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    out[i] = [1, 0, 0, x - x0, 0, 1, 0, y - y0, 0, 0, 1, 0, 0, 0, 0, 1];
    x += x1 - x0 + gap;
    rowHeight = Math.max(rowHeight, y1 - y0);
  }
  return out;
}

// The inverse of a placement: a turn, maybe mirrored, and a move
function inverse(m: number[]): number[] {
  const [a, b, c, , d, e, f, , g, h, k] = m;
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  const r = [
    (e * k - f * h) / det,
    (c * h - b * k) / det,
    (b * f - c * e) / det,
    (f * g - d * k) / det,
    (a * k - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
  const [tx, ty, tz] = [m[3], m[7], m[11]];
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

// The print layout: each part with everything glued on it, as the assembly
// has them, as one object resting on its lowest face, the objects packed
// side by side. Touching parts with one print name (print = "body") are one
// object too, with everything glued on them, lying on the back face of the
// group's first part: a box's bottom and walls print as one cup, its lid
// apart. A face glued to another or lying on the bed loses its marks where
// it is covered.
function printBodies(source: MeshSource, o: Required<MeshOptions>, cuts: Set<string>): Body[] {
  const all = source.assembly;
  const rootOf = (i: number) => {
    const seen = new Set<number>();
    let j = i;
    while (all[j].glued !== undefined && all[all[j].glued!] && !seen.has(j)) {
      seen.add(j);
      j = all[j].glued!;
    }
    return j;
  };
  // Parts with one print name are one object, and a part glued on
  // another goes with it, unless it has a print name of its own
  const up = all.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  const join = (a: number, b: number) => {
    up[find(a)] = find(b);
  };
  // Parts with one print name join where they touch, so two boxes of one
  // name are two objects, not one with a gap, and only when they move
  // alike as the model opens: a hinged lid is an object of its own, not
  // printed shut on its box
  const howMoves = all.map((p) => JSON.stringify(p.moves ?? []));
  const boxes = all.map((p) => (p.outline.length ? worldBox(p) : undefined));
  const touch = (a: number, b: number) =>
    [0, 1, 2].every(
      (k) => boxes[a]![0][k] <= boxes[b]![1][k] + 0.01 && boxes[b]![0][k] <= boxes[a]![1][k] + 0.01,
    );
  // print = "each": every copy an object of its own, in no group, joined
  // only with the same copy of other parts with print = "each" that touch
  // it: copy 3 of a chess piece's base with copy 3 of its plates
  const groupOf = (p: AssemblyPart) => (p.print === 'each' ? undefined : p.print);
  const byName = new Map<string, number[]>();
  const byCopy = new Map<number, number[]>();
  all.forEach((p, i) => {
    if (p.outline.length && p.print === 'each') {
      const same = byCopy.get(p.copy) ?? [];
      for (const j of same)
        if (all[j].name !== p.name && howMoves[i] === howMoves[j] && touch(i, j)) join(i, j);
      byCopy.set(p.copy, [...same, i]);
    }
  });
  all.forEach((p, i) => {
    if (!p.outline.length) return;
    const host = p.glued;
    const name = groupOf(p);
    if (
      host !== undefined &&
      host !== i &&
      all[host] &&
      (name === undefined || name === groupOf(all[host]))
    )
      join(i, host);
    if (name === undefined) return;
    const same = byName.get(name) ?? [];
    for (const j of same) if (howMoves[i] === howMoves[j] && touch(i, j)) join(i, j);
    byName.set(name, [...same, i]);
  });
  const sets = new Map<number, number[]>();
  all.forEach((p, i) => {
    if (!p.outline.length) return;
    const s = find(i);
    sets.set(s, [...(sets.get(s) ?? []), i]);
  });
  const groups: { members: number[]; frame: number[]; bent: boolean; name?: string }[] = [];
  // Upside down, about the part's x
  const FLIP = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
  // On its lower edge: the part's y up
  const ON_EDGE = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  // The frame an object lies in: on the face print_on names, or on the
  // part print_on = true picks or `base`, on its face away from the rest;
  // a stack of parallel parts on its bigger end
  const lieOn = (members: number[], base: number, flat: boolean) => {
    const chosen = members.find((i) => all[i].printOn);
    const how = chosen === undefined ? undefined : all[chosen].printOn;
    if (how === 'front') return multiply(all[chosen!].matrix, FLIP);
    if (how === 'back') return all[chosen!].matrix;
    if (how === 'auto') base = chosen!;
    const frame = all[base].matrix;
    if (members.length < 2) return frame;
    const back = inverse(frame);
    // Parts at angles: the base lies on the face away from the rest, so
    // the rest stands up from it, whichever way the base's front faces
    if (!flat || how === 'auto') {
      let [lo, hi] = [Infinity, -Infinity];
      for (const i of members) {
        if (i === base) continue;
        const m = multiply(back, all[i].matrix);
        for (const r of all[i].outline)
          for (const [x, y] of r)
            for (const z of [0, all[i].thickness]) {
              const w = apply(m, [x, y, z])[2];
              [lo, hi] = [Math.min(lo, w), Math.max(hi, w)];
            }
      }
      return (lo + hi) / 2 < all[base].thickness / 2 ? multiply(frame, FLIP) : frame;
    }
    const layers = members.map((i) => {
      const m = multiply(back, all[i].matrix);
      const z = [m[11], m[11] + m[10] * all[i].thickness];
      const a = Math.abs(all[i].outline.reduce((s, r) => s + area(r), 0));
      return { lo: Math.min(...z), hi: Math.max(...z), a };
    });
    const lo = Math.min(...layers.map((l) => l.lo));
    const hi = Math.max(...layers.map((l) => l.hi));
    const sum = (end: (l: (typeof layers)[number]) => boolean) =>
      layers.filter(end).reduce((s, l) => s + l.a, 0);
    const under = sum((l) => Math.abs(l.lo - lo) < 1e-3);
    const over = sum((l) => Math.abs(l.hi - hi) < 1e-3);
    return over > under + 1e-6 ? multiply(frame, FLIP) : frame;
  };
  for (const members of sets.values()) {
    const named = members.find((i) => groupOf(all[i]) !== undefined);
    const name = named === undefined ? undefined : groupOf(all[named]);
    // A print group lies on the back face of its first part not glued on
    // another of it, as a box on its bottom however it is placed, unless
    // a part's print_on says otherwise; bent parts in it are bent, unless
    // its parts all lie parallel
    const normal = (i: number) => [all[i].matrix[2], all[i].matrix[6], all[i].matrix[10]];
    const n0 = normal(members[0]);
    const flat = members.every((i) => {
      const n = normal(i);
      return (
        !all[i].bends?.length && Math.abs(n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2]) > 1 - 1e-6
      );
    });
    // Copies of parts with print = "each" joined where they touch lie as
    // a group does, named after their first part
    const joined = members.filter((i) => all[i].print === 'each').length > 1;
    if (name !== undefined || joined) {
      const inGroup = new Set(members);
      const base =
        members.find((i) => all[i].glued === undefined || !inGroup.has(all[i].glued!)) ??
        members[0];
      groups.push({ members, frame: lieOn(members, base, flat), bent: !flat, name });
      continue;
    }
    // A bent part is made bent, with what is glued on it, standing on its
    // edge so that its bends rise straight from the bed
    const curved = members.find((i) => all[i].bends?.length);
    if (curved !== undefined)
      groups.push({
        members,
        frame: members.some((i) => all[i].printOn)
          ? lieOn(members, curved, false)
          : multiply(all[curved].matrix, ON_EDGE),
        bent: true,
      });
    else groups.push({ members, frame: lieOn(members, rootOf(members[0]), true), bent: false });
  }
  const EPS = 1e-3;
  // A face of a part lying flat in the object: its height and which way it
  // faces, or nothing for a part at an angle
  const face = (m: number[], t: number, side: 'front' | 'back') => {
    if (Math.abs(Math.abs(m[10]) - 1) > EPS) return undefined;
    const z = side === 'front' ? t : 0;
    const faceUp = m[10] > 0 === (side === 'front');
    return { height: m[11] + m[10] * z, up: faceUp };
  };
  // An object made lying in `frame`, on the bed
  const build = (
    { members, frame, bent, name }: (typeof groups)[number],
    g: number,
  ): { bodies: Body[]; box: number[]; frame: number[] } => {
    const back = inverse(frame);
    const local = new Map(members.map((i) => [i, multiply(back, all[i].matrix)] as const));
    // The bed, under the lowest corner of the parts, bent as they are made
    let z0 = Infinity;
    for (const i of members) {
      const bends = bent ? all[i].bends : undefined;
      for (const r of all[i].outline)
        for (const [x, y] of r)
          for (const z of [0, all[i].thickness]) {
            const q: Vec3 = bends?.length
              ? bendPoint(bends, all[i].thickness, [x, y, z])
              : [x, y, z];
            z0 = Math.min(z0, apply(local.get(i)!, q)[2]);
          }
    }
    const bodies: Body[] = [];
    for (const i of members) {
      const p = all[i];
      const m = local.get(i)!;
      const cover: Cover = (side) => {
        const f = face(m, p.thickness, side);
        if (!f) return [];
        // On the bed, or nearer it than its marks stand off the face:
        // they would be under the bed, and lift the object off it
        if (!f.up && f.height - z0 < o.markHeight + EPS) return null;
        // The other parts with a face against this one, in its coordinates
        const into = inverse(m);
        const hidden: Poly[][] = [];
        for (const j of members) {
          if (j === i) continue;
          const q = local.get(j)!;
          for (const s of ['front', 'back'] as const) {
            const h = face(q, all[j].thickness, s);
            if (!h || h.up === f.up || Math.abs(h.height - f.height) > EPS) continue;
            const z = s === 'front' ? all[j].thickness : 0;
            const to = multiply(into, q);
            // A mirroring move turns the rings the other way round
            const mirrored = det3(to) < 0;
            hidden.push(
              union(
                all[j].outline.map((r) => {
                  const ring = r.map(([x, y]) => {
                    const [u, v] = apply(to, [x, y, z]);
                    return [u, v] as [number, number];
                  });
                  return mirrored ? ring.reverse() : ring;
                }),
              ),
            );
          }
        }
        return hidden;
      };
      bodies.push(...partBodies(p, m, o, bent, cuts, g, cover));
    }
    // Named after its print group, or its first part
    const first = bodies[0];
    const title =
      name ??
      (first && (first.copy && first.copy > 1 ? `${first.name} (${first.copy})` : first.name));
    for (const b of bodies) b.object = title;
    // What the object takes up, from its solids as made, bent parts and all
    let [x0, y0, zMin, x1, y1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity];
    for (const b of bodies)
      for (let k = 0; k < b.positions.length; k += 3) {
        x0 = Math.min(x0, b.positions[k]);
        y0 = Math.min(y0, b.positions[k + 1]);
        zMin = Math.min(zMin, b.positions[k + 2]);
        x1 = Math.max(x1, b.positions[k]);
        y1 = Math.max(y1, b.positions[k + 1]);
      }
    for (const b of bodies) {
      for (let k = 2; k < b.positions.length; k += 3) b.positions[k] -= zMin;
      if (b.matrix) b.matrix[11] -= zMin;
    }
    return { bodies, box: [x0, y0, x1, y1], frame };
  };
  type Group = (typeof groups)[number];
  type Made = ReturnType<typeof build>;
  // Each part's solid in its own coordinates, made once, and the solids
  // of a set of parts lying in a frame, on the bed, with the part each is
  // of: for weighing ways of laying them without making the object
  const solids = new Map<string, Body[]>();
  const solid = (i: number, bent: boolean) => {
    const key = `${i}|${bent}`;
    let made = solids.get(key);
    if (!made) {
      made = partBodies(all[i], IDENTITY4, { ...o, markHeight: 0 }, bent, cuts, 0);
      solids.set(key, made);
    }
    return made;
  };
  const pose = (set: number[], frame: number[], bent: boolean) => {
    const back = inverse(frame);
    const posed: Body[] = [];
    const owner: number[] = [];
    let low = Infinity;
    for (const i of set) {
      const m = multiply(back, all[i].matrix);
      const mirrored = det3(m) < 0;
      for (const b of solid(i, bent)) {
        const positions = new Array<number>(b.positions.length);
        for (let k = 0; k < positions.length; k += 3) {
          const q = apply(m, [b.positions[k], b.positions[k + 1], b.positions[k + 2]]);
          positions[k] = q[0];
          positions[k + 1] = q[1];
          positions[k + 2] = q[2];
          low = Math.min(low, q[2]);
        }
        const indices = mirrored ? [...b.indices] : b.indices;
        if (mirrored)
          for (let k = 0; k < indices.length; k += 3)
            [indices[k + 1], indices[k + 2]] = [indices[k + 2], indices[k + 1]];
        posed.push({ ...b, positions, indices });
        owner.push(i);
      }
    }
    for (const b of posed) for (let k = 2; k < b.positions.length; k += 3) b.positions[k] -= low;
    return { posed, owner };
  };
  // Without print_on, an object that would hang over air lies on whichever
  // face of its parts needs the least support, when that is clearly less
  // (5% and 5 mm²).
  // Each way down is tried once, the ways most of its parts face first.
  const orient = (group: Group, g: number): Made => {
    const made = build(group, g);
    if (group.members.some((i) => all[i].printOn)) return made;
    if (hangingArea(made.bodies) < 20) return made;
    const down = (f: number[]) => [f[2], f[6], f[10]].map((v) => v.toFixed(3)).join(',');
    const tried = new Set([down(group.frame)]);
    const ways = new Map<string, { frame: number[]; area: number }>();
    for (const i of group.members) {
      const a = Math.abs(all[i].outline.reduce((s, r) => s + area(r), 0));
      for (const frame of [all[i].matrix, multiply(all[i].matrix, FLIP)]) {
        const k = down(frame);
        if (tried.has(k)) continue;
        const w = ways.get(k);
        if (w) w.area += a;
        else ways.set(k, { frame, area: a });
      }
    }
    const order = [...ways.values()].sort((a, b) => b.area - a.area).slice(0, 32);
    // Weighed on a coarse grid first; the few best weighed again finely,
    // as the support check does, so two close ways are told apart
    const tries: { bodies: Body[]; frame: number[]; area: number }[] = [];
    for (const { frame } of order) {
      const bodies = pose(group.members, frame, group.bent).posed;
      const a = hangingArea(bodies);
      tries.push({ bodies, frame, area: a });
      if (a < 20) break;
    }
    if (!tries.length) return made;
    const fine = (bodies: Body[]) => hangingArea(bodies, 120_000);
    let best: { frame?: number[]; area: number } = { area: fine(made.bodies) };
    const start = best.area;
    tries.sort((x, y) => x.area - y.area);
    const near = tries.filter((t) => t.area <= tries[0].area * 1.3 + 5).slice(0, 3);
    for (const t of near) {
      const a = fine(t.bodies);
      if (a < start * 0.95 - 5 && a < best.area) best = { frame: t.frame, area: a };
    }
    return best.frame ? build({ ...group, frame: best.frame }, g) : made;
  };
  // As much over air as a print group is shared out for, in mm²
  const HANGS = o.split === true ? 100 : o.split === false ? Infinity : Math.max(1, o.split);
  const size = (i: number) => Math.abs(all[i].outline.reduce((s, r) => s + area(r), 0));
  // A print group that would need support whichever way it lies is made
  // as a few objects that each print without. The part that hangs most
  // is taken off, and the next, until what is left prints lying some way;
  // the parts taken off are an object too where they touch, shared out
  // the same way if they need it. So the fewest parts leave the group,
  // and walls that hold each other's corners up stay together.
  const shared = (group: Group, lay: number[]): Group[] => {
    const { members, bent, name } = group;
    // Parts that could not be put together once printed stay together: a
    // part whose material passes through a part printed bent, as the bottom
    // of a box with its tabs in the slots of the strip bent round it. In
    // plywood the strip is wrapped round the bottom; printed, it is a
    // closed loop already
    const held = new Map<number, number>(members.map((i) => [i, i]));
    const holder = (i: number) => {
      while (held.get(i) !== i) i = held.get(i)!;
      return i;
    };
    if (bent)
      for (const b of members) {
        if (!all[b].bends?.length) continue;
        // The bent part where it stands, its slots and holes filled
        const filled = partBodies(
          { ...all[b], outline: all[b].outline.filter((r) => area(r) > 0), marks: undefined },
          all[b].matrix,
          { ...o, markHeight: 0 },
          true,
          cuts,
          0,
        );
        // Inside it: an odd number of its faces are above the point
        const inside = ([x, y, z]: Vec3) => {
          const [px, py] = [x + 0.000037, y + 0.000053];
          let over = 0;
          for (const { positions: p, indices: ix } of filled)
            for (let k = 0; k < ix.length; k += 3) {
              const [u, v, w] = [ix[k] * 3, ix[k + 1] * 3, ix[k + 2] * 3];
              const [ax, ay] = [p[u], p[u + 1]];
              const [bx, by] = [p[v] - ax, p[v + 1] - ay];
              const [cx, cy] = [p[w] - ax, p[w + 1] - ay];
              const n = bx * cy - by * cx;
              if (Math.abs(n) < 1e-12) continue;
              const e = ((px - ax) * cy - (py - ay) * cx) / n;
              const f = (bx * (py - ay) - by * (px - ax)) / n;
              if (e < 0 || f < 0 || e + f > 1) continue;
              if (p[u + 2] + e * (p[v + 2] - p[u + 2]) + f * (p[w + 2] - p[u + 2]) > z) over++;
            }
          return over % 2 === 1;
        };
        for (const a of members) {
          if (a === b || holder(a) === holder(b)) continue;
          const t = all[a].thickness;
          const bends = all[a].bends;
          // Points a millimetre apart along its outline, half way through it
          const passes = all[a].outline.some((ring) =>
            ring.some(([x0, y0], k) => {
              const [x1, y1] = ring[(k + 1) % ring.length];
              const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
              for (let q = 0; q < steps; q++) {
                const at = (q + 0.5) / steps;
                const point: Vec3 = [x0 + (x1 - x0) * at, y0 + (y1 - y0) * at, t / 2];
                if (
                  inside(apply(all[a].matrix, bends?.length ? bendPoint(bends, t, point) : point))
                )
                  return true;
              }
              return false;
            }),
          );
          if (passes) held.set(holder(a), holder(b));
        }
      }
    const down = (f: number[]) => [f[2], f[6], f[10]].map((v) => v.toFixed(3)).join(',');
    // How much of the parts hangs over air lying in a frame, and of each
    // part: weighed once, as finely as overhangs() does, or roughly, which
    // is quick and seldom finds less
    const weighed = new Map<string, { frame: number[]; area: number; each: Map<number, number> }>();
    // The weighing done for this group so far
    const begun = weighingDone();
    const work = () => weighingDone() - begun;
    const weigh = (set: number[], frame: number[], rough = false) => {
      const key = `${set.join(' ')}|${down(frame)}|${rough}`;
      const known = weighed.get(key);
      if (known) return known;
      const { posed, owner } = pose(set, frame, bent);
      const byBody: number[] = [];
      const a = hangingArea(posed, rough ? 12_000 : 250_000, byBody);
      const each = new Map<number, number>();
      byBody.forEach((v, k) => each.set(owner[k], (each.get(owner[k]) ?? 0) + v));
      const found = { frame, area: a, each };
      weighed.set(key, found);
      return found;
    };
    // The ways a set of parts may lie: as print_on says, or on a face of
    // one of its parts, the faces most of them have first; a bent part on
    // either edge too
    const ways = (set: number[]): number[][] => {
      const told = set.find((i) => all[i].printOn);
      if (told !== undefined) {
        const inSet = new Set(set);
        const base =
          set.find((i) => all[i].glued === undefined || !inSet.has(all[i].glued!)) ?? set[0];
        const n0 = [all[set[0]].matrix[2], all[set[0]].matrix[6], all[set[0]].matrix[10]];
        const flat = set.every((i) => {
          const m = all[i].matrix;
          return (
            !all[i].bends?.length &&
            Math.abs(m[2] * n0[0] + m[6] * n0[1] + m[10] * n0[2]) > 1 - 1e-6
          );
        });
        return [lieOn(set, base, flat)];
      }
      const found = new Map<string, { frame: number[]; area: number }>();
      for (const i of set) {
        const m = all[i].matrix;
        const frames = [m, multiply(m, FLIP)];
        if (bent && all[i].bends?.length) {
          const edge = multiply(m, ON_EDGE);
          frames.unshift(edge, multiply(edge, FLIP));
        }
        for (const frame of frames) {
          const k = down(frame);
          const w = found.get(k);
          if (w) w.area += size(i);
          else found.set(k, { frame, area: size(i) });
        }
      }
      return [...found.values()]
        .sort((x, y) => y.area - x.area)
        .slice(0, 6)
        .map((w) => w.frame);
    };
    // A little less than needs support, so that an object weighed again
    // once made, on a grid that falls a little otherwise, still does not
    const FREE = HANGS * 0.9;
    // The parts of a set that hang, lying one way: those with this much
    // over air. A little over air under each of many parts is not helped
    // by taking any of them off. What is held with a part goes with it
    const hung = (set: number[], each: Map<number, number>) => {
      const some = new Set(set.filter((i) => (each.get(i) ?? 0) >= HANGS / 2).map(holder));
      return set.filter((i) => some.has(holder(i)));
    };
    const sum = (set: number[]) => set.reduce((s, i) => s + size(i), 0);
    // The way a set lies: as it lay if nothing hangs then. Else the way
    // that takes the least of it off: of the two ways whose hanging
    // parts are roughly the smallest, the one whose hanging parts, with
    // those that hang once they are off, are the smallest
    const lie = (set: number[], lay?: number[], look = true) => {
      const told = set.some((i) => all[i].printOn);
      // A flat part alone lies on its back, with nothing over air
      if (set.length === 1 && !told && !(bent && all[set[0]].bends?.length))
        return { frame: all[set[0]].matrix, area: 0, each: new Map<number, number>() };
      const frames = ways(set);
      const first = weigh(set, told || !lay ? frames[0] : lay);
      if (first.area < FREE || told || !look || work() >= MOST) return first;
      const rough = [first.frame, ...frames.filter((w) => down(w) !== down(first.frame))]
        .map((w) => {
          const found = weigh(set, w, true);
          return { w, a: found.area, cost: found.area < FREE ? 0 : sum(hung(set, found.each)) };
        })
        .sort((x, y) => x.cost - y.cost || x.a - y.a)
        .slice(0, 2);
      let best: { found: typeof first; cost: number } | undefined;
      for (const { w } of rough) {
        if (best && work() >= MOST) break;
        const found = weigh(set, w);
        if (found.area < FREE) return found;
        const off = hung(set, found.each);
        const rest = set.filter((i) => !off.includes(i));
        const after = rest.length ? weigh(rest, w) : undefined;
        const cost =
          sum(off) +
          (after && after.area >= FREE ? sum(hung(rest, after.each)) : 0) +
          (rest.length ? 0 : 1e12);
        if (
          !best ||
          cost < best.cost - 1e-6 ||
          (cost < best.cost + 1e-6 && found.area < best.found.area)
        )
          best = { found, cost };
      }
      return best!.found;
    };
    const joins = (i: number, j: number) => all[i].glued === j || all[j].glued === i || touch(i, j);
    // The parts of a set that hold together, each lot apart
    const lots = (set: number[]) => {
      const out: number[][] = [];
      const left = new Set(set);
      for (const i of set) {
        if (!left.delete(i)) continue;
        const lot = [i];
        for (let k = 0; k < lot.length; k++)
          for (const j of [...left])
            if (joins(lot[k], j)) {
              left.delete(j);
              lot.push(j);
            }
        out.push(lot.sort((x, y) => x - y));
      }
      return out;
    };
    // No more weighing than this for one group, a few seconds of it: the
    // parts not yet shared out then each print alone, flat
    const MOST = 250e6;
    const alone = (set: number[]) =>
      [...new Set(set.map(holder))].map((h) => {
        const lot = set.filter((i) => holder(i) === h);
        return { set: lot, frame: ways(lot)[0] };
      });
    const pieces = (set: number[], lay?: number[]): { set: number[]; frame: number[] }[] => {
      if (work() >= MOST) return alone(set);
      const apart = lots(set);
      if (apart.length > 1) return apart.flatMap((lot) => pieces(lot, lay));
      let rest = apart[0];
      const off: number[] = [];
      let lying = lie(rest, lay);
      while (lying.area >= FREE && rest.length > 1 && work() < MOST) {
        let gone = hung(rest, lying.each);
        if (!gone.length) break;
        // All of it hangs: the part with most over air goes, with what is
        // held with it, unless that is all of it too
        if (gone.length === rest.length) {
          const worst = gone.reduce((x, y) =>
            (lying.each.get(y) ?? 0) > (lying.each.get(x) ?? 0) ? y : x,
          );
          gone = rest.filter((i) => holder(i) === holder(worst));
          if (gone.length === rest.length) break;
        }
        const taken = gone;
        off.push(...taken);
        rest = rest.filter((i) => !taken.includes(i));
        // What they held to the rest goes with them: the biggest lot is
        // left, and laid afresh
        const now = lots(rest);
        if (now.length > 1) {
          const main = now.reduce((x, y) => (sum(y) > sum(x) ? y : x));
          off.push(...rest.filter((i) => !main.includes(i)));
          rest = main;
          lying = lie(rest, lying.frame);
          continue;
        }
        // It lies as it did, less those parts
        lying = lie(rest, lying.frame, false);
      }
      if (work() >= MOST && lying.area >= FREE && hung(rest, lying.each).length)
        return [...alone(rest), ...pieces(off)];
      return [{ set: rest, frame: lying.frame }, ...(off.length ? pieces(off) : [])];
    };
    const out = pieces(
      [...members].sort((x, y) => x - y),
      lay,
    );
    if (out.length < 2) return [{ ...group, frame: out[0].frame }];
    return out.map(({ set, frame }) => {
      const biggest = set.reduce((x, y) => (size(y) > size(x) ? y : x));
      // Named after the group and its biggest part, or after that part alone
      // where the group has no name
      const part = all[biggest].name;
      return { members: set, frame, bent, name: name === undefined ? part : `${name} - ${part}` };
    });
  };
  let made = 0;
  const objects = groups.flatMap((group) => {
    const whole = orient(group, made++);
    // Not parts that print each apart, joined only copy by copy
    if (
      o.split === false ||
      group.members.length < 2 ||
      group.members.some((i) => all[i].printWhole) ||
      group.members.some((i) => all[i].print === 'each')
    )
      return [whole];
    const before = hangingArea(whole.bodies, 250_000);
    if (before < HANGS) return [whole];
    const sets = shared(group, whole.frame);
    // Whole, and lying as it did: nothing to gain
    if (
      sets.length < 2 &&
      [2, 6, 10].every((k) => Math.abs(sets[0].frame[k] - whole.frame[k]) < 1e-3)
    )
      return [whole];
    const pieces = sets.map((set) => build(set, made++));
    // Unless half of what hung still does: then it stays whole
    const after = pieces.reduce(
      (n, p, k) => n + (sets[k].members.length > 1 ? hangingArea(p.bodies, 250_000) : 0),
      0,
    );
    if (after > before / 2) return [whole];
    // Objects of one name are numbered
    const count = new Map<string, number>();
    for (const p of pieces) {
      const title = p.bodies[0]?.object ?? '';
      const n = (count.get(title) ?? 0) + 1;
      count.set(title, n);
      if (n > 1) for (const b of p.bodies) b.object = `${title} (${n})`;
    }
    return pieces;
  });
  const moves = packed(
    objects.map((g) => g.box),
    o.gap,
  );
  return objects.flatMap(({ bodies }, g) => {
    const [dx, dy] = [moves[g][3], moves[g][7]];
    for (const b of bodies) {
      for (let k = 0; k < b.positions.length; k += 3) {
        b.positions[k] += dx;
        b.positions[k + 1] += dy;
      }
      if (b.matrix) {
        b.matrix[3] += dx;
        b.matrix[7] += dy;
      }
    }
    return bodies;
  });
}

/** The model as solid bodies, for the 3D file writers */
export function meshBodies(source: MeshSource, options: MeshOptions = {}): Body[] {
  const o: Required<MeshOptions> = {
    layout: options.layout ?? 'assembled',
    markHeight: options.markHeight ?? 0.1,
    lineWidth: options.lineWidth ?? 0.3,
    hardware: options.hardware ?? true,
    gap: options.gap ?? 5,
    slitWidth: options.slitWidth ?? 0.2,
    hinges: options.hinges ?? options.layout !== 'print',
    split: options.split ?? true,
  };
  const cuts = new Set(
    (source.layers ?? [{ name: 'cut', mode: 'cut' }])
      .filter((l) => l.mode === 'cut')
      .map((l) => l.name),
  );
  if (o.layout === 'print' && source.assembly.length) return printBodies(source, o, cuts);
  // A model that places nothing has no assembly: it is laid flat
  const flat = o.layout !== 'assembled' || !source.assembly.length;
  const parts = (flat ? (source.flat ?? source.assembly) : source.assembly).filter(
    (p) => p.outline.length,
  );
  const matrices = flat ? flatMatrices(parts, o.gap) : parts.map((p) => p.matrix);
  const out = parts.flatMap((p, i) => {
    const bodies = partBodies(
      p,
      matrices[i],
      { ...o, layout: flat ? 'flat' : 'assembled' },
      !flat,
      cuts,
      i,
    );
    // Laid out to print, each part is an object of its own, named after it
    if (o.layout === 'print') {
      const title = p.copy && p.copy > 1 ? `${p.name} (${p.copy})` : p.name;
      for (const b of bodies) b.object = title;
    }
    return bodies;
  });
  if (!flat && o.hardware) {
    for (const h of source.hardware ?? []) {
      const b = hardwareBody(h);
      if (b) out.push(b);
    }
    // A flame over each tealight and flickering light
    for (const l of source.lights ?? [])
      if (l.flicker) {
        const b = hardwareBody({
          kind: 'flame',
          from: l.from,
          to: l.from,
          size: 6,
          up: [0, 0, 1],
          sides: 0,
          step: l.step,
        });
        if (b)
          out.push({
            ...b,
            name: l.label ?? 'flame',
            material: 'flame',
            color: l.color,
            glow: true,
          });
      }
  }
  return out;
}
