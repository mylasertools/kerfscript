// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

import { cornerReliefs, HIDDEN, HINGE, linesOn, type Poly } from './geometry.js';
import { joinLines } from './plot.js';
import {
  bendRuns,
  bendSpans,
  bentPieces,
  besideAssembly,
  collisions,
  foldPanels,
  invert,
  overlapPoint,
  moveMatrix,
  moveTravel,
  multiply,
  placementMatrix,
  runOf,
  translation,
  worldBox,
  type AssemblyPart,
  type Mark,
  type Move,
} from './assembly.js';
import { slotsFor, type Solid } from './slots.js';
import { boreFor, FITS } from './bores.js';
import { halvingFor } from './halving.js';
import type { RenderAnalysis } from './analysis.js';
import type { Light } from './lights.js';
import {
  didYouMean,
  Evaluator,
  type HardwareItem,
  type LayerDef,
  type Limits,
} from './evaluator.js';
import { toDxf } from './export/dxf.js';
import { layerPaths, toSvg, type LayerPath } from './export/svg.js';
import {
  area,
  clipLines,
  difference,
  intersection,
  layerBounds,
  offset,
  pieces,
  regionMoments,
  strokeLines,
  transform,
  union,
  xor,
  type Layer,
  type Matrix,
  type PartShape,
} from './geometry.js';
import { KerfError } from './lexer.js';
import { parse } from './parser.js';
import { parameters } from './customizer.js';
import { FontBook, textRegions, type FontSource } from './text.js';
import { checkSetting, fmt, toNumber, toText, type Value } from './values.js';

export interface RenderOptions {
  /** Capture nominal manufacturing geometry before toolpath compensation. */
  analysis?: boolean;
  params?: Record<string, Value>;
  fonts?: Record<string, FontSource>;
  defaultFont?: string;
  resolve?: (path: string) => string | undefined;
  kerf?: number;
  layout?: 'pack' | 'none';
  sheet?: [number, number];
  // The sheet when the program does not set $sheet: your laser's bed, as
  // a project's kerf.json gives it
  defaultSheet?: [number, number];
  // Fit small parts into the holes of bigger ones ($nest in the program)
  nest?: boolean;
  gap?: number;
  margin?: number;
  guides?: boolean;
  maxSteps?: number;
  limits?: Partial<Limits>;
}

export interface PartInfo {
  name: string;
  qty: number;
  width: number;
  height: number;
  pieces: number;
  cutLength: number;
  thickness: number;
  kerf: number;
  material: string;
  // Painted this colour, "#rrggbb", after cutting
  paint?: string;
  // Glued in stacks of this many layers
  stack?: number;
  // The part it is glued onto
  glued?: string;
  // Its number with $label_parts, engraved on its back face
  label?: number;
  // Cut mirrored, left to right
  mirrored?: boolean;
  // Which copies of its part() these are, 1 up, when the copies differ
  // ($copy) or some are mirrored
  copies?: number[];
  // A piece of a part split to fit the bed: the pieces it joins
  joins?: string[];
}

export interface Placed {
  part: string;
  copy: number;
  layers: Map<string, Layer>;
  rotated: boolean;
  /** With layout "none": the move from the part's coordinates, y flipped
   * down, to the sheet's */
  offset?: [number, number];
}

export interface Sheet {
  width: number;
  height: number;
  material: string;
  thickness: number;
  items: Placed[];
  paths: LayerPath[];
  svg: string;
  dxf: string;
  // Marks on the parts' back faces: turn the sheet over, left to right,
  // and run this job, lined up on the same corner
  back?: { paths: LayerPath[]; svg: string; dxf: string };
}

export interface RenderResult {
  /** Present only when requested; separate from packed, compensated cut paths. */
  analysis?: RenderAnalysis;
  sheets: Sheet[];
  width: number;
  height: number;
  paths: LayerPath[];
  svg: string;
  parts: PartInfo[];
  assembly: AssemblyPart[];
  /** Every copy of every part, flat at its own origin, placed or not: for
   * laying the parts out, or exporting them flat */
  flat: AssemblyPart[];
  layers: LayerDef[];
  warnings: string[];
  echoes: string[];
  // Hardware from hardware(), and the assembly steps from step()
  hardware: HardwareItem[];
  // Light sources: tealights, LEDs, bulbs and light()
  lights: Light[];
  steps: string[];
  // The stages of opening the model, from hinge() and slide(), in order:
  // a numbered stage by its number, a named one by its name
  stages: string[];
  // $view at the top level: how a flat picture of the design shows it,
  // put together or as its parts laid apart. Not set, the viewer chooses
  view?: 'assembled' | 'apart';
  // $front at the top level: the side of the model its front is on, for
  // pictures and the 3D view to look at it from. Not set, it is "-y"
  front?: Front;
}

/** The sides a model's front can be on */
export type Front = '-y' | '+y' | '-x' | '+x';
const FRONTS: readonly Front[] = ['-y', '+y', '-x', '+x'];

const perimeter = (p: [number, number][], closed: boolean) => {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  if (closed && p.length > 2)
    s += Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]);
  return s;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function render(source: string, options: RenderOptions = {}): RenderResult {
  for (const [name, v] of Object.entries(options.params ?? {})) {
    try {
      checkSetting(name, v);
    } catch (e) {
      throw new KerfError((e as Error).message);
    }
  }
  const { program } = parse(source);
  // A setting the program never assigns would be ignored without a word
  const assigned = new Set(program.body.flatMap((s) => (s.kind === 'assign' ? [s.name] : [])));
  const unknownSettings = Object.keys(options.params ?? {}).filter(
    (n) => !n.startsWith('$') && !assigned.has(n),
  );
  const fonts = options.fonts ? new FontBook(options.fonts, options.defaultFont) : undefined;
  const ev = new Evaluator({
    overrides: options.params,
    resolve: options.resolve,
    fonts,
    maxSteps: options.maxSteps,
    limits: options.limits,
  });
  const limits = ev.limits;
  let res;
  try {
    res = ev.run(program);
  } catch (e) {
    const err =
      e instanceof RangeError
        ? new KerfError(
            /call stack/i.test(e.message)
              ? 'Recursion too deep: check that it stops, or use fold(), scan() or a list comprehension to go through a long list'
              : 'A value grew too large. Is a list or string doubling without end?',
          )
        : e;
    if (err instanceof KerfError) {
      err.echoes = ev.echoes;
      err.warnings = [...ev.warnings];
      if (fonts?.missing.size) err.missingFonts = [...fonts.missing];
    }
    throw err;
  }
  const g = (name: string) => res.globals.get(name).value;
  const warnings = res.warnings;
  for (const n of unknownSettings)
    warnings.push(
      `Setting "${n}" is not a variable of the program, so it is ignored.${didYouMean(n, assigned)}`,
    );
  const defs = res.layers;
  const mode = (k: string) => defs.get(k)?.mode ?? 'line';

  // living_hinge()'s own layer is no layer to cut: its lines say which of
  // the part's cuts are a hinge's
  const untagged = (p: PartShape): PartShape => {
    const tag = p.layers.get(HINGE);
    if (!tag) return p;
    const layers = new Map(p.layers);
    layers.delete(HINGE);
    const hinge = tag.lines.filter((l) => l.length >= 2);
    return { ...p, layers, ...(hinge.length && { hinge }) };
  };
  const parts: PartShape[] = res.shape.parts.map(untagged);
  const freeLayers = untagged({ layers: res.shape.layers } as PartShape);
  const free = [...freeLayers.layers.values()].some((l) => l.regions.length || l.lines.length);
  if (free)
    parts.unshift({
      name: 'part',
      qty: 1,
      layers: freeLayers.layers,
      ...(freeLayers.hinge && { hinge: freeLayers.hinge }),
      thickness: g('$thickness') === undefined ? 3 : toNumber(g('$thickness')),
      kerf: g('$kerf') === undefined ? 0 : toNumber(g('$kerf')),
      material: toText(g('$material') ?? 'material'),
    });
  if (!parts.length) warnings.push('Nothing to cut: the program made no shapes.');
  // A part with nothing in it would drop out of the sheets and the
  // assembly without a word; intersection() already says when it emptied one
  const emptied = new Set<string>();
  for (const p of parts) {
    if (emptied.has(p.name)) continue;
    const drawn = [...p.layers].some(
      ([k, l]) => k !== HIDDEN && (l.regions.length || l.lines.length),
    );
    if (drawn) continue;
    emptied.add(p.name);
    if (!warnings.some((w) => w.includes(`leaves part "${p.name}" with nothing to cut`)))
      warnings.push(`Part "${p.name}" is empty: nothing drawn in it is left to cut.`);
  }
  // A setting's `when` condition that can't be used: the setting always shows
  try {
    for (const p of parameters(source).parameters)
      if (p.whenProblem)
        warnings.push(
          `Setting ${p.name} is always shown: ${p.whenProblem} (line ${source.slice(0, p.span[0]).split('\n').length})`,
        );
  } catch {
    // The program ran, so it parses; settings are only checked as extra
  }
  // Slots, glue and riders find parts by name, so one name for two
  // different parts is ambiguous; identical copies are fine
  const shapeOf = (p: PartShape) =>
    JSON.stringify([
      p.thickness,
      p.material,
      [...p.layers].map(([k, l]) => [
        k,
        l.regions.map((r) => r.map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)])),
        l.lines.map((r) => r.map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)])),
      ]),
    ]);
  const byName = new Map<string, string>();
  const doubled = new Set<string>();
  for (const p of parts) {
    // A mirrored pair, mirror = [false, true], is one part cut both ways
    // Copies of one part() drawn apart with $copy are told by their numbers
    const sig = shapeOf(p),
      key = p.copies
        ? `${p.name}\u0000${p.copies.join(',')}${p.mirrored ? 'm' : ''}`
        : p.mirrored
          ? `${p.name}\u0000mirrored`
          : p.name,
      had = byName.get(key);
    if (had === undefined) byName.set(key, sig);
    else if (had !== sig) doubled.add(p.name);
  }
  for (const n of doubled)
    warnings.push(
      `Two different parts are named "${n}"; slots, glue and on = find parts by name, so give each its own.`,
    );

  hangParts(parts, mode, res.hardware);
  {
    // Parts bigger than the bed, cut into pieces that fit
    const bed = (options.sheet ??
      (res.globals.vars.has('$sheet') ? g('$sheet') : (options.defaultSheet ?? g('$sheet')))) as [
      number,
      number,
    ];
    const knob = g('$knob') === undefined ? 12 : toNumber(g('$knob'));
    const fitting = g('$knob_clearance') === undefined ? 0.15 : toNumber(g('$knob_clearance'));
    // The pieces count against the limit on parts
    const budget = {
      left: limits.maxParts - parts.reduce((n, p) => n + p.qty, 0),
      max: limits.maxParts,
    };
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (!p.split) continue;
      const max: [number, number] =
        p.split === true
          ? [
              bed[0] - 2 * (options.margin ?? options.gap ?? toNumber(g('$gap') ?? 3)),
              bed[1] - 2 * (options.margin ?? options.gap ?? toNumber(g('$gap') ?? 3)),
            ]
          : p.split;
      const pieces = splitPart(p, mode, max, knob, fitting, warnings, budget);
      parts.splice(i, 1, ...pieces);
      if (pieces.length > 1) piecesFor(parts, p.name, pieces, mode);
    }
  }
  glueOn(parts, warnings);
  // Parts riding on a bent part move with it before any joint is worked
  // out, so slots, bores and halvings are cut where they end up
  rideFirst(parts, mode, warnings);
  cutSlots(parts, mode, warnings, res.hardware);
  cutHalvings(parts, mode, warnings);
  // Reliefs in the inside corners, the slots' too
  for (const p of parts) {
    if (!p.relief) continue;
    const material = union(
      [...p.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions),
    );
    const reliefs = cornerReliefs(material, p.relief);
    if (reliefs.length) p.layers = holed(p.layers, reliefs);
  }

  const infos: PartInfo[] = [];
  const analysis: RenderAnalysis | undefined = options.analysis
    ? { schemaVersion: 1, relations: true, parts: [] }
    : undefined;
  const assembly: AssemblyPart[] = [];
  const loose: AssemblyPart[] = [];
  const flatParts: AssemblyPart[] = [];
  const stackedCopies = new Set<AssemblyPart>();
  // Where each part's placements are in the assembly, in order
  const placedAt = new Map<PartShape, number[]>();
  // copy(i): the number of its i-th cut copy in the assembly, so a mirrored
  // copy keeps its own number on the sheet
  const ready: { info: PartInfo; layers: Map<string, Layer>; copy: (i: number) => number }[] = [];
  const minWidthSet = g('$min_width');
  const minWidth = minWidthSet === undefined ? 1.5 : toNumber(minWidthSet);
  // $label_parts: each part's number engraved on its back face, the same
  // number as in the parts list and the steps
  const labelParts = g('$label_parts') === true;
  // $join_lines: lines that meet end to end become one, taken nearest first
  const joinAll = g('$join_lines') === true;
  let label = 0;
  if (labelParts && !fonts)
    warnings.push('$label_parts needs a font for the numbers. Pass fonts to render().');
  // The program's own front layer by that name would take the numbers
  // into the front job
  const labelLayer = defs.get('engrave-back');
  if (labelParts && fonts && labelLayer && labelLayer.side !== 'back')
    warnings.push(
      '$label_parts engraves the numbers on the layer "engrave-back", which this program uses for the front; rename that layer to number the parts.',
    );
  const numbering = labelParts && !!fonts && (!labelLayer || labelLayer.side === 'back');
  if (numbering) {
    const engrave = defs.get('engrave');
    if (!defs.has('engrave-back'))
      defs.set('engrave-back', {
        name: 'engrave-back',
        mode: 'fill',
        color: engrave?.color ?? '#000000',
        side: 'back',
      });
  }
  const hidden: HiddenFill[] = [];
  for (const p of parts) {
    const material = union(
      [...p.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions),
    );
    let number: number | undefined;
    if (p.bends && material.length) {
      let lo = Infinity,
        hi = -Infinity;
      for (const r of material)
        for (const [x] of r) {
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      // The material's points are rounded to 0.0001 mm
      for (const [x0, x1] of bendSpans(p.bends))
        if (x0 < lo - 1e-3 || x1 > hi + 1e-3)
          warnings.push(
            `Part "${p.name}" bends from x = ${fmt(x0)} to ${fmt(x1)}, beyond the part (x = ${fmt(lo)} to ${fmt(hi)}); only the part itself bends.`,
          );
    }
    // A folded part's cuts inside it, as a pop-up's slits, part its panels
    const slit =
      p.folds && material.length
        ? difference(
            material,
            strokeLines(
              [...p.layers]
                .filter(([k]) => mode(k) === 'cut')
                .flatMap(([, l]) => l.lines.filter((x) => x.length >= 2)),
              0.2,
            ),
          )
        : material;
    if (p.folds && material.length) {
      const unused = foldPanels(slit, p.folds, p.thickness).unused ?? [];
      for (const i of unused) {
        const f = p.folds[i];
        warnings.push(
          `Part "${p.name}": the fold from [${fmt(f.from[0])}, ${fmt(f.from[1])}] to [${fmt(f.to[0])}, ${fmt(f.to[1])}] does not divide the part, so nothing folds there; run it from edge to edge, or to a cut.`,
        );
      }
    }
    if (numbering && material.length) {
      number = ++label;
      const mark = partLabel(material, String(number), fonts, toText(g('$font') ?? ''));
      if (mark.length) {
        const back = p.layers.get('engrave-back') ?? { regions: [], lines: [] };
        p.layers = new Map(p.layers).set('engrave-back', {
          regions: [...back.regions, ...mark],
          lines: back.lines,
        });
      } else warnings.push(`Part "${p.name}" is too small to take its number ${number}.`);
    }
    // Material narrower than $min_width breaks or burns away: what an
    // opening by that width removes, in pieces bigger than a corner's tip
    if (minWidth > 0 && material.length) {
      const opened = offset(offset(material, -minWidth / 2, 'round'), minWidth / 2, 'round');
      const thin = pieces(difference(material, opened)).filter(
        (g) => g.reduce((a, r) => a + area(r), 0) > 2 * minWidth * minWidth,
      );
      if (thin.length) {
        const at = thin.slice(0, 3).map((g) => {
          const [x0, y0, x1, y1] = layerBounds(new Map([['cut', { regions: g, lines: [] }]]))!;
          return `[${round2((x0 + x1) / 2)}, ${round2((y0 + y1) / 2)}]`;
        });
        warnings.push(
          `Part "${p.name}" is narrower than ${minWidth} mm ($min_width) in ${thin.length} place${thin.length > 1 ? 's' : ''}, at ${at.join(', ')}${thin.length > 3 ? ' and more' : ''} in the part's coordinates.`,
        );
      }
    }
    const layers = new Map<string, Layer>();
    // Painted areas: on the part in 3D views and the print layout, never
    // in the files for the laser
    const painted: Mark[] = [];
    for (const [k, l] of p.layers) {
      if (k === HIDDEN || (mode(k) === 'guide' && !options.guides)) continue;
      if (mode(k) === 'paint') {
        const def = defs.get(k)!;
        const regions = intersection(union(l.regions), material);
        const lines = clipLines(
          l.lines.filter((x) => x.length >= 2),
          material,
          'inside',
        );
        if (regions.length || lines.length)
          painted.push({
            layer: k,
            mode: 'fill',
            color: def.color,
            side: def.side ?? 'front',
            regions,
            lines,
          });
        continue;
      }
      let regions = union(l.regions);
      let lines = l.lines.filter((x) => x.length >= 2);
      if (mode(k) === 'line' || mode(k) === 'guide') {
        lines = [...lines, ...regions.map((r) => [...r, r[0]])];
        regions = [];
      }
      if (material.length && mode(k) !== 'guide') {
        // A layer with bleed may run past the edge, for printing
        const bleed = defs.get(k)?.bleed ?? 0;
        const area = bleed > 0 ? offset(material, bleed, 'round') : material;
        if (mode(k) !== 'cut') regions = intersection(regions, area);
        lines = clipLines(lines, area, 'inside');
      }
      if (joinAll && lines.length > 1 && mode(k) !== 'guide') lines = joinLines(lines);
      if (regions.length || lines.length) layers.set(k, { regions, lines });
    }
    // Paint goes on in the order the part first uses its layers, so a later
    // layer covers an earlier one on the same face, as paint does. Two
    // colours on one spot would both show, flickering or dark.
    const covered = new Map<string, Poly[]>();
    for (let i = painted.length - 1; i >= 0; i--) {
      const m = painted[i];
      const over = covered.get(m.side) ?? [];
      const own = m.regions;
      if (over.length) {
        m.regions = difference(own, over);
        m.lines = clipLines(m.lines, over, 'outside');
      }
      if (own.length) covered.set(m.side, over.length ? union([...over, ...own]) : own);
    }
    for (let i = painted.length - 1; i >= 0; i--)
      if (!painted[i].regions.length && !painted[i].lines.length) painted.splice(i, 1);
    hidden.push(...hiddenFills(p.name, layers, defs));
    if (material.length) {
      // Paint under engraving and scoring, for 3D views
      const marks: Mark[] = [...painted];
      for (const [k, l] of layers) {
        const def = defs.get(k);
        // Cuts inside the part, as a living hinge's, show on both faces
        if (def?.mode === 'cut' && l.lines.length) {
          const hinge = p.hinge ? linesOn(l.lines, p.hinge) : [];
          for (const of of [false, true]) {
            const lines = l.lines.filter((_, i) => !!hinge[i] === of);
            if (!lines.length) continue;
            for (const side of ['front', 'back'] as const)
              marks.push({
                layer: k,
                mode: 'line',
                color: '#000000',
                side,
                regions: [],
                lines,
                ...(of && { hinge: true }),
              });
          }
        }
        if (!def || (def.mode !== 'fill' && def.mode !== 'line')) continue;
        marks.push({
          layer: k,
          mode: def.mode,
          color: def.color,
          side: def.side ?? 'front',
          regions: l.regions,
          lines: l.lines,
        });
      }
      const flat = {
        name: p.name,
        thickness: p.thickness,
        material: p.material,
        ...(p.paint && { paint: p.paint }),
        ...(p.print && { print: p.print }),
        ...(p.printOn && { printOn: p.printOn }),
        ...(p.printWhole && { printWhole: true }),
        outline: slit,
        ...(marks.length && { marks }),
      };
      for (let i = 0; i < (p.placements?.length ?? p.qty); i++)
        flatParts.push({
          ...flat,
          copy: copyNumber(p, i),
          matrix: placementMatrix({ at: [0, 0, 0], rotate: [0, 0, 0] }),
          placed: false,
        });
      if (p.placements) {
        const seen = new Set<string>();
        p.placements.forEach((placement, i) => {
          const part: AssemblyPart = {
            ...flat,
            copy: copyNumber(p, i),
            matrix: placementMatrix(placement),
            placed: true,
            ...(p.bends && { bends: p.bends }),
            ...(p.folds && { folds: p.folds }),
            ...(p.step && { step: p.step }),
            ...(p.moves && { moves: p.moves }),
            ...(p.stack && { stack: p.stack }),
            ...(p.pressFit && { pressFit: true }),
            ...(p.free && { free: true }),
          };
          placedAt.set(p, [...(placedAt.get(p) ?? []), assembly.length]);
          assembly.push(part);
          const key = part.matrix.map((v) => v.toFixed(6)).join(',');
          if (seen.has(key)) stackedCopies.add(part);
          seen.add(key);
        });
        if (seen.size < p.placements.length)
          warnings.push(
            `Copies of part "${p.name}" are in the same place in the assembly. Give at a list with one placement per copy to spread them out.`,
          );
      } else
        for (let i = 0; i < p.qty; i++)
          loose.push({
            ...flat,
            copy: copyNumber(p, i),
            matrix: placementMatrix({ at: [0, 0, 0], rotate: [0, 0, 0] }),
            placed: false,
            ...(p.step && { step: p.step }),
          });
    }
    // Placed, but with no outline it has no sheet to show: only cut lines,
    // as a living_hinge() or line() alone draws
    else if (p.placements?.length && [...layers.values()].some((l) => l.lines.length))
      warnings.push(
        `Part "${p.name}" has no outline to cut it out, only lines, so it is not in the assembly. Draw its outline too, as rect() under living_hinge(), or use flex_rect().`,
      );
    const split = pieces(material);
    const n = split.length;
    // pieces = "any" or the number it cuts into: meant to be loose
    if (typeof p.pieces === 'number' && n > 0 && n !== p.pieces)
      warnings.push(
        `Part "${p.name}" cuts into ${n} separate piece${n > 1 ? 's' : ''}, not the ${p.pieces} its pieces = says.`,
      );
    else if (n > 1 && p.pieces === undefined) {
      // Say where the smaller pieces are, the biggest being the part
      const size = (g: ReturnType<typeof pieces>[number]) => g.reduce((a, r) => a + area(r), 0);
      const stray = [...split].sort((a, b) => size(b) - size(a)).slice(1, 4);
      const where = stray
        .map((g) => {
          const [x0, y0, x1, y1] = layerBounds(new Map([['cut', { regions: g, lines: [] }]]))!;
          return `[${round2(x0)}, ${round2(y0)}] to [${round2(x1)}, ${round2(y1)}]`;
        })
        .join(', ');
      warnings.push(
        `Part "${p.name}" cuts into ${n} separate pieces. Join them, or make them separate parts. The smaller ${n === 2 ? 'one is' : 'ones are'} at ${where}${n > 4 ? ' and more' : ''}, in the part's coordinates.`,
      );
    }
    let cutLength = 0;
    for (const [k, l] of layers)
      if (mode(k) === 'cut') {
        for (const r of l.regions) cutLength += perimeter(r, true);
        for (const r of l.lines) cutLength += perimeter(r, false);
      }
    const b = layerBounds(layers) ?? [0, 0, 0, 0];
    const kerf = options.kerf ?? p.kerf;
    if (!(Number.isFinite(kerf) && kerf >= 0))
      throw new KerfError('$kerf must be a number, 0 or more');
    if (!(Number.isFinite(p.thickness) && p.thickness > 0))
      throw new KerfError('$thickness must be a positive number');
    const info: PartInfo = {
      name: p.name,
      qty: p.qty,
      width: round2(b[2] - b[0]),
      height: round2(b[3] - b[1]),
      pieces: n,
      cutLength: Math.round(cutLength),
      thickness: p.thickness,
      kerf,
      material: p.material,
      ...(p.paint && { paint: p.paint }),
      ...(p.stack && { stack: p.stack }),
      ...(p.glue && { glued: p.glue.host }),
      ...(p.mirrored && { mirrored: true }),
      ...(p.copies && { copies: p.copies }),
      ...(p.joins && { joins: p.joins }),
      ...(number !== undefined && { label: number }),
    };
    if (analysis)
      analysis.parts.push({
        name: p.name,
        kerf,
        qty: p.qty,
        ...(p.stack && { stack: p.stack }),
        ...(p.glue && { glue: p.glue }),
        ...(p.on && { on: p.on }),
        cutRegions: material.map((r) => r.map(([x, y]): [number, number] => [x, y])),
        cutLines: [...layers]
          .filter(([k]) => mode(k) === 'cut')
          .flatMap(([, l]) => l.lines.map((r) => r.map(([x, y]): [number, number] => [x, y]))),
      });
    if (kerf > 0)
      for (const [k, l] of layers)
        if (mode(k) === 'cut') {
          const before = l.regions.filter((r) => area(r) < 0);
          l.regions = offset(l.regions, kerf / 2, 'round', Math.min(0.01, kerf / 20));
          const after = l.regions.filter((r) => area(r) < 0);
          const closed = before.length - after.length;
          if (closed > 0) {
            // The holes whose middle no hole is round any more
            const mid = (r: [number, number][]) => {
              const [x0, y0, x1, y1] = layerBounds(
                new Map([['cut', { regions: [r], lines: [] }]]),
              )!;
              return [(x0 + x1) / 2, (y0 + y1) / 2] as [number, number];
            };
            const lost = before
              .map(mid)
              .filter(([x, y]) => !after.some((h) => inPoly(h, x, y)))
              .slice(0, 3)
              .map(([x, y]) => `[${round2(x)}, ${round2(y)}]`);
            warnings.push(
              `Part "${p.name}": ${closed} hole${closed === 1 ? ' is' : 's are'} narrower than the ${kerf} mm kerf and will not be cut${lost.length ? `, at ${lost.join(', ')}${closed > lost.length ? ' and more' : ''} in the part's coordinates` : ''}.`,
            );
          }
        }
    infos.push(info);
    ready.push({ info, layers, copy: (i) => copyNumber(p, i) });
  }

  // What each placed part is glued on, as glueOn() put it there: layer k
  // of a stack on the stack's first layer, which is on the host's
  // placement it was moved with
  // A stack split into a part per layer is one stack again here, its
  // layers' placements back in the order the stack had them
  const logicalAt = new Map<PartShape, number[]>();
  for (const [p, at] of placedAt) {
    if (!p.layerOf) {
      logicalAt.set(p, at);
      continue;
    }
    const { part, k } = p.layerOf;
    const n = part.stack ?? 1;
    const list = logicalAt.get(part) ?? [];
    at.forEach((index, j) => (list[j * n + k] = index));
    logicalAt.set(part, list);
  }
  for (const [p, at] of logicalAt) {
    const stack = p.stack ?? 1;
    const host = p.glue && [...logicalAt.keys()].find((q) => q.name === p.glue!.host && q !== p);
    const hostAt = host ? logicalAt.get(host) : undefined;
    const per = at.length / stack;
    at.forEach((index, i) => {
      const k = i % stack;
      const on =
        k > 0 ? at[i - k] : host && hostAt?.[hostLayer(host, p, Math.floor(i / stack), per)];
      if (on !== undefined) assembly[index].glued = on;
    });
  }
  glueMoves(assembly);

  const pieceOf = new Map<AssemblyPart, AssemblyPart>();
  const solids = assembly
    .filter((part) => !stackedCopies.has(part))
    .flatMap((part) => {
      const list = bentPieces(part);
      for (const q of list) pieceOf.set(q, part);
      return list;
    });
  const { found: allClashes, complete } = collisions(solids, limits.maxCollisionPairs);
  // Pieces of one bent part meet only through its hinge, and an inlay
  // presses into the part it is glued on
  const pressed = (a: AssemblyPart, b: AssemblyPart) =>
    !!a.pressFit && a.glued !== undefined && assembly[a.glued] === b;
  const clashes = allClashes
    .filter(([a, b]) => pieceOf.get(a) !== pieceOf.get(b))
    .filter(([a, b]) => {
      const [pa, pb] = [pieceOf.get(a) ?? a, pieceOf.get(b) ?? b];
      return !pressed(pa, pb) && !pressed(pb, pa);
    })
    .map(([a, b, at]) => [pieceOf.get(a) ?? a, pieceOf.get(b) ?? b, at, a, b] as const)
    .filter(([a, b], i, all) => all.findIndex(([c, d]) => c === a && d === b) === i);
  if (!complete)
    warnings.push(
      `The assembly has more than ${limits.maxCollisionPairs} pairs of touching parts, the limit, so only those were checked for collisions.`,
    );
  for (const [a, b, p, pa, pb] of clashes.slice(0, 5)) {
    // Where: a point inside the overlap, central to it
    const at = (overlapPoint(pa, pb) ?? p).map(round2);
    warnings.push(
      `Parts "${a.name}"${a.copy > 1 ? ` (copy ${a.copy})` : ''} and "${b.name}"${b.copy > 1 ? ` (copy ${b.copy})` : ''} collide in the assembly, around [${at.join(', ')}]. Check their edges and where they are placed.`,
    );
  }
  if (clashes.length > 5)
    warnings.push(`${clashes.length - 5} more pairs of parts collide in the assembly.`);
  // Opening the model: the parts that move must not run into the others
  warnings.push(
    ...openingClashes(
      solids,
      (q) => pieceOf.get(q) ?? q,
      (a, b) => pressed(a, b) || pressed(b, a) || clashes.some(([c, d]) => c === a && d === b),
      limits.maxCollisionPairs,
      res.stages,
    ),
  );
  // A part that touches nothing hangs in mid air
  {
    const names = floating(solids, (q) => pieceOf.get(q) ?? q, res.hardware);
    if (names.length)
      warnings.push(
        `${names.length === 1 ? 'Part' : 'Parts'} ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''} ${names.length === 1 ? 'touches' : 'touch'} nothing in the assembly: no other part, no hardware, and not the ground the model stands on. Check ${names.length === 1 ? 'its' : 'their'} \`at\`, or give ${names.length === 1 ? 'it' : 'them'} \`loose = true\` if ${names.length === 1 ? 'it is' : 'they are'} meant to lie loose.`,
      );
  }
  // $stands = true: a model meant to stand tips over if its weight is not
  // over what it stands on
  if (g('$stands') === true) {
    const tip = tipping(
      assembly.filter((p) => !stackedCopies.has(p)),
      res.hardware,
      toNumber(g('$density') ?? 0.6),
    );
    if (tip) warnings.push(tip);
  }
  hiddenFillWarnings(hidden, warnings);
  if (assembly.length && loose.length) {
    const names = [...new Set(loose.map((p) => `"${p.name}"`))];
    warnings.push(
      `${names.length === 1 ? 'Part' : 'Parts'} ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''} ${names.length === 1 ? 'has' : 'have'} no at or rotate, so ${names.length === 1 ? 'it lies' : 'they lie'} flat beside the assembly.`,
    );
    assembly.push(...besideAssembly(assembly, loose));
  }

  let outputPoints = 0;
  for (const r of ready) {
    let n = 0;
    for (const l of r.layers.values()) {
      for (const p of l.regions) n += p.length;
      for (const p of l.lines) n += p.length;
    }
    outputPoints += n * r.info.qty;
  }
  if (outputPoints > limits.maxOutputPoints)
    throw new KerfError(
      `The files would have ${outputPoints} points, more than the limit of ${limits.maxOutputPoints}. Use fewer copies or simpler shapes.`,
    );

  const sheetSize = (options.sheet ??
    (res.globals.vars.has('$sheet') ? g('$sheet') : (options.defaultSheet ?? g('$sheet')))) as [
    number,
    number,
  ];
  if (
    !Array.isArray(sheetSize) ||
    !(Number.isFinite(sheetSize[0]) && sheetSize[0] > 0) ||
    !(Number.isFinite(sheetSize[1]) && sheetSize[1] > 0)
  )
    throw new KerfError('$sheet must be [width, height], both more than 0');
  const gap = options.gap ?? toNumber(g('$gap') ?? 3);
  const margin = options.margin ?? gap;
  if (!(Number.isFinite(gap) && gap >= 0)) throw new KerfError('$gap must be a number, 0 or more');
  if (!(Number.isFinite(margin) && margin >= 0))
    throw new KerfError('margin must be a number, 0 or more');
  const nest = options.nest ?? g('$nest') === true;
  const layoutMode = options.layout ?? (g('$layout') === 'none' ? 'none' : 'pack');
  // Fills first and lines over them, whatever order the layers were first
  // used in, so a line layer is never covered by a later fill
  const custom = [...defs.keys()].filter((k) => !['engrave', 'score', 'cut', 'guide'].includes(k));
  // A layer's order puts it among the others; at the same order fills go
  // under lines
  const rank = (k: string) => (defs.get(k)?.order ?? 0) * 2 + (mode(k) === 'fill' ? 0 : 1);
  const order = [
    'engrave',
    ...custom
      .map((k, i) => [k, i] as const)
      .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
      .map(([k]) => k),
    'score',
    'cut',
    'guide',
  ];
  // Each layer's back-face twin follows it, in its own job
  const allLayers = order.map((k) => defs.get(k)!).filter((l) => l && l.mode !== 'paint');
  const layerList = allLayers.filter((l) => l.side !== 'back');
  const backList = [...allLayers.filter((l) => l.side === 'back')];
  const registration = g('$registration') === true;
  if (registration && !defs.has('registration'))
    defs.set('registration', { name: 'registration', mode: 'fill', color: '#000000' });
  if (registration && !layerList.some((l) => l.name === 'registration'))
    layerList.push(defs.get('registration')!);

  const sheets: Sheet[] = [];
  const flipY: Matrix = [1, 0, 0, -1, 0, 0];
  const exportBounds = (layers: Map<string, Layer>) => layerBounds(layers) ?? [0, 0, 0, 0];
  const moved = (layers: Map<string, Layer>, m: Matrix) =>
    transform({ layers, parts: [] }, m).layers;

  // Parts of each material and thickness are a sheet of their own
  const groups = new Map<string, typeof ready>();
  for (const r of ready) {
    const key = `${r.info.material}|${r.info.thickness}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  if (layoutMode === 'none') {
    // Each sheet keeps the parts where the program drew them
    for (const group of groups.values()) {
      const items: Placed[] = [];
      for (const r of group)
        for (let c = 0; c < r.info.qty; c++)
          items.push({
            part: r.info.name,
            copy: r.copy(c),
            layers: moved(r.layers, flipY),
            rotated: false,
          });
      const all = new Map<string, Layer>();
      for (const it of items)
        for (const [k, l] of it.layers) {
          const t = all.get(k) ?? { regions: [], lines: [] };
          for (const p of l.regions) t.regions.push(p);
          for (const p of l.lines) t.lines.push(p);
          all.set(k, t);
        }
      const b = exportBounds(all);
      const shift: Matrix = [1, 0, 0, 1, margin - b[0], margin - b[1]];
      for (const it of items) {
        it.layers = moved(it.layers, shift);
        it.offset = [shift[4], shift[5]];
      }
      sheets.push(
        finishSheet(items, b[2] - b[0] + 2 * margin, b[3] - b[1] + 2 * margin, group[0].info),
      );
    }
    if (!groups.size) sheets.push(finishSheet([], 2 * margin, 2 * margin, undefined));
  } else {
    for (const group of groups.values()) {
      const [W, H] = sheetSize;
      const queue: {
        info: PartInfo;
        layers: Map<string, Layer>;
        w: number;
        h: number;
        copy: number;
        rotated: boolean;
        inner?: Nested[];
      }[] = [];
      for (const r of group) {
        let layers = moved(r.layers, flipY);
        let b = exportBounds(layers);
        let w = b[2] - b[0],
          h = b[3] - b[1];
        let rotated = false;
        if (
          (w > W - 2 * margin || h > H - 2 * margin) &&
          h <= W - 2 * margin &&
          w <= H - 2 * margin
        ) {
          layers = moved(layers, [0, 1, -1, 0, 0, 0]);
          b = exportBounds(layers);
          w = b[2] - b[0];
          h = b[3] - b[1];
          rotated = true;
        }
        if (w > W - 2 * margin || h > H - 2 * margin)
          warnings.push(
            `Part "${r.info.name}" (${round2(w)} x ${round2(h)} mm) is bigger than the ${W} x ${H} mm sheet.`,
          );
        layers = moved(layers, [1, 0, 0, 1, -b[0], -b[1]]);
        for (let c = 0; c < r.info.qty; c++)
          queue.push({ info: r.info, layers, w, h, copy: r.copy(c), rotated });
      }
      const bySize = (a: { w: number; h: number }, b: { w: number; h: number }) =>
        b.h - a.h || b.w - a.w;
      // How many sheets the rows below take for a list, to choose a layout
      const sheetsFor = (list: { w: number; h: number }[]) => {
        let n = 0,
          x = margin,
          y = margin,
          shelf = 0,
          any = false;
        for (const q of list) {
          if (x > margin && x + q.w > W - margin) {
            x = margin;
            y += shelf + gap;
            shelf = 0;
          }
          if (any && y + q.h > H - margin) {
            n++;
            [x, y, shelf] = [margin, margin, 0];
          }
          any = true;
          x += q.w + gap;
          shelf = Math.max(shelf, q.h);
        }
        return n + (any ? 1 : 0);
      };
      queue.sort(bySize);
      // Curved copies in rows head to tail, kept only when that takes
      // fewer sheets
      const rows = pairHeadToTail(queue, gap, (k) => mode(k) === 'cut', [
        W - 2 * margin,
        H - 2 * margin,
      ]).sort(bySize);
      const chosen =
        rows.length < queue.length && sheetsFor(rows) < sheetsFor(queue) ? rows : queue;
      const packed = nest ? nestInHoles(chosen, gap, (k) => mode(k) === 'cut') : chosen;
      let items: Placed[] = [];
      let x = margin,
        y = margin,
        shelf = 0,
        usedW = 0,
        usedH = 0;
      const flush = () => {
        if (items.length && sheets.length >= limits.maxSheets)
          throw new KerfError(
            `The parts need more than ${limits.maxSheets} sheets, the limit. Use fewer copies or a bigger $sheet.`,
          );
        if (items.length)
          sheets.push(
            finishSheet(
              items,
              Math.max(usedW + margin, 1),
              Math.max(usedH + margin, 1),
              group[0].info,
            ),
          );
        items = [];
        x = margin;
        y = margin;
        shelf = 0;
        usedW = 0;
        usedH = 0;
      };
      for (const q of packed) {
        if (x > margin && x + q.w > W - margin) {
          x = margin;
          y += shelf + gap;
          shelf = 0;
        }
        if (items.length && y + q.h > H - margin) flush();
        items.push({
          part: q.info.name,
          copy: q.copy,
          layers: moved(q.layers, [1, 0, 0, 1, x, y]),
          rotated: q.rotated,
        });
        for (const n of q.inner ?? [])
          items.push({
            part: n.item.info.name,
            copy: n.item.copy,
            layers: moved(n.item.layers, [1, 0, 0, 1, x + n.dx, y + n.dy]),
            rotated: n.item.rotated,
          });
        usedW = Math.max(usedW, x + q.w);
        usedH = Math.max(usedH, y + q.h);
        x += q.w + gap;
        shelf = Math.max(shelf, q.h);
      }
      flush();
    }
  }

  function finishSheet(items: Placed[], width: number, height: number, info?: PartInfo): Sheet {
    const w = round2(width),
      h = round2(height);
    // Print and cut: three squares in the corners for the cutter to find
    if (registration) {
      const m = Math.min(5, margin - 1);
      if (!(m >= 2)) warnings.push('Registration marks need $gap of 3 or more round the sheet.');
      else {
        const sq = (x: number, y: number): [number, number][] => [
          [x, y],
          [x + m, y],
          [x + m, y + m],
          [x, y + m],
        ];
        items = [
          ...items,
          {
            part: 'registration',
            copy: 1,
            layers: new Map([
              [
                'registration',
                { regions: [sq(0.5, 0.5), sq(w - 0.5 - m, 0.5), sq(0.5, h - 0.5 - m)], lines: [] },
              ],
            ]),
            rotated: false,
          },
        ];
      }
    }
    const hasBack = items.some((it) => backList.some((l) => it.layers.has(l.name)));
    // The back job: the sheet turned over left to right
    const turned = hasBack
      ? items.map((it) => ({ ...it, layers: moved(it.layers, [-1, 0, 0, 1, w, 0]) }))
      : [];
    return {
      width: w,
      height: h,
      material: info?.material ?? 'material',
      thickness: info?.thickness ?? 0,
      items,
      paths: layerPaths(items, layerList),
      svg: toSvg(items, w, h, layerList),
      dxf: toDxf(items, w, h, layerList),
      ...(hasBack && {
        back: {
          paths: layerPaths(turned, backList),
          svg: toSvg(turned, w, h, backList),
          dxf: toDxf(turned, w, h, backList),
        },
      }),
    };
  }

  const single = sheets.length === 1 ? sheets[0] : undefined;
  const stacked = single
    ? []
    : sheets.flatMap((s, i) => {
        const dy = sheets.slice(0, i).reduce((acc, p) => acc + p.height + 10, 0);
        return s.items.map((it) => ({ ...it, layers: moved(it.layers, [1, 0, 0, 1, 0, dy]) }));
      });
  const width = round2(Math.max(1, ...sheets.map((s) => s.width)));
  const height = round2(
    Math.max(1, sheets.reduce((acc, s) => acc + s.height, 0) + 10 * Math.max(0, sheets.length - 1)),
  );
  const svg = single ? single.svg : toSvg(stacked, width, height, layerList);
  const paths = single ? single.paths : layerPaths(stacked, layerList);
  const fileView = g('$view');
  const view = fileView === 'assembled' || fileView === 'apart' ? fileView : undefined;
  if (fileView !== undefined && !view)
    warnings.push('$view must be "assembled" or "apart"; it is left for the viewer to choose.');
  const fileFront = g('$front');
  const front = FRONTS.find((f) => f === fileFront);
  if (fileFront !== undefined && !front)
    warnings.push('$front must be "-y", "+y", "-x" or "+x"; the front is taken to be "-y".');

  return {
    sheets,
    width: single?.width ?? width,
    height: single?.height ?? height,
    paths,
    svg,
    parts: infos,
    assembly,
    flat: flatParts,
    layers: [...layerList, ...backList],
    warnings,
    echoes: res.echoes,
    ...(analysis && { analysis }),
    hardware: res.hardware,
    lights: res.lights,
    steps: res.steps,
    stages: res.stages,
    ...(view && { view }),
    ...(front && { front }),
  };
}

// Whether a model stands: its weight's centre (parts of `density` g/cm3,
// hardware with a mass) over the outline of what touches the ground, the
// lowest points of it. A warning when it is not.
function tipping(
  assembly: AssemblyPart[],
  hardware: HardwareItem[],
  density: number,
): string | undefined {
  const pieces = assembly.filter((p) => p.placed).flatMap((p) => bentPieces(p));
  if (!pieces.length) return undefined;
  const world = (m: number[], [x, y, z]: [number, number, number]): [number, number, number] => [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ];
  let mass = 0;
  const com: [number, number, number] = [0, 0, 0];
  let low = Infinity;
  const points: [number, number, number][] = [];
  for (const p of pieces) {
    const { area: a, centroid } = regionMoments(p.outline);
    if (!(a > 0)) continue;
    const m = a * p.thickness * density * 1e-3;
    const c = world(p.matrix, [centroid[0], centroid[1], p.thickness / 2]);
    for (let k = 0; k < 3; k++) com[k] += c[k] * m;
    mass += m;
    for (const r of p.outline)
      for (const [x, y] of r)
        for (const z of [0, p.thickness]) {
          const w = world(p.matrix, [x, y, z]);
          points.push(w);
          low = Math.min(low, w[2]);
        }
  }
  for (const h of hardware) {
    if (!(h.mass && h.mass > 0)) continue;
    const c: [number, number, number] = [0, 1, 2].map((k) => (h.from[k] + h.to[k]) / 2) as [
      number,
      number,
      number,
    ];
    for (let k = 0; k < 3; k++) com[k] += c[k] * h.mass;
    mass += h.mass;
  }
  if (!(mass > 0) || !points.length) return undefined;
  const at = com.map((v) => v / mass);
  // What stands on the ground: the points within 0.5 mm of the lowest
  const feet = points.filter((q) => q[2] <= low + 0.5).map(([x, y]) => [x, y] as [number, number]);
  const hull = convexHull(feet);
  const inside = (q: [number, number]) => {
    if (hull.length < 3) return false;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      if (
        (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) <
        -0.5 * Math.hypot(b[0] - a[0], b[1] - a[1])
      )
        return false;
    }
    return true;
  };
  if (inside([at[0], at[1]])) return undefined;
  return `The model tips over: its weight's centre, at [${round2(at[0])}, ${round2(at[1])}, ${round2(at[2])}], is not over what it stands on. Widen its base or move weight over it.`;
}

// The convex hull of points, counter-clockwise
function convexHull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0)
      lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0)
      upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// The length of material a line x = c (or y = c, `axis` 1) crosses, as
// segments [from, to] along the other axis
function crossings(material: Poly2[], c: number, axis: 0 | 1): [number, number][] {
  const hits: number[] = [];
  for (const r of material)
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      if (a[axis] > c !== b[axis] > c) {
        const t = (c - a[axis]) / (b[axis] - a[axis]);
        hits.push(a[1 - axis] + t * (b[1 - axis] - a[1 - axis]));
      }
    }
  hits.sort((u, v) => u - v);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i], hits[i + 1]]);
  return out;
}

// A jigsaw knob on the line `axis` = c at `at` along it, sticking out to
// the + side, `k` mm across, grown by `grow`
function knobShape(c: number, at: number, k: number, axis: 0 | 1, grow: number): Poly2[] {
  const neck: Poly2 = [
    [c - 0.3 * k, at - 0.22 * k],
    [c + 0.4 * k, at - 0.22 * k],
    [c + 0.4 * k, at + 0.22 * k],
    [c - 0.3 * k, at + 0.22 * k],
  ];
  const head: Poly2 = Array.from({ length: 48 }, (_, i) => {
    const a = (2 * Math.PI * i) / 48;
    return [c + 0.58 * k + 0.32 * k * Math.cos(a), at + 0.32 * k * Math.sin(a)] as [number, number];
  });
  let shape = union([neck, head]);
  if (grow) shape = offset(shape, grow, 'round');
  return axis === 0
    ? shape
    : shape.map((r) => r.map(([u, v]) => [v, u] as [number, number]).reverse());
}

// Where to cut a span lo to hi into pieces no longer than `max`: each cut
// where the line crosses the least material, and above all the least
// engraving (`marks`), in the window that leaves the rest able to fit
function cutsAlong(
  material: Poly2[],
  marks: Poly2[],
  lo: number,
  hi: number,
  max: number,
  axis: 0 | 1,
): number[] {
  const n = Math.ceil((hi - lo) / max - 1e-9);
  const cuts: number[] = [];
  let from = lo;
  for (let i = 1; i < n; i++) {
    const a = Math.max(from + 1, hi - (n - i) * max);
    const b = Math.min(from + max, hi - 1);
    let best = (a + b) / 2;
    let least = Infinity;
    for (let s = 0; s <= 40; s++) {
      const c = a + ((b - a) * s) / 40;
      const across = (rs: Poly2[]) => crossings(rs, c, axis).reduce((t, [u, v]) => t + v - u, 0);
      const len = across(material) + 5 * across(marks);
      if (len < least - 1e-6) [least, best] = [len, c];
    }
    cuts.push(best);
    from = best;
  }
  return cuts;
}

// A part bigger than `max` cut into pieces that fit, along lines across it
// that cross the least material, each crossing joined by jigsaw knobs
function splitPart(
  p: PartShape,
  mode: (k: string) => string,
  max: [number, number],
  knob: number,
  fitting: number,
  warnings: string[],
  budget: { left: number; max: number },
): PartShape[] {
  const material = union(
    [...p.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions),
  );
  const b = layerBounds(new Map([['cut', { regions: material, lines: [] }]]));
  if (!b) return [p];
  // Each piece's knobs reach past its cut, so a piece is a knob shorter
  const reach = 0.9 * knob;
  const room: [number, number] = [max[0] - reach, max[1] - reach];
  if (!(room[0] > knob && room[1] > knob)) {
    warnings.push(
      `Part "${p.name}": split = [${max.join(', ')}] is too small to cut into pieces with ${knob} mm knobs.`,
    );
    return [p];
  }
  const fits = (axis: 0 | 1) => b[axis + 2] - b[axis] <= max[axis] + 1e-9;
  // Engraving and paint a cut would spoil
  const marks = union(
    [...p.layers].filter(([k]) => mode(k) !== 'cut').flatMap(([, l]) => l.regions),
  );
  const count = (axis: 0 | 1) =>
    fits(axis) ? 1 : Math.ceil((b[axis + 2] - b[axis]) / room[axis] - 1e-9);
  const more = (count(0) * count(1) - 1) * p.qty;
  if (!(more <= budget.left))
    throw new KerfError(
      `Part "${p.name}": split into ${count(0) * count(1)} pieces would make more than ${budget.max} part copies in total, the limit`,
    );
  budget.left -= more;
  const cols = fits(0) ? [] : cutsAlong(material, marks, b[0], b[2], room[0], 0);
  const rows = fits(1) ? [] : cutsAlong(material, marks, b[1], b[3], room[1], 1);
  if (!cols.length && !rows.length) return [p];
  const BIG = 1e6;
  const strip = (lo: number, hi: number, axis: 0 | 1): Poly2[] => [
    axis === 0
      ? [
          [lo, -BIG],
          [hi, -BIG],
          [hi, BIG],
          [lo, BIG],
        ]
      : [
          [-BIG, lo],
          [BIG, lo],
          [BIG, hi],
          [-BIG, hi],
        ],
  ];
  // What lies before cut c on an axis, with the knobs where it crosses
  // `within`: shrunk for the piece before, grown for the piece after, so
  // the knob fits its socket
  const before = (c: number, axis: 0 | 1, grow: number, within: Poly2[]): Poly2[] => {
    const knobs: Poly2[] = [];
    for (const [u, v] of crossings(within, c, axis)) {
      const len = v - u;
      if (len < 1.6 * knob) continue;
      const count = Math.max(1, Math.floor(len / (5 * knob)));
      for (let i = 0; i < count; i++) {
        // Along its stretch, where it covers the least engraving
        const [s0, s1] = [u + (len * i) / count, u + (len * (i + 1)) / count];
        let at = (s0 + s1) / 2;
        if (marks.length) {
          let least = Infinity;
          for (let q = 0; q <= 12; q++) {
            const t = s0 + 0.7 * knob + ((s1 - s0 - 1.4 * knob) * q) / 12;
            const hit = intersection(knobShape(c, t, knob * 1.2, axis, 0), marks).reduce(
              (sum, r) => sum + Math.abs(area(r)),
              0,
            );
            const off = Math.abs(t - (s0 + s1) / 2) * 1e-3;
            if (hit + off < least) [least, at] = [hit + off, t];
          }
        }
        knobs.push(...knobShape(c, at, knob, axis, grow));
      }
    }
    return union([...strip(-BIG, c, axis), ...knobs]);
  };
  // The band between cuts i - 1 and i on an axis, its knobs from the
  // material in `within`
  const band = (cuts: number[], i: number, axis: 0 | 1, within: Poly2[]): Poly2[] => {
    const hiSide =
      i < cuts.length ? before(cuts[i], axis, -fitting / 2, within) : strip(-BIG, BIG, axis);
    return i > 0 ? difference(hiSide, before(cuts[i - 1], axis, fitting / 2, within)) : hiSide;
  };
  const edges = (cuts: number[]) => [-BIG, ...cuts, BIG];
  const [ce, re] = [edges(cols), edges(rows)];
  const names: string[][] = [];
  const out: PartShape[] = [];
  let n = 0;
  for (let j = 0; j <= rows.length; j++)
    for (let i = 0; i <= cols.length; i++) {
      // A column's knobs come from its row's material, a row's from its
      // column's, so each knob lies whole in its own piece
      const rowMaterial = intersection(material, strip(re[j], re[j + 1], 1));
      const colMaterial = intersection(material, strip(ce[i], ce[i + 1], 0));
      const region = intersection(band(cols, i, 0, rowMaterial), band(rows, j, 1, colMaterial));
      const own = intersection(material, region);
      if (!own.length) continue;
      const name = `${p.name} piece ${++n}`;
      (names[j] ??= [])[i] = name;
      const layers = new Map<string, Layer>();
      for (const [k, l] of p.layers) {
        const regions = intersection(l.regions, region);
        const lines = clipLines(l.lines, region, 'inside');
        if (regions.length || lines.length) layers.set(k, { regions, lines });
      }
      out.push({ ...p, name, layers, split: undefined });
    }
  // The pieces each piece joins: those beside it in the grid
  for (const q of out) {
    const j = names.findIndex((row) => row?.includes(q.name));
    const i = names[j].indexOf(q.name);
    q.joins = [names[j][i - 1], names[j][i + 1], names[j - 1]?.[i], names[j + 1]?.[i]].filter(
      (x): x is string => !!x,
    );
  }
  return out;
}

// What named a part that is now split names its pieces: a part glued or
// riding on it goes on the piece under its middle, and slots = [name]
// takes every piece
function piecesFor(
  parts: PartShape[],
  name: string,
  pieces: PartShape[],
  mode: (k: string) => string,
) {
  const cut = (q: PartShape) =>
    [...q.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions);
  const under = (q: PartShape): string => {
    const { area: a, centroid } = regionMoments(union(cut(q)));
    const m = placementMatrix(q.placements?.[0] ?? { at: [0, 0, 0], rotate: [0, 0, 0] });
    const [cx, cy] = a > 0 ? centroid : [0, 0];
    const [x, y] = [m[0] * cx + m[1] * cy + m[3], m[4] * cx + m[5] * cy + m[7]];
    const covers = (r: PartShape) =>
      cut(r).reduce((n, ring) => n + (inPoly(ring, x, y) ? (area(ring) > 0 ? 1 : -1) : 0), 0) > 0;
    return (pieces.find(covers) ?? pieces[0]).name;
  };
  const names = pieces.map((q) => q.name);
  for (const q of parts) {
    if (pieces.includes(q)) continue;
    if (q.glue?.host === name) q.glue = { ...q.glue, host: under(q) };
    if (q.on === name) q.on = under(q);
    if (q.slots?.includes(name)) q.slots = q.slots.flatMap((n) => (n === name ? names : [n]));
  }
}

// Each hanging part swung about the point it hangs from, in its own
// plane, until its weight is straight below, and dropped by its cord; the
// cord goes in the hardware
function hangParts(parts: PartShape[], mode: (k: string) => string, hardware: HardwareItem[]) {
  for (const p of parts) {
    if (!p.hang || !p.placements) continue;
    const material = union(
      [...p.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions),
    );
    const { area: a, centroid } = regionMoments(material);
    const [hx, hy] = p.hang.at;
    const [vx, vy] = a > 0 ? [centroid[0] - hx, centroid[1] - hy] : [0, -1];
    const L = p.hang.cord;
    p.placements = p.placements.map((pl, i) => {
      const m0 = placementMatrix(pl);
      // The world z of the weight's direction after a turn t in the plane is
      // cos t (a vx + b vy) + sin t (b vx - a vy): lowest at this t
      const [ra, rb] = [m0[8], m0[9]];
      const t =
        Math.hypot(ra, rb) < 1e-9 ? 0 : Math.atan2(-(rb * vx - ra * vy), -(ra * vx + rb * vy));
      const [c, s] = [Math.cos(t), Math.sin(t)];
      // Its point at the origin, turned, placed, then dropped by the cord
      const turn = [
        c,
        -s,
        0,
        -(c * hx - s * hy),
        s,
        c,
        0,
        -(s * hx + c * hy),
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1,
      ];
      const matrix = multiply(translation(0, 0, -L), multiply(m0, turn));
      if (L > 0) {
        const top: [number, number, number] = [m0[3], m0[7], m0[11]];
        hardware.push({
          kind: 'cord',
          from: top,
          to: [top[0], top[1], top[2] - L],
          size: 1.5,
          up: [0, 1, 0],
          sides: 12,
          step: p.step ?? 0,
          label: `${p.name}${p.placements!.length > 1 ? ` ${i + 1}` : ''} cord`,
        });
      }
      return { ...pl, matrix };
    });
  }
}

// A slots name: exact, or with * standing for any run of characters
function namePattern(name: string): (s: string) => boolean {
  if (!name.includes('*')) return (s) => s === name;
  const re = new RegExp(
    `^${name
      .split('*')
      .map((k) => k.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
  return (s) => re.test(s);
}

// Cuts the slots part(..., slots = [...]) asks for, where the named
// parts' material passes through each placed copy of the part
// Slots swept along [dx, dy]: each joined to its copy moved that far, as a
// hook's slot grows upward so it can go in and drop
function swept(polys: Poly2[], by?: [number, number]): Poly2[] {
  if (!by || !polys.length || (by[0] === 0 && by[1] === 0)) return polys;
  const out: Poly2[] = [...polys];
  for (const p of polys) {
    const q = p.map(([x, y]): [number, number] => [x + by[0], y + by[1]]);
    out.push(q);
    for (let i = 0; i < p.length; i++) {
      const j = (i + 1) % p.length;
      const quad: Poly2 = [p[i], p[j], q[j], q[i]];
      if (Math.abs(area(quad)) > 1e-9) out.push(area(quad) < 0 ? quad.reverse() : quad);
    }
  }
  return union(out, 'nonzero');
}

// A slot is a hole through the part: no mark is left inside it
function holed(from: Map<string, Layer>, slot: Poly2[]) {
  const layers = new Map(from);
  for (const [k, l] of from)
    layers.set(k, {
      regions: difference(l.regions, slot),
      lines: clipLines(l.lines, slot, 'outside'),
    });
  return layers;
}

function cutSlots(
  parts: PartShape[],
  mode: (k: string) => string,
  warnings: string[],
  hardware: HardwareItem[] = [],
) {
  if (!parts.some((p) => p.slots || p.bores)) return;
  const material = new Map<PartShape, ReturnType<typeof union>>();
  const cutOf = (p: PartShape) => {
    let m = material.get(p);
    if (!m) {
      m = union([...p.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions));
      material.set(p, m);
    }
    return m;
  };
  // A bent part's straight runs, each a solid of its own
  const solids = (p: PartShape): Solid[] =>
    (p.placements ?? []).flatMap((pl) =>
      bentPieces({
        name: p.name,
        copy: 0,
        placed: true,
        matrix: placementMatrix(pl),
        thickness: p.thickness,
        outline: cutOf(p),
        ...(p.bends && { bends: p.bends }),
        ...(p.folds && { folds: p.folds }),
      }).map((q) => ({ matrix: q.matrix, thickness: q.thickness, outline: q.outline })),
    );
  const cuts = new Map<PartShape, ReturnType<typeof union>>();
  const byLayer = new Map<PartShape, Poly2[][]>();
  for (const p of parts) {
    if (!p.slots && !p.bores) continue;
    if (!p.placements) {
      warnings.push(
        `Part "${p.name}" has ${p.slots ? 'slots' : 'bores'} but no at or rotate, so they can't be found.`,
      );
      continue;
    }
    // Rods of hardware by label, or by kind, with the same patterns
    const rods: HardwareItem[] = [];
    for (const name of p.bores ?? []) {
      const out = name.startsWith('!');
      const match = namePattern(out ? name.slice(1) : name);
      const found = hardware.filter((h) => match(h.label ?? '') || match(h.kind));
      if (!found.length && !out)
        warnings.push(`Part "${p.name}": no hardware "${name}" to bore for.`);
      for (const h of found)
        if (out) rods.splice(0, rods.length, ...rods.filter((r) => r !== h));
        else if (!rods.includes(h)) rods.push(h);
    }
    let bored = false;
    // Names, patterns with * (any run of characters), and !name to leave
    // parts out of the patterns before it
    const chosen = new Set<PartShape>();
    for (const name of p.slots ?? []) {
      const out = name.startsWith('!');
      const match = namePattern(out ? name.slice(1) : name);
      const found = parts.filter((q) => q !== p && match(q.name));
      if (!found.length && !out)
        warnings.push(`Part "${p.name}": no part "${name}" to cut slots for.`);
      for (const q of found) out ? chosen.delete(q) : chosen.add(q);
    }
    // Which part each solid is, to name two whose tabs meet in one slot
    const ownerOf = new Map<Solid, string>();
    const others: Solid[] = [...chosen].flatMap((q) =>
      solids(q).map((sd) => (ownerOf.set(sd, q.name), sd)),
    );
    const shared = new Set<string>();
    // Per copy; a bent part's runs each cut the slots on their own stretch
    const each = (p.placements ?? []).map((pl) =>
      union(
        bentPieces({
          name: p.name,
          copy: 0,
          placed: true,
          matrix: placementMatrix(pl),
          thickness: p.thickness,
          outline: cutOf(p),
          ...(p.bends && { bends: p.bends }),
          ...(p.folds && { folds: p.folds }),
        }).flatMap((me) => {
          let cut: Poly2[] = [];
          if (p.slots) {
            // Each part's slots alone, so tabs of two parts landing in one
            // place are named; then all of them, with the clearance
            const own = others.map((o) => slotsFor(me, [o], 0));
            for (let i = 0; i < own.length; i++)
              for (let j = i + 1; j < own.length; j++) {
                const [a, b] = [ownerOf.get(others[i]), ownerOf.get(others[j])];
                if (!own[i].length || !own[j].length || a === b || !a || !b) continue;
                const both = intersection(own[i], own[j]);
                if (both.reduce((t, q) => t + Math.abs(area(q)), 0) > 0.01) {
                  const xs = both.flat().map((q) => q[0]),
                    ys = both.flat().map((q) => q[1]);
                  const [x0, y0, x1, y1] = [
                    Math.min(...xs),
                    Math.min(...ys),
                    Math.max(...xs),
                    Math.max(...ys),
                  ];
                  shared.add(
                    `Tabs of "${a}" and "${b}" meet in the same slot in "${p.name}", at [${round2(x0)}, ${round2(y0)}] to [${round2(x1)}, ${round2(y1)}] in its coordinates. Move one's tabs along the edge.`,
                  );
                }
              }
            const all = own.flat();
            cut = all.length
              ? swept(offset(union(all), (p.clearance ?? 0.1) / 2, 'miter'), p.slotExtra)
              : [];
          }
          // A bore is cut where its rod's hole meets the part's material
          for (const h of rods) {
            const hole = boreFor(me, h, p.fit ?? FITS.turn);
            if (hole && intersection([hole], me.outline).some((q) => Math.abs(area(q)) > 1e-4)) {
              cut.push(hole);
              bored = true;
            }
          }
          return p.bends ? intersection(cut, offset(me.outline, 1, 'miter')) : cut;
        }),
      ),
    );
    // Compared by the area they differ in, so rounding slivers don't count
    const differ = (a: Poly2[], b: Poly2[]) =>
      xor(a, b).reduce((t, q) => t + Math.abs(area(q)), 0) > 1e-3;
    // A stack's layers each cut what passes through them: copy i is layer
    // i % n of its stack
    const n = p.stack ?? 1;
    if (n > 1) {
      const layer = (k: number) => each.filter((_, i) => i % n === k);
      const perLayer = Array.from({ length: n }, (_, k) => union(layer(k).flat()));
      if (perLayer.slice(1).some((r) => differ(perLayer[0], r))) {
        if (
          Array.from({ length: n }, (_, k) => layer(k)).some((l) =>
            l.slice(1).some((r) => differ(l[0], r)),
          )
        )
          warnings.push(
            `Copies of part "${p.name}" meet the parts in slots in different places; they all get every slot. Make them separate parts to cut each its own.`,
          );
        byLayer.set(p, perLayer);
        continue;
      }
    }
    if (each.slice(1).some((r) => differ(each[0], r)))
      warnings.push(
        `Copies of part "${p.name}" meet the parts in slots in different places; they all get every slot. Make them separate parts to cut each its own.`,
      );
    for (const w of shared) warnings.push(w);
    if (p.bores && rods.length && !bored)
      warnings.push(
        `Part "${p.name}": none of ${p.bores.map((n) => `"${n}"`).join(', ')} pass through it, so it has no bores.`,
      );
    const slot = union(each.flat());
    if (!slot.length) {
      // A pattern asks for whatever passes through, which may be nothing,
      // and slots = [] for no part at all
      if (p.slots?.length && !p.slots.some((n) => n.includes('*')))
        warnings.push(
          `Part "${p.name}": none of ${p.slots.map((n) => `"${n}"`).join(', ')} pass through it, so it has no slots.`,
        );
      continue;
    }
    cuts.set(p, slot);
  }
  for (const [p, slot] of cuts) p.layers = holed(p.layers, slot);
  // A stack whose layers meet different parts becomes a part per layer
  for (const [p, perLayer] of byLayer) {
    const n = perLayer.length;
    const split: PartShape[] = perLayer.map((slot, k) => ({
      ...p,
      name: `${p.name}, layer ${k + 1}`,
      qty: p.qty / n,
      layers: slot.length ? holed(p.layers, slot) : p.layers,
      placements: p.placements!.filter((_, i) => i % n === k),
      stack: undefined,
      layerOf: { part: p.layerOf?.part ?? p, k },
    }));
    parts.splice(parts.indexOf(p), 1, ...split);
  }
}

// Halving joints: each part with halving = [...] and every part it names
// take slots where they cross, from opposite sides, meeting halfway
function cutHalvings(parts: PartShape[], mode: (k: string) => string, warnings: string[]) {
  if (!parts.some((p) => p.halving)) return;
  const cutOf = (p: PartShape) =>
    union([...p.layers].filter(([k]) => mode(k) === 'cut').flatMap(([, l]) => l.regions));
  const solids = (p: PartShape): Solid[] => {
    const outline = cutOf(p);
    return (p.placements ?? []).map((pl) => ({
      matrix: placementMatrix(pl),
      thickness: p.thickness,
      outline,
    }));
  };
  // Per part, the slots for each copy in its own coordinates
  const cuts = new Map<PartShape, Poly2[][]>();
  const add = (p: PartShape, copy: number, polys: Poly2[]) => {
    const list = cuts.get(p) ?? (p.placements ?? []).map(() => [] as Poly2[]);
    list[copy].push(...polys);
    cuts.set(p, list);
  };
  for (const p of parts) {
    if (!p.halving) continue;
    if (!p.placements) {
      warnings.push(
        `Part "${p.name}" has halving but no at or rotate, so the crossings can't be found.`,
      );
      continue;
    }
    const chosen = new Set<PartShape>();
    for (const name of p.halving) {
      const out = name.startsWith('!');
      const match = namePattern(out ? name.slice(1) : name);
      // A stack split into its layers is still found by its own name
      const found = parts.filter(
        (q) => q !== p && (match(q.name) || (q.layerOf && match(q.layerOf.part.name))),
      );
      if (!found.length && !out)
        warnings.push(`Part "${p.name}": no part "${name}" to halve with.`);
      for (const q of found) out ? chosen.delete(q) : chosen.add(q);
    }
    let crossed = 0,
      thin = 0;
    const mine = solids(p);
    for (const q of chosen) {
      if (p.bends || q.bends) {
        warnings.push(`Parts "${p.name}" and "${q.name}": halving joints can't go in a bent part.`);
        continue;
      }
      if (!q.placements) continue;
      const theirs = solids(q);
      mine.forEach((a, i) =>
        theirs.forEach((b, j) => {
          const h = halvingFor(a, b, p.clearance ?? 0.1);
          thin += h.thin;
          if (h.a.length) {
            crossed++;
            add(p, i, h.a);
            add(q, j, h.b);
          }
        }),
      );
    }
    if (thin)
      warnings.push(
        `Part "${p.name}": ${thin} crossing${thin === 1 ? '' : 's'} too narrow to halve, left whole.`,
      );
    if (!crossed && chosen.size && !p.halving.some((n) => n.includes('*')))
      warnings.push(
        `Part "${p.name}" crosses none of ${p.halving.map((n) => `"${n}"`).join(', ')}, so it has no halving slots.`,
      );
  }
  for (const [p, perCopy] of cuts) {
    const each = perCopy.map((c) => union(c));
    if (
      each.slice(1).some((r) => xor(each[0], r).reduce((t, q) => t + Math.abs(area(q)), 0) > 1e-3)
    )
      warnings.push(
        `Copies of part "${p.name}" are halved in different places; they all get every slot. Make them separate parts to cut each its own.`,
      );
    p.layers = holed(p.layers, union(each.flat()));
  }
}

// Parts glued onto a bent part, given by on = "name", move with the run
// of it they sit on
// Moves each part with `on = "host"` with the straight run of the bent host
// it sits on: its placements become the ridden ones
function rideFirst(parts: PartShape[], mode: (k: string) => string, warnings: string[]) {
  const warned = new Set<string>();
  for (const r of parts) {
    if (r.on === undefined || !r.placements?.length) continue;
    const host = r.on;
    const hosts = parts
      .filter((q) => q.name === host && q.placements?.length)
      .flatMap((q) =>
        q.placements!.map((pl, i) => ({ q, m: placementMatrix(pl), copy: copyNumber(q, i) })),
      );
    // All copies of this rider, a mirrored copy being a part of its own
    const copies = parts
      .filter((q) => q.name === r.name && q.on === host)
      .reduce((n, q) => n + (q.placements?.length ?? 0), 0);
    if (!hosts.length) {
      if (!warned.has(host))
        warnings.push(`Part "${r.name}" is on "${host}", which is not a placed part.`);
      warned.add(host);
      continue;
    }
    // The middle of the rider's material, to find the run it sits on
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [k, l] of r.layers)
      if (mode(k) === 'cut')
        for (const ring of l.regions)
          for (const [x, y] of ring) {
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x);
            y1 = Math.max(y1, y);
          }
    if (!(x1 >= x0)) continue;
    const [cx, cy, cz] = [(x0 + x1) / 2, (y0 + y1) / 2, r.thickness / 2];
    r.placements = r.placements.map((pl, i) => {
      // Rider copy k on host copy k when there are as many of each, or all
      // on the first
      const mine = copyNumber(r, i);
      const h = (hosts.length === copies && hosts.find((x) => x.copy === mine)) || hosts[0];
      if (!h.q.bends?.length) return pl;
      const m = placementMatrix(pl);
      const world = [
        m[0] * cx + m[1] * cy + m[2] * cz + m[3],
        m[4] * cx + m[5] * cy + m[6] * cz + m[7],
        m[8] * cx + m[9] * cy + m[10] * cz + m[11],
      ];
      const inv = invert(h.m);
      const lx = inv[0] * world[0] + inv[1] * world[1] + inv[2] * world[2] + inv[3];
      const run = bendRuns(h.q.bends, h.q.thickness)[runOf(h.q.bends, lx)];
      return { ...pl, matrix: multiply(h.m, multiply(run, multiply(inv, m))) };
    });
  }
}

interface Nested {
  item: {
    info: PartInfo;
    layers: Map<string, Layer>;
    w: number;
    h: number;
    copy: number;
    rotated: boolean;
  };
  dx: number;
  dy: number;
}

// Packs smaller parts into the holes of bigger ones, biggest first, and a
// part nested in a hole offers its own holes in turn: rings in rings. The
// queue comes biggest first; the parts left outside are returned, each
// with the ones nested in it.
function nestInHoles<
  T extends { layers: Map<string, Layer>; w: number; h: number; inner?: Nested[] },
>(queue: T[], gap: number, isCut: (k: string) => boolean): T[] {
  type Free = { host: T; ox: number; oy: number; region: Poly2[] };
  const free: Free[] = [];
  const holesOf = (q: T): Poly2[] => {
    const holes: Poly2[] = [];
    for (const [k, l] of q.layers)
      if (isCut(k)) for (const r of l.regions) if (area(r) < 0) holes.push([...r].reverse());
    return holes.length ? offset(union(holes), -gap, 'miter') : [];
  };
  const inside = (region: Poly2[], x: number, y: number) => {
    let w = 0;
    for (const p of region)
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [ax, ay] = p[j],
          [bx, by] = p[i];
        if (ay <= y) {
          if (by > y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) > 0) w++;
        } else if (by <= y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) < 0) w--;
      }
    return w !== 0;
  };
  // A part's outside: its cut outlines with the holes filled
  const outsideOf = (q: T): Poly2[] => {
    const outer: Poly2[] = [];
    for (const [k, l] of q.layers)
      if (isCut(k)) for (const r of l.regions) if (area(r) > 0) outer.push(r);
    return union(outer);
  };
  const fit = (region: Poly2[], q: T): [number, number] | undefined => {
    const { w, h } = q;
    const shape = outsideOf(q);
    // A few of its points, to rule out places quickly
    const probes: Poly2 = [];
    for (const p of shape)
      for (let i = 0; i < p.length; i += Math.max(1, Math.floor(p.length / 12))) probes.push(p[i]);
    for (const piece of region) {
      if (area(piece) <= 0) continue;
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of piece) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      if (x1 - x0 < w || y1 - y0 < h) continue;
      const step = Math.max(0.5, Math.min(w, h, x1 - x0 - w + 1, y1 - y0 - h + 1) / 4);
      for (let y = y0; y <= y1 - h + 1e-9; y += step)
        for (let x = x0; x <= x1 - w + 1e-9; x += step) {
          if (!probes.every(([px, py]) => inside(region, px + x, py + y))) continue;
          const there = shape.map((p) => p.map(([px, py]): [number, number] => [px + x, py + y]));
          if (difference(there, region).reduce((a, p) => a + Math.abs(area(p)), 0) < 0.01)
            return [x, y];
        }
    }
    return undefined;
  };
  const out: T[] = [];
  for (const q of queue) {
    let placed = false;
    // A head-to-tail pair carries its twin outside its outline: it isn't
    // fitted into a hole, though it offers its own
    for (const f of q.inner?.length ? [] : free) {
      const at = fit(f.region, q);
      if (!at) continue;
      const [px, py] = at;
      (f.host.inner ??= []).push({
        item: q as unknown as Nested['item'],
        dx: f.ox + px,
        dy: f.oy + py,
      });
      f.region = difference(
        f.region,
        offset(
          outsideOf(q).map((p) => p.map(([a, b]): [number, number] => [a + px, b + py])),
          gap,
          'miter',
        ),
      );
      const own = holesOf(q);
      if (own.length) free.push({ host: f.host, ox: f.ox + px, oy: f.oy + py, region: own });
      placed = true;
      break;
    }
    if (placed) continue;
    out.push(q);
    const own = holesOf(q);
    if (own.length) free.push({ host: q, ox: 0, oy: 0, region: own });
  }
  return out;
}

type Poly2 = [number, number][];

// Copies of one curved part packed in rows, every other one turned 180
// degrees and slid against the one before, when that takes much less room
// than boxes side by side: S-shaped ribs, crescents, L brackets. A row is
// as long as the sheet allows; its copies after the first ride in it as
// nested items
function pairHeadToTail<
  T extends {
    info: PartInfo;
    layers: Map<string, Layer>;
    w: number;
    h: number;
    copy: number;
    rotated: boolean;
    inner?: Nested[];
  },
>(queue: T[], gap: number, isCut: (k: string) => boolean, room: [number, number]): T[] {
  const byPart = new Map<PartInfo, T[]>();
  for (const q of queue) byPart.set(q.info, [...(byPart.get(q.info) ?? []), q]);
  const out: T[] = [];
  const move = (layers: Map<string, Layer>, m: Matrix) =>
    transform({ layers, parts: [] }, m).layers;
  for (const [, list] of byPart) {
    const first = list[0];
    const shape = union(
      [...first.layers]
        .filter(([k]) => isCut(k))
        .flatMap(([, l]) => l.regions.filter((r) => area(r) > 0)),
    );
    // A part that fills most of its box can't save enough to be worth it
    const filled = shape.reduce((t, r) => t + area(r), 0) / (first.w * first.h);
    const row =
      list.length >= 2 && shape.length && filled < 0.75
        ? bestRow(shape, first.w, first.h, gap, room)
        : undefined;
    if (!row) {
      out.push(...list);
      continue;
    }
    // Turned 180 degrees within its own box
    const turned = move(first.layers, [-1, 0, 0, -1, first.w, first.h]);
    for (let i = 0; i < list.length; i += row.n) {
      const group = list.slice(i, i + row.n);
      if (group.length === 1) {
        out.push(group[0]);
        continue;
      }
      const at = row.at.slice(0, group.length);
      const x0 = Math.min(...at.map((p) => p[0])),
        y0 = Math.min(...at.map((p) => p[1]));
      const w = Math.max(...at.map((p) => p[0] + first.w)) - x0,
        h = Math.max(...at.map((p) => p[1] + first.h)) - y0;
      out.push({
        ...group[0],
        layers: move(group[0].layers, [1, 0, 0, 1, at[0][0] - x0, at[0][1] - y0]),
        w,
        h,
        inner: group.slice(1).map((b, k) => ({
          item: { ...b, layers: (k + 1) % 2 ? turned : b.layers } as Nested['item'],
          dx: at[k + 1][0] - x0,
          dy: at[k + 1][1] - y0,
        })),
      });
    }
  }
  return out;
}

// Where copies go in a row, every other one turned 180 degrees, each gap
// clear of the others, for the row that saves most room on two copies;
// none when it saves too little
function bestRow(detail: Poly2[], w: number, h: number, gap: number, room: [number, number]) {
  // Searched with fewer points: each outline simplified, then grown by as
  // much as it may have lost, so it still holds the part
  const tol = 0.25;
  const shape = offset(
    detail.map((r) => simplify(r, tol)).filter((r) => r.length >= 3),
    tol,
    'miter',
  );
  const grown = offset(shape, gap, 'miter');
  const turned = shape.map((p) => p.map(([x, y]): [number, number] => [w - x, h - y]));
  const moved = (s: Poly2[], [dx, dy]: [number, number]) =>
    s.map((p) => p.map(([x, y]): [number, number] => [x + dx, y + dy]));
  const clearOf = (fixed: Poly2[], s: Poly2[]) =>
    !intersection(fixed, s).some((p) => Math.abs(area(p)) > 1e-3);
  // The closest place along a line that stays clear, found by halves
  const slide = (fixed: Poly2[], s: Poly2[], at: (t: number) => [number, number], far: number) => {
    let [lo, hi] = [0, far];
    if (!clearOf(fixed, moved(s, at(hi)))) return undefined;
    if (clearOf(fixed, moved(s, at(lo)))) return at(lo);
    for (let n = 0; n < 10; n++) {
      const mid = (lo + hi) / 2;
      if (clearOf(fixed, moved(s, at(mid)))) hi = mid;
      else lo = mid;
    }
    return at(hi);
  };
  let best: { d: [number, number]; across: boolean; area: number } | undefined;
  for (const across of [false, true])
    for (let k = -10; k <= 10; k++) {
      const off = (k / 10) * (across ? w : h);
      const d = slide(grown, turned, (t) => (across ? [off, t] : [t, off]), (across ? h : w) + gap);
      if (!d) continue;
      const pw = Math.max(w, d[0] + w) - Math.min(0, d[0]),
        ph = Math.max(h, d[1] + h) - Math.min(0, d[1]);
      if (pw > room[0] || ph > room[1]) continue;
      if (pw * ph < 0.85 * 2 * w * h && (!best || pw * ph < best.area))
        best = { d, across, area: pw * ph };
    }
  if (!best) return undefined;
  const { d, across } = best;
  // The next pair repeats a period on: an upright copy slid on past the
  // first pair, then checked against everything before it
  const pair = union([...grown, ...offset(moved(turned, d), gap, 'miter')]);
  const span = across ? h : w;
  const period = slide(
    pair,
    shape,
    (t) => (across ? [0, t] : [t, 0]),
    2 * (span + gap) + Math.abs(across ? d[1] : d[0]),
  );
  const at: [number, number][] = [
    [0, 0],
    [d[0], d[1]],
  ];
  if (period) {
    const fits = (pts: [number, number][]) =>
      Math.max(...pts.map((p) => p[0] + w)) - Math.min(...pts.map((p) => p[0])) <= room[0] &&
      Math.max(...pts.map((p) => p[1] + h)) - Math.min(...pts.map((p) => p[1])) <= room[1];
    for (let i = 2; i < 500; i++) {
      const k = Math.floor(i / 2);
      const p: [number, number] =
        i % 2 ? [d[0] + k * period[0], d[1] + k * period[1]] : [k * period[0], k * period[1]];
      if (!fits([...at, p])) break;
      const mine = moved(i % 2 ? turned : shape, p);
      const others = union(
        at
          .slice(Math.max(0, at.length - 3))
          .map((q, j, arr) => {
            const idx = at.length - arr.length + j;
            return offset(moved(idx % 2 ? turned : shape, q), gap, 'miter');
          })
          .flat(),
      );
      if (!clearOf(others, mine)) break;
      at.push(p);
    }
  }
  return { at, n: at.length };
}

// A closed outline with points dropped while it stays within tol of them
// (Douglas-Peucker), split in two at the point farthest from the first
function simplify(ring: Poly2, tol: number): Poly2 {
  if (ring.length < 8) return ring;
  const open = (pts: Poly2): Poly2 => {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack: [number, number][] = [[0, pts.length - 1]];
    while (stack.length) {
      const [i, j] = stack.pop()!;
      const [ax, ay] = pts[i],
        [bx, by] = pts[j];
      const len = Math.hypot(bx - ax, by - ay);
      let far = -1,
        at = -1;
      for (let k = i + 1; k < j; k++) {
        const [px, py] = pts[k];
        const d = len
          ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len
          : Math.hypot(px - ax, py - ay);
        if (d > far) [far, at] = [d, k];
      }
      if (far > tol) {
        keep[at] = 1;
        stack.push([i, at], [at, j]);
      }
    }
    return pts.filter((_, k) => keep[k]);
  };
  const d0 = (q: [number, number]) => Math.hypot(q[0] - ring[0][0], q[1] - ring[0][1]);
  let mid = 1;
  for (let k = 2; k < ring.length; k++) if (d0(ring[k]) > d0(ring[mid])) mid = k;
  const a = open(ring.slice(0, mid + 1));
  const b = open([...ring.slice(mid), ring[0]]);
  return [...a, ...b.slice(1, -1)];
}

// A copy's number among its part() call's copies, a stack's layers each
// counting as one
function copyNumber(p: PartShape, i: number): number {
  if (!p.copies) return i + 1;
  const stack = p.stack ?? 1;
  return (p.copies[Math.floor(i / stack)] - 1) * stack + (i % stack) + 1;
}

// A fill wholly under the fills of layers stacked above it on the same face
// can't be seen in print: two paint() or tones() calls whose later piece
// went on a layer that comes earlier in the files. The stack is the files'
// order: engrave, then the custom layers by order and first use.
interface HiddenFill {
  part: string;
  layer: string;
  under: string[];
  count: number;
  at: [number, number];
}
function hiddenFills(name: string, layers: Map<string, Layer>, defs: Map<string, LayerDef>) {
  const keys = [...defs.keys()];
  const fills = [...layers.keys()].filter(
    (k) =>
      defs.get(k)?.mode === 'fill' &&
      layers.get(k)!.regions.length &&
      !['score', 'cut', 'guide'].includes(k),
  );
  const out: HiddenFill[] = [];
  if (fills.length < 2) return out;
  const rank = (k: string) =>
    k === 'engrave' ? -Infinity : (defs.get(k)?.order ?? 0) * 2 + keys.indexOf(k) / keys.length;
  fills.sort((a, b) => rank(a) - rank(b));
  for (let i = 0; i < fills.length - 1; i++) {
    const side = defs.get(fills[i])!.side ?? 'front';
    const above = fills.slice(i + 1).filter((k) => (defs.get(k)!.side ?? 'front') === side);
    if (!above.length) continue;
    let found: HiddenFill | undefined;
    for (const piece of pieces(layers.get(fills[i])!.regions)) {
      const size = piece.reduce((a, r) => a + area(r), 0);
      if (!(size > 1e-3)) continue;
      // A hairline under strokes, narrower than 1 mm all along, is
      // what the stroke means to cover
      if (!offset(piece, -0.5, 'round').length) continue;
      // Layer by layer: one union of all their rings lets one layer's
      // holes and another's outlines add up wrong
      let rest = piece;
      for (const k of above) if (rest.length) rest = difference(rest, layers.get(k)!.regions);
      const left = rest.reduce((a, r) => a + area(r), 0);
      if (left > 1e-3 * Math.max(1, size)) continue;
      const meets = above.filter((k) => intersection(piece, layers.get(k)!.regions).length);
      const by = meets.length ? meets : above;
      if (found) {
        found.count++;
        for (const k of by) if (!found.under.includes(k)) found.under.push(k);
        continue;
      }
      const [x0, y0, x1, y1] = layerBounds(new Map([['f', { regions: piece, lines: [] }]]))!;
      found = {
        part: name,
        layer: fills[i],
        under: by,
        count: 1,
        at: [round2((x0 + x1) / 2), round2((y0 + y1) / 2)],
      };
    }
    if (found) out.push(found);
  }
  return out;
}

function hiddenFillWarnings(hidden: HiddenFill[], warnings: string[]) {
  for (const h of hidden.slice(0, 5)) {
    const under = h.under.map((k) => `"${k}"`);
    const list =
      under.length > 1 ? `${under.slice(0, -1).join(', ')} and ${under.at(-1)}` : under[0];
    warnings.push(
      `Part "${h.part}": ${h.count > 1 ? `${h.count} fills` : 'a fill'} on layer "${h.layer}" (${h.count > 1 ? 'the first ' : ''}at [${h.at.join(', ')}]) ${h.count > 1 ? 'lie' : 'lies'} wholly under ${list}, stacked above it in the files: printed, ${h.count > 1 ? 'they' : 'it'} won't show, and engraved, ${h.count > 1 ? 'they burn' : 'it burns'} twice. Draw them in one paint(), or give "${h.layer}" a higher order.`,
    );
  }
  if (hidden.length > 5) {
    const rest = hidden.slice(5);
    const parts = new Set(rest.map((h) => h.part)).size;
    const layers = [...new Set(rest.map((h) => `"${h.layer}"`))];
    warnings.push(
      `Fills are hidden the same way in ${rest.length} more place${rest.length > 1 ? 's' : ''}, on ${parts} part${parts > 1 ? 's' : ''} (layer${layers.length > 1 ? 's' : ''} ${layers.slice(0, 5).join(', ')}${layers.length > 5 ? ' and more' : ''}).`,
    );
  }
}

// Which of the host's placements copy c of a part glued to it goes on: a
// part with as many copies as its host goes one on each, otherwise all on
// the first; and of a stacked host, the layer whose face it is glued to,
// the top of the stack or its bottom
function hostLayer(host: PartShape, glued: PartShape, c: number, copies: number): number {
  const n = host.stack ?? 1;
  const hostCopies = (host.placements?.length ?? 0) / n;
  const at = hostCopies === copies ? c : 0;
  // A stack glued under its own host grows down, its first layer on top
  const down = host.glue?.face === 'bottom';
  const top = glued.glue?.face === 'top';
  return at * n + (top !== down ? n - 1 : 0);
}

// Parts given glue = "host" are placed on the host's top or bottom face:
// their own placement is measured on that face. A glued part with as many
// copies as its host goes one on each; otherwise all go on the first. On a
// stacked host they go on the stack's top or bottom layer.
function glueOn(parts: PartShape[], warnings: string[]) {
  const done = new Set<PartShape>();
  const visit = (p: PartShape, path: PartShape[]): void => {
    if (!p.glue || done.has(p)) return;
    if (path.includes(p)) {
      warnings.push(`Part "${p.name}" is glued in a loop of parts; it is left where it is.`);
      done.add(p);
      return;
    }
    const host = parts.find((q) => q.name === p.glue!.host && q !== p);
    if (!host?.placements) {
      warnings.push(`Part "${p.name}" is glued to "${p.glue.host}", which is not a placed part.`);
      done.add(p);
      return;
    }
    visit(host, [...path, p]);
    const hs = host.placements.map(placementMatrix);
    const z = p.glue.face === 'top' ? host.thickness : -p.thickness;
    const per = p.placements!.length / (p.stack ?? 1);
    p.placements = p.placements!.map((pl, i) => {
      const h = hs[hostLayer(host, p, Math.floor(i / (p.stack ?? 1)), per)];
      return { ...pl, matrix: multiply(h, multiply(translation(0, 0, z), placementMatrix(pl))) };
    });
    done.add(p);
  };
  for (const p of parts) visit(p, []);
}

// A part's number where it has the most room, its glyphs turned so they
// read when the part is turned over
function partLabel(material: Poly2[], text: string, fonts: FontBook, font: string): Poly2[] {
  // The largest circle inside: shrink until one more step leaves nothing
  let lo = 0,
    hi = 50;
  for (let k = 0; k < 14; k++) {
    const r = (lo + hi) / 2;
    if (offset(material, -r, 'round').length) lo = r;
    else hi = r;
  }
  if (lo < 1) return [];
  const core = offset(material, -lo * 0.98, 'round');
  const b = layerBounds(new Map([['cut', { regions: core, lines: [] }]]));
  if (!b) return [];
  // The middle of what is left, or for a ring round a hole a point on it
  let [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const inside = (x: number, y: number) =>
    core.reduce((n, r) => n + (inPoly(r, x, y) ? (area(r) > 0 ? 1 : -1) : 0), 0) > 0;
  if (!inside(cx, cy)) [cx, cy] = core.reduce((a, r) => (area(r) > area(a) ? r : a))[0];
  const size = Math.min(6, Math.max(2, lo * 0.9));
  const glyphs = textRegions(fonts, text, {
    size,
    font,
    halign: 'center',
    valign: 'center',
    spacing: 1,
  });
  // Too wide for the room: smaller
  const g = layerBounds(new Map([['t', { regions: glyphs, lines: [] }]]));
  const k = g ? Math.min(1, (1.6 * lo) / Math.max(g[2] - g[0], 1e-9)) : 1;
  return glyphs.map((r) => r.map(([x, y]): [number, number] => [cx - x * k, cy + y * k]).reverse());
}

function inPoly(p: [number, number][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i],
      [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// A part glued on a moving part moves with it: its own moves, then all its
// host's, leaving out the hinge() and slide() blocks round both, which the
// host's moves already have. A chain of glued parts follows its whole chain.
function glueMoves(assembly: AssemblyPart[]): void {
  const own = assembly.map((p) => p.moves ?? []);
  const key = (m: Move) => JSON.stringify(m);
  const done = new Map<number, Move[]>();
  const resolve = (i: number, seen: Set<number>): Move[] => {
    const known = done.get(i);
    if (known) return known;
    const host = assembly[i].glued;
    let moves = own[i];
    if (host !== undefined && !seen.has(host)) {
      seen.add(i);
      const outer = resolve(host, seen);
      // The blocks round both are at the end of both lists
      let n = 0;
      const h = own[host];
      while (
        n < moves.length &&
        n < h.length &&
        key(moves[moves.length - 1 - n]) === key(h[h.length - 1 - n])
      )
        n++;
      moves = [...moves.slice(0, moves.length - n), ...outer];
    }
    done.set(i, moves);
    return moves;
  };
  assembly.forEach((p, i) => {
    const moves = resolve(i, new Set([i]));
    if (moves.length) p.moves = moves;
    else delete p.moves;
  });
}

// The placed parts that touch nothing: no other part, no hardware, and
// not the ground, which is where the lowest of them is. By their boxes,
// and a gap of up to the part's own thickness (1 mm at least) counts as
// touching: wheels and arms on one axle run a washer apart, and a part
// kept clear of its neighbour is not in mid air. It finds a piece set at
// the wrong height or left behind when its host moved.
type Box3 = ReturnType<typeof worldBox>;
function floating(
  solids: AssemblyPart[],
  partOf: (piece: AssemblyPart) => AssemblyPart,
  hardware: HardwareItem[],
): string[] {
  const placed = solids.filter((q) => partOf(q).placed && q.outline.length);
  const parts = new Set(placed.map(partOf));
  if (parts.size < 2) return [];
  const boxes = placed.map(worldBox);
  const rods = hardware.map((h): Box3 => {
    const r = (Array.isArray(h.size) ? Math.max(...h.size) : h.size) / 2;
    return [
      [0, 1, 2].map((k) => Math.min(h.from[k], h.to[k]) - r) as Box3[0],
      [0, 1, 2].map((k) => Math.max(h.from[k], h.to[k]) + r) as Box3[0],
    ];
  });
  const ground = Math.min(...boxes.map((b) => b[0][2]), ...rods.map((b) => b[0][2]));
  const meet = (a: Box3, b: Box3, near: number) =>
    [0, 1, 2].every((k) => a[0][k] <= b[1][k] + near && b[0][k] <= a[1][k] + near);
  const held = new Set<AssemblyPart>();
  placed.forEach((q, i) => {
    const p = partOf(q);
    if (held.has(p)) return;
    const near = Math.max(1, p.thickness) + 0.01;
    if (
      p.free ||
      boxes[i][0][2] <= ground + near ||
      rods.some((b) => meet(boxes[i], b, near)) ||
      placed.some((o, j) => partOf(o) !== p && meet(boxes[i], boxes[j], near))
    )
      held.add(p);
  });
  const names: string[] = [];
  for (const p of parts)
    if (!held.has(p)) {
      const name = `"${p.name}"${p.copy > 1 ? ` (copy ${p.copy})` : ''}`;
      if (!names.includes(name)) names.push(name);
    }
  return names;
}

// Follow the model as it opens, a little at a time, and find the parts that
// run into one another on the way: a lid that turns down into the box, a
// drawer that slides through a wall. Only parts that move differently can
// meet; `skip` leaves out pairs that may touch or already collide closed.
function openingClashes(
  solids: AssemblyPart[],
  partOf: (piece: AssemblyPart) => AssemblyPart,
  skip: (a: AssemblyPart, b: AssemblyPart) => boolean,
  maxPairs: number,
  stages: string[],
): string[] {
  const key = (q: AssemblyPart) => JSON.stringify(partOf(q).moves ?? []);
  const moving = solids.filter((q) => partOf(q).moves?.length);
  if (!moving.length) return [];
  // Steps of about a millimetre of travel at the edge that goes furthest,
  // finer for a move that has only part of the opening to make it in
  const travel = Math.max(
    ...moving.map((q) =>
      Math.max(
        ...(partOf(q).moves as Move[]).map((m) => {
          const [s0, s1] = m.span ?? [0, 1];
          return moveTravel([m], worldBox(q)) / Math.max(s1 - s0, 1e-3);
        }),
      ),
    ),
  );
  const n = Math.min(240, Math.max(8, Math.ceil(travel)));
  type Hit = { a: AssemblyPart; b: AssemblyPart; t: number; at: number[] };
  // By the parts themselves: two parts may share a name and copy number
  const hits = new Map<AssemblyPart, Map<AssemblyPart, Hit>>();
  const hit = (a: AssemblyPart, b: AssemblyPart) => hits.get(a)?.get(b) ?? hits.get(b)?.get(a);
  const all = () => [...hits.values()].flatMap((m) => [...m.values()]);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const moved = new Map<AssemblyPart, AssemblyPart>();
    const placed = solids.map((q) => {
      const moves = partOf(q).moves;
      const r = moves?.length ? { ...q, matrix: multiply(moveMatrix(moves, t), q.matrix) } : q;
      moved.set(r, q);
      return r;
    });
    const { found, complete } = collisions(
      placed,
      maxPairs,
      undefined,
      undefined,
      undefined,
      (a, b) => {
        const [pa, pb] = [partOf(moved.get(a)!), partOf(moved.get(b)!)];
        return (
          pa !== pb &&
          key(moved.get(a)!) !== key(moved.get(b)!) &&
          !hit(pa, pb) &&
          !skip(pa, pb) &&
          !skip(pb, pa)
        );
      },
    );
    for (const [a, b, p] of found) {
      const [pa, pb] = [partOf(moved.get(a)!), partOf(moved.get(b)!)];
      if (hit(pa, pb)) continue;
      if (!hits.has(pa)) hits.set(pa, new Map());
      hits.get(pa)!.set(pb, { a: pa, b: pb, t, at: (overlapPoint(a, b) ?? p).map(round2) });
    }
    if (!complete)
      return [
        ...openingReport(all(), stages),
        `Opening the model touches more than ${maxPairs} pairs of parts, the limit, so it was checked only up to ${Math.round(t * 100)}% open.`,
      ];
  }
  return openingReport(all(), stages);
}

function openingReport(
  hits: { a: AssemblyPart; b: AssemblyPart; t: number; at: number[] }[],
  stages: string[],
): string[] {
  const name = (p: AssemblyPart) => `"${p.name}"${p.copy > 1 ? ` (copy ${p.copy})` : ''}`;
  // How far open: in which stage, and how far through it, when it has them
  const S = stages.length;
  const when = (t: number) => {
    if (t >= 1 && S < 2) return 'fully open';
    if (S < 1) return `about ${Math.max(1, Math.round(t * 100))}% of the way`;
    const k = Math.min(S, Math.max(1, Math.ceil(t * S - 1e-9)));
    const label = /^-?[\d.]+$/.test(stages[k - 1])
      ? `stage ${k} of ${S}`
      : `"${stages[k - 1]}", stage ${k} of ${S}`;
    const through = Math.max(1, Math.round((t * S - (k - 1)) * 100));
    return `in ${label}, ${through >= 100 ? 'at its end' : `about ${through}% through it`}`;
  };
  const out = hits
    .slice(0, 5)
    .map(
      ({ a, b, t, at }) =>
        `Parts ${name(a)} and ${name(b)} run into each other when the model is opened, ${when(t)}, around [${at.join(', ')}]. Check the hinge line, the angle and which way it turns, or how far it slides.`,
    );
  if (hits.length > 5)
    out.push(
      `${hits.length - 5} more pairs of parts run into each other when the model is opened.`,
    );
  return out;
}
