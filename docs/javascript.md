# JavaScript API

Add KerfScript rendering to a JavaScript application with the
`@mylasertools/kerfscript` package. The library runs in browsers and Node.js
and includes TypeScript definitions.

```sh
npm install @mylasertools/kerfscript
```

## render()

Pass a program as a string. The result contains its geometry, files, parts
and warnings:

```js
import { render } from '@mylasertools/kerfscript';

const source = 'width = 80; rect([width, 50]);';
const result = render(source, {
  params: { width: 120 },
  sheet: [600, 400],
  margin: 0,
});

console.log(result.svg);
```

This exports a 120 × 50 mm rectangle. `params` overrides `width` without
changing the source string.

### Options

| Option         | Value                                                                                 |
| -------------- | ------------------------------------------------------------------------------------- |
| `params`       | Parameter values keyed by name                                                        |
| `fonts`        | Font files keyed by name, as `ArrayBuffer` or `Uint8Array`                            |
| `defaultFont`  | Name to use when `text()` does not specify a font                                     |
| `resolve`      | `(path) => source` callback for libraries outside the standard library                |
| `kerf`         | Kerf override for every part, in millimetres                                          |
| `layout`       | `"pack"` or `"none"`                                                                  |
| `sheet`        | `[width, height]` in millimetres, over the program's `$sheet`                         |
| `defaultSheet` | `[width, height]` for programs that do not set `$sheet`: the laser bed                |
| `nest`         | Pack small parts into the holes of bigger ones, as `$nest`                            |
| `gap`          | Space between parts, in millimetres                                                   |
| `margin`       | Space at sheet edges, in millimetres; defaults to `gap`                               |
| `guides`       | Whether to include guide geometry                                                     |
| `analysis`     | Capture nominal cut geometry before compensation, for [verification](verification.md) |
| `maxSteps`     | Evaluation step limit                                                                 |
| `limits`       | Memory limits, see below; any you leave out keep their default                        |

Supply a font for programs that use text:

```js
const response = await fetch('/fonts/Inter.ttf');
const font = await response.arrayBuffer();
const result = render(source, {
  fonts: { Inter: font },
  defaultFont: 'Inter',
});
```

The URL should point to a font file provided by your application.

### Result

| Field             | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svg`             | Combined SVG containing all sheets                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `width`, `height` | Combined SVG dimensions in millimetres                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `sheets`          | Each sheet's dimensions, material, thickness, SVG, DXF, paths and placed items                                                                                                                                                                                                                                                                                                                                                                            |
| `parts`           | Part names, quantities, dimensions, piece counts, cut lengths and material properties                                                                                                                                                                                                                                                                                                                                                                     |
| `assembly`        | One entry per copy of a part with `name`, `copy`, `thickness`, `material`, `outline`, a 4 × 4 `matrix` and `placed`, for showing the design put together. Parts without `at` or `rotate` have `placed: false`. A bent part has `bends`; a part in a step has `step`; a part that moves when the model is opened has `moves`; `marks` holds what is engraved and scored on it, front and back; a mark that is the cuts of a living hinge has `hinge: true` |
| `steps`           | The text of each assembly step, in order; a part's `step` counts from 1                                                                                                                                                                                                                                                                                                                                                                                   |
| `stages`          | The stages of opening the model, from `hinge()` and `slide()`, in order: a numbered stage as its number, a named one as its name                                                                                                                                                                                                                                                                                                                          |
| `view`            | `"assembled"` or `"apart"` when the program sets `$view`: how a flat picture of the design shows it. Not there when the program leaves it to the viewer                                                                                                                                                                                                                                                                                                   |
| `front`           | `"-y"`, `"+y"`, `"-x"` or `"+x"` when the program sets `$front`: the side of the model its front is on, for a picture or a 3D view to look from. Not there when the program leaves it, and the front is then `"-y"`                                                                                                                                                                                                                                       |
| `hardware`        | Each `hardware()`: `kind`, `from`, `to`, `size`, `up`, `sides`, `step`, `label` and `moves`                                                                                                                                                                                                                                                                                                                                                               |
| `lights`          | Each light, from a tealight, LED, bulb or `light()`: `from` and `to` (the same point unless it is a strip), `color`, `lumens`, `flicker`, `source`, `step`, `label` and `moves`                                                                                                                                                                                                                                                                           |
| `paths`           | Layer paths with `name`, `mode`, `color`, `d`, `regions` and `lines`                                                                                                                                                                                                                                                                                                                                                                                      |
| `layers`          | Layer definitions in output order                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `warnings`        | Problems that did not stop the render                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `echoes`          | Output from the program's `echo()` calls                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `analysis`        | When requested: nominal cut regions and lines per definition, with compensation kerf; see [assembly verification](verification.md)                                                                                                                                                                                                                                                                                                                        |

Each sheet with back-face marks has `back`, with its own `svg`, `dxf` and
`paths`: the sheet turned over left to right.

`bendPoint(bends, thickness, [x, y, z])` gives where a point of a bent
part goes, in the part's own coordinates, before its `matrix`; and
`meshPieces(outline, bends)` cuts a part's outline into pieces narrow
enough across its hinges to bend smoothly. A 3D view extrudes each piece
by the thickness, moves its points with `bendPoint()` and then by the
`matrix`.

A part, hardware item or light inside `hinge()` or `slide()` has `moves`,
how it moves when the model is opened, in assembled coordinates and
innermost first: `{ turn: { from, to, angle } }`, a turn of `angle` degrees
about the line from `from` to `to`, right-handed about that direction, or
`{ slide: [x, y, z] }`. A move inside others, or round others, has
`span: [start, end]`, the part of the opening it moves in: nested moves
happen one after another, the inner first, and stages one after another
in order. `moveMatrix(moves, t)` gives
the 4 × 4 matrix, in the same row-major order as `matrix`, that puts it
where it is when the model is opened by `t`, from 0 closed to 1 open: put
it before the part's `matrix`, or before a hardware item's or light's own
placement. The type of a move is exported as `Move`.

```js
import { render, moveMatrix } from '@mylasertools/kerfscript';

// 4 × 4 matrices, row-major: a times b
const multiply = (a, b) =>
  a.map((_, i) => [0, 1, 2, 3].reduce((n, k) => n + a[(i & ~3) + k] * b[k * 4 + (i & 3)], 0));

const { assembly } = render(source);
const halfOpen = assembly.map((p) =>
  p.moves ? multiply(moveMatrix(p.moves, 0.5), p.matrix) : p.matrix,
);
```

Use `result.svg` for a combined preview. Use `result.sheets[i].svg` or
`.dxf` to export individual sheets, particularly when they use different
materials.

For a custom preview, `d` contains all paths in a layer. `regions` contains
closed outlines and `lines` contains open paths. On a `fill` layer, draw
regions with the even-odd fill rule and draw open paths as strokes.

## parameters()

Read a program's editable settings without rendering its geometry:

```js
import { parameters } from '@mylasertools/kerfscript';

const source = 'width = 80; // [40:5:200]\nrect([width, 50]);';
const settings = parameters(source).parameters;
```

Each setting includes `name`, `caption`, `group`, `type`, `initial` and
`span`. Ranges add `min`, `max` and `step`; menus add `options`.

`type` is `"number"`, `"string"` or `"boolean"`. A numeric vector has
type `"number"` and an array as its `initial` value.

`span` gives the source offsets `[start, end]` of the value. An editor can
use them to update one setting:

```js
const width = settings.find((p) => p.name === 'width');
if (width) {
  const next = source.slice(0, width.span[0]) + '120' + source.slice(width.span[1]);
}
```

Read the settings again after editing the source; the offsets refer to the
string passed to `parameters()`.

A setting whose comment ends with a `when` condition (see the
[customizer](customizer.md)) has it as `when`. `shown()` says whether it
applies to the values chosen so far, the others at their initial values:

```js
import { parameters, shown } from '@mylasertools/kerfscript';

const settings = parameters(source).parameters;
const visible = settings.filter((p) => shown(p, { mount: 'stand' }, settings));
```

## settingEffects()

What each setting changes, as `kerf check --settings` reports it:

```js
import { settingEffects } from '@mylasertools/kerfscript';

for (const e of settingEffects(source)) console.log(e.name, e.effect, e.same);
```

Each entry has `name`, the values `tried` and `effect`: `"files"`,
`"view"` (only the assembled view, steps or hardware), `"nothing"`,
`"failed"` (the program stops at all values but one, or all of them) or
`"skipped"` with a `reason`. `same` lists runs of a range, or groups of
choices, that give the same result, and `errors` the values the program
stops at. Pass render options as the second argument and how many values
of a range to try as the third (5).

## toModel()

Write the model in 3D, as [3D files](3d-files.md) describes:

```js
import { render, toModel } from '@mylasertools/kerfscript';

const glb = toModel(render(source), 'glb');
const print = toModel(render(source), '3mf', { layout: 'print', markHeight: 0.6 });
```

The format is `"glb"`, `"3mf"` or `"stl"`, and the result a `Uint8Array`.
`layout` is `"assembled"` (the default), `"flat"` (every part side by side,
front up) or `"print"` (each print group, or part with what is glued on
it, as one object of coloured layers). Each entry of `result.assembly` with `glued` gives the
index of the entry it is glued on.
`meshBodies(result, options)` gives the solid bodies (positions and
triangles in millimetres, z up) for a viewer of your own; `toGlb()`,
`to3mf()` and `toStl()` write a list of them. `result.flat` lists every copy
of every part flat at its own origin, placed or not.
`overhangs(bodies)` takes the bodies of the print layout and returns the
objects that hang over air, each with its `object` name, the `parts`
that hang, the `area` in mm² and the lowest `height` above the bed;
`angle` (45 degrees from upright) and `minArea` (20 mm²) set what
counts.

## format()

`format(source)` returns the program with its layout set, as `kerf fmt`
does: two-space indentation, spaces between tokens, at most one blank line in
a row and a newline at the end. Line breaks and comments stay where they
are. It throws a `KerfError` for a program that does not parse, and checks
its own result: the output always has the same tokens and comments as the
input.

```js
import { format } from '@mylasertools/kerfscript';

format('x=1;module m(a,b=2){rect([a,b]);}');
// 'x = 1; module m(a, b = 2) { rect([a, b]); }\n'
```

`format(source, { indent: 4 })` uses four spaces per level.

## instructionsHtml()

`instructionsHtml(result, title)` turns a `render()` result into the page
`kerf instructions` writes: a standalone HTML document with the parts,
the sheets and a drawing for each step.

## diffRenders()

`diffRenders(a, b)` compares two results of `render(source, { layout: "none" })`
and returns what differs, one entry per part copy and layer: `part`, `copy`,
`layer`, `change` (`"added"`, `"removed"` or `"changed"`), `area` (mm² of
shapes that differ), `linesAdded`, `linesRemoved` and `at`, the box of the
difference in the part's own coordinates. With layout `"none"`, each sheet
item's `offset` is the move from the part's coordinates (y down) to the
sheet's.

## importSvg()

`importSvg(svg, options)` turns an SVG drawing into a program, as
`kerf import` does. `svg` is the text of the drawing, or the bytes of the
file as a `Uint8Array` or `ArrayBuffer`; bytes are read as UTF-8 or UTF-16,
which some programs write. It returns:

- `source`: the program
- `parts`: the number of parts
- `found`: what was recognised, as counts by kind
- `summary`: the same in words, such as `2 parts; found 3 circles.`
- `notes`: what to know about the drawing, also written at the top of the
  program

The options are those of `kerf import`: `dpi`, `tolerance`, `kerf` and
`pack`, and `name`, the drawing's name for the comment at the top. See
[Importing SVG drawings](import.md).

```js
import { importSvg, render } from '@mylasertools/kerfscript';

const file = input.files[0];
const { source, summary } = importSvg(await file.arrayBuffer(), { name: file.name });
const result = render(source, { fonts, defaultFont: 'Atkinson' });
```

A drawing with text needs a font to render, as any program with `text()`
does. A large drawing can take some seconds to import: in a browser, call
`importSvg()` in a web worker so the page stays responsive. It throws an
`Error` for a file that is not SVG.

## Syntax colouring

`@mylasertools/kerfscript/highlight` colours KerfScript code without loading
the interpreter. It never throws, so it works on unfinished code in an editor.
Its categories match the VS Code extension's grammar.

```js
import { highlight, highlightLine } from '@mylasertools/kerfscript/highlight';

// HTML with a t-keyword, t-builtin, t-comment ... span per token
pre.innerHTML = highlight(source);

// Line by line, for editors such as CodeMirror
const state = { inBlock: false };
for (const line of source.split('\n')) {
  for (const { kind, text } of highlightLine(line, state)) {
    // kind: comment, section, control, string, number, keyword, constant,
    // definition, builtin, layer, call, special, modifier or plain
  }
}
```

`highlight()` never puts a span across a line break, so its result can be
split into lines. `section` and `control` are customizer comments
(`/* [Size] */` and `// [40:5:400]`).

## Built-in signatures

`SIGNATURES` lists every built-in module and function with its parameters,
defaults and a line of documentation, for editors, completion and help
text. `@mylasertools/kerfscript/signatures` has the same table without the
interpreter.

```js
import { formatSignature, signature } from '@mylasertools/kerfscript/signatures';

const rect = signature('rect');
formatSignature(rect); // 'rect(size = 1, center = false, r = 0)'
rect.doc; // 'A rectangle with its corner at the origin'
rect.params[2]; // { name: 'r', default: '0', doc: 'Corner radius', named: true }
```

Each signature has a `kind` (`module`, `function`, or `both` for `echo` and
`assert`), `params` in positional order, and `section`, the heading in the
[language reference](../LANGUAGE.md) that documents it. A parameter with
`named: true` can only be given by name. `rest` marks built-ins that take
any number of values, such as `str(...)`, and `forms` lists other ways to
call one, such as `log(base, x)`.

## Language service

`@mylasertools/kerfscript/language` answers what an editor asks about a
program. It is what `kerf lsp` uses ([Editors](editors.md)), and it runs in
browsers too, for an editor on a web page. Positions are offsets into the
source in UTF-16 code units, as JavaScript strings count them.

```js
import {
  analyze,
  complete,
  hover,
  problems,
  signatureHelp,
} from '@mylasertools/kerfscript/language';

const a = analyze(source, { resolve });
hover(a, offset); // { start, end, text } with Markdown text, or undefined
complete(a, offset); // { from, to, items: [{ label, kind, detail, doc, insert }] }
signatureHelp(a, offset); // { label, params: [{ start, end, doc }], active }
problems(source, { resolve }); // [{ severity, message, start, end, related }]
```

`analyze()` reads the program's names, scopes and libraries once for the
other functions, and works on code that does not parse: the lines with
errors are left out. Its `resolve` option finds libraries, as `render()`'s
does.

| Function                    | Returns                                                                           |
| --------------------------- | --------------------------------------------------------------------------------- |
| `hover(a, offset)`          | What the name or library path at the offset is, as Markdown                       |
| `complete(a, offset)`       | What can be typed there, to replace the source from `from` to `to`                |
| `signatureHelp(a, offset)`  | The parameters of the call being typed and the one being typed                    |
| `definition(a, offset)`     | Where the name is defined; `file` names the library when it is not in the program |
| `references(a, offset)`     | Every place in the program the name is defined and used                           |
| `rename(a, offset, name)`   | The places to change, or `{ error }` for a built-in or a library's name           |
| `outline(a)`                | Modules, functions and variables, nested as written                               |
| `problems(source, options)` | The errors and warnings from running the program; it takes `render()`'s options   |

`problems()` runs the program, so call it in a worker on a page, as the
playground does with `render()`.

## Errors

Language errors use `KerfError`:

| Property       | Value                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `message`      | the message with its position, as `Unknown variable "w" (line 3, column 9)`                                                                                              |
| `reason`       | the message without its position                                                                                                                                         |
| `line`, `col`  | where the error is, when known; columns count UTF-16 code units                                                                                                          |
| `file`         | the library path when the error is inside a library, as `kerf/box`                                                                                                       |
| `trace`        | the module and function calls it happened inside, innermost first: `{ kind, name, line, col, file, count }`, where `count` is how often a recursive call is on the stack |
| `call`         | the built-in that was given an unusable argument                                                                                                                         |
| `echoes`       | `echo()` output before the error                                                                                                                                         |
| `warnings`     | warnings before the error                                                                                                                                                |
| `missingFonts` | fonts the application needs to supply                                                                                                                                    |

`formatError()` writes all of that the way the command line shows it: the
source line with the problem underlined, the calls, and what a built-in
takes. Pass the source, and `resolve` to show lines inside your own
libraries; the standard library is found without it.

```js
import { formatError, render } from '@mylasertools/kerfscript';

try {
  render(source);
} catch (error) {
  console.error(formatError(error, source, { file: 'panel.kerf' }));
}
```

```text
error: Unknown variable "widht". Did you mean "width"?
 --> panel.kerf:3:9
  |
3 |   rect([widht, 20]);
  |         ^^^^^
  = in module panel(), called at panel.kerf:5:1
```

Show it in a monospaced font so the marks line up. `formatError()` takes
any thrown value; for one that is not a `KerfError` it gives
`error: <message>`.

## Running untrusted code

Run browser renders in a web worker so they do not block the page. Set a
timeout and terminate the worker if it takes too long. Evaluation limits
bound program steps and recursion, but geometry work also takes time.

Size limits stop a program before it builds more than a browser tab can
usually hold: part copies, circle segments, list sizes, text length, shape
points, exported points and sheets. They bound what a program makes, not
every byte the renderer uses, so keep the worker's timeout as well, and run
programs you did not write where the page can end them. The defaults are in
[Limits](../LANGUAGE.md#limits) and in `DEFAULT_LIMITS`. Lower them with the
`limits` option if your worker has little memory:

```js
import { render, DEFAULT_LIMITS } from '@mylasertools/kerfscript';

render(source, { limits: { maxPoints: DEFAULT_LIMITS.maxPoints / 2 } });
```

KerfScript programs have no direct file or network access. `use` and
`include` can load the standard library and sources returned by your
`resolve` callback. Restrict that callback to libraries you intend to expose.
In Node.js, `resolver(file)` from `@mylasertools/kerfscript/libraries`
finds a design's files and installed libraries as the command line does; see
[Shared libraries](shared-libraries.md#from-javascript).
