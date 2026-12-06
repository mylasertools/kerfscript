// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

import type { Arg, Assign, Expr, ListItem, Param, Program, Stmt } from './ast.js';
import { argumentWork, bindArgs, FUNCTIONS, givenTwice } from './functions.js';
import {
  area,
  clipLines,
  cornerReliefs,
  difference,
  emptyShape,
  HIDDEN,
  HINGE,
  hingeShape,
  ellipsePoly,
  fragments,
  hull,
  intersection,
  isEmpty,
  bounds,
  layerBounds,
  regionMoments,
  lineShape,
  merge,
  offset,
  pieces,
  joinIslands,
  regionShape,
  retag,
  roundedRect,
  strokeLines,
  transform,
  union,
  type Layer,
  type Matrix,
  type PartShape,
  type Poly,
  type Pt,
  type Fold,
  type Shape,
} from './geometry.js';
import {
  fingerCount,
  fingerHoles,
  fingerRect,
  HINGE_PATTERNS,
  hingeCut,
  hingePitch,
  hingeWaves,
  livingHinge,
  tslot,
  type Edge,
  type HingePattern,
} from './joinery.js';
import { catmullRom } from './functions.js';
import { contourLines, insideTest, streamlines } from './plot.js';

const RAD = Math.PI / 180;

import {
  IDENTITY4,
  multiply as mul4,
  placementMatrix,
  translation,
  type Move,
  type Placement,
  type Vec3,
} from './assembly.js';
import { KerfError, where, type Pos } from './lexer.js';
import { FITS } from './bores.js';
import { HARDWARE_COLORS, HARDWARE_KINDS } from './hardware.js';
import { paintColor } from './colors.js';
import { hardwareLights, lightColor, TEALIGHT, type Light } from './lights.js';
import { parse } from './parser.js';
import { signature } from './signatures.js';
import { LIBRARIES } from './stdlib.js';
import { flatten, parseSvgPath } from './paths.js';
import {
  arcPath,
  textAlong,
  textWeld,
  textMetrics,
  textRegions,
  type FontBook,
  type TextOptions,
} from './text.js';
import {
  equals,
  isFn,
  isRange,
  isRec,
  own,
  rangeValues,
  show,
  toNumber,
  toText,
  truthy,
  typeName,
  write,
  type Closure,
  type Value,
} from './values.js';

// The most sides a piece of round hardware has in the 3D view
export const MAX_HARDWARE_SIDES = 128;

// Whether the segment a-b passes through the inside of the box
// [x0, y0, x1, y1], not only along its edge
function crossesBox(a: Pt, b: Pt, box: number[]): boolean {
  let [t0, t1] = [0, 1];
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  for (const [p, q] of [
    [-dx, a[0] - box[0]],
    [dx, box[2] - a[0]],
    [-dy, a[1] - box[1]],
    [dy, box[3] - a[1]],
  ]) {
    if (p === 0) {
      if (q <= 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  return t0 < t1;
}

// The most warnings a program adds with warn()
const MAX_OWN_WARNINGS = 200;

export interface LayerDef {
  name: string;
  // paint: coloured areas for the 3D view and the print layout, never cut
  // or engraved
  mode: 'cut' | 'line' | 'fill' | 'guide' | 'paint';
  color: string;
  // Marks on the back face, made after turning the part over
  side?: 'back';
  // Where it goes among the custom layers in the files, lowest first
  order?: number;
  // How far past the part's edge it may go, for printing with bleed
  bleed?: number;
}

// Hardware the assembly needs: dowels, screws, magnets, paper, as a
// segment from `from` to `to` with a round (number) or [w, h] section
export interface HardwareItem {
  kind: string;
  from: Vec3;
  to: Vec3;
  size: number | [number, number];
  // The direction h of a [w, h] section points along
  up: Vec3;
  sides: number;
  step: number;
  label?: string;
  // Its weight in grams, for the check that the model stands
  mass?: number;
  // How it moves when the model is opened, from hinge() and slide()
  moves?: Move[];
}

export const DEFAULT_LAYERS: LayerDef[] = [
  { name: 'engrave', mode: 'fill', color: '#000000' },
  { name: 'score', mode: 'line', color: '#0000ff' },
  { name: 'cut', mode: 'cut', color: '#ff0000' },
  { name: 'guide', mode: 'guide', color: '#00a0ff' },
];

export interface EvalOptions {
  overrides?: Record<string, Value>;
  resolve?: (path: string) => string | undefined;
  fonts?: FontBook;
  maxSteps?: number;
  limits?: Partial<Limits>;
}

// Upper bounds that keep a program from using unbounded memory. Programs from
// other people can run in a browser tab, so every one of these is enforced.
export interface Limits {
  // Total copies of all parts, counting qty
  maxParts: number;
  // Segments in one circle, ellipse or arc
  maxSegments: number;
  // Items in one list, or characters in one string
  maxListLength: number;
  // Items in all lists the program builds, added up. Every list also counts
  // as LIST_COST items for the memory it takes on its own, and every string
  // built or echoed counts one item per CHARS_PER_ITEM characters.
  maxListItems: number;
  // Characters passed to one text() call
  maxTextLength: number;
  // Points in all shapes the built-in modules create, added up. Every shape
  // also counts as SHAPE_COST points for the memory it takes on its own.
  maxPoints: number;
  // Points in the exported files, counting every copy
  maxOutputPoints: number;
  // Sheets in the layout
  maxSheets: number;
  // Pairs of touching placed parts checked for collisions
  maxCollisionPairs: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxParts: 10_000,
  maxSegments: 10_000,
  maxListLength: 1_000_000,
  maxListItems: 3_000_000,
  maxTextLength: 2_000,
  maxPoints: 2_000_000,
  maxOutputPoints: 1_000_000,
  maxSheets: 200,
  maxCollisionPairs: 20_000,
};

// The path of `use <path>` beside the file that says it, when that file
// is a library in a folder: "lib/props" using "finish" gives "lib/finish"
export function besideFile(from: string | undefined, path: string): string | undefined {
  if (!from || own(STDLIB, from) !== undefined) return undefined;
  // Windows paths as forward slashes; C:/ is absolute as / is
  const f = from.split('\\').join('/');
  const rel = path.split('\\').join('/');
  if (rel.startsWith('/') || /^[A-Za-z]:\//.test(rel)) return undefined;
  const slash = f.lastIndexOf('/');
  if (slash < 0) return undefined;
  const parts = [...f.slice(0, slash).split('/'), ...rel.split('/')];
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return (f.startsWith('/') ? '/' : '') + out.join('/');
}

// The children that made nothing at all, as in OpenSCAD: an if that was
// false with no else, an echo() or assert() with no children. Each stands
// in childList() as an empty shape kept here, for difference() and
// intersection() to leave out; anything else, even a for of no steps or
// an empty union(), is a child that draws nothing.
const NO_NODE = new WeakSet<Shape>();
const noNode = (): Shape => {
  const e = emptyShape();
  NO_NODE.add(e);
  return e;
};
const madeNode = (s: Shape) => !NO_NODE.has(s);

const SHAPE_COST = 100;
const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
const LIST_COST = 4;
// Characters in a string that cost as much memory as one list item
const CHARS_PER_ITEM = 8;

const shapePoints = (s: Shape): number => {
  let n = SHAPE_COST;
  const add = (layers: Map<string, Layer>) => {
    for (const l of layers.values()) {
      for (const p of l.regions) n += p.length;
      for (const p of l.lines) n += p.length;
    }
  };
  add(s.layers);
  for (const p of s.parts) add(p.layers);
  return n;
};

interface ModDef {
  params: Param[];
  body: Stmt[];
  env: Env;
  // Where it is defined, to name both places when two libraries define it
  pos?: Pos;
}

interface FnDef {
  params: Param[];
  body: Expr;
  env: Env;
  pos?: Pos;
}

interface ChildCtx {
  stmts: Stmt[];
  env: Env;
  // The module call that gave them, for messages
  module?: string;
  pos?: Pos;
}

class Env {
  vars = new Map<string, Value>();
  fns = new Map<string, FnDef>();
  mods = new Map<string, ModDef>();
  children?: ChildCtx;
  constructor(
    public parent?: Env,
    public caller?: Env,
  ) {}

  get(name: string): { found: boolean; value?: Value } {
    let e: Env | undefined = this;
    const dynamic = name.startsWith('$');
    while (e) {
      if (e.vars.has(name)) return { found: true, value: e.vars.get(name) };
      e = dynamic ? (e.caller ?? e.parent) : e.parent;
    }
    return { found: false };
  }
  fn(name: string): FnDef | undefined {
    for (let e: Env | undefined = this; e; e = e.parent) {
      const f = e.fns.get(name);
      if (f) return f;
    }
  }
  mod(name: string): ModDef | undefined {
    for (let e: Env | undefined = this; e; e = e.parent) {
      const m = e.mods.get(name);
      if (m) return m;
    }
  }
  childCtx(): ChildCtx | undefined {
    for (let e: Env | undefined = this; e; e = e.parent) if (e.children) return e.children;
  }

  // Every name of one kind in scope, for suggestions
  names(kind: 'vars' | 'fns' | 'mods'): string[] {
    const out: string[] = [];
    for (let e: Env | undefined = this; e; e = e.parent) out.push(...e[kind].keys());
    return out;
  }
}

interface Args {
  pos: Value[];
  named: Map<string, Value>;
  // Every argument in the order written
  all: { name: string | null; value: Value }[];
  at: Pos;
}

// A hint as a new sentence after a message that has no full stop
const sentence = (hint: string) => (hint ? `.${hint}` : '');

// Functions the evaluator runs itself rather than through FUNCTIONS
// A call nested deeper than the interpreter allows: a recursion that never
// ends, or one that goes once round a long list
const tooDeep = (kind: 'module' | 'function', name: string) =>
  kind === 'module'
    ? `Recursion too deep in module ${name}(): check that it stops`
    : `Recursion too deep in ${name}(): check that it stops, or use fold(), scan() or a list comprehension to go through a long list`;

// OpenSCAD modules that run as their children, with why
const PASSED_THROUGH: Record<string, string> = {
  color:
    'its children are drawn as they are. Use cut(), score(), engrave() or layer() to choose how they are cut.',
  linear_extrude:
    'its children are drawn flat, as the part outline. A part takes its height from $thickness.',
};

const SPECIAL = ['echo', 'assert', 'text_width', 'text_metrics', 'text_size', 'finger_count'];

// ` Did you mean "x"?` for the known name closest to a mistyped one
export function didYouMean(name: string, known: Iterable<string>): string {
  let best = '';
  let bestCost = Math.min(2, Math.floor(name.length / 3)) + 0.5;
  for (const k of new Set(known)) {
    if (k === name) continue;
    const cost = k.toLowerCase() === name.toLowerCase() ? 0 : distance(name, k);
    if (cost < bestCost) [best, bestCost] = [k, cost];
  }
  return best ? ` Did you mean "${best}"?` : '';
}

// Edits (insert, delete, change, swap two neighbours) between two names
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

interface BuiltinCtx {
  args: Args;
  env: Env;
  // Where it is called, for warnings
  pos: Pos;
  children: () => Shape;
  childList: () => Shape[];
  // The children one at a time, calling after() with each before the next
  // runs, so a built-in can set special variables for the ones after
  childSeq: (after: (i: number, s: Shape) => void) => Shape[];
  // The children with a for loop's iterations each one child
  childItems: () => Shape[];
}

export interface EvalResult {
  shape: Shape;
  globals: Env;
  layers: Map<string, LayerDef>;
  echoes: string[];
  warnings: string[];
  hardware: HardwareItem[];
  lights: Light[];
  steps: string[];
  // The stages of opening the model, from hinge() and slide(), in order
  stages: string[];
}

export const STDLIB: Record<string, string> = LIBRARIES;

export class Evaluator {
  private steps = 0;
  private depth = 0;
  // occlude() calls whose children are being made, for hide()
  private occluding = 0;
  private maxSteps: number;
  readonly limits: Limits;
  private pointCount = 0;
  private itemCount = 0;
  // Items charged for what the program keeps after a call returns: echoes
  private retained = 0;
  private copies = 0;
  // Layer definitions made or changed, so a child that makes one is not
  // taken from the cache of children, which would skip it
  private layerDefs = 0;
  // The 3D placement place() blocks build up, and the current step
  private frame: number[] = IDENTITY4;
  private step = 0;
  // The hinge() and slide() blocks round the current statement, outermost
  // first, in assembled coordinates
  private moves: Move[] = [];
  // Each hinge() or slide() as it runs: the one round it, the ones inside
  // it, and whether it moves anything, for when in the opening it moves
  private blocks = new Map<
    Move,
    {
      id: number;
      parent?: Move;
      inside: Move[];
      used: boolean;
      stage?: number | string;
      // From spin(): turns along with a spin() round it
      spin?: boolean;
    }
  >();
  // The stages hinge() and slide() name, in order once the program has run
  readonly stageNames: string[] = [];
  readonly stepNames: string[] = [];
  // Inside step(substeps = false): inner steps add to it
  private stepFolded = false;
  readonly hardware: HardwareItem[] = [];
  readonly lights: Light[] = [];
  readonly echoes: string[] = [];
  readonly warnings: string[] = [];
  readonly layers = new Map<string, LayerDef>(DEFAULT_LAYERS.map((l) => [l.name, l]));
  private loaded = new Map<string, Program>();
  private builtins: Record<string, (c: BuiltinCtx) => Shape>;

  constructor(private opts: EvalOptions = {}) {
    this.maxSteps = opts.maxSteps ?? 5_000_000;
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.builtins = this.makeBuiltins();
  }

  run(program: Program): EvalResult {
    const g = new Env();
    const defaults: Record<string, Value> = {
      $fn: 0,
      $fa: 2,
      $fs: 0.2,
      $thickness: 3,
      $kerf: 0,
      $material: 'material',
      $sheet: [600, 400],
      $gap: 3,
      $layout: 'pack',
      $scale: 1,
      PI: Math.PI,
    };
    for (const [k, v] of Object.entries(defaults)) g.vars.set(k, v);
    // $print = "name" at the top level names the print group of every
    // part in the program, wherever in it the line is
    const filePrint = program.body.find(
      (s) => s.kind === 'assign' && s.name === '$print' && s.value.kind === 'str',
    );
    if (filePrint?.kind === 'assign' && filePrint.value.kind === 'str')
      g.vars.set('$print', filePrint.value.value);
    const top = new Env(g);
    const shape = this.block(program.body, top, true);
    this.timeMoves();
    const scale = top.vars.get('$scale');
    if (this.unscaled && scale !== undefined && scale !== 1)
      this.warn(
        `A length with a unit comes before $scale is set, so it is not scaled; set $scale first (${where(this.unscaled, false)})`,
      );
    return {
      shape,
      globals: top,
      layers: this.layers,
      echoes: this.echoes,
      warnings: this.warnings,
      hardware: this.hardware,
      lights: this.lights,
      steps: this.stepNames,
      stages: this.stageNames,
    };
  }

  private tick(pos?: Pos, n = 1) {
    // Written so that a count that is not a number stops the program too
    if (!((this.steps += n) <= this.maxSteps))
      throw new KerfError(
        `Stopped after ${this.maxSteps} steps. Is there an endless loop, or more work than one program may do (a long list, a fine spacing)?`,
        pos,
      );
  }

  private load(path: string, at: Pos): Program {
    // A library's own use <...> looks next to that library first
    const near = besideFile(at.file, path);
    let key = path;
    let src: string | undefined = own(STDLIB, path);
    if (src === undefined && near !== undefined) {
      const hit = this.loaded.get(near);
      if (hit) return hit;
      src = this.opts.resolve?.(near);
      if (typeof src === 'string') key = near;
    }
    if (key === path) {
      const hit = this.loaded.get(path);
      if (hit) return hit;
      src ??= this.opts.resolve?.(path);
    }
    if (typeof src !== 'string') throw new KerfError(`Library <${path}> not found`, at);
    this.loaded.set(key, { body: [] });
    const { program } = parse(src, key);
    this.loaded.set(key, program);
    return program;
  }

  private hoist(stmts: Stmt[], env: Env) {
    for (const s of stmts) {
      // A definition with a built-in's name hides it from here on, which
      // a new built-in can do to an old library without anyone noticing
      if (
        (s.kind === 'module' || s.kind === 'function') &&
        (s.pos.file === undefined || own(STDLIB, s.pos.file) === undefined)
      ) {
        const hides =
          s.kind === 'module'
            ? own(this.builtins, s.name) !== undefined
            : own(FUNCTIONS, s.name) !== undefined || SPECIAL.includes(s.name);
        if (hides)
          this.warn(
            `${s.kind} ${s.name} hides the built-in ${s.name}(); rename it to use both (${where(s.pos, false)})`,
          );
      }
      if (s.kind === 'module')
        env.mods.set(s.name, { params: s.params, body: s.body, env, pos: s.pos });
      else if (s.kind === 'function')
        env.fns.set(s.name, { params: s.params, body: s.body, env, pos: s.pos });
      else if (s.kind === 'use' && !s.include) {
        this.enter(this.using, s.path, s.pos, 'use');
        try {
          const body = this.included(this.load(s.path, s.pos).body, new Set([s.path]));
          const libEnv = new Env(env);
          this.hoist(body, libEnv);
          for (const ls of body)
            if (ls.kind === 'assign') this.assign(ls.name, this.expr(ls.value, libEnv), libEnv);
          // A definition of the file's own wins over a library's of the
          // same name, wherever its `use` line is
          const mine = (d: ModDef | FnDef | undefined) => !!d && d.pos?.file === s.pos.file;
          for (const [k, v] of libEnv.mods) {
            if (mine(env.mods.get(k))) continue;
            this.clash('module', k, env.mods.get(k), v);
            env.mods.set(k, v);
          }
          for (const [k, v] of libEnv.fns) {
            if (mine(env.fns.get(k))) continue;
            this.clash('function', k, env.fns.get(k), v);
            env.fns.set(k, v);
          }
        } finally {
          this.using.pop();
        }
      }
    }
  }

  // Two libraries defining one name: the later replaces the earlier
  // without a word, so a library can break another just by being used after
  // it. The same definition reached twice (both use one library) is fine
  private clashed = new Set<string>();
  private clash(kind: string, name: string, had: ModDef | FnDef | undefined, now: ModDef | FnDef) {
    if (!had || had.body === now.body || !had.pos?.file || !now.pos?.file) return;
    if (had.pos.file === now.pos.file || this.clashed.has(`${kind} ${name}`)) return;
    this.clashed.add(`${kind} ${name}`);
    this.warn(
      `${kind} ${name} is defined in <${had.pos.file}> (line ${had.pos.line}) and in <${now.pos.file}> (line ${now.pos.line}); the one in <${now.pos.file}> is used. Rename one to use both.`,
    );
  }

  // Children shapes already made in a module call, by statement
  private childCache = new WeakMap<object, Map<Stmt, { key: string; shape: Shape | null }>>();
  // How many times $copy has been read, so part() knows when its copies
  // differ
  private copyReads = 0;

  // What a child may depend on besides its own code: the special
  // variables it can see, the place() frame, the step and how the layers
  // are defined
  private childKey(env: Env): string {
    const seen = new Map<string, Value>();
    const walk = (e: Env | undefined, depth: number) => {
      for (; e && depth < 200; e = e.caller ?? e.parent, depth++)
        for (const [k, v] of e.vars) if (k.startsWith('$') && !seen.has(k)) seen.set(k, v);
    };
    walk(env, 0);
    const vars = [...seen].sort(([a], [b]) => (a < b ? -1 : 1));
    // Each value written exactly, every digit of a number, and no more than
    // 20000 characters in all. A function's code and scope cannot be
    // written, so a special variable holding one is never reused.
    const out: string[] = [];
    let n = 0;
    const stack: (Value | { text: string })[] = [];
    for (let i = vars.length - 1; i >= 0; i--)
      stack.push({ text: ';' }, vars[i][1], { text: `${vars[i][0]}=` });
    while (stack.length) {
      if (n > 20000) return '';
      const v = stack.pop();
      let t: string;
      if (v && typeof v === 'object' && 'text' in v && !Array.isArray(v)) t = v.text;
      else if (typeof v === 'number') t = Object.is(v, -0) ? '-0' : String(v);
      else if (typeof v === 'string') t = JSON.stringify(v);
      else if (v === undefined || typeof v === 'boolean') t = String(v);
      else if (Array.isArray(v)) {
        stack.push({ text: ']' });
        for (let i = v.length - 1; i >= 0; i--) stack.push(v[i], { text: ',' });
        t = '[';
      } else if (isRange(v)) t = `[${v.start}:${v.step}:${v.end}]`;
      else if (isRec(v)) {
        stack.push({ text: '}' });
        const fields = [...v.fields];
        for (let i = fields.length - 1; i >= 0; i--)
          stack.push(fields[i][1], { text: `${fields[i][0]}=` });
        t = '{';
      } else return '';
      out.push(t);
      n += t.length;
    }
    const text = out.join('');
    // The layers as they are defined now: a child made under other layer
    // modes (occlude() and paint() follow them) is not the same shape
    return `${this.frame.join(',')}|${this.step}|${this.stepFolded}|${this.moves.map((m) => this.blocks.get(m)?.id).join(',')}|${this.layerDefs}|${text}`;
  }

  // A count of the things a statement can make besides its shape
  private effects(): string {
    return `${this.echoes.length},${this.hardware.length},${this.lights.length},${this.stepNames.length},${this.warnings.length},${this.copies},${this.layerDefs}`;
  }

  // The first length with a unit read before the program set $scale
  private unscaled?: Pos;

  // Libraries being used or included, innermost last, to catch a loop
  private using: string[] = [];
  private including: string[] = [];

  private enter(chain: string[], path: string, at: Pos, verb: 'use' | 'include') {
    if (chain.includes(path)) {
      const loop = [...chain.slice(chain.indexOf(path)), path].map((p) => `<${p}>`);
      throw new KerfError(
        loop.length === 2
          ? `Library ${loop[0]} ${verb}s itself`
          : `Libraries ${verb} each other in a loop: ${loop.join(' → ')}`,
        at,
      );
    }
    chain.push(path);
  }

  // A library's statements with the files it includes written out in place
  private included(stmts: Stmt[], seen: Set<string>): Stmt[] {
    const out: Stmt[] = [];
    for (const s of stmts) {
      if (s.kind !== 'use' || !s.include) out.push(s);
      else if (!seen.has(s.path)) {
        seen.add(s.path);
        for (const t of this.included(this.load(s.path, s.pos).body, seen)) out.push(t);
      }
    }
    return out;
  }

  private assign(name: string, value: Value, env: Env) {
    env.vars.set(name, value);
  }

  block(stmts: Stmt[], env: Env, top = false): Shape {
    this.hoist(stmts, env);
    const shapes: Shape[] = [];
    for (const s of stmts) {
      const out = this.stmt(s, env, top);
      if (out && !isEmpty(out)) shapes.push(out);
    }
    return shapes.length === 1 ? shapes[0] : merge(shapes);
  }

  private stmt(s: Stmt, env: Env, top = false): Shape | null {
    this.tick(s.pos);
    switch (s.kind) {
      case 'assign': {
        const o = this.opts.overrides;
        const v =
          top && o && Object.prototype.hasOwnProperty.call(o, s.name)
            ? o[s.name]
            : this.expr(s.value, env);
        this.assign(s.name, v, env);
        return null;
      }
      case 'module':
      case 'function':
        return null;
      case 'use': {
        if (!s.include) return null;
        this.enter(this.including, s.path, s.pos, 'include');
        try {
          return this.block(this.load(s.path, s.pos).body, env);
        } finally {
          this.including.pop();
        }
      }
      case 'block':
        return this.block(s.body, new Env(env));
      case 'if':
        if (truthy(this.expr(s.cond, env))) return this.block(s.then, new Env(env));
        // False with no else: nothing at all (see NO_NODE)
        return s.else.length ? this.block(s.else, new Env(env)) : null;
      case 'let': {
        const e = new Env(env);
        this.bindSeq(s.assigns, e);
        return this.block(s.body, e);
      }
      case 'for': {
        const shapes: Shape[] = [];
        this.loop(s.assigns, env, (e) => shapes.push(this.block(s.body, e)));
        if (!s.intersect) return merge(shapes);
        // As intersection() with one child per iteration: none is empty,
        // one is that iteration
        return this.builtins.intersection({
          args: { pos: [], named: new Map(), all: [], at: s.pos },
          env,
          pos: s.pos,
          children: () => merge(shapes),
          childList: () => shapes,
          childSeq: () => shapes,
          childItems: () => shapes,
        } as BuiltinCtx);
      }
      case 'call':
        if (s.modifier === '*') return null;
        {
          const out = this.callModule(s, env);
          // The built-in echo() and assert() make nothing; a module of the
          // program's own by that name keeps what it makes
          if ((s.name === 'echo' || s.name === 'assert') && !s.children.length && !env.mod(s.name))
            return null;
          return s.modifier === '#' || s.modifier === '%' ? retag(out, 'guide') : out;
        }
    }
  }

  private bindSeq(assigns: Assign[], env: Env) {
    for (const a of assigns) this.assign(a.name, this.expr(a.value, env), env);
  }

  private iterable(v: Value, at: Pos): Value[] {
    if (isRange(v)) {
      try {
        return rangeValues(v, this.limits.maxListLength);
      } catch (e) {
        throw new KerfError((e as Error).message, at);
      }
    }
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return [...v];
    if (v === undefined) return [];
    return [v];
  }

  private loop(
    assigns: Assign[],
    env: Env,
    body: (e: Env) => void,
    i = 0,
    cur: Env = new Env(env),
  ) {
    if (i === assigns.length) return body(cur);
    const a = assigns[i];
    for (const v of this.iterable(this.expr(a.value, cur), a.pos)) {
      this.tick(a.pos);
      const e = new Env(cur);
      e.vars.set(a.name, v);
      this.loop(assigns, env, body, i + 1, e);
    }
  }

  private evalArgs(args: Arg[], env: Env, at: Pos): Args {
    const pos: Value[] = [];
    const named = new Map<string, Value>();
    const all: Args['all'] = [];
    for (const a of args) {
      const v = this.expr(a.value, env);
      if (a.name === null) pos.push(v);
      else named.set(a.name, v);
      all.push({ name: a.name, value: v });
    }
    return { pos, named, all, at };
  }

  private bindParams(params: Param[], args: Args, env: Env, defEnv: Env, what: string) {
    const names = params.map((p) => p.name);
    // Special variables passed in come first, so defaults that read them,
    // as w = $thickness, see the values given
    for (const [k, v] of args.named) if (k.startsWith('$')) env.vars.set(k, v);
    params.forEach((p, i) => {
      let v: Value;
      if (args.named.has(p.name)) v = args.named.get(p.name);
      else if (i < args.pos.length) v = args.pos[i];
      else v = p.default ? this.expr(p.default, env) : undefined;
      env.vars.set(p.name, v);
    });
    for (const k of args.named.keys())
      if (!k.startsWith('$') && !names.includes(k)) this.unknownArg(what, k, args.at, names);
    this.checkCount(what, params.length, args);
    void defEnv;
  }

  // Warns about arguments a built-in does not take
  private checkArgs(name: string, args: Args) {
    const sig = signature(name);
    if (!sig) return;
    const names = sig.params.map((p) => p.name);
    if (!sig.anyNamed)
      for (const k of args.named.keys())
        if (!k.startsWith('$') && !names.includes(k))
          this.unknownArg(`${name}()`, k, args.at, names);
    if (!sig.rest) this.checkCount(`${name}()`, sig.params.filter((p) => !p.named).length, args);
  }

  // Warns about positional arguments past the parameters, which are ignored
  private checkCount(what: string, most: number, args: Args) {
    if (args.pos.length > most)
      this.warn(
        `${what}: takes ${most === 0 ? 'no' : `at most ${most}`} positional argument${most === 1 ? '' : 's'}, got ${args.pos.length}; the rest are ignored (${where(args.at, false)})`,
      );
  }

  private unknownArg(what: string, name: string, at: Pos, known: string[]) {
    this.warn(
      `${what}: unknown argument "${name}"${sentence(didYouMean(name, known))} (${where(at, false)})`,
    );
  }

  // The warnings given so far, to give each once
  private readonly warned = new Set<string>();
  // How many warnings the program has added with warn()
  private ownWarnings = 0;

  // A warning, once however often it comes up
  private warn(warning: string) {
    if (this.warned.has(warning)) return;
    this.warned.add(warning);
    this.warnings.push(warning);
  }

  // call("name", args...): the module of that name, so a table can say
  // which module draws each entry
  private callByName(s: Extract<Stmt, { kind: 'call' }>, env: Env): Shape {
    const i = s.args.findIndex((a) => a.name === 'name');
    const at = i >= 0 ? i : s.args.findIndex((a) => a.name === null);
    if (at < 0) throw new KerfError('call() needs the name of a module', s.pos);
    const name = this.expr(s.args[at].value, env);
    if (typeof name !== 'string')
      throw new KerfError(`call() needs a module's name as a string, got ${typeName(name)}`, s.pos);
    if (name === 'call') throw new KerfError("call() can't call itself", s.pos);
    return this.callModule({ ...s, name, args: s.args.filter((_, k) => k !== at) }, env);
  }

  private callModule(s: Extract<Stmt, { kind: 'call' }>, env: Env): Shape {
    if (s.name === 'call' && !env.mod('call')) return this.callByName(s, env);
    const args = this.evalArgs(s.args, env, s.pos);
    const user = env.mod(s.name);
    if (user) {
      if (++this.depth > 1000) throw new KerfError(tooDeep('module', s.name), s.pos);
      try {
        const e = new Env(user.env, env);
        this.bindParams(user.params, args, e, user.env, `${s.name}()`);
        e.children = { stmts: s.children, env, module: s.name, pos: s.pos };
        e.vars.set('$children', this.childStmts(s.children).length);
        return this.block(user.body, e);
      } catch (e) {
        throw this.inCall(e, 'module', s.name, s.pos);
      } finally {
        this.depth--;
      }
    }
    const b = own(this.builtins, s.name);
    // OpenSCAD's color() and linear_extrude() pass their children through,
    // so the 2D part of an OpenSCAD file runs as it is
    const passed = own(PASSED_THROUGH, s.name);
    if (!b && passed) {
      this.warn(`${s.name}() is ignored: ${passed} (${where(s.pos, false)})`);
      return s.children.length ? this.block(s.children, new Env(env, env)) : emptyShape();
    }
    if (!b) {
      const hint = didYouMean(s.name, [...env.names('mods'), ...Object.keys(this.builtins)]);
      throw new KerfError(`Unknown module ${s.name}().${hint}`, s.pos);
    }
    this.checkArgs(s.name, args);
    const callEnv = new Env(env, env);
    for (const [k, v] of args.named) if (k.startsWith('$')) callEnv.vars.set(k, v);
    const kids = this.childStmts(s.children);
    const childEnv = () => new Env(env, callEnv);
    const ctx: BuiltinCtx = {
      args,
      env: callEnv,
      pos: s.pos,
      children: () => (s.children.length ? this.block(s.children, childEnv()) : emptyShape()),
      childList: () => {
        const e = childEnv();
        this.hoist(s.children, e);
        const out: Shape[] = [];
        for (const st of s.children) {
          const r = this.stmt(st, e);
          if (kids.includes(st)) out.push(r ?? noNode());
        }
        return out;
      },
      childItems: () => {
        const e = childEnv();
        this.hoist(s.children, e);
        const out: Shape[] = [];
        for (const st of s.children) {
          if (kids.includes(st) && st.kind === 'for' && !st.intersect) {
            this.tick(st.pos);
            this.loop(st.assigns, e, (ie) => out.push(this.block(st.body, ie)));
            continue;
          }
          const r = this.stmt(st, e);
          if (kids.includes(st)) out.push(r ?? emptyShape());
        }
        return out;
      },
      childSeq: (after) => {
        const e = childEnv();
        this.hoist(s.children, e);
        const out: Shape[] = [];
        for (const st of s.children) {
          const r = this.stmt(st, e);
          if (kids.includes(st)) {
            out.push(r ?? emptyShape());
            after(out.length - 1, r ?? emptyShape());
          }
        }
        return out;
      },
    };
    let out: Shape;
    try {
      out = b(ctx);
    } catch (e) {
      if (e instanceof KerfError || e instanceof RangeError) throw e;
      const err = new KerfError(`${s.name}(): ${(e as Error).message}`, s.pos);
      err.call = s.name;
      throw err;
    }
    // The cap is on any shape the program keeps; the work along the way,
    // every built-in's output counted, may be ten times that
    const made = shapePoints(out);
    // children() hands on shapes counted when they were made
    if (s.name !== 'children') this.pointCount += made;
    if (made > this.limits.maxPoints || this.pointCount > this.limits.maxPoints * 10)
      throw new KerfError(
        made > this.limits.maxPoints
          ? `The shapes have more than ${this.limits.maxPoints} points, the limit. Use fewer or simpler shapes, or a lower $fn.`
          : `Making the shapes took more than ${this.limits.maxPoints * 10} points of work, the limit. Use fewer or simpler shapes, or a lower $fn.`,
        s.pos,
      );
    return out;
  }

  private childStmts(stmts: Stmt[]): Stmt[] {
    return stmts.filter(
      (s) =>
        s.kind !== 'assign' && s.kind !== 'module' && s.kind !== 'function' && s.kind !== 'use',
    );
  }

  callFunction(f: FnDef | Closure, args: Args, caller: Env, name: string): Value {
    if (++this.depth > 2000) throw new KerfError(tooDeep('function', name), args.at);
    try {
      this.tick(args.at);
      const defEnv = (isFn(f as Value) ? (f as Closure).scope : (f as FnDef).env) as Env;
      const e = new Env(defEnv, caller);
      this.bindParams(f.params, args, e, defEnv, `${name}()`);
      return this.expr(f.body, e);
    } catch (e) {
      throw this.inCall(e, 'function', name, args.at);
    } finally {
      this.depth--;
    }
  }

  // An error leaving a module or function call, with that call added to its
  // trace. Running out of JavaScript stack becomes an error at the call
  // that went one level too deep; if making that error runs out of stack
  // too, the next call out tries again.
  private inCall(e: unknown, kind: 'module' | 'function', name: string, at: Pos): unknown {
    // Not a regular expression: with the stack this full, compiling one fails too
    if (e instanceof Error && !(e instanceof KerfError) && e.message.includes('call stack'))
      return new KerfError(tooDeep(kind, name), at);
    if (e instanceof KerfError) e.addFrame(kind, name, at);
    return e;
  }

  expr(x: Expr, env: Env): Value {
    switch (x.kind) {
      case 'num':
        return x.unit ? this.length(x, env) : x.value;
      case 'str':
      case 'bool':
        return x.value;
      case 'undef':
        return undefined;
      case 'var': {
        // part() draws each copy apart once its drawing reads $copy
        if (x.name === '$copy') this.copyReads++;
        const r = env.get(x.name);
        if (r.found) return r.value;
        const f = env.fn(x.name);
        if (f)
          return { type: 'function', params: f.params, body: f.body, scope: f.env, name: x.name };
        if (x.name.startsWith('$')) return undefined;
        throw new KerfError(
          `Unknown variable "${x.name}"${sentence(didYouMean(x.name, [...env.names('vars'), ...env.names('fns')]))}`,
          x.pos,
        );
      }
      case 'list': {
        const out: Value[] = [];
        for (const it of x.items) this.listItem(it, env, out, x.pos);
        this.charge(LIST_COST, x.pos);
        return out;
      }
      case 'range': {
        const start = this.expr(x.start, env);
        const end = this.expr(x.end, env);
        const step = x.step ? this.expr(x.step, env) : 1;
        if (typeof start !== 'number' || typeof end !== 'number' || typeof step !== 'number')
          throw new KerfError('Range values must be numbers', x.pos);
        return { type: 'range', start, step, end };
      }
      case 'unary': {
        const v = this.expr(x.arg, env);
        if (x.op === '!') return !truthy(v);
        if (x.op === '+') return v;
        return this.arith('*', -1, v, x.pos);
      }
      case 'binary': {
        if (x.op === '&&') return truthy(this.expr(x.left, env)) && truthy(this.expr(x.right, env));
        if (x.op === '||') return truthy(this.expr(x.left, env)) || truthy(this.expr(x.right, env));
        const a = this.expr(x.left, env);
        const b = this.expr(x.right, env);
        if (x.op === '==' || x.op === '!=')
          return equals(a, b, () => this.tick(x.pos)) === (x.op === '==');
        if (x.op === '<' || x.op === '<=' || x.op === '>' || x.op === '>=') {
          if (
            !(
              (typeof a === 'number' && typeof b === 'number') ||
              (typeof a === 'string' && typeof b === 'string')
            )
          )
            throw new KerfError(`Can't compare ${typeName(a)} ${x.op} ${typeName(b)}`, x.pos);
          return x.op === '<' ? a < b : x.op === '<=' ? a <= b : x.op === '>' ? a > b : a >= b;
        }
        return this.arith(x.op, a, b, x.pos);
      }
      case 'ternary':
        return truthy(this.expr(x.cond, env)) ? this.expr(x.then, env) : this.expr(x.else, env);
      case 'index': {
        const t = this.expr(x.target, env);
        const i = this.expr(x.index, env);
        if (isRec(t) && typeof i === 'string') return t.fields.get(i);
        if (typeof i !== 'number')
          throw new KerfError(`List index must be a number, got ${typeName(i)}`, x.pos);
        if (Array.isArray(t)) return t[Math.floor(i)];
        if (typeof t === 'string') return [...t][Math.floor(i)];
        if (isRange(t)) return [t.start, t.step, t.end][Math.floor(i)];
        return undefined;
      }
      case 'record':
        return this.record(x, env);
      case 'member': {
        const t = this.expr(x.target, env);
        // A record's field, undef when it has none of that name
        if (isRec(t)) return t.fields.get(x.name);
        const i = { x: 0, y: 1, z: 2 }[x.name];
        if (Array.isArray(t) && i !== undefined) return t[i];
        if (isRange(t) && (x.name === 'begin' || x.name === 'step' || x.name === 'end'))
          return x.name === 'begin' ? t.start : x.name === 'step' ? t.step : t.end;
        return undefined;
      }
      case 'call':
        return this.call(x, env);
      case 'lambda':
        return { type: 'function', params: x.params, body: x.body, scope: env };
      case 'let': {
        const e = new Env(env);
        this.bindSeq(x.assigns, e);
        return this.expr(x.body, e);
      }
      case 'chain':
        this.expr(x.check, env);
        return this.expr(x.body, env);
    }
  }

  private listItem(it: ListItem, env: Env, out: Value[], at: Pos) {
    switch (it.kind) {
      case 'item': {
        const v = this.expr(it.expr, env);
        this.grow(out, 1, at);
        out.push(v);
        return;
      }
      case 'each': {
        const xs = this.iterable(this.expr(it.expr, env), at);
        this.grow(out, xs.length, at);
        for (const x of xs) out.push(x);
        return;
      }
      case 'for':
        this.loop(it.assigns, env, (e) => this.listItem(it.body, e, out, at));
        return;
      case 'if':
        if (truthy(this.expr(it.cond, env))) this.listItem(it.then, env, out, at);
        else if (it.else) this.listItem(it.else, env, out, at);
        return;
      case 'let': {
        const e = new Env(env);
        this.bindSeq(it.assigns, e);
        this.listItem(it.body, e, out, at);
      }
    }
  }

  private grow(out: Value[], n: number, at: Pos) {
    if (out.length + n > this.limits.maxListLength)
      throw new KerfError(
        `a list of ${out.length + n} items is more than the limit of ${this.limits.maxListLength}`,
        at,
      );
    this.charge(n, at);
  }

  private charge(items: number, at: Pos | undefined) {
    this.itemCount += items;
    if (!(this.itemCount <= this.limits.maxListItems))
      throw new KerfError(
        `The lists and strings hold more than ${this.limits.maxListItems} items in all, the limit. Is a loop building more than it needs?`,
        at,
      );
  }

  private call(x: Extract<Expr, { kind: 'call' }>, env: Env): Value {
    if (x.callee.kind === 'var') {
      const name = x.callee.name;
      const v = env.get(name);
      // A variable that does not hold a function never hides a function
      // or built-in of the same name: calls look past it
      const hidden = v.found && !isFn(v.value);
      if (!v.found || (hidden && this.callable(name, env))) {
        const f = env.fn(name);
        if (f) return this.callFunction(f, this.evalArgs(x.args, env, x.pos), env, name);
        const special = this.specialFunction(name, x, env);
        if (special.handled) return special.value;
        const b = own(FUNCTIONS, name);
        if (b) {
          const args = this.evalArgs(x.args, env, x.pos);
          this.checkArgs(name, args);
          for (const k of givenTwice(b, args.pos, args.named))
            this.warn(
              `${name}(): "${k}" is given by position and by name; the named value is used (${where(x.pos, false)})`,
            );
          const ctx = {
            maxLength: this.limits.maxListLength,
            step: (n?: number) => this.tick(x.pos, n),
            given: args.pos.length + b.params.filter((p) => args.named.has(p)).length,
            apply: (fn: Value, xs: Value[]) => {
              if (!isFn(fn)) throw new Error(`${name}() needs a function, got ${typeName(fn)}`);
              return this.callFunction(
                fn,
                {
                  pos: xs,
                  named: new Map(),
                  all: xs.map((value) => ({ name: null, value })),
                  at: x.pos,
                },
                env,
                'function',
              );
            },
          };
          const bound = bindArgs(b, args.pos, args.named);
          // Built-ins that go through their arguments take a step per item
          this.tick(x.pos, argumentWork(name, bound, this.limits.maxListLength));
          let out: Value;
          try {
            out = b.run(bound, ctx);
          } catch (e) {
            if (e instanceof KerfError) throw e;
            const err = new KerfError(
              e instanceof RangeError ? `${name}(): the result is too large` : (e as Error).message,
              x.pos,
            );
            err.call = name;
            throw err;
          }
          this.checkValue(out, x.pos, name);
          return out;
        }
        throw new KerfError(
          `Unknown function ${name}()${sentence(didYouMean(name, [...env.names('fns'), ...env.names('vars'), ...Object.keys(FUNCTIONS), ...SPECIAL]))}`,
          x.pos,
        );
      }
      if (!isFn(v.value))
        throw new KerfError(`"${name}" is a ${typeName(v.value)}, not a function`, x.pos);
      return this.callFunction(v.value, this.evalArgs(x.args, env, x.pos), env, name);
    }
    const f = this.expr(x.callee, env);
    if (!isFn(f)) throw new KerfError(`Can't call a ${typeName(f)}`, x.pos);
    return this.callFunction(f, this.evalArgs(x.args, env, x.pos), env, 'function');
  }

  // A length in real units, in sheet millimetres at $scale
  // A paint() child wholly on the area under it, in the same layer, merges
  // with it and can't be seen: cream text on a cream sign
  private invisiblePaint(kids: Shape[], regions: Poly[][], names: Value, at: Pos) {
    const layerOf = (i: number) =>
      Array.isArray(names) ? String(names[i] ?? '') : [...kids[i].layers.keys()].sort().join(',');
    for (let i = 1; i < kids.length; i++) {
      if (!regions[i]?.length) continue;
      const key = layerOf(i);
      const under = union(kids.flatMap((_, j) => (j < i && layerOf(j) === key ? regions[j] : [])));
      if (!under.length) continue;
      const left = difference(regions[i], under);
      if (left.reduce((a, r) => a + Math.abs(area(r)), 0) > 1e-3) continue;
      this.warn(
        `paint(): child ${i + 1} lies wholly on an area of the same layer${Array.isArray(names) && key ? ` "${key}"` : ''} under it, so it can't be seen (${where(at, false)})`,
      );
    }
  }

  // Not in expr() itself: its frame size limits how deep programs recurse
  private record(x: Extract<Expr, { kind: 'record' }>, env: Env): Value {
    const fields = new Map<string, Value>();
    for (const f of x.fields) fields.set(f.name, this.expr(f.value, env));
    return { type: 'record', fields };
  }

  private length(x: Extract<Expr, { kind: 'num' }>, env: Env): number {
    const scale = toNumber(env.get('$scale').value ?? 1);
    if (!(scale > 0)) throw new KerfError('$scale must be a number more than 0', x.pos);
    // Remembered in case the program sets $scale further down
    if (scale === 1 && x.unit !== 'mm') this.unscaled ??= x.pos;
    return (x.value * UNITS[x.unit!]) / scale;
  }

  private callable(name: string, env: Env): boolean {
    return !!env.fn(name) || SPECIAL.includes(name) || !!own(FUNCTIONS, name);
  }

  private specialFunction(
    name: string,
    x: Extract<Expr, { kind: 'call' }>,
    env: Env,
  ): { handled: boolean; value?: Value } {
    if (name === 'echo') {
      const a = this.evalArgs(x.args, env, x.pos);
      this.echo(this.echoText(a), x.pos);
      return { handled: true, value: undefined };
    }
    if (name === 'assert') {
      const a = this.evalArgs(x.args, env, x.pos);
      this.checkArgs(name, a);
      this.assert(a);
      return { handled: true, value: true };
    }
    if (name === 'text_width' || name === 'text_metrics' || name === 'text_size') {
      const a = this.evalArgs(x.args, env, x.pos);
      this.checkArgs(name, a);
      const m = this.measure(a, env);
      if (name === 'text_width') return { handled: true, value: m.advance };
      if (name === 'text_size') {
        const fields = new Map<string, Value>([
          ['width', m.advance],
          ['height', m.bounds[1][1] - m.bounds[0][1]],
          ['bounds', m.bounds as Value],
          ['cap', m.cap],
          ['ascent', m.ascent],
          ['descent', m.descent],
          ['size', m.size],
        ]);
        return { handled: true, value: { type: 'record', fields } };
      }
      return {
        handled: true,
        value: [m.advance, m.bounds as Value, m.ascent, m.descent],
      };
    }
    if (name === 'finger_count') {
      const a = this.evalArgs(x.args, env, x.pos);
      this.checkArgs(name, a);
      const L = this.num(this.arg(a, 'length', 0), 'finger_count', 'length');
      return { handled: true, value: fingerCount(L, this.fingerWidth(a, env, 1)) };
    }
    return { handled: false };
  }

  private assert(a: Args) {
    if (truthy(this.arg(a, 'condition', 0))) return;
    const m = this.arg(a, 'message', 1);
    throw new KerfError(`Assertion failed${m === undefined ? '' : ': ' + toText(m)}`, a.at);
  }

  private echo(text: string, at: Pos) {
    const n = Math.ceil(text.length / CHARS_PER_ITEM);
    this.charge(n, at);
    this.retained += n;
    this.echoes.push(text);
  }

  // Echo text stops at maxListLength characters, before it is all written out
  private echoText(a: Args): string {
    const max = this.limits.maxListLength;
    const parts: string[] = [];
    let n = 0;
    const add = (label: string, v: Value, quote: boolean) => {
      if (parts.length) n += 2;
      const r = write(v, max - n - label.length, quote);
      n += label.length + r.text.length;
      if (!r.whole)
        throw new KerfError(
          `echo(): the text would be longer than the limit of ${max} characters`,
          a.at,
        );
      parts.push(label + r.text);
    };
    for (const { name, value } of a.all)
      if (name === null) add('', value, false);
      else add(`${name} = `, value, true);
    return parts.join(', ');
  }

  private arith(op: string, a: Value, b: Value, at: Pos): Value {
    if (typeof a === 'number' && typeof b === 'number') {
      switch (op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return a / b;
        case '%':
          return a % b;
        case '^':
          return Math.pow(a, b);
      }
    }
    if (op === '+' && typeof a === 'string' && typeof b === 'string') {
      this.checkSize(a.length + b.length, true, at);
      return a + b;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (op === '+' || op === '-') {
        if (a.length !== b.length)
          throw new KerfError(
            `Can't ${op === '+' ? 'add' : 'subtract'} lists of length ${a.length} and ${b.length}`,
            at,
          );
        this.charge(a.length + LIST_COST, at);
        return a.map((x, i) => this.arith(op, x, b[i], at));
      }
      if (op === '*') {
        if (Array.isArray(a[0])) {
          this.charge(a.length + LIST_COST, at);
          return a.map((row) => this.arith('*', row, b, at));
        }
        // Each product in a sum must be a number
        const term = (x: Value, y: Value) => {
          const t = this.arith('*', x, y, at);
          if (typeof t !== 'number')
            throw new KerfError(
              "Can't multiply these lists: an item times an item is not a number",
              at,
            );
          return t;
        };
        if (Array.isArray(b[0])) {
          const cols = (b[0] as Value[]).length;
          if (a.length !== b.length || b.some((r) => !Array.isArray(r) || r.length !== cols))
            throw new KerfError(
              `Can't multiply a list of length ${a.length} by a matrix: it needs ${a.length} rows of the same length`,
              at,
            );
          this.checkSize(cols, false, at);
          this.tick(at, cols * a.length);
          return Array.from({ length: cols }, (_, j) =>
            a.reduce((s: number, x, i) => s + term(x, (b[i] as Value[])[j]), 0),
          );
        }
        if (a.length !== b.length)
          throw new KerfError(`Can't multiply lists of length ${a.length} and ${b.length}`, at);
        this.tick(at, a.length);
        return a.reduce((s: number, x, i) => s + term(x, b[i]), 0);
      }
    }
    if (Array.isArray(a) && typeof b === 'number' && (op === '*' || op === '/')) {
      this.charge(a.length + LIST_COST, at);
      return a.map((x) => this.arith(op, x, b, at));
    }
    if (typeof a === 'number' && Array.isArray(b) && op === '*') {
      this.charge(b.length + LIST_COST, at);
      return b.map((x) => this.arith(op, a, x, at));
    }
    const verb: Record<string, string> = {
      '+': 'add',
      '-': 'subtract',
      '*': 'multiply',
      '/': 'divide',
      '%': 'take remainder of',
      '^': 'raise',
    };
    throw new KerfError(`Can't ${verb[op] ?? op} ${typeName(a)} and ${typeName(b)}`, at);
  }

  // A function value as a field: called with the point [x, y]
  private fieldFn(f: Value, fn: string, env: Env, at: Pos): (p: Pt) => Value {
    if (!isFn(f))
      throw new Error(`field must be a function of a point, as function(p) ..., got ${show(f)}`);
    // The lists a call builds are gone when it returns a number or a
    // vector, so they don't count towards the lists the program keeps;
    // what it echoes is kept, and stays counted
    return (p) => {
      const items = this.itemCount,
        kept = this.retained;
      const v = this.callFunction(
        f,
        { pos: [p], named: new Map(), all: [{ name: null, value: p }], at },
        env,
        'field',
      );
      if (!Array.isArray(v) || v.length <= 3) this.itemCount = items + this.retained - kept;
      return v;
    };
  }

  private arg(a: Args, name: string, index: number, def?: Value): Value {
    if (a.named.has(name)) return a.named.get(name);
    if (index >= 0 && index < a.pos.length) return a.pos[index];
    return def;
  }

  private num(v: Value, fn: string, name: string): number {
    if (typeof v !== 'number' || !Number.isFinite(v))
      throw new Error(`${name} must be a finite number, got ${show(v)}`);
    return v;
  }

  private vec2(v: Value, name: string, scalarBoth = true): Pt {
    const ok = (x: Value) => typeof x === 'number' && Number.isFinite(x);
    if (ok(v) && scalarBoth) return [v as number, v as number];
    if (Array.isArray(v) && ok(v[0]) && (v[1] === undefined || ok(v[1])))
      return [v[0] as number, (v[1] as number | undefined) ?? 0];
    throw new Error(`${name} must be a number or [x, y], got ${show(v)}`);
  }

  // hinge()'s and slide()'s stage: a number or a name, or none
  private stageArg(name: string, s: Value): number | string | undefined {
    if (s === undefined) return undefined;
    if (typeof s === 'number' && Number.isFinite(s)) return s;
    if (typeof s === 'string' && s.trim() !== '') return s;
    throw new Error(`${name}(): stage must be a number or a name, as "Unlock", got ${show(s)}`);
  }

  private moving(
    name: string,
    move: Move,
    c: BuiltinCtx,
    stage?: number | string,
    spin = false,
  ): Shape {
    const outer = this.moves;
    const things = this.hardware.length + this.lights.length;
    const parent = outer[outer.length - 1];
    this.blocks.set(move, {
      id: this.blocks.size,
      parent,
      inside: [],
      used: false,
      stage,
      ...(spin && { spin }),
    });
    if (parent) this.blocks.get(parent)!.inside.push(move);
    this.moves = [...outer, move];
    let out: Shape;
    try {
      out = c.children();
    } finally {
      this.moves = outer;
    }
    // Shapes round nothing that moves: most likely inside a part, where
    // it has nothing to move
    const drawn = [...out.layers.values()].some((l) => l.regions.length || l.lines.length);
    if (drawn && !out.parts.length && this.hardware.length + this.lights.length === things)
      this.warn(
        `${name}() moves only parts, hardware and lights, and has none inside, so nothing moves; put it round part() (${where(c.pos, false)})`,
      );
    return out;
  }

  // The moves round a part, innermost first, the order they apply in
  private ownMoves(): Move[] {
    for (const m of this.moves) this.blocks.get(m)!.used = true;
    return [...this.moves].reverse();
  }

  // Named stages in the order they first run, except that a stage named
  // inside another comes before it, as moves inside others go first
  private orderNames(used: [Move, { parent?: Move; stage?: number | string }][]): string[] {
    const names = [...new Set(used.map(([, b]) => b.stage).filter((s) => typeof s === 'string'))];
    const before = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
    for (const [, b] of used) {
      if (typeof b.stage !== 'string') continue;
      let up = b.parent;
      while (up && typeof this.blocks.get(up)!.stage !== 'string') up = this.blocks.get(up)!.parent;
      const outer = up && (this.blocks.get(up)!.stage as string);
      if (outer && outer !== b.stage) before.get(outer)!.add(b.stage);
    }
    // Each in turn, the first by run order whose inner stages are all out;
    // stages each inside the other keep run order
    const out: string[] = [];
    while (out.length < names.length) {
      const left = names.filter((n) => !out.includes(n));
      out.push(left.find((n) => [...before.get(n)!].every((i) => out.includes(i))) ?? left[0]);
    }
    return out;
  }

  // When each hinge() and slide() moves. With `stage`, it moves in that
  // stage: numbered stages first, in number order, then named ones in the
  // order they first run, one named inside another before it, each 1 / S
  // of the opening. Without, it moves in
  // the stage of the nearest block round it that has one, or else all
  // through the opening. Within that, blocks inside one another move in
  // turn, the inner first: a block's level is 1 with no moving block of
  // its own timing inside, else one more than the highest inside it, and
  // the outermost, at level L, shares its time out, level k getting the
  // k-th of L equal parts. A spin() inside a spin() with no stage of its
  // own turns along with it, as a planet gear on its carrier.
  private timeMoves() {
    const used = [...this.blocks].filter(([, b]) => b.used);
    const numbers = [...new Set(used.map(([, b]) => b.stage).filter((s) => typeof s === 'number'))];
    numbers.sort((a, b) => (a as number) - (b as number));
    const names = this.orderNames(used);
    const order = [...numbers, ...names];
    this.stageNames.push(...order.map((s) => String(s)));
    const S = order.length;
    // Each block's own timing: its own stage, or the root of its nest
    const leads = (m: Move) => {
      const b = this.blocks.get(m)!;
      return b.stage !== undefined || !b.parent;
    };
    const together = (i: Move) => {
      const b = this.blocks.get(i)!;
      return !!b.spin && b.stage === undefined && !!b.parent && !!this.blocks.get(b.parent)!.spin;
    };
    const level = new Map<Move, number>();
    const of = (m: Move): number => {
      const known = level.get(m);
      if (known !== undefined) return known;
      const inside = this.blocks
        .get(m)!
        .inside.filter((i) => this.blocks.get(i)!.used && !leads(i) && !together(i));
      const k = 1 + Math.max(0, ...inside.map(of));
      level.set(m, k);
      return k;
    };
    const time = (m: Move, at: number, len: number, L: number) => {
      const b = this.blocks.get(m)!;
      const k = of(m);
      const span: [number, number] = [at + ((k - 1) / L) * len, at + (k / L) * len];
      if (span[0] !== 0 || span[1] !== 1) m.span = span;
      for (const i of b.inside)
        if (!this.blocks.get(i)!.used || leads(i)) continue;
        else if (together(i)) time(i, at, len, of(i));
        else time(i, at, len, L);
    };
    for (const [m, b] of used)
      if (leads(m)) {
        const k = b.stage === undefined ? -1 : order.indexOf(b.stage);
        if (k < 0) time(m, 0, 1, of(m));
        else time(m, k / S, 1 / S, of(m));
      }
  }

  private vec3(v: Value, name: string): Vec3 {
    const ok = (x: Value) => typeof x === 'number' && Number.isFinite(x);
    if (Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every(ok))
      return [v[0] as number, v[1] as number, (v[2] as number | undefined) ?? 0];
    throw new Error(`${name} must be [x, y, z], got ${show(v)}`);
  }

  private placements(at: Value, turn: Value, qty: number): Placement[] {
    const list = (v: Value, name: string): Vec3[] => {
      if (v === undefined) return [[0, 0, 0]];
      if (Array.isArray(v) && v.length > 0 && Array.isArray(v[0]))
        return v.map((item, i) => this.vec3(item, `${name}[${i}]`));
      return [this.vec3(v, name)];
    };
    const ats = list(at, 'at');
    const turns = list(turn, 'rotate');
    for (const [items, name] of [
      [ats, 'at'],
      [turns, 'rotate'],
    ] as const)
      if (items.length !== 1 && items.length !== qty)
        throw new Error(
          `${name} needs one placement per copy: qty is ${qty} but ${name} has ${items.length}`,
        );
    return Array.from({ length: qty }, (_, i) => ({
      at: ats[ats.length === 1 ? 0 : i],
      rotate: turns[turns.length === 1 ? 0 : i],
    }));
  }

  private points(v: Value, name: string): Pt[] {
    if (!Array.isArray(v)) throw new Error(`${name} must be a list of [x, y] points`);
    return v.map((p, i) => {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))
        throw new Error(`${name}[${i}] must be an [x, y] point, got ${show(p)}`);
      return [p[0] as number, p[1] as number];
    });
  }

  private dyn(env: Env, name: string): Value {
    return env.get(name).value;
  }

  private spend(points: number) {
    this.pointCount += points;
    if (!(points <= this.limits.maxPoints && this.pointCount <= this.limits.maxPoints * 10))
      throw new Error(
        `the shapes need more than ${this.limits.maxPoints} points, the limit. Use fewer or simpler shapes.`,
      );
  }

  private checkValue(v: Value, pos: Pos | undefined, fn?: string) {
    if (Array.isArray(v) || typeof v === 'string')
      this.checkSize(v.length, typeof v === 'string', pos, fn);
  }

  private checkSize(n: number, isString: boolean, pos: Pos | undefined, fn?: string) {
    if (n > this.limits.maxListLength)
      throw new KerfError(
        `${fn ? `${fn}(): ` : ''}${isString ? `a string of ${n} characters` : `a list of ${n} items`} is more than the limit of ${this.limits.maxListLength}`,
        pos,
      );
    this.charge(isString ? Math.ceil(n / CHARS_PER_ITEM) : n + LIST_COST, pos);
  }

  private segs(env: Env) {
    const fn = toNumber(this.dyn(env, '$fn')) || 0;
    const fa = toNumber(this.dyn(env, '$fa')) || 2;
    const fs = toNumber(this.dyn(env, '$fs')) || 0.2;
    const max = this.limits.maxSegments;
    return (r: number) => {
      const n = fragments(r, fn, fa, fs);
      if (!(n <= max))
        throw new Error(
          `a circle with ${n} segments is more than the limit of ${max}. Lower $fn, or raise $fa or $fs.`,
        );
      return n;
    };
  }

  private thickness(env: Env): number {
    const t = this.dyn(env, '$thickness');
    // A calculation that went wrong (0/0, 1/0) is not a thickness
    if (typeof t !== 'number' || !(t > 0 && Number.isFinite(t)))
      throw new Error(`$thickness must be a positive number, got ${show(t)}`);
    return t;
  }

  private kerf(env: Env): number {
    const k = this.dyn(env, '$kerf');
    if (k === undefined) return 0;
    if (typeof k !== 'number' || !(k >= 0 && Number.isFinite(k)))
      throw new Error(`$kerf must be a number, 0 or more, got ${show(k)}`);
    return k;
  }

  private fingerWidth(a: Args, env: Env, index: number): number {
    const f = this.arg(a, 'finger', index);
    if (typeof f === 'number' && f > 0) return f;
    return Math.max(3 * this.thickness(env), 6);
  }

  private measure(a: Args, env: Env) {
    if (!this.opts.fonts)
      throw new KerfError(
        'text needs a font. Pass fonts to render(), or --font on the command line.',
        a.at,
      );
    const shown = write(this.arg(a, 'text', 0, ''), this.limits.maxTextLength);
    if (!shown.whole)
      throw new KerfError(
        `the text is more than ${this.limits.maxTextLength} characters, the limit for one text()`,
        a.at,
      );
    // Laying out text takes a step for each character
    this.tick(a.at, shown.text.length);
    try {
      const o = this.textOpts(a, env, shown.text);
      return { ...textMetrics(this.opts.fonts, shown.text, o), size: o.size };
    } catch (e) {
      if (e instanceof KerfError) throw e;
      throw new KerfError((e as Error).message, a.at);
    }
  }

  private textOpts(a: Args, env: Env, shown?: string) {
    const o = {
      size: this.num(this.arg(a, 'size', 1, 10), 'text', 'size'),
      font: toText(this.arg(a, 'font', 2, this.dyn(env, '$font') ?? '')),
      halign: toText(this.arg(a, 'halign', -1, 'left')),
      valign: toText(this.arg(a, 'valign', -1, 'baseline')),
      spacing: toNumber(this.arg(a, 'spacing', -1, 1)),
    };
    // fit = width, or [width, cap height]: no wider than the width, capitals
    // no taller than the height, and no bigger than size if given
    const fit = this.arg(a, 'fit', -1);
    if (fit !== undefined && shown !== undefined && this.opts.fonts) {
      const [w, h] = Array.isArray(fit) ? [fit[0], fit[1]] : [fit, undefined];
      const limit = (v: Value, what: string) => {
        if (v === undefined) return undefined;
        const n = this.num(v, 'text', 'fit');
        if (!(n > 0)) throw new Error(`fit must be a ${what} more than 0`);
        return n;
      };
      const fw = limit(w, 'width');
      const fh = limit(h, 'height');
      if (Array.isArray(fit) && (fit.length !== 2 || (fw === undefined && fh === undefined)))
        throw new Error('fit must be a width, or [width, height] with either one undef');
      const one = textMetrics(this.opts.fonts, shown, { ...o, size: 1 });
      // As wide as its advance, or its glyphs where they reach past it, as a
      // q's tail or an italic's overhang does
      const ink =
        fw === undefined ? null : bounds(textRegions(this.opts.fonts, shown, { ...o, size: 1 }));
      const wide = Math.max(one.advance, ink ? ink[2] - ink[0] : 0);
      const sizes = [
        ...(fw !== undefined && wide > 0 ? [fw / wide] : []),
        ...(fh !== undefined && one.cap > 0 ? [fh / one.cap] : []),
      ];
      if (sizes.length) {
        const given = this.arg(a, 'size', 1);
        o.size = Math.min(...sizes, ...(given === undefined ? [] : [o.size]));
      }
    }
    return o;
  }

  // The text as a block of lines: each "\n" breaks a line, and with
  // lines = n the paragraphs break at spaces into up to n lines in all,
  // as even as they go. With fit, the number of lines that lets the text
  // be biggest; each line aligned by halign, the block by valign.
  private textBlock(
    a: Args,
    text: string,
    o: TextOptions,
    maxLines: number,
    spacing: number,
  ): Poly[] {
    const fonts = this.opts.fonts!;
    const one = { ...o, size: 1 };
    const widths = new Map<string, number>();
    const width = (line: string) => {
      if (!line) return 0;
      let w = widths.get(line);
      if (w === undefined) {
        const m = textMetrics(fonts, line, one);
        w = Math.max(m.advance, m.bounds[1][0] - m.bounds[0][0]);
        widths.set(line, w);
      }
      return w;
    };
    const paras = text.split('\n').map((p) => p.split(/ +/).filter(Boolean));
    // The words of a paragraph in k lines, the widest as narrow as it goes
    const split = (words: string[], k: number): string[] => {
      if (k <= 1 || words.length <= 1) return [words.join(' ')];
      const m = words.length;
      const n = Math.min(k, m);
      const line = (i: number, j: number) => width(words.slice(i, j).join(' '));
      // best[c][j]: the narrowest widest line for words j.. in c lines
      const best: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(Infinity));
      const cut: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(m));
      for (let j = 0; j < m; j++) best[1][j] = line(j, m);
      for (let c = 2; c <= n; c++)
        for (let j = 0; j < m; j++)
          for (let e = j + 1; e <= m - c + 1; e++) {
            const w = Math.max(line(j, e), best[c - 1][e]);
            if (w < best[c][j]) [best[c][j], cut[c][j]] = [w, e];
          }
      const out: string[] = [];
      for (let c = n, j = 0; c >= 1; c--) {
        const e = c === 1 ? m : cut[c][j];
        out.push(words.slice(j, e).join(' '));
        j = e;
      }
      return out;
    };
    // `total` lines in all: each extra line goes to the widest paragraph
    const layout = (total: number): string[] => {
      const counts = paras.map(() => 1);
      for (let extra = total - paras.length; extra > 0; extra--) {
        let wide = -1;
        let at = -1;
        paras.forEach((words, i) => {
          if (counts[i] >= words.length) return;
          const w = Math.max(...split(words, counts[i]).map(width));
          if (w > wide) [wide, at] = [w, i];
        });
        if (at < 0) break;
        counts[at]++;
      }
      return paras.flatMap((words, i) => split(words, counts[i]));
    };
    const m1 = textMetrics(fonts, 'H', one);
    const lineH = spacing * (m1.ascent - m1.descent);
    const given = this.arg(a, 'size', 1);
    const fit = this.arg(a, 'fit', -1);
    const [fw, fh] =
      fit === undefined
        ? [undefined, undefined]
        : Array.isArray(fit)
          ? [fit[0] as number | undefined, fit[1] as number | undefined]
          : [fit as number, undefined];
    const sizeOf = (lines: string[]) => {
      if (fit === undefined) return o.size;
      const sizes = [
        ...(fw !== undefined ? [fw / Math.max(...lines.map(width), 1e-9)] : []),
        ...(fh !== undefined ? [fh / (m1.cap + (lines.length - 1) * lineH)] : []),
        ...(given !== undefined ? [this.num(given, 'text', 'size')] : []),
      ];
      return Math.min(...sizes);
    };
    // With fit, the number of lines that lets the text be biggest; without,
    // as many as lines allows
    let lines = layout(Math.max(maxLines, paras.length));
    if (fit !== undefined) {
      let size = -1;
      for (let t = paras.length; t <= Math.max(maxLines, paras.length); t++) {
        const l = layout(t);
        const s = sizeOf(l);
        if (s > size * (1 + 1e-9)) [lines, size] = [l, s];
      }
    }
    const size = sizeOf(lines);
    const polys: Poly[] = [];
    lines.forEach((line, j) => {
      for (const p of textRegions(fonts, line, { ...o, size, valign: 'baseline' }))
        polys.push(p.map(([x, y]): Pt => [x, y - j * lineH * size]));
    });
    const b = bounds(polys);
    if (!b) return [];
    const dy =
      o.valign === 'top'
        ? -b[3]
        : o.valign === 'center'
          ? -(b[1] + b[3]) / 2
          : o.valign === 'bottom'
            ? -b[1]
            : o.valign === 'cap'
              ? -(m1.cap * size - (lines.length - 1) * lineH * size) / 2
              : 0;
    return dy ? polys.map((p) => p.map(([x, y]): Pt => [x, y + dy])) : polys;
  }

  private edges(v: Value): Edge[] {
    const all = (e: Value): Edge => {
      if (e === 'out' || e === 'in' || e === 'flat') return e;
      throw new Error(`edges must be "out", "in" or "flat", got ${show(e)}`);
    };
    if (typeof v === 'string') return [all(v), all(v), all(v), all(v)];
    if (Array.isArray(v) && v.length === 4) return v.map(all);
    throw new Error('edges must be one value or a list of 4: [bottom, right, top, left]');
  }

  // The back-face twin of a layer, made on first use
  private backLayer(name: string): string {
    const back = `${name}-back`;
    const known = this.layers.get(back);
    // A front layer of the program's own with that name must not take the
    // back's marks into the front file
    if (known && known.side !== 'back')
      throw new Error(
        `the back of layer "${name}" is the layer "${back}", which this program already uses for the front. Rename that layer.`,
      );
    if (!known) {
      const def = this.layers.get(name) ?? { name, mode: 'line' as const, color: '#00aa00' };
      this.layers.set(back, { ...def, name: back, side: 'back' });
      this.layerDefs++;
    }
    return back;
  }

  // part(fold = ...): [from, to, angle] or a list of them, each angle
  // times `open` (0 lies flat, 1 folds as given)
  private folds(v: Value, openArg: Value): Fold[] {
    if (v === undefined) return [];
    const open = openArg === undefined ? 1 : this.num(openArg, 'part', 'fold_open');
    if (!Number.isFinite(open)) throw new Error('fold_open must be a number');
    const list =
      Array.isArray(v) && v.length && Array.isArray(v[0]) && Array.isArray(v[0][0]) ? v : [v];
    return list.map((f, i) => {
      if (!Array.isArray(f) || f.length !== 3)
        throw new Error(
          `fold${list.length > 1 ? `[${i}]` : ''} must be [from, to, angle], as [[0, 0], [0, 60], 90]`,
        );
      const [from, to] = [this.vec2(f[0], 'fold', false), this.vec2(f[1], 'fold', false)];
      const angle = this.num(f[2], 'part', 'fold');
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 1e-6)
        throw new Error('a fold needs two different points');
      if (!(Math.abs(angle) <= 180))
        throw new Error(`a fold's angle must be from -180 to 180, got ${show(f[2])}`);
      return { from: from as Pt, to: to as Pt, angle: angle * open };
    });
  }

  private bends(v: Value): { x0: number; x1: number; angle: number }[] {
    // An empty list is no bends: a strip computed to have none is straight
    if (v === undefined || (Array.isArray(v) && !v.length)) return [];
    const list = Array.isArray(v) && Array.isArray(v[0]) ? v : [v];
    return list.map((b, i) => {
      if (
        !Array.isArray(b) ||
        b.length !== 3 ||
        !b.every((x) => typeof x === 'number' && Number.isFinite(x))
      )
        throw new Error(
          `bend must be [x0, x1, angle] or a list of them, got ${show(b)}${list.length > 1 ? ` at ${i}` : ''}`,
        );
      const [x0, x1, angle] = b as number[];
      if (!(x1 > x0)) throw new Error(`a bend's x1 must be more than its x0, got ${show(b)}`);
      return { x0, x1, angle };
    });
  }

  private makeBuiltins(): Record<string, (c: BuiltinCtx) => Shape> {
    const tr = (c: BuiltinCtx, m: Matrix) => transform(c.children(), m);
    const layerTag = (name: string) => (c: BuiltinCtx) => retag(c.children(), name);
    // engrave(side = "back"): marks for the part's other face
    const sided = (name: string) => (c: BuiltinCtx) => {
      const side = this.arg(c.args, 'side', 0, 'front');
      if (side !== 'front' && side !== 'back')
        throw new Error(`side must be "front" or "back", got ${show(side)}`);
      // Text on the back reads the right way round on the back face
      if (side === 'back') c.env.vars.set('$mirrored', !truthy(this.dyn(c.env, '$mirrored')));
      return retag(c.children(), side === 'back' ? this.backLayer(name) : name);
    };
    return {
      rect: (c) => {
        const [w, h] = this.vec2(this.arg(c.args, 'size', 0, 1), 'size');
        const r = toNumber(this.arg(c.args, 'r', -1, 0)) || 0;
        const center = truthy(this.arg(c.args, 'center', 1, false));
        const p = roundedRect(w, h, r, this.segs(c.env));
        return regionShape(union([center ? p.map(([x, y]): Pt => [x - w / 2, y - h / 2]) : p]));
      },
      square: (c) => this.builtins.rect(c),
      circle: (c) => {
        const d = this.arg(c.args, 'd', -1);
        const r =
          d !== undefined
            ? this.num(d, 'circle', 'd') / 2
            : this.num(this.arg(c.args, 'r', 0, 1), 'circle', 'r');
        return regionShape([ellipsePoly(r, r, this.segs(c.env)(r))]);
      },
      ellipse: (c) => {
        // d = [width, height] or one diameter, instead of the radii
        const d = this.arg(c.args, 'd', -1);
        const [rx, ry] =
          d !== undefined
            ? this.vec2(d, 'd').map((v) => v / 2)
            : this.vec2(this.arg(c.args, 'r', 0, 1), 'r');
        return regionShape([ellipsePoly(rx, ry, this.segs(c.env)(Math.max(rx, ry)))]);
      },
      regular_polygon: (c) => {
        const n = Math.max(
          3,
          Math.floor(this.num(this.arg(c.args, 'n', 0, 6), 'regular_polygon', 'n')),
        );
        const r = this.num(this.arg(c.args, 'r', 1, 10), 'regular_polygon', 'r');
        if (!(n <= this.limits.maxSegments))
          throw new Error(`${n} corners is more than the limit of ${this.limits.maxSegments}`);
        return regionShape([ellipsePoly(r, r, n)]);
      },
      star: (c) => {
        const n = Math.max(2, Math.floor(this.num(this.arg(c.args, 'n', 0, 5), 'star', 'n')));
        const r = this.num(this.arg(c.args, 'r', 1, 10), 'star', 'r');
        const ri = this.num(this.arg(c.args, 'inner', 2, r * 0.45), 'star', 'inner');
        if (!(n * 2 <= this.limits.maxSegments))
          throw new Error(`${n} points is more than the limit of ${this.limits.maxSegments / 2}`);
        const p: Poly = [];
        for (let i = 0; i < n * 2; i++) {
          const a = Math.PI / 2 + (Math.PI * i) / n;
          const rr = i % 2 ? ri : r;
          p.push([rr * Math.cos(a), rr * Math.sin(a)]);
        }
        return regionShape(union([p]));
      },
      polygon: (c) => {
        const pts = this.points(this.arg(c.args, 'points', 0), 'points');
        const paths = this.arg(c.args, 'paths', 1);
        const polys: Poly[] = Array.isArray(paths)
          ? paths.map((ix) =>
              (Array.isArray(ix) ? ix : []).map((i) => pts[toNumber(i)]).filter(Boolean),
            )
          : [pts];
        return regionShape(union(polys, 'evenodd'));
      },
      path: (c) => {
        const d = this.arg(c.args, 'd', 0);
        if (typeof d !== 'string')
          throw new Error('path() needs SVG path data, like path("M0 0 L10 0 L5 8 Z")');
        const flat = flatten(parseSvgPath(d), 0.01);
        const fill = this.arg(c.args, 'fill', -1, 'evenodd') === 'nonzero' ? 'nonzero' : 'evenodd';
        // close = true: every open subpath is closed back to its start
        if (truthy(this.arg(c.args, 'close', -1, false)))
          return regionShape(
            union([...flat.closed, ...flat.open.filter((p) => p.length > 2)], fill),
          );
        return merge([regionShape(union(flat.closed, fill)), lineShape(flat.open)]);
      },
      line: (c) => {
        const a = this.vec2(this.arg(c.args, 'from', 0, [0, 0]), 'from', false);
        const b = this.vec2(this.arg(c.args, 'to', 1, [10, 0]), 'to', false);
        const width = this.arg(c.args, 'width', 2);
        if (width === undefined) return lineShape([[a, b]]);
        // With a width, an area: a strip between the points, square ends
        const w = this.num(width, 'line', 'width');
        if (!(w > 0)) throw new Error('width must be more than 0');
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!l) return emptyShape();
        const nx = (-(b[1] - a[1]) / l) * (w / 2),
          ny = ((b[0] - a[0]) / l) * (w / 2);
        return regionShape(
          union([
            [
              [a[0] + nx, a[1] + ny],
              [a[0] - nx, a[1] - ny],
              [b[0] - nx, b[1] - ny],
              [b[0] + nx, b[1] + ny],
            ],
          ]),
        );
      },
      polyline: (c) => {
        const pts = this.points(this.arg(c.args, 'points', 0), 'points');
        const closed = truthy(this.arg(c.args, 'closed', 1, false));
        return lineShape([closed && pts.length ? [...pts, pts[0]] : pts]);
      },
      arc: (c) => {
        const r = this.num(this.arg(c.args, 'r', 0, 10), 'arc', 'r');
        const a0 = this.num(this.arg(c.args, 'start', 1, 0), 'arc', 'start');
        const a1 = this.num(this.arg(c.args, 'end', 2, 90), 'arc', 'end');
        const n = Math.max(2, Math.ceil((this.segs(c.env)(r) * Math.abs(a1 - a0)) / 360));
        if (!(n <= this.limits.maxSegments))
          throw new Error(
            `an arc with ${n} segments is more than the limit of ${this.limits.maxSegments}`,
          );
        const p: Poly = [];
        for (let i = 0; i <= n; i++) {
          const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
          p.push([r * Math.cos(a), r * Math.sin(a)]);
        }
        return lineShape([p]);
      },
      text: (c) => {
        if (!this.opts.fonts)
          throw new Error(
            'text() needs a font. Pass fonts to render(), or --font on the command line.',
          );
        const text = this.arg(c.args, 'text', 0, '');
        const shown = write(text, this.limits.maxTextLength);
        if (!shown.whole)
          throw new Error(
            `the text is more than ${this.limits.maxTextLength} characters, the limit for one text()`,
          );
        this.tick(c.args.at, shown.text.length);
        const topts = this.textOpts(c.args, c.env, shown.text);
        // path = points or arc = r: the text laid along a path or round a
        // circle, centred on it unless halign says otherwise
        const pathArg = this.arg(c.args, 'path', -1);
        const arcArg = this.arg(c.args, 'arc', -1);
        if (pathArg !== undefined && arcArg !== undefined)
          throw new Error('text() takes path or arc, not both');
        // lines = n, or a "\n" in the text: a block of lines, broken at
        // spaces to fit `fit` best
        const linesArg = this.arg(c.args, 'lines', -1);
        const maxLines =
          linesArg === undefined ? 1 : Math.floor(this.num(linesArg, 'text', 'lines'));
        if (!(maxLines >= 1 && maxLines <= 20))
          throw new Error(`lines must be from 1 to 20, got ${show(linesArg)}`);
        const block = shown.text.includes('\n') || maxLines > 1;
        if (block && (pathArg !== undefined || arcArg !== undefined))
          throw new Error('text() lays lines in a block, or along a path, not both');
        let glyphs: Poly[];
        const spacing = this.num(this.arg(c.args, 'line_spacing', -1, 1), 'text', 'line_spacing');
        if (!(spacing > 0)) throw new Error('line_spacing must be more than 0');
        // weld = true: the letters of each word slid together into one
        // piece, as a script name is cut; underline = h joins the words
        const weldArg = this.arg(c.args, 'weld', -1, false);
        const weld = typeof weldArg === 'number' ? weldArg > 0 : truthy(weldArg);
        const overlap = typeof weldArg === 'number' ? weldArg : undefined;
        const underArg = this.arg(c.args, 'underline', -1);
        const underline = underArg === undefined ? 0 : this.num(underArg, 'text', 'underline');
        if (!(underline >= 0)) throw new Error('underline must be a height, 0 or more');
        if (underline > 0 && !weld) throw new Error('underline goes with weld = true');
        if (weld && (block || pathArg !== undefined || arcArg !== undefined))
          throw new Error('weld = true is for one line of text, not lines or a path');
        if (weld) {
          const welded = textWeld(this.opts.fonts, shown.text, topts, underline, overlap);
          glyphs = welded.polys;
          if (welded.loose.length)
            this.warn(
              `text(): welded, "${shown.text.length > 20 ? `${shown.text.slice(0, 20)}...` : shown.text}" still has ${welded.loose.length} loose piece${welded.loose.length > 1 ? 's' : ''} (${welded.loose.map((ch) => `in "${ch}"`).join(', ')}), as an i's dot or a word apart; add underline = h or bridge = w to join ${welded.loose.length > 1 ? 'them' : 'it'} (${where(c.args.at, false)})`,
            );
        } else if (block) glyphs = this.textBlock(c.args, shown.text, topts, maxLines, spacing);
        else if (pathArg !== undefined || arcArg !== undefined) {
          let along: Pt[];
          if (arcArg !== undefined) {
            const r = this.num(arcArg, 'text', 'arc');
            if (!(r !== 0 && Number.isFinite(r)))
              throw new Error(`arc must be a radius other than 0, got ${show(arcArg)}`);
            along = arcPath(r);
          } else {
            along = this.points(pathArg, 'path');
            if (along.length < 2) throw new Error('path needs at least two points');
          }
          if (this.arg(c.args, 'halign', -1) === undefined) topts.halign = 'center';
          const laid = textAlong(this.opts.fonts, shown.text, topts, along);
          if (laid.over > 0.01)
            this.warn(
              `text(): "${shown.text.length > 20 ? `${shown.text.slice(0, 20)}...` : shown.text}" is ${Math.round(laid.over * 10) / 10} mm longer than its ${arcArg !== undefined ? 'circle' : 'path'} allows, so it carries on past the end (${where(c.args.at, false)})`,
            );
          glyphs = laid.polys;
        } else glyphs = textRegions(this.opts.fonts, shown.text, topts);
        // weight = "bold" thickens the strokes by a share of the size, or a
        // number of mm (less than 0 thins them); bridge = w joins every
        // island (an i's dot, an accent, a stencil's counter) to the rest
        const weightArg = this.arg(c.args, 'weight', -1);
        const bridgeArg = this.arg(c.args, 'bridge', -1);
        if (weightArg !== undefined && weightArg !== 'regular') {
          const grow =
            weightArg === 'bold' ? 0.035 * topts.size : this.num(weightArg, 'text', 'weight');
          if (grow) glyphs = offset(union(glyphs), grow, 'round');
        }
        if (bridgeArg !== undefined)
          glyphs = joinIslands(glyphs, this.num(bridgeArg, 'text', 'bridge'));
        // In a mirrored part the text is drawn mirrored, to read the right
        // way round once the part is
        // Flipped within its own width, so it stays where it was put
        if (truthy(this.dyn(c.env, '$mirrored'))) {
          let [lo, hi] = [Infinity, -Infinity];
          for (const p of glyphs)
            for (const [x] of p) [lo, hi] = [Math.min(lo, x), Math.max(hi, x)];
          return regionShape(union(glyphs.map((p) => p.map(([x, y]): Pt => [lo + hi - x, y]))));
        }
        return regionShape(glyphs);
      },
      translate: (c) => {
        const [x, y] = this.vec2(this.arg(c.args, 'v', 0, [0, 0]), 'v', false);
        return tr(c, [1, 0, 0, 1, x, y]);
      },
      rotate: (c) => {
        const a = this.arg(c.args, 'a', 0, 0);
        const deg = Array.isArray(a) ? toNumber(a[2] ?? 0) : this.num(a, 'rotate', 'a');
        const r = (deg * Math.PI) / 180;
        const cs = Math.cos(r),
          sn = Math.sin(r);
        const ctr = this.arg(c.args, 'center', -1);
        let m: Matrix = [cs, sn, -sn, cs, 0, 0];
        if (ctr !== undefined) {
          const [cx, cy] = this.vec2(ctr, 'center', false);
          m = [cs, sn, -sn, cs, cx - cs * cx + sn * cy, cy - sn * cx - cs * cy];
        }
        return tr(c, m);
      },
      scale: (c) => {
        const [sx, sy] = this.vec2(this.arg(c.args, 'v', 0, 1), 'v');
        return tr(c, [sx, 0, 0, sy, 0, 0]);
      },
      mirror: (c) => {
        const [x, y] = this.vec2(this.arg(c.args, 'v', 0, [1, 0]), 'v', false);
        const l = Math.hypot(x, y) || 1;
        const nx = x / l,
          ny = y / l;
        return tr(c, [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, 0, 0]);
      },
      multmatrix: (c) => {
        const m = this.arg(c.args, 'm', 0);
        if (!Array.isArray(m) || m.length < 2) throw new Error('m must be a 2x3 or 3x3 matrix');
        const r0 = m[0] as number[],
          r1 = m[1] as number[];
        return tr(c, [r0[0], r1[0], r0[1], r1[1], r0[2] ?? 0, r1[2] ?? 0]);
      },
      union: (c) => c.children(),
      group: (c) => c.children(),
      // As in OpenSCAD, a child that made nothing at all (see NO_NODE) is
      // left out: it is not the shape cut from, and it doesn't empty an
      // intersection
      difference: (c) => {
        const [first, ...rest] = c.childList().filter(madeNode);
        if (!first) return emptyShape();
        const cutter = flat(rest, 'difference');
        return mapLayers(first, (l) => ({
          regions: difference(l.regions, cutter.regions),
          lines: clipLines(l.lines, union(cutter.regions), 'outside'),
        }));
      },
      intersection: (c) => {
        const kids = c.childList().filter(madeNode);
        if (!kids.length) return emptyShape();
        // Children that only draw lines don't limit the area: their lines
        // are clipped to the others, in whichever order they come
        const freeArea = (s: Shape) => [...s.layers.values()].some((l) => l.regions.length);
        // A part's own shapes count too: a part as the first child is
        // clipped to the others, as difference() cuts one
        const area = (s: Shape) =>
          freeArea(s) || s.parts.some((p) => [...p.layers.values()].some((l) => l.regions.length));
        // A child's area, its parts' included (hide()'s areas never count)
        const regionsOf = (s: Shape) =>
          [s.layers, ...s.parts.map((p) => p.layers)].flatMap((m) =>
            [...m].flatMap(([k, l]) => (k === HIDDEN ? [] : l.regions)),
          );
        const keepOf = (skip: Shape) => {
          let keep: Poly[] | undefined;
          for (const r of kids) {
            if (r === skip || !area(r)) continue;
            const u = union(regionsOf(r));
            keep = keep ? intersection(keep, u) : u;
          }
          return keep;
        };
        // The area is what every child covers, so a child of lines alone
        // leaves none; each child's lines are clipped to the area of the
        // others, and pass whole when no other child has any
        const first = kids[0];
        const allArea = kids.every(area);
        const keep = keepOf(first);
        let out = mapLayers(first, (l) => ({
          regions: !allArea ? [] : keep ? intersection(l.regions, keep) : l.regions,
          lines: keep ? clipLines(l.lines, keep, 'inside') : l.lines,
        }));
        for (const r of kids) {
          if (r === first) continue;
          if (r.parts.length)
            throw new Error('part() can only be the first child of intersection()');
          const k = keepOf(r);
          const lines = new Map<string, Layer>();
          for (const [name, l] of r.layers)
            if (l.lines.length)
              lines.set(name, {
                regions: [],
                lines: k ? clipLines(l.lines, k, 'inside') : l.lines,
              });
          if (!lines.size) continue;
          // With one part as the first child, the lines are the part's
          const only = out.parts.length === 1 && !freeArea(first) ? out.parts[0] : undefined;
          if (only) {
            const layers = new Map(only.layers);
            for (const [name, l] of lines) {
              const had = layers.get(name);
              layers.set(name, {
                regions: had?.regions ?? [],
                lines: [...(had?.lines ?? []), ...l.lines],
              });
            }
            out = { layers: out.layers, parts: [{ ...only, layers }] };
          } else out = merge([out, { layers: lines, parts: [] }]);
        }
        // A part that had material and has none left is lost: say so
        first.parts.forEach((p, i) => {
          const had = [...p.layers.values()].some((l) => l.regions.length);
          const left = [...(out.parts[i]?.layers.values() ?? [])].some((l) => l.regions.length);
          if (had && !left)
            this.warn(
              `intersection() leaves part "${p.name}" with nothing to cut: ${allArea ? 'its other children cover none of it' : 'a child of lines alone leaves no area; to clip lines to the part, put the intersection() inside it'} (${where(c.args.at, false)})`,
            );
        });
        return out;
      },
      // One hull for the shapes outside parts, and one inside each part
      hull: (c) => {
        const s = c.children();
        const each = (layers: Map<string, Layer>) => {
          const pts: Pt[] = [];
          let key = 'cut';
          let first = true;
          for (const [k, l] of layers) {
            if (k === HINGE) continue;
            if (first && (l.regions.length || l.lines.length)) {
              key = k;
              first = false;
            }
            for (const p of [...l.regions, ...l.lines]) for (const q of p) pts.push(q);
          }
          const h = hull(pts);
          return new Map([[key, { regions: h.length >= 3 ? [h] : [], lines: [] }]]);
        };
        return {
          layers: each(s.layers),
          parts: s.parts.map((p) => ({ ...p, layers: each(p.layers) })),
        };
      },
      offset: (c) => {
        const r = this.arg(c.args, 'r', 0);
        const delta = this.arg(c.args, 'delta', -1);
        const chamfer = truthy(this.arg(c.args, 'chamfer', -1, false));
        const d =
          r !== undefined ? this.num(r, 'offset', 'r') : this.num(delta ?? 0, 'offset', 'delta');
        const join = r !== undefined ? 'round' : chamfer ? 'square' : 'miter';
        return mapLayers(c.children(), (l) => ({
          regions: offset(l.regions, d, join),
          lines: l.lines,
        }));
      },
      // Repeats the first child over the area of the others, `spacing`
      // apart, every other row shifted by stagger of a step. Copies wholly
      // inside are kept as they are, those across the edge are clipped.
      pattern: (c) => {
        const [dx, dy] = this.vec2(this.arg(c.args, 'spacing', 0, 10), 'spacing');
        const stagger = this.num(this.arg(c.args, 'stagger', 1, 0), 'pattern', 'stagger');
        // whole = true: only the copies that lie wholly inside the area
        const wholeOnly = truthy(this.arg(c.args, 'whole', 2, false));
        if (!(dx > 0 && dy > 0)) throw new Error('spacing must be more than 0');
        const [tile, ...rest] = c.childList();
        if (!tile || !rest.length)
          throw new Error(
            'pattern() needs a tile and then the area to fill: pattern(10) { tile(); area(); }',
          );
        if (tile.parts.length) throw new Error('part() cannot be the tile of pattern()');
        const keep = union(flat(rest, 'pattern').regions);
        const tb = layerBounds(tile.layers);
        const ab = bounds(keep);
        if (!tb || !ab) return emptyShape();
        const j0 = Math.floor((ab[1] - tb[3]) / dy),
          j1 = Math.ceil((ab[3] - tb[1]) / dy);
        const i0 = Math.floor((ab[0] - tb[2]) / dx) - 1,
          i1 = Math.ceil((ab[2] - tb[0]) / dx) + 1;
        const count = (j1 - j0 + 1) * (i1 - i0 + 1);
        if (!(count <= this.limits.maxParts * 10))
          throw new Error(
            `the pattern would have ${count} copies, more than the limit of ${this.limits.maxParts * 10}`,
          );
        this.tick(c.args.at, count);
        // The area's separate pieces with their boxes: a tile is tested and
        // clipped only against the pieces it may touch, so an area of many
        // small shapes costs what they cover, not their bounding box
        const groups = pieces(keep).map((g) => ({ polys: g, box: bounds(g)! }));
        let near: Poly[] = keep;
        const inside = (x: number, y: number) => {
          let w = 0;
          for (const p of near)
            for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
              const [ax, ay] = p[j],
                [bx, by] = p[i];
              if (ay <= y) {
                if (by > y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) > 0) w++;
              } else if (by <= y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) < 0) w--;
            }
          return w !== 0;
        };
        const out = new Map<string, Layer>();
        const add = (k: string, l: Layer) => {
          const t = out.get(k) ?? { regions: [], lines: [] };
          for (const p of l.regions) t.regions.push(p);
          for (const p of l.lines) t.lines.push(p);
          out.set(k, t);
        };
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const ox = i * dx + (j % 2 ? stagger * dx : 0),
              oy = j * dy;
            const b = [tb[0] + ox, tb[1] + oy, tb[2] + ox, tb[3] + oy];
            if (b[2] < ab[0] || b[0] > ab[2] || b[3] < ab[1] || b[1] > ab[3]) continue;
            const hit = groups.filter(
              (g) => !(b[2] < g.box[0] || b[0] > g.box[2] || b[3] < g.box[1] || b[1] > g.box[3]),
            );
            if (!hit.length) continue;
            near = hit.length === groups.length ? keep : hit.flatMap((g) => g.polys);
            const corners = [
              inside(b[0], b[1]),
              inside(b[2], b[1]),
              inside(b[2], b[3]),
              inside(b[0], b[3]),
            ];
            // An edge of the area through the tile's box, even one with both
            // ends outside it, means the tile is not wholly inside
            const edge = near.some((p) =>
              p.some((q, k) => crossesBox(p[k ? k - 1 : p.length - 1], q, b)),
            );
            const whole = corners.every(Boolean) && !edge;
            if (wholeOnly && !whole) continue;
            const m: Matrix = [1, 0, 0, 1, ox, oy];
            for (const [k, l] of transform({ layers: tile.layers, parts: [] }, m).layers)
              add(
                k,
                whole
                  ? l
                  : {
                      regions: intersection(l.regions, near),
                      lines: clipLines(l.lines, near, 'inside'),
                    },
              );
          }
        return { layers: out, parts: [] };
      },
      // A smooth curve through points: a line, or with a width an area
      spline: (c) => {
        const pts = this.points(this.arg(c.args, 'points', 0), 'points');
        const width = this.arg(c.args, 'width', 1);
        const n = Math.max(
          1,
          Math.floor(this.num(this.arg(c.args, 'steps', -1, 8), 'spline', 'steps')),
        );
        const closed = truthy(this.arg(c.args, 'closed', -1, false));
        if (!(pts.length * n <= this.limits.maxSegments * 10))
          throw new Error('too many points: use fewer points or steps');
        const line = catmullRom(pts, n, closed);
        if (width === undefined) return lineShape([line]);
        const w = this.num(width, 'spline', 'width');
        if (!(w > 0)) throw new Error('width must be more than 0');
        return regionShape(union(strokeLines([line], w)));
      },
      // Parallel lines across the area of the children, `pitch` apart at
      // `angle` degrees; with a width, stripes of that width
      hatch: (c) => {
        const angle = this.num(this.arg(c.args, 'angle', 0, 45), 'hatch', 'angle');
        const pitch = this.num(this.arg(c.args, 'pitch', 1, 5), 'hatch', 'pitch');
        const width = this.arg(c.args, 'width', 2);
        if (!(pitch > 0)) throw new Error('pitch must be more than 0');
        const keep = union(flat([c.children()], 'hatch').regions);
        const b = bounds(keep);
        if (!b) return emptyShape();
        const [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
        const R = Math.hypot(b[2] - b[0], b[3] - b[1]) / 2 + pitch;
        const a = (angle * Math.PI) / 180;
        const [ux, uy] = [Math.cos(a), Math.sin(a)];
        const [vx, vy] = [-uy, ux];
        const n = Math.ceil(R / pitch);
        if (!(2 * n + 1 <= this.limits.maxSegments * 10))
          throw new Error('pitch is too small for the area');
        this.tick(c.args.at, 2 * n + 1);
        const lines: Poly[] = [];
        // Lines through the centre's grid, so stripes line up between shapes
        const k0 = Math.round((cx * vx + cy * vy) / pitch);
        for (let k = k0 - n; k <= k0 + n; k++) {
          const d = k * pitch - (cx * vx + cy * vy);
          const [px, py] = [cx + vx * d, cy + vy * d];
          lines.push([
            [px - ux * R, py - uy * R],
            [px + ux * R, py + uy * R],
          ]);
        }
        if (width === undefined) return lineShape(clipLines(lines, keep, 'inside'));
        const w = this.num(width, 'hatch', 'width');
        if (!(w > 0)) throw new Error('width must be more than 0');
        return regionShape(intersection(union(strokeLines(lines, w).map((p) => p)), keep));
      },
      // Evenly spaced lines following a direction field across the area of
      // the children: field(p) gives the direction at p, in degrees or as
      // a vector, or undef where lines stop
      flow: (c) => {
        const field = this.arg(c.args, 'field', 0);
        const spacing = this.num(this.arg(c.args, 'spacing', 1, 2), 'flow', 'spacing');
        if (!(spacing > 0)) throw new Error('spacing must be more than 0');
        const step = this.num(
          this.arg(c.args, 'step', 2, Math.min(0.5, spacing / 4)),
          'flow',
          'step',
        );
        if (!(step > 0 && step <= spacing))
          throw new Error('step must be more than 0 and at most the spacing');
        const minLength = this.num(
          this.arg(c.args, 'min_length', -1, 2 * spacing),
          'flow',
          'min_length',
        );
        const seed = this.num(this.arg(c.args, 'seed', -1, 1), 'flow', 'seed');
        const keep = union(flat([c.children()], 'flow').regions);
        const box = bounds(keep);
        if (!box) return emptyShape();
        const angle = (deg: number): Pt => [Math.cos(deg * RAD), Math.sin(deg * RAD)];
        let dir: (p: Pt) => Pt | null;
        if (typeof field === 'number') {
          const v = angle(field);
          dir = () => v;
        } else {
          const f = this.fieldFn(field, 'flow', c.env, c.args.at);
          dir = (p) => {
            const v = f(p);
            if (v === undefined) return null;
            if (typeof v === 'number' && Number.isFinite(v)) return angle(v);
            if (
              Array.isArray(v) &&
              typeof v[0] === 'number' &&
              typeof v[1] === 'number' &&
              Number.isFinite(v[0]) &&
              Number.isFinite(v[1])
            ) {
              const l = Math.hypot(v[0], v[1]);
              return l > 1e-12 ? [v[0] / l, v[1] / l] : null;
            }
            throw new Error(`field() must give an angle, a vector [x, y] or undef, got ${show(v)}`);
          };
        }
        const cells = ((box[2] - box[0]) / spacing) * ((box[3] - box[1]) / spacing);
        if (!(cells <= this.limits.maxPoints / 10))
          throw new Error('spacing is too small for the area');
        const lines = streamlines({
          spacing,
          step,
          minLength,
          seed,
          box,
          inside: insideTest(keep),
          dir,
          tick: () => this.tick(c.args.at),
          maxPoints: this.limits.maxPoints,
        });
        return lineShape(clipLines(lines, keep, 'inside'));
      },
      // Contour lines of a height field across the area of the children:
      // where field(p) crosses each level
      contours: (c) => {
        const field = this.arg(c.args, 'field', 0);
        const f = this.fieldFn(field, 'contours', c.env, c.args.at);
        const levels = this.arg(c.args, 'levels', 1, 10);
        const interval = this.arg(c.args, 'interval', -1);
        const cell = this.num(this.arg(c.args, 'cell', -1, 1), 'contours', 'cell');
        if (!(cell > 0)) throw new Error('cell must be more than 0');
        const keep = union(flat([c.children()], 'contours').regions);
        const b = bounds(keep);
        if (!b) return emptyShape();
        const nx = Math.ceil((b[2] - b[0]) / cell) + 1,
          ny = Math.ceil((b[3] - b[1]) / cell) + 1;
        if (!(nx * ny <= this.limits.maxPoints / 2))
          throw new Error(
            `a cell of ${cell} samples the area at ${nx * ny} points, more than the limit of ${this.limits.maxPoints / 2}: use a larger cell`,
          );
        const vals = new Float64Array(nx * ny);
        let lo = Infinity,
          hi = -Infinity;
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++) {
            const v = f([b[0] + i * cell, b[1] + j * cell]);
            if (v === undefined) {
              vals[j * nx + i] = NaN;
              continue;
            }
            if (typeof v !== 'number' || !Number.isFinite(v))
              throw new Error(`field() must give a number or undef, got ${show(v)}`);
            vals[j * nx + i] = v;
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
          }
        if (!(lo <= hi)) return emptyShape();
        let at: number[];
        if (interval !== undefined) {
          const d = this.num(interval, 'contours', 'interval');
          if (!(d > 0)) throw new Error('interval must be more than 0');
          const k0 = Math.ceil(lo / d),
            k1 = Math.floor(hi / d);
          if (!Number.isSafeInteger(k0) || !Number.isSafeInteger(k1))
            throw new Error(`the heights are too large for an interval of ${d}`);
          const n = Math.max(0, k1 - k0 + 1);
          if (!(n <= 10_000))
            throw new Error(`interval ${d} gives ${n} levels: use a larger interval`);
          at = Array.from({ length: n }, (_, i) => (k0 + i) * d);
        } else if (Array.isArray(levels)) {
          at = levels.map((v) => this.num(v, 'contours', 'levels'));
        } else {
          const n = Math.floor(this.num(levels, 'contours', 'levels'));
          if (!(n >= 1 && n <= 10_000)) throw new Error('levels must be 1 to 10000');
          at = Array.from({ length: n }, (_, k) => lo + ((hi - lo) * (k + 1)) / (n + 1));
        }
        // Charged level by level, so too many lines stop at the limit
        // before they are all made
        const lines: Poly[] = [];
        let made = 0;
        for (const level of at) {
          this.tick(c.args.at, Math.ceil((nx * ny) / 100));
          const ls = contourLines(vals, nx, ny, b[0], b[1], cell, level);
          const n = ls.reduce((sum, l) => sum + l.length, 0);
          if (!((made += n) <= this.limits.maxPoints))
            throw new Error(
              `the contour lines have more than ${this.limits.maxPoints} points, the limit: use fewer levels or a larger cell`,
            );
          this.spend(n);
          for (const l of ls) lines.push(l);
        }
        return lineShape(clipLines(lines, keep, 'inside'));
      },
      // Children back to front, as if each were opaque: the lines and
      // outlines of each are hidden where a later child's area covers
      // them, and filled layers lose that area; hide() is an area that
      // covers but is not drawn
      occlude: (c) => {
        let kids: Shape[];
        this.occluding++;
        try {
          kids = c.childItems();
        } finally {
          this.occluding--;
        }
        const mode = (k: string) => this.layers.get(k)?.mode ?? 'cut';
        const out: Shape[] = [];
        let above: Poly[] = [];
        for (let i = kids.length - 1; i >= 0; i--) {
          const k = kids[i];
          if (k.parts.length) throw new Error('part() cannot go inside occlude()');
          const layers = new Map<string, Layer>();
          for (const [name, l] of k.layers) {
            if (name === HIDDEN) continue;
            const m = mode(name);
            if (!above.length || m === 'cut' || m === 'guide') layers.set(name, l);
            else if (m === 'line')
              layers.set(name, {
                regions: [],
                lines: clipLines(
                  [...l.lines, ...union(l.regions).map((r) => [...r, r[0]])],
                  above,
                  'outside',
                ),
              });
            else
              layers.set(name, {
                regions: difference(l.regions, above),
                lines: clipLines(l.lines, above, 'outside'),
              });
          }
          out.push({ layers, parts: [] });
          const mine = [...k.layers]
            .filter(([name]) => mode(name) !== 'guide')
            .flatMap(([, l]) => l.regions);
          if (mine.length) above = union([...above, ...mine]);
        }
        return merge(out.reverse());
      },
      // An area that hides what is behind it in occlude(), not drawn
      hide: (c) => {
        if (!this.occluding) {
          this.warn(
            `hide() only works inside occlude(); it draws nothing (${where(c.args.at, false)})`,
          );
          return emptyShape();
        }
        return regionShape(union(flat([c.children()], 'hide').regions), HIDDEN);
      },
      // Painter's order: each child loses the area of every child after it.
      // With layers, child i goes on layers[i] ("" leaves it out: a bare
      // area that still covers the ones before it); without, each keeps
      // its own layers.
      paint: (c) => {
        const names = this.arg(c.args, 'layers', 0);
        if (
          names !== undefined &&
          (!Array.isArray(names) || names.some((n) => typeof n !== 'string'))
        )
          throw new Error('layers must be a list of layer names');
        const kids = c.childList();
        const out: Shape[] = [];
        let above: Poly[] = [];
        const regions: Poly[][] = [];
        for (let i = kids.length - 1; i >= 0; i--) {
          const k = kids[i];
          if (k.parts.length) throw new Error('part() cannot go inside paint()');
          const later = above;
          const mine = union(flat([k], 'paint').regions);
          regions[i] = mine;
          above = later.length ? union([...later, ...mine]) : mine;
          const layer = Array.isArray(names) ? (names[i] as string | undefined) : undefined;
          if (layer === '') continue;
          if (layer !== undefined) {
            if (!this.layers.has(layer))
              this.layers.set(layer, { name: layer, mode: 'fill', color: '#000000' });
            this.layerDefs++;
            out.push(regionShape(later.length ? difference(mine, later) : mine, layer));
            // hide()'s areas go on as they are, for an occlude() around
            const hidden = k.layers.get(HIDDEN);
            if (hidden) out.push({ layers: new Map([[HIDDEN, hidden]]), parts: [] });
          } else
            out.push(
              later.length
                ? mapLayers(k, (l) => ({
                    regions: difference(l.regions, later),
                    lines: clipLines(l.lines, later, 'outside'),
                  }))
                : k,
            );
        }
        this.invisiblePaint(kids, regions, names, c.args.at);
        return merge(out.reverse());
      },
      // Measures its first child: $bounds = [x0, y0, x1, y1] for the ones
      // after it. The first child is drawn only with draw = true.
      measure: (c) => {
        const draw = truthy(this.arg(c.args, 'draw', 0, false));
        const kids = c.childSeq((i, s) => {
          if (i !== 0) return;
          const b =
            layerBounds(s.layers) ??
            bounds(
              s.parts.flatMap((p) =>
                [...p.layers.values()].flatMap((l) => [...l.regions, ...l.lines]),
              ),
            );
          c.env.vars.set('$bounds', b ? [...b] : undefined);
          // The material's area and its balance point, from what is cut, on
          // any layer that cuts; without cuts, from everything but guides
          const layersOf = [s.layers, ...s.parts.map((p) => p.layers)];
          const modeOf = (k: string) =>
            this.layers.get(k)?.mode ?? (k === 'cut' || k === 'guide' ? k : undefined);
          const cut = layersOf.flatMap((ls) =>
            [...ls].filter(([k]) => modeOf(k) === 'cut').flatMap(([, l]) => l.regions),
          );
          const regions = cut.length
            ? cut
            : layersOf.flatMap((ls) =>
                [...ls]
                  .filter(([k]) => modeOf(k) !== 'guide' && modeOf(k) !== 'paint')
                  .flatMap(([, l]) => l.regions),
              );
          const m = regionMoments(union(regions));
          c.env.vars.set('$area', m.area);
          c.env.vars.set('$centroid', m.area > 0 ? m.centroid : undefined);
        });
        return merge(draw ? kids : kids.slice(1));
      },
      // Fills holes smaller than min_area (all holes without it)
      fill_holes: (c) => {
        const min = this.arg(c.args, 'min_area', 0);
        const limit = min === undefined ? Infinity : this.num(min, 'fill_holes', 'min_area');
        return mapLayers(c.children(), (l) => ({
          regions: union(l.regions).filter((p) => !(area(p) < 0 && -area(p) < limit)),
          lines: l.lines,
        }));
      },
      // Every island of the material joined to the rest by a strip w wide
      join_islands: (c) => {
        const w = this.num(this.arg(c.args, 'width', 0, 1), 'join_islands', 'width');
        if (!(w > 0)) throw new Error('join_islands(): width must be more than 0');
        const shape = c.children();
        const each = (from: Map<string, Layer>) =>
          new Map(
            [...from].map(([k, l]): [string, Layer] => [
              k,
              (this.layers.get(k)?.mode ?? 'cut') === 'cut'
                ? { regions: joinIslands(l.regions, w), lines: l.lines }
                : l,
            ]),
          );
        return {
          layers: each(shape.layers),
          parts: shape.parts.map((p) => ({ ...p, layers: each(p.layers) })),
        };
      },
      // The n biggest connected pieces of the material, so a trimmed or
      // generated outline can drop the crumbs it leaves; marks stay as drawn
      largest: (c) => {
        const n = Math.floor(this.num(this.arg(c.args, 'n', 0, 1), 'largest', 'n'));
        if (!(n >= 1)) throw new Error('largest(): n must be 1 or more');
        const keep = (regions: Poly[]) =>
          pieces(regions)
            .map((g) => ({ g, a: g.reduce((s, r) => s + area(r), 0) }))
            .sort((p, q) => q.a - p.a)
            .slice(0, n)
            .flatMap(({ g }) => g);
        const shape = c.children();
        const each = (from: Map<string, Layer>) =>
          new Map(
            [...from].map(([k, l]): [string, Layer] => [
              k,
              (this.layers.get(k)?.mode ?? 'cut') === 'cut'
                ? { regions: keep(l.regions), lines: l.lines }
                : l,
            ]),
          );
        return {
          layers: each(shape.layers),
          parts: shape.parts.map((p) => ({ ...p, layers: each(p.layers) })),
        };
      },
      // Round reliefs in the inside corners, for square corners to seat
      corner_relief: (c) => {
        const r = this.num(this.arg(c.args, 'r', 0, 0.5), 'corner_relief', 'r');
        if (!(r > 0)) throw new Error('corner_relief() needs r above 0');
        const turn = this.num(this.arg(c.args, 'angle', 1, 75), 'corner_relief', 'angle');
        return mapLayers(c.children(), (l) => {
          const all = union(l.regions);
          return { regions: difference(all, cornerReliefs(all, r, turn)), lines: l.lines };
        });
      },
      // Closes gaps and notches narrower than 2 r, keeping the outline
      close: (c) => {
        const r = this.num(this.arg(c.args, 'r', 0, 0.5), 'close', 'r');
        // sharp = true: shrunk back with mitred corners, so an inside
        // corner stays as drawn where it would be rounded to r
        const sharp = truthy(this.arg(c.args, 'sharp', 1, false));
        return mapLayers(c.children(), (l) => ({
          regions: sharp
            ? offset(offset(l.regions, r, 'round'), -r, 'miter', 0.01, 8)
            : offset(offset(l.regions, r, 'round'), -r, 'round'),
          lines: l.lines,
        }));
      },
      stroke: (c) => {
        const w = this.num(this.arg(c.args, 'width', 0, 1), 'stroke', 'width');
        return mapLayers(c.children(), (l) => ({
          regions: union([...l.regions, ...strokeLines(l.lines, w)]),
          lines: [],
        }));
      },
      outline: (c) =>
        mapLayers(c.children(), (l) => ({
          regions: [],
          lines: [...l.lines, ...union(l.regions).map((p) => [...p, p[0]])],
        })),
      cut: layerTag('cut'),
      score: sided('score'),
      engrave: sided('engrave'),
      guide: layerTag('guide'),
      layer: (c) => {
        const name = this.arg(c.args, 'name', 0);
        if (typeof name !== 'string' || !name) throw new Error('layer() needs a name');
        const mode = this.arg(c.args, 'mode', 1);
        const color = this.arg(c.args, 'color', 2);
        const known = this.layers.get(name);
        const order = this.arg(c.args, 'order', -1);
        const bleed = this.arg(c.args, 'bleed', -1);
        if (
          mode !== undefined ||
          color !== undefined ||
          order !== undefined ||
          bleed !== undefined ||
          !known
        ) {
          // Setting it again would make the back's marks front ones
          if (known?.side === 'back')
            throw new Error(
              `the layer "${name}" is the back of layer "${name.slice(0, -5)}"; set its mode and colour on that layer, or give this one another name`,
            );
          const m = (mode ?? known?.mode ?? 'line') as LayerDef['mode'];
          if (!['cut', 'line', 'fill', 'guide', 'paint'].includes(m))
            throw new Error('mode must be "cut", "line", "fill", "guide" or "paint"');
          const raw = toText(color ?? known?.color ?? '#00aa00');
          const col = /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : paintColor(raw);
          if (!col)
            throw new Error(
              `color must look like "#00aa00" or be a colour's name, as "red", got ${show(raw)}`,
            );
          const o = order === undefined ? known?.order : this.num(order, 'layer', 'order');
          const b = bleed === undefined ? known?.bleed : this.num(bleed, 'layer', 'bleed');
          if (b !== undefined && !(b >= 0)) throw new Error('bleed must be 0 or more');
          if (b && (m === 'cut' || m === 'paint')) throw new Error(`a ${m} layer has no bleed`);
          this.layerDefs++;
          const def: LayerDef = {
            name,
            mode: m,
            color: col,
            ...(o !== undefined && { order: o }),
            ...(b !== undefined && { bleed: b }),
          };
          this.layers.set(name, def);
          // Its back, if marks went there already, follows it
          const back = this.layers.get(`${name}-back`);
          if (back?.side === 'back') {
            if (m === 'cut')
              throw new Error(
                `layer "${name}" already has marks on the back face, so it cannot become a cut layer`,
              );
            this.layers.set(back.name, { ...def, name: back.name, side: 'back' });
          }
        }
        const side = this.arg(c.args, 'side', -1, 'front');
        const paint = this.layers.get(name)?.mode === 'paint';
        if (side !== 'front' && side !== 'back' && !(side === 'both' && paint))
          throw new Error(
            `side must be "front" or "back"${paint ? ' or "both"' : ''}, got ${show(side)}`,
          );
        if (side === 'back' && this.layers.get(name)?.mode === 'cut')
          throw new Error('a cut layer has no back: only marks go on the back face');
        if (side === 'back') c.env.vars.set('$mirrored', !truthy(this.dyn(c.env, '$mirrored')));
        // $paint = false: nothing is painted, so a paint layer draws nothing
        if (paint && this.dyn(c.env, '$paint') === false) return emptyShape();
        // Paint on both faces, as a flag or a hanging sign seen from both
        // sides: the same area on each
        if (side === 'both') {
          const kids = c.children();
          return merge([retag(kids, name), retag(kids, this.backLayer(name))]);
        }
        return retag(c.children(), side === 'back' ? this.backLayer(name) : name);
      },
      part: (c) => {
        const name = toText(this.arg(c.args, 'name', 0, 'part'));
        // A number of copies; anything else, as undef, is one as before
        const qtyArg = this.arg(c.args, 'qty', 1, 1);
        const qty = typeof qtyArg === 'number' ? Math.floor(qtyArg) : 1;
        if (!(qty >= 0)) throw new Error(`qty must be 0 or more, got ${show(qtyArg)}`);
        // qty = 0 makes nothing, so a list that comes out empty needs no guard
        if (qty === 0) return { layers: new Map(), parts: [] };
        const stackArg = this.arg(c.args, 'stack', -1);
        const stack = stackArg === undefined ? 1 : Math.floor(this.num(stackArg, 'part', 'stack'));
        if (!(stack >= 1)) throw new Error('stack must be 1 or more');
        this.copies += qty * stack;
        if (!(this.copies <= this.limits.maxParts))
          throw new Error(`more than ${this.limits.maxParts} part copies in total, the limit`);
        const at = this.arg(c.args, 'at', -1);
        const turn = this.arg(c.args, 'rotate', -1);
        const glueArg = this.arg(c.args, 'glue', -1);
        const glue = glueArg === undefined ? undefined : toText(glueArg);
        const face = toText(this.arg(c.args, 'face', -1, 'top'));
        if (face !== 'top' && face !== 'bottom')
          throw new Error(`face must be "top" or "bottom", got ${show(face)}`);
        // A glued part is placed on its host's face when the parts are
        // rendered, its at and rotate measured on that face
        const framed = this.frame !== IDENTITY4 && glue === undefined;
        // A bend shows only in the assembled view: it places the part too
        const bendArg = this.arg(c.args, 'bend', -1);
        // fold = [from, to, angle], or a list of them: card and paper folds
        // along any line, opened `fold_open` of the way (1 by default)
        const foldArg = this.arg(c.args, 'fold', -1);
        const folds = this.folds(foldArg, this.arg(c.args, 'fold_open', -1));
        if (folds.length && bendArg !== undefined)
          throw new Error('a part bends on living hinges or folds, not both');
        // press_fit = true: pressed into the part it is glued to, as an
        // inlay, so the two overlap on purpose
        const pressFit = truthy(this.arg(c.args, 'press_fit', -1, false));
        if (pressFit && glue === undefined) throw new Error('press_fit goes with glue = "host"');
        const free = truthy(this.arg(c.args, 'loose', -1, false));
        // split = true, or [w, h]: cut into pieces that fit, joined by
        // jigsaw knobs
        const splitArg = this.arg(c.args, 'split', -1);
        const split: true | [number, number] | undefined =
          splitArg === undefined || splitArg === false
            ? undefined
            : splitArg === true
              ? true
              : (this.vec2(splitArg, 'split', false) as [number, number]);
        if (Array.isArray(split) && !(split[0] > 0 && split[1] > 0))
          throw new Error('split must be true, or [width, height] more than 0');
        if (split && (bendArg !== undefined || folds.length))
          throw new Error('a part that bends or folds cannot be split');
        // hang = [x, y]: the point it hangs from, at `at`, on a cord `cord`
        // mm long; it swings in its own plane until its weight is below
        const hangArg = this.arg(c.args, 'hang', -1);
        const cordArg = this.arg(c.args, 'cord', -1);
        const hang =
          hangArg === undefined
            ? undefined
            : {
                at: this.vec2(hangArg, 'hang', false) as Pt,
                cord: cordArg === undefined ? 0 : this.num(cordArg, 'part', 'cord'),
              };
        if (hang && !(hang.cord >= 0 && Number.isFinite(hang.cord)))
          throw new Error(`cord must be a length, 0 or more, got ${show(cordArg)}`);
        if (cordArg !== undefined && !hang) throw new Error('cord goes with hang = [x, y]');
        if (
          hang &&
          (at === undefined || glue !== undefined || bendArg !== undefined || folds.length)
        )
          throw new Error(
            'a hanging part needs at, the point it hangs from, and no glue, bend or fold',
          );
        let placements =
          at === undefined &&
          turn === undefined &&
          !framed &&
          glue === undefined &&
          bendArg === undefined &&
          foldArg === undefined
            ? undefined
            : this.placements(at, turn, qty);
        // material = "red acrylic" names this part's material, as material() does
        const materialArg = this.arg(c.args, 'material', -1);
        if (materialArg !== undefined) c.env.vars.set('$material', toText(materialArg));
        const t = this.thickness(c.env);
        // paint = "red": the part's colour in the 3D view and the print
        // layout; it stays on its material's sheet
        const paintArg = this.arg(c.args, 'paint', -1);
        const painted = paintArg === undefined ? undefined : paintColor(toText(paintArg));
        if (paintArg !== undefined && !painted)
          throw new Error(
            `paint must look like "#c8372d" or be a colour's name, as "red", got ${show(paintArg)}`,
          );
        // $paint = false leaves every part bare
        const paint = this.dyn(c.env, '$paint') === false ? undefined : painted;
        // print = "body": in the print layout, the parts with one print
        // name are one object, as the assembly has them; $print gives it
        // to every part inside, and "" leaves a part out of any
        // A glued part goes with the part it is glued on unless it has a
        // print name of its own: $print does not take it away. A $print
        // that is not a name, as a program's own variable, is no group
        const ownPrint = this.arg(c.args, 'print', -1);
        if (ownPrint !== undefined && typeof ownPrint !== 'string')
          throw new Error(`print must be a name, as "body", got ${show(ownPrint)}`);
        const dynPrint = glue === undefined ? this.dyn(c.env, '$print') : undefined;
        const print =
          (ownPrint ?? (typeof dynPrint === 'string' ? dynPrint : undefined)) || undefined;
        // print_on = "back": its print object lies on this part's back (or
        // front) face; true, on the face of it away from the rest
        const printOnArg = this.arg(c.args, 'print_on', -1);
        if (
          printOnArg !== undefined &&
          printOnArg !== false &&
          printOnArg !== true &&
          printOnArg !== 'back' &&
          printOnArg !== 'front'
        )
          throw new Error(`print_on must be true, "back" or "front", got ${show(printOnArg)}`);
        const printOn =
          printOnArg === true
            ? 'auto'
            : ((printOnArg || undefined) as 'back' | 'front' | undefined);
        // print_whole = true: its print object is never shared out
        const printWholeArg = this.arg(c.args, 'print_whole', -1);
        if (printWholeArg !== undefined && typeof printWholeArg !== 'boolean')
          throw new Error(`print_whole must be true or false, got ${show(printWholeArg)}`);
        const printWhole = printWholeArg === true;
        // pieces = 2, or "any": the part is meant to be loose pieces
        const piecesArg = this.arg(c.args, 'pieces', -1);
        if (
          piecesArg !== undefined &&
          piecesArg !== 'any' &&
          !(typeof piecesArg === 'number' && Number.isInteger(piecesArg) && piecesArg >= 1)
        )
          throw new Error(
            `pieces must be a whole number, 1 or more, or "any", got ${show(piecesArg)}`,
          );
        const piecesWanted = piecesArg as number | 'any' | undefined;
        // relief = r: round reliefs in the inside corners, slots included
        const reliefArg = this.arg(c.args, 'relief', -1) ?? this.dyn(c.env, '$relief');
        const relief =
          reliefArg === undefined || reliefArg === false || reliefArg === 0
            ? 0
            : this.num(reliefArg, 'part', 'relief');
        if (relief < 0) throw new Error('relief must be 0 or more');
        if (placements && (framed || stack > 1))
          placements = placements.flatMap((pl) => {
            const m =
              glue === undefined ? mul4(this.frame, placementMatrix(pl)) : placementMatrix(pl);
            // A stack glued under its host grows down, away from it
            const dz = glue !== undefined && face === 'bottom' ? -t : t;
            return Array.from({ length: stack }, (_, k) => ({
              ...pl,
              matrix: mul4(m, translation(0, 0, k * dz)),
            }));
          });
        // mirror = true, or a list with one per copy: those copies are
        // cut mirrored, a part of their own with the same name
        const mirrorArg = this.arg(c.args, 'mirror', -1, false);
        let flips: boolean[];
        if (Array.isArray(mirrorArg)) {
          if (mirrorArg.length !== qty)
            throw new Error(
              `mirror needs one true or false per copy: qty is ${qty} but mirror has ${mirrorArg.length}`,
            );
          flips = mirrorArg.map((v) => truthy(v));
        } else flips = Array.from({ length: qty }, () => truthy(mirrorArg));
        const mixed = flips.some((f) => f) && !flips.every((f) => f);
        if (mixed && glue !== undefined)
          throw new Error(
            'mirror per copy cannot go with glue: make the mirrored copies a part of their own',
          );
        const mirrored = flips[0];
        const draw = (flip: boolean) => {
          const before = c.env.vars.get('$mirrored');
          const had = c.env.vars.has('$mirrored');
          if (flip) c.env.vars.set('$mirrored', true);
          try {
            const shape = c.children();
            return flip ? transform(shape, [-1, 0, 0, 1, 0, 0]) : shape;
          } finally {
            if (flip) {
              if (had) c.env.vars.set('$mirrored', before);
              else c.env.vars.delete('$mirrored');
            }
          }
        };
        // $copy is the copy being drawn, 0 up: a drawing that reads it is
        // drawn for each copy, and copies alike become one part
        const hadCopy = c.env.vars.has('$copy');
        const outerCopy = c.env.vars.get('$copy');
        c.env.vars.set('$copy', 0);
        const reads = this.copyReads;
        let s: Shape;
        let perCopy: { layers: Map<string, Layer>; flip: boolean; copies: number[] }[] | undefined;
        try {
          s = draw(mirrored);
          if (qty > 1 && this.copyReads !== reads) {
            const groups = new Map<
              string,
              { layers: Map<string, Layer>; flip: boolean; copies: number[] }
            >();
            for (let i = 0; i < qty; i++) {
              c.env.vars.set('$copy', i);
              const shape = i === 0 && flips[0] === mirrored ? s : draw(flips[i]);
              const key = `${flips[i]}|${JSON.stringify(
                [...shape.layers].map(([k, l]) => [
                  k,
                  l.regions.map((r) =>
                    r.map(([x, y]) => [Math.round(x * 1e4), Math.round(y * 1e4)]),
                  ),
                  l.lines.map((r) => r.map(([x, y]) => [Math.round(x * 1e4), Math.round(y * 1e4)])),
                ]),
              )}`;
              const g = groups.get(key);
              if (g) g.copies.push(i + 1);
              else groups.set(key, { layers: shape.layers, flip: flips[i], copies: [i + 1] });
            }
            perCopy = [...groups.values()];
          }
        } finally {
          if (hadCopy) c.env.vars.set('$copy', outerCopy);
          else c.env.vars.delete('$copy');
        }
        const bends = this.bends(bendArg);
        const on = this.arg(c.args, 'on', -1);
        const slotsArg = this.arg(c.args, 'slots', -1);
        const slots =
          slotsArg === undefined
            ? undefined
            : (Array.isArray(slotsArg) ? slotsArg : [slotsArg]).map((v) => {
                if (typeof v !== 'string') throw new Error('slots must be part names');
                return v;
              });
        const clearance = this.num(this.arg(c.args, 'clearance', -1, 0.1), 'part', 'clearance');
        // bores = ["Crank axle"]: holes where that hardware passes through,
        // with fit = "turn" (the default), "press" or a number of mm
        const extraArg = this.arg(c.args, 'slot_extra', -1);
        const slotExtra =
          extraArg === undefined ? undefined : this.vec2(extraArg, 'slot_extra', false);
        const boresArg = this.arg(c.args, 'bores', -1);
        const bores =
          boresArg === undefined
            ? undefined
            : (Array.isArray(boresArg) ? boresArg : [boresArg]).map((v) => {
                if (typeof v !== 'string')
                  throw new Error('bores must be hardware labels or kinds');
                return v;
              });
        // halving = ["Rib*"]: where this part crosses those, each takes a
        // slot from opposite sides meeting halfway
        const halvingArg = this.arg(c.args, 'halving', -1);
        const halving =
          halvingArg === undefined
            ? undefined
            : (Array.isArray(halvingArg) ? halvingArg : [halvingArg]).map((v) => {
                if (typeof v !== 'string') throw new Error('halving must be part names');
                return v;
              });
        const fitArg = this.arg(c.args, 'fit', -1, 'turn');
        if (
          typeof fitArg !== 'number' &&
          !Object.prototype.hasOwnProperty.call(FITS, toText(fitArg))
        )
          throw new Error(`fit must be "turn", "press" or a number of mm, got ${show(fitArg)}`);
        const fit = typeof fitArg === 'number' ? fitArg : FITS[toText(fitArg)];
        const made = (layers: Map<string, Layer>, flip: boolean, copies: number[]): PartShape => {
          const all = copies.length === qty;
          const mine = placements?.filter((_, i) => copies.includes(Math.floor(i / stack) + 1));
          return {
            name,
            qty: copies.length * stack,
            layers,
            thickness: t,
            kerf: this.kerf(c.env),
            material: toText(this.dyn(c.env, '$material') ?? 'material'),
            ...(paint && { paint }),
            ...(print && { print }),
            ...(printOn && { printOn }),
            ...(printWhole && { printWhole }),
            ...(piecesWanted !== undefined && { pieces: piecesWanted }),
            ...(relief > 0 && { relief }),
            // A mirrored copy hangs from the mirror of the point
            ...(hang && { hang: flip ? { ...hang, at: [-hang.at[0], hang.at[1]] as Pt } : hang }),
            ...(split && { split }),
            ...(pressFit && { pressFit: true }),
            ...(free && { free: true }),
            ...(mine ? { placements: mine } : {}),
            ...(stack > 1 ? { stack } : {}),
            // A mirrored copy bends as the mirror image of the part
            ...(bends.length
              ? { bends: flip ? bends.map((b) => ({ ...b, mirrored: true })) : bends }
              : {}),
            ...(folds.length && {
              folds: flip
                ? folds.map((f) => ({
                    ...f,
                    from: [-f.from[0], f.from[1]] as Pt,
                    to: [-f.to[0], f.to[1]] as Pt,
                  }))
                : folds,
            }),
            ...(on !== undefined ? { on: toText(on) } : {}),
            ...(slots ? { slots, clearance } : {}),
            ...(slots && slotExtra ? { slotExtra } : {}),
            ...(bores ? { bores, fit } : {}),
            ...(halving ? { halving, clearance } : {}),
            ...(this.step ? { step: this.step } : {}),
            ...(this.moves.length ? { moves: this.ownMoves() } : {}),
            ...(glue !== undefined && { glue: { host: glue, face: face as 'top' | 'bottom' } }),
            ...(flip && { mirrored: true }),
            ...(!all && { copies }),
          };
        };
        const numbers = (flip: boolean) => flips.flatMap((f, i) => (f === flip ? [i + 1] : []));
        const own = perCopy
          ? perCopy.map((g) => made(g.layers, g.flip, g.copies))
          : mixed
            ? [
                made(s.layers, mirrored, numbers(mirrored)),
                made(draw(!mirrored).layers, !mirrored, numbers(!mirrored)),
              ]
            : [made(s.layers, mirrored, numbers(mirrored))];
        return { layers: new Map(), parts: [...s.parts, ...own] };
      },
      // Places the parts inside in 3D, as part()'s at and rotate do: their
      // own placements are inside this one
      place: (c) => {
        const at = this.vec3(this.arg(c.args, 'at', 0, [0, 0, 0]), 'at');
        const rotate = this.vec3(this.arg(c.args, 'rotate', 1, [0, 0, 0]), 'rotate');
        const outer = this.frame;
        this.frame = mul4(outer, placementMatrix({ at, rotate }));
        try {
          return c.children();
        } finally {
          this.frame = outer;
        }
      },
      // The parts and hardware inside turn about the line from `from` to
      // `to` by `angle` degrees when the model is opened in a 3D view
      hinge: (c) => {
        const from = this.vec3(this.arg(c.args, 'from', 0), 'from');
        const to = this.vec3(this.arg(c.args, 'to', 1), 'to');
        const angle = this.num(this.arg(c.args, 'angle', 2, 90), 'hinge', 'angle');
        if (from.every((v, i) => Math.abs(v - to[i]) < 1e-9))
          throw new Error('hinge(): from and to must be different points, the line it turns about');
        const stage = this.stageArg('hinge', this.arg(c.args, 'stage', -1));
        const f = this.frame;
        return this.moving(
          'hinge',
          { turn: { from: framePoint(f, from), to: framePoint(f, to), angle } },
          c,
          stage,
        );
      },
      // The parts and hardware inside turn about the line from `from` to
      // `to`, `ratio` whole turns (less than 0 the other way) while the
      // model opens: gears, wheels and cranks. A spin() inside another
      // turns along with it
      spin: (c) => {
        const from = this.vec3(this.arg(c.args, 'from', 0), 'from');
        const to = this.vec3(this.arg(c.args, 'to', 1), 'to');
        const ratio = this.num(this.arg(c.args, 'ratio', 2, 1), 'spin', 'ratio');
        if (from.every((v, i) => Math.abs(v - to[i]) < 1e-9))
          throw new Error('spin(): from and to must be different points, the axle it turns on');
        const stage = this.stageArg('spin', this.arg(c.args, 'stage', -1));
        const f = this.frame;
        return this.moving(
          'spin',
          { turn: { from: framePoint(f, from), to: framePoint(f, to), angle: 360 * ratio } },
          c,
          stage,
          true,
        );
      },
      // The parts and hardware inside slide by `by` when the model is opened
      slide: (c) => {
        const by = this.vec3(this.arg(c.args, 'by', 0), 'by');
        const stage = this.stageArg('slide', this.arg(c.args, 'stage', -1));
        return this.moving('slide', { slide: frameVector(this.frame, by) }, c, stage);
      },
      // An assembly step: the parts and hardware inside are added in it
      step: (c) => {
        const text = toText(this.arg(c.args, 'text', 0, ''));
        const substeps = truthy(this.arg(c.args, 'substeps', 1, true));
        // Inside a step that takes in its inner steps, this is part of it
        if (this.stepFolded) return c.children();
        // A step inside a step is a sub-step, named after both
        const outer = this.step;
        const name = outer && text ? `${this.stepNames[outer - 1]}: ${text}` : text;
        let n = this.stepNames.indexOf(name) + 1;
        if (!n) {
          this.stepNames.push(name);
          n = this.stepNames.length;
        }
        this.step = n;
        this.stepFolded = !substeps;
        try {
          return c.children();
        } finally {
          this.step = outer;
          this.stepFolded = false;
        }
      },
      hardware: (c) => {
        const kind = toText(this.arg(c.args, 'kind', 0, 'dowel'));
        if (own(HARDWARE_KINDS, kind) === undefined && own(HARDWARE_COLORS, kind) === undefined)
          this.warn(
            `hardware(): unknown kind "${kind}"; the 3D view shows it grey (${where(c.args.at, false)})${didYouMean(kind, Object.keys(HARDWARE_KINDS))}`,
          );
        // A ball (sides = 0, or shape = "ball") sits midway between from
        // and to, which it may leave out; size is its diameter
        const shape = toText(this.arg(c.args, 'shape', -1, 'rod'));
        if (shape !== 'rod' && shape !== 'ball')
          throw new Error(`shape must be "rod" or "ball", got ${show(shape)}`);
        const sidesArg = this.arg(c.args, 'sides', -1);
        const ball = shape === 'ball' || sidesArg === 0;
        let from = this.vec3(this.arg(c.args, 'from', 1), 'from');
        const toArg = this.arg(c.args, 'to', 2);
        // A tealight stands at from, 16 mm high, unless to says otherwise
        const tealight = kind === 'tealight';
        let to: Vec3 =
          toArg !== undefined
            ? this.vec3(toArg, 'to')
            : tealight
              ? [from[0], from[1], from[2] + TEALIGHT.height]
              : ball
                ? from
                : this.vec3(toArg, 'to');
        const sz = this.arg(c.args, 'size', 3, tealight ? TEALIGHT.diameter : 6);
        const size: number | [number, number] =
          typeof sz === 'number' ? sz : this.vec2(sz, 'size', false);
        if (ball) {
          if (typeof size !== 'number' || !(size > 0))
            throw new Error(`a ball's size is its diameter, a number more than 0`);
          from = to = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
        }
        const dir = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
        const vertical = Math.abs(dir[2]) > 0.9 * Math.hypot(...dir);
        const upArg = this.arg(c.args, 'up', -1);
        const up =
          upArg === undefined
            ? ((vertical ? [0, 1, 0] : [0, 0, 1]) as Vec3)
            : this.vec3(upArg, 'up');
        const sides = ball ? 0 : Math.floor(this.num(sidesArg ?? 24, 'hardware', 'sides'));
        // The 3D view builds every side, so they count as points of work
        if (!ball && !(sides >= 3 && sides <= MAX_HARDWARE_SIDES))
          throw new Error(
            `sides must be from 3 to ${MAX_HARDWARE_SIDES} (or 0 for a ball), got ${show(sides)}`,
          );
        this.pointCount += ball ? 2 * MAX_HARDWARE_SIDES : sides * 2;
        if (this.pointCount > this.limits.maxPoints * 10)
          throw new Error(
            `making the shapes and hardware took more than ${this.limits.maxPoints * 10} points of work, the limit`,
          );
        const label = this.arg(c.args, 'label', -1);
        const massArg = this.arg(c.args, 'mass', -1);
        const mass = massArg === undefined ? undefined : this.num(massArg, 'hardware', 'mass');
        if (mass !== undefined && !(mass >= 0)) throw new Error('mass must be grams, 0 or more');
        const f = this.frame;
        const pt = (p: Vec3): Vec3 => [
          f[0] * p[0] + f[1] * p[1] + f[2] * p[2] + f[3],
          f[4] * p[0] + f[5] * p[1] + f[6] * p[2] + f[7],
          f[8] * p[0] + f[9] * p[1] + f[10] * p[2] + f[11],
        ];
        const vec = (p: Vec3): Vec3 => [
          f[0] * p[0] + f[1] * p[1] + f[2] * p[2],
          f[4] * p[0] + f[5] * p[1] + f[6] * p[2],
          f[8] * p[0] + f[9] * p[1] + f[10] * p[2],
        ];
        if (this.hardware.length >= this.limits.maxParts)
          throw new Error(`more than ${this.limits.maxParts} pieces of hardware, the limit`);
        const item: HardwareItem = {
          kind,
          from: pt(from),
          to: pt(to),
          size,
          up: vec(up),
          sides,
          step: this.step,
          ...(label !== undefined ? { label: toText(label) } : {}),
          ...(mass !== undefined && { mass }),
          ...(this.moves.length ? { moves: this.ownMoves() } : {}),
        };
        this.hardware.push(item);
        // Tealights, LEDs and bulbs light the model
        this.lights.push(...hardwareLights(item));
        return c.children();
      },
      // A light with nothing to show for it: at a point, or all along a
      // strip from at to `to`
      light: (c) => {
        const at = this.vec3(this.arg(c.args, 'at', 0, [0, 0, 0]), 'at');
        const toArg = this.arg(c.args, 'to', -1);
        const to = toArg === undefined ? at : this.vec3(toArg, 'to');
        const colorArg = toText(this.arg(c.args, 'color', 1, 'warm white'));
        const color = lightColor(colorArg);
        if (!color)
          throw new Error(
            `color must look like "#ffd9a0" or be a colour's name, as "warm white" or "flame", got ${show(colorArg)}`,
          );
        const lumens = this.num(this.arg(c.args, 'lumens', 2, 20), 'light', 'lumens');
        if (!(lumens >= 0 && Number.isFinite(lumens)))
          throw new Error(`lumens must be 0 or more, got ${show(lumens)}`);
        const flicker = truthy(this.arg(c.args, 'flicker', -1, false));
        const label = this.arg(c.args, 'label', -1);
        if (this.lights.length >= this.limits.maxParts)
          throw new Error(`more than ${this.limits.maxParts} lights, the limit`);
        const f = this.frame;
        this.lights.push({
          from: framePoint(f, at),
          to: framePoint(f, to),
          color,
          lumens,
          flicker,
          source: 'light',
          step: this.step,
          ...(label !== undefined && { label: toText(label) }),
          ...(this.moves.length ? { moves: this.ownMoves() } : {}),
        });
        return c.children();
      },
      // print("name") { ... }: the print group of every part inside, as
      // $print = "name" in the block; "" leaves them out of any
      print: (c) => {
        const n = this.arg(c.args, 'name', 0);
        if (typeof n !== 'string')
          throw new Error(`print() needs a name, as print("body"), got ${show(n)}`);
        c.env.vars.set('$print', n);
        return c.children();
      },
      material: (c) => {
        const t = this.arg(c.args, 'thickness', 0);
        const k = this.arg(c.args, 'kerf', 1);
        const n = this.arg(c.args, 'name', 2);
        if (t !== undefined) c.env.vars.set('$thickness', this.num(t, 'material', 'thickness'));
        if (k !== undefined) c.env.vars.set('$kerf', this.num(k, 'material', 'kerf'));
        if (n !== undefined) c.env.vars.set('$material', toText(n));
        return c.children();
      },
      children: (c) => {
        const ctx = c.env.childCtx();
        if (!ctx) return emptyShape();
        const kids = this.childStmts(ctx.stmts);
        const idx = this.arg(c.args, 'index', 0);
        const e = new Env(ctx.env, c.env);
        this.hoist(ctx.stmts, e);
        const want = new Set<Stmt>();
        if (idx === undefined) kids.forEach((k) => want.add(k));
        else
          for (const i of this.iterable(idx, c.args.at)) {
            const k = toNumber(i);
            if (kids[k]) want.add(kids[k]);
            // Given one child where it uses two, the module most likely met
            // `m() a(); b();`, where b() is a statement of its own
            else if (kids.length && k >= kids.length && ctx.module && ctx.pos)
              this.warn(
                `${ctx.module}() uses children(${k}) but was given ${kids.length} child${kids.length === 1 ? '' : 'ren'} (${where(ctx.pos, false)}). A module call takes one statement as its child: put several in braces, ${ctx.module}() { a(); b(); }`,
              );
          }
        const out: Shape[] = [];
        // A child used again in the same call, with the same special
        // variables, frame and step, is the same shape: tones() and the
        // like take each child several times
        const cache =
          this.childCache.get(ctx) ?? new Map<Stmt, { key: string; shape: Shape | null }>();
        this.childCache.set(ctx, cache);
        const key = this.childKey(e);
        for (const st of ctx.stmts) {
          if (st.kind === 'assign') this.stmt(st, e);
          else if (want.has(st)) {
            const hit = key && cache.get(st);
            if (hit && hit.key === key) {
              if (hit.shape) out.push(hit.shape);
              continue;
            }
            const before = this.effects();
            const r = this.stmt(st, e);
            if (r) out.push(r);
            // Only what makes nothing else: no echo, part, hardware, step or warning
            if (key && this.effects() === before && !r?.parts.length)
              cache.set(st, { key, shape: r });
          }
        }
        return merge(out);
      },
      echo: (c) => {
        this.echo(this.echoText(c.args), c.args.at);
        return c.children();
      },
      assert: (c) => {
        this.assert(c.args);
        return c.children();
      },
      // A warning of the program's own, listed with the renderer's
      warn: (c) => {
        const text = this.echoText(c.args);
        this.charge(Math.ceil(text.length / CHARS_PER_ITEM), c.args.at);
        const warning = `${text} (${where(c.args.at, false)})`;
        // A program's own warnings stop at MAX_OWN_WARNINGS, with a word
        // that there were more
        if (!this.warned.has(warning)) {
          if (this.ownWarnings < MAX_OWN_WARNINGS) this.warn(warning);
          else if (this.ownWarnings === MAX_OWN_WARNINGS)
            this.warn(`warn() gave more than ${MAX_OWN_WARNINGS} warnings; the rest are left out.`);
          this.ownWarnings++;
        }
        return c.children();
      },
      finger_rect: (c) => {
        const [w, h] = this.vec2(this.arg(c.args, 'size', 0), 'size');
        const edges = this.edges(this.arg(c.args, 'edges', 1, 'out'));
        const t = this.thickness(c.env);
        const finger = this.fingerWidth(c.args, c.env, 2);
        this.spend(((2 * (Math.abs(w) + Math.abs(h))) / finger) * 4);
        return regionShape(fingerRect(w, h, edges, t, finger));
      },
      finger_holes: (c) => {
        const L = this.num(this.arg(c.args, 'length', 0), 'finger_holes', 'length');
        const e = this.edges(this.arg(c.args, 'edge', 1, 'out'))[0];
        if (e === 'flat') throw new Error('edge must be "out" or "in"');
        const finger = this.fingerWidth(c.args, c.env, 2);
        this.spend((Math.abs(L) / finger) * 4);
        return regionShape(fingerHoles(L, e, this.thickness(c.env), finger));
      },
      tslot: (c) => {
        const d = this.num(this.arg(c.args, 'd', 0, 3), 'tslot', 'd');
        const length = this.num(this.arg(c.args, 'length', 1, 12), 'tslot', 'length');
        const [nw, nh] = this.vec2(this.arg(c.args, 'nut', 2, [d * 1.85, d * 0.8]), 'nut', false);
        const at = this.num(this.arg(c.args, 'nut_at', 3, length / 2), 'tslot', 'nut_at');
        return regionShape(union(tslot(d, length, nw, nh, at)));
      },
      living_hinge: (c) => {
        const [w, h] = this.vec2(this.arg(c.args, 'size', 0), 'size');
        const spacing = this.num(this.arg(c.args, 'spacing', 1, 1.5), 'living_hinge', 'spacing');
        const bridge = this.num(this.arg(c.args, 'bridge', 2, 3), 'living_hinge', 'bridge');
        const pattern = String(this.arg(c.args, 'pattern', 4, 'straight'));
        if (!(HINGE_PATTERNS as readonly string[]).includes(pattern))
          throw new Error(
            `living_hinge(): pattern must be one of ${HINGE_PATTERNS.map((n) => `"${n}"`).join(', ')}, not "${pattern}"`,
          );
        if (spacing <= 0 || bridge <= 0)
          throw new Error('spacing, bridge and cut must be positive');
        const cut = this.num(
          this.arg(c.args, 'cut', 3, hingeCut(Math.abs(h), bridge, this.thickness(c.env))),
          'living_hinge',
          'cut',
        );
        if (cut <= 0) throw new Error('spacing, bridge and cut must be positive');
        const per =
          pattern === 'loop'
            ? 50
            : pattern === 'wave'
              ? 16 * hingeWaves(spacing, bridge, cut) + 2
              : pattern === 'straight'
                ? 2
                : 6;
        this.spend(
          (Math.abs(w) / hingePitch(spacing, pattern as HingePattern) + 1) *
            (Math.abs(h) / (cut + bridge) + 2) *
            per,
        );
        return hingeShape(livingHinge(w, h, spacing, bridge, cut, pattern as HingePattern));
      },
    };

    function flat(shapes: Shape[], fn: string): Layer {
      const out: Layer = { regions: [], lines: [] };
      for (const s of shapes) {
        if (s.parts.length) throw new Error(`part() can only be the first child of ${fn}()`);
        // hide()'s areas are only for occlude(): never the area of anything
        for (const [k, l] of s.layers)
          if (k !== HIDDEN) for (const p of l.regions) out.regions.push(p);
      }
      return out;
    }
    // Applies an operation to every layer, inside parts too
    function mapLayers(s: Shape, f: (l: Layer) => Layer): Shape {
      const each = (from: Map<string, Layer>) => {
        const layers = new Map<string, Layer>();
        for (const [k, l] of from) layers.set(k, f(l));
        return layers;
      };
      return {
        layers: each(s.layers),
        parts: s.parts.map((p) => ({ ...p, layers: each(p.layers) })),
      };
    }
  }
}

function framePoint(f: number[], p: Vec3): Vec3 {
  return [
    f[0] * p[0] + f[1] * p[1] + f[2] * p[2] + f[3],
    f[4] * p[0] + f[5] * p[1] + f[6] * p[2] + f[7],
    f[8] * p[0] + f[9] * p[1] + f[10] * p[2] + f[11],
  ];
}

function frameVector(f: number[], p: Vec3): Vec3 {
  return [
    f[0] * p[0] + f[1] * p[1] + f[2] * p[2],
    f[4] * p[0] + f[5] * p[1] + f[6] * p[2],
    f[8] * p[0] + f[9] * p[1] + f[10] * p[2],
  ];
}
