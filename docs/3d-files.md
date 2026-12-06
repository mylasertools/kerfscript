# 3D files

KerfScript writes a model in 3D as well as the files you cut: a GLB to look
at or render, a 3MF to 3D print in colour, or an STL. Each part becomes a
solid as thick as its sheet, and what is engraved or scored on it becomes a
thin coloured layer on its face.

```sh
kerf render box.kerf -o box.glb          # the assembled model, to view or render
kerf render sign.kerf -o sign.3mf --print # laid out to print in colour
kerf render coaster.kerf -o coaster.stl  # one mesh
```

The format follows the file's extension.

## What is in the model

- **Parts** are solids `$thickness` thick, where `part(at, rotate)` and
  `place()` put them. A part that bends on a living hinge is bent, its
  hinge's slits cut through it. Each copy of a part is a solid of its own.
- **Engraving and scoring** are separate bodies on the part's face, in their
  layer's colour, standing 0.1 mm off it (`--mark-height` sets how far).
  Score lines become strips 0.3 mm wide. Each overlaps the face by 0.01 mm,
  so the two never share a face. Marks for the back face (`side = "back"`)
  are on the back.
- **Hardware** from `hardware()` becomes rods, bars and balls in its colour.

A program that places no parts is laid out flat, as `--flat` does.

## Assembled or flat

By default the parts are where the assembly puts them. With `--flat` they
lie side by side on the bed, front face up, which is how a flat design
prints: a coaster, a sign, an ornament, a bookmark. Laid flat, marks for
the back face and hardware are left out, since nothing can stand under a
part on the bed.

## Laid out to print

`--print` lays the model out to 3D print in colour. Each part is one
object with everything glued on it (`glue =` and the layers of a
`stack`), each layer where the assembly puts it and in its own colour, so
a standee of three glued layers prints as one piece, not three to glue.
An upright part lies down on its back face, or on the lowest layer glued
under it. Marks stand 0.6 mm high, a raised colour of their own, and only
where they show: not under a layer glued over them or on the bed.

```sh
kerf render snow-scene.kerf -o snow-scene.3mf --print
```

### Print groups

Parts joined at an edge, not glued face to face, are objects of their own
unless they share a print group. Give the parts that print as one piece
the same `print` name, and leave the rest out:

```kerf
$thickness = 3;
part("tray", print = "tray", at = [0, 0, 0]) rect([100, 60]);
part("side", print = "tray", qty = 2, at = [[0, 3, 3], [0, 60, 3]], rotate = [90, 0, 0])
  rect([100, 20]);
part("lid", at = [0, 0, 30]) rect([100, 60]);
```

The tray and its sides print as one piece with the lid beside it on the
same plate. In the 3MF the group is one object named after it ("tray"),
each part a piece of it in its colour, so the slicer joins them as it
slices. Only parts that touch join: two boxes of one group name, apart in
the assembly, are two objects. Parts that move as the model opens
(`hinge()`, `slide()`, `spin()`) join only parts that move with them,
so a hinged lid of two layers prints as one object beside its box, never
shut on it, and a gear on `spin()` prints apart from the frame it turns
in.

An object lies on its first part, on the face away from the rest of it,
so the tray stands on its bottom however the assembly turns it. If it
would hang over air that way, it is tried on both faces of each of its
parts, small ones too, and lies the way that needs clearly the least
support. `print_on = true` on a part lays the object on that part
instead, on its face away from the rest: a cabinet on its back panel, so
its shelves stand up and nothing hangs over air, or a sculpture on its
base. `print_on = "back"` or `"front"` names the face. A stack of
parallel layers lies on its bigger end: a lid glued over a smaller
insert prints on the lid.

An object of several parts that would need supports whichever way it
lies, a print group or a part with what is glued on it, prints as a few
objects that do not. A cabinet closed by its front has a panel over air
on every side, so its carcass and shelves print as one object, lying on
the back, and the front as another. The object is laid the way that
keeps the most of it whole, and the parts that hang over air then are
taken off it with what they hold; they print as an object of their own
where they touch, shared out again if they need it. Each object is named
after the group and its biggest part, as "cabinet - Back" and "cabinet -
Front", or after its biggest part alone where the parts were only glued.

An object stays whole with less than 100 mm² over air, as the lintel of
a small window or the end of a finger, which print as short bridges. It
stays whole too where a little hangs under each of many parts, as round
a globe of layers, and where sharing it out would leave half as much
over air or more. Parts with `print = "each"` are not shared out, and
a part whose tabs pass through a part printed bent stays with it, as
the bottom of `flex_box()` in its strip: it could not be put in after. A
model of very many parts that cannot print joined, as a bowl of twisted
slats, prints as its parts laid flat.

To print an object whole anyway, with supports, give one of its parts
`print_whole = true`. From the command line, `kerf render model.kerf
--print --whole -o model.3mf` keeps every object whole.

Everything glued on a part of the group comes with it, unless it has a
print name of its own. `print = "each"` prints every copy of a part as
an object of its own, as coasters stacked in the assembly to show them.
Copies of several parts with `print = "each"` join where the same copy
of each touches: a chess set whose pieces are a base, a front plate and
a side plate, each part with `qty = 32`, prints 32 pieces, each one
object, none fused to the board or to the next piece. `print = ""`
takes a part out of any group. `print("body") { ... }` puts the parts
made inside it in that group, as `print("") { ... }` leaves them out,
whatever their names. `$print = "body"` at the top level of a program
puts every part in it in one group, wherever the line is, and is never
listed as a setting; inside a block it names the parts made in it. A glued part still goes with its host. Keep parts
that move or come out (a lid, a drawer, a perch, a cover over a ball) in
groups of their own, or in none, so they print loose.

The libraries group what prints as one piece: `box()` its bottom and
walls ("box"), `enclosure()` its body ("enclosure"), `flex_box()` its
strip and bottom ("box") and its lid ("lid"), `drawers()` its carcass
("carcass", lying on its back) and each drawer, `ring_stack()` its rings
and core plates, and `stand()` a sign with its base. `grid_dividers()`
leaves its dividers loose, to print flat and slot together.

### Hanging over air

A face that hangs over air needs supports to print: a shelf over nothing,
a crown over a ring of fins. `kerf render --print` warns about each
object with more than 20 mm² of it, and `kerf check file.kerf --print`
lists them:

```sh
kerf check stem-lab.kerf --print
```

A face counts as held up when solid of the same object is under it, or
beside it, lower, and no steeper than 45 degrees from upright. A ledge up
to 1.5 mm wide counts as held, and so does a gap of 0.3 mm or less, as a
slot's clearance. A bridge between two walls is listed too; a short one
often prints without supports. Lay the object another way with
`print_on` if it needs less support that way.

### In the playground

The playground's 3MF and STL buttons download the print layout. In the
3D view, **Print layout** shows it as the files have it, with the number
of objects and the ones that need supports, so you can see what prints as
one piece before you download.

The 3D view and the assembly instructions look at the model from `-y`.
A model whose front faces another way, as wall art or a shelf whose
open side is at `+y`, says so with `$front = "+y"` (or `"-x"`, `"+x"`)
at the top level of the program.

Each layer takes its colour from its material: a colour in the name
(`material = "green"`, `"#cc3333 card"`) or a wood or sheet it names.

A part that bends on a living hinge prints in its bent shape, and solid:
plastic is made bent, so the cuts of `living_hinge()` and `flex_rect()`
are left out of it, and every other hole and cut stays. On its own, or
with what is glued on it, it stands on its lower edge, so its bends rise
straight from the bed; `print_on` lays it another way. The files for the
laser, and the assembled and flat layouts, have the hinge cut as before.

## Formats

| File   | Units               | Holds                                                                                                                                                                                                              |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.glb` | metres, y up (glTF) | a node and mesh for each body, with materials named after the sheet material or layer; each node's `extras` give its `kind` (part, mark, hardware), `part` and `copy`                                              |
| `.3mf` | millimetres, z up   | each part one object, with its engraving and scoring as coloured parts of it, so a slicer prints each in its own colour; each colour is its own filament in OrcaSlicer, Bambu Studio and the slicers based on them |
| `.stl` | millimetres, z up   | every body in one mesh, without colours                                                                                                                                                                            |

A GLB of the assembled model carries its lights (tealights, LEDs, bulbs
and `light()`) as point lights (`KHR_lights_punctual`), each with its
colour and its intensity in candela; a strip of LEDs is several along it.
Translucent materials (vellum, paper, frosted acrylic) are partly
transparent and carry `KHR_materials_transmission`. Each light's node has
`extras` with `kind: "light"`, its `source`,
`lumens` and `flicker`, which is true for a flame. Glowing bodies, an LED
or a flame, are emissive. Blender and most glTF viewers light the scene
with them.

Every part and mark is a closed solid: each edge is shared by exactly two
triangles, facing out. A bent part is too: its bands across the hinge
join edge to edge, with no walls inside. Areas that touch at a corner
stand a hundredth of a millimetre apart there, so each is closed.

## From JavaScript

```js
import { render, toModel } from '@mylasertools/kerfscript';

const result = render(source);
const glb = toModel(result, 'glb'); // a Uint8Array
const print = toModel(result, '3mf', { layout: 'print', markHeight: 0.6 });
```

`meshBodies(result, options)` gives the bodies themselves (positions and
triangles in millimetres) for a viewer of your own, and `toGlb()`, `to3mf()`
and `toStl()` write them. The options are `layout` (`"assembled"`,
`"flat"` or `"print"`), `markHeight`, `lineWidth`, `slitWidth`, `hinges`
(`false` leaves the cuts of living hinges out, as the print layout does),
`split` (`false` keeps an object that needs supports whole; a
number is how much of it may hang over air before it is shared out, in
mm², 100 unless given),
`hardware` and `gap`. A part or mark body has `matrix`, the 4 x 4 matrix
(row by row, as `result.assembly` has it) that takes its part's own
coordinates, the outline in x and y and z from 0 at the back to the
thickness, to where the body lies in the layout; a part bent on a living
hinge has none. `overhangs(bodies)` lists the objects of the print layout that
hang over air.
See the [JavaScript API](javascript.md).
