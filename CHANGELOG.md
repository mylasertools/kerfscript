# Changelog

## 0.15.0 (2026-12-23)

New:

- No-glue edge connectors in `kerf/tabs`: `tusk_tabs()`, `tusk_slots()`,
  `tusk_wedge()` and `tusk_tab_width()` for knock-down wedged tusk tenons
  that hold tight across sheet thickness variation; `snap_tabs()` and
  `snap_slots()` for split cantilever snap-fit tabs.
- Laser-cut wooden pins, axles and connectors in `kerf/joints`:
  `fit_clearance(fit)` (`"press"`, `"locate"`, `"turn"`),
  `wood_pin_bore(width, fit)`, `peg_hole(width, fit, shape)` (`"rect"`,
  `"round"`, `"cross"`), `wood_pin(length, width, head, retain)` with
  `"clip"`, `"wedge"` or `"none"` retention, `keeper_clip()` wooden
  C-clips, `cruciform_post()` halved cross-section wooden posts, and
  `slot_connector()` radial slotted discs. Replaces bought dowels, nails,
  brass rods and light pivot bolts with parts cut from the same sheet.
- No-glue, hardware-free closures in `kerf/lock`: `latch_hook()` (a
  swinging wooden hook on a wooden pin) and `slide_bolt()`.
- Glue-free box lids in `kerf/box`: `box(..., glue = false)` replaces
  the glued lift-lid insert with tabbed cleats slotted into the lid, and
  replaces glued slide-lid liners and rails with horizontal tabbed ledges
  slotted into the side walls.
- Tilted rings in `kerf/layout`: `around(..., tilt = angle)` leans panels
  outward or inward around a frustum, and `around_frustum(n, r_bottom,
  r_top, h)` returns `[bottom_width, top_width, slant_height, tilt_angle]`.
- Closed living-hinge cylinders in `kerf/hinge`: `flex_tube(d, length)`
  builds a 360-degree bent drum with solid tabbed lands and automatically
  slotted circular end flanges.
- New openwork and texture patterns in `kerf/patterns`: `"scales"`
  (scalloped roof shingles) and `"herringbone"`.

## 0.14.0 (2026-12-05)

New:

- `box()` from `kerf/box` makes more kinds of box. `bottom = "inset"`
  sets the bottom `raise` up inside the walls, with tabs through slots in
  all four, and `skirt = "feet"` arches the walls under it so the box
  stands on its corners. `lid` takes the name of a lid that comes off:
  `"lift"` (a flat lid with an insert glued under it), `"slide"` (out to
  the front between rails glued inside the sides), `"pivot"` (turning on
  two ears in round holes in the sides) and `"telescope"` (a second,
  shallow box over the first, `lid_height` deep). Each opens in a 3D
  view. `handles = true` cuts a hand slot in both sides. `size` stays the
  outside of the whole box, lid included.
- `handle_slot(size)` and `finger_pull(d)` in `kerf/box`: the hand slot
  of a crate end and the finger notch of a lid or a drawer front, to
  subtract from parts of your own.
- Living hinge patterns: `living_hinge(pattern = ...)` cuts `"wave"`,
  `"chevron"`, `"lattice"` (each cut opened into a diamond) and `"loop"`
  (each cut opened into two rounded loops) as well as `"straight"`.
  `flex_rect()`, `flex_box()`, `flex_strip()` and `wall()` pass `pattern`
  on.
- `min_bend_radius(height, spacing, bridge, cut, pattern, strain, give)`
  in `kerf/hinge` estimates the tightest inside radius a hinge bends
  round, from how far its strips can twist before they shear or press on
  each other. `flex_box()` and `flex_strip()` warn about a bend tighter
  than that, and `hinge_check()` does the same for a hinge of your own.
- `hinge_gauge()` in `kerf/calibration`: a strip of hinges at several
  spacings, labelled, to bend by hand before you cut the real part.
- `kerf/patterns`: `pattern_fill(pattern, cell, web, border)` cuts a
  pattern of openings out of any area, for lantern sides, screens,
  trivets and grilles: `"hex"`, `"circles"`, `"squares"`, `"diamonds"`,
  `"brick"`, `"slots"` and a seeded `"voronoi"`. It keeps a solid border,
  round the area's own holes too, and cuts only whole openings.
  `pattern_cells()` gives the openings alone, to score or engrave as a
  texture.
- `pattern(whole = true)` leaves out the copies the edge of the area
  would clip.
- `kerf/scales`: `ticks()` and `tick_numbers()` along a line, `dial_ticks()`
  and `dial_numbers()` round a dial, for rulers, gauges, protractors and
  clock faces.
- `kerf/holes`: `peg_holes()` for pegboards and shelf pins,
  `stitch_holes()` along a path or round an outline for leather, and
  `mount_holes(name)` for fans (40 to 140 mm), VESA mounts, NEMA 17 and 23
  motors, Raspberry Pi and Arduino boards.
- `kerf/folds`: `fold_line()` scores a fold for card, perforates it for
  thick card and leather, or engraves a relief channel on the back for
  board; `perforate()` cuts a row of dashes. With `part(fold = ...)` on the
  same line, the 3D view folds the part there.
- `kerf/stairs`: `stairs(steps, rise, run, width)`, a flight of treads
  between two stringers whose steps always match the rise and run.
- `kerf/holders`: `holder()`, two plates and two sides for pens, brushes,
  bits or jars, with the holes you draw; `tiers()`, stepped shelves for
  spices or figures; `led_base()`, a layered base with a slot for an
  edge-lit panel over a channel for an LED strip; and `comb()`, a board of
  open slots for cables, earrings or records.
- `voronoi(points, box)` returns the cell of each point as a polygon.
- `kerf/layout`: `around(n, r)` sets its children round a circle, each
  facing out, with `$around` the copy's number; `around_width(n, r)` is
  how wide flat panels are to meet edge to edge.
- Corner relief: `part(relief = 0.3)` cuts a round relief in every inside
  corner of a part, the corners of its slots and finger joints included,
  so square tabs seat and acrylic does not crack from a sharp corner.
  `$relief` sets it for every part, and `corner_relief(r)` does it to any shape.
  Corners that turn by 75 degrees or more get one: square corners, not
  those of a hexagon.
- `warn(...)` adds a warning of your own to the ones the renderer gives,
  so a library can say that a size is unwise without stopping.
- A placed part that touches nothing warns: no other part, no hardware
  and not the ground the model stands on. A gap of up to the part's own
  thickness counts as touching. `part(loose = true)` is for a part meant
  to lie loose, or held by hardware that is not drawn.
- `$paint = false` leaves a design unpainted: `paint =` on parts and
  paint layers draw nothing, so one setting switches the finish.
- `part(print_whole = true)` keeps the print object the part is in whole,
  with supports, where the print layout would share it out. On the
  command line, `--whole` with `--print` does so for every object.
- `$front = "+y"` (or `"-x"`, `"+x"`) at the top level says which side
  of the model is its front, for wall art and anything facing away from
  `-y`: the 3D view and the assembly instructions look at it from there.
  `render()` gives it as `front`.
- `layer(name, side = "both")` paints a paint layer's area on both faces
  of a part, for a flag or a hanging sign seen from either side.
- A menu label can be in quotes, to hold a comma or a colon:
  `// [a:"Red, cream and blue", b:Green]`.

Changes:

- `living_hinge()` with no `cut` given cuts one cut to a line, not two,
  where two would leave the strips between bridges shorter than a
  thickness and a half: in 3 mm sheet, a hinge less than 33 mm tall. Such
  a hinge had strips too short to twist and cracked at tight bends. Give
  `cut` to keep the cuts a design had.
- A module or function you define yourself wins over a library's of the
  same name wherever your `use` line is. Before, the library's replaced
  yours without a word when `use` came after your definition.
- The `box.kerf` example has settings for the lid, the bottom, feet and
  handles.

Fixes:

- `halved_pair()` given only its profile, with no art, no longer warns
  that it uses `children(1)` but was given one child.
- A layer with very many cuts, as a living hinge with a tiny spacing, no
  longer stops the SVG export with "Maximum call stack size exceeded".
- A menu label with a colon in it, as `[6:1:6 dolls, 12:1:12]`, keeps all
  of it; it was cut at the second colon. An inch mark in a label, as
  `35 mm (1 3/8")` or `12"`, stays part of it.
- Two paint layers that overlap on a part's face no longer show as a
  dark, flickering patch in 3D views and the print layout: the layer the
  part uses later covers the earlier one, as paint would.

## 0.13.3 (2026-12-04)

Fixes:

- In the print layout a part whose tabs pass through a part printed
  bent stays with it. The bottom of `flex_box()` printed apart from the
  strip bent round it since 0.13.2, and could not be put into the strip,
  which prints as a closed loop: the two are one object again, and it is
  listed as hanging over air inside the strip, as before 0.13.2.

## 0.13.2 (2026-12-03)

New:

- `$view = "assembled"` or `$view = "apart"` at the top level of a
  program says how a flat picture of the design shows it: put together,
  as a layered ornament looks best, or as its parts laid apart, as a box
  does. `render()` gives it as `view`; without it the field is not
  there and the viewer chooses. Like `$print` it is never a setting.
  The files to cut and the 3D files are the same either way.

Changes:

- In the print layout (`--print`, `layout: "print"`) an object of several
  parts that would need supports whichever way it lies, a print group or
  a part with what is glued on it, prints as a few objects that do not.
  A cabinet closed by its front used to be one object with a panel over
  air: now its carcass and shelves are one object, lying on the back,
  and the front another. The object is laid the way that keeps the most
  of it whole, the parts that hang over air then are taken off with what
  they hold, and those print together where they touch. The objects are
  named after the group and their biggest part, as "cabinet - Back". An
  object with less than 100 mm² over air, as the lintel of a small
  window, stays whole, and so does every object that already printed
  without supports and parts with `print = "each"`. `meshBodies()` and
  `toModel()` take `split`: `false` keeps every object whole, a number
  sets how much may hang over air, in mm².
- In the print layout an object no longer stands off the bed on its
  engraving. A mark on a face turned down and nearer the bed than the
  mark is high, as under a panel a hundredth of a millimetre above the
  lowest edge, used to be made under the bed, which lifted the whole
  object by the mark's height (0.6 mm with `--print`) and left all of it
  over air. Such marks are left out, as marks on the bed face are.
- In the print layout a part that bends on a living hinge, in a print
  group, is tried standing on its edge too, where it used to be tried
  only on the faces of the group's parts.
- The print layout finds how an object lies faster, most of all for
  models with much engraving, and `overhangs()` is faster.

## 0.13.1 (2026-12-02)

Changes:

- In the print layout (`--print`, `layout: "print"`) a part that bends on
  a living hinge prints solid, in its bent shape. The cuts of
  `living_hinge()` and `flex_rect()` are left out of it, since plastic is
  made bent and needs no hinge; every other hole and cut stays. A bent
  part on its own, or in a stack, used to lie flat with its hinge cut:
  it now stands bent on its lower edge, with what is glued on it, as one
  object. The files for the laser and the other layouts are unchanged.
- `symbol(solid = true)` engraves only the drawing's detail: its holes,
  the gaps it closes and its bridges. It used to engrave thin slivers in
  every inside corner of the outline too, where closing rounds the
  corner, so a plain silhouette such as a tree came out with specks
  along its edge, and they printed as loose flakes beside the piece.
- `close(r, sharp = true)` closes gaps and leaves inside corners as
  drawn, where `close()` rounds them to `r`.
- Every body of a 3D file is a closed solid in three cases where a slicer
  used to report open edges: a part bent on a living hinge and the marks
  on it are one surface, not bands with walls between them inside; a
  strip bent round to meet itself, as the side of `flex_box()`, has no
  wall where its ends meet; and areas that touch at a corner, as the
  engraved squares of a chessboard, stand a hundredth of a millimetre
  apart there. Strips of an area thinner than 0.004 mm, and gaps
  narrower than the files can hold, are left out of the solids, since
  they came out as faces with no thickness.
- Each part and mark body of `meshBodies()` has `matrix`: where its part
  lies in the layout, as a 4 x 4 matrix from the part's own coordinates
  to the body's, row by row as the assembly's. With it a program can
  place a part's outline itself in the print or flat layout, without the
  triangles. A part bent on a living hinge has none.
- `meshBodies()` and `toModel()` take `hinges`: `false` leaves the cuts
  of living hinges out of any layout, `true` keeps them in the print
  layout. A mark of `result.assembly` that is a living hinge's cuts has
  `hinge: true`.

## 0.13.0 (2026-12-01)

New:

- Print groups: `part(print = "name")` makes the parts with one print
  name one object in the print layout (`--print`, `layout: "print"`)
  where they touch and move alike as the model opens (a hinged lid prints
  apart from its box), so a model joined at its edges prints as one piece
  instead of parts to glue. A box's bottom and walls print as one cup,
  standing on its bottom however the box is placed, and its lid prints
  beside it. An object lies on its first part, on the face away from the
  rest of it; `print_on = true` on another part lays it on that one, and
  `"back"` or `"front"` names the face. Parts glued on a part of a
  group come with it unless they have a print name of their own.
  `$print` sets the group for every part inside except glued ones, and
  `print = ""` leaves one out. A group's 3MF object is named after it,
  and its bodies carry the name as `object`; an object in no group is
  named after its part.
- `print = "each"` prints every copy of a part as an object of its own,
  joined only with the same copy of other parts with `print = "each"`
  that touch it, so each piece of a chess set built from several parts
  prints as one. `print("name") { ... }` sets the print group of the
  parts inside.
  `$print` at the top level of a program names every part in it,
  wherever the line is, and is never listed as a setting.
- Without `print_on`, an object that would hang over air lies on
  whichever face of its parts needs clearly the least support.
- `spin(from, to, ratio = 1, stage)` turns the parts inside on an axle
  as the model opens, `ratio` whole turns, less than 0 the other way, so
  a gear train plays at its tooth ratios. A spin() inside another turns
  along with it, as a planet gear on its carrier. Laid out to 3D print, a
  turning part prints apart from what it turns in. The gears example
  turns.
- The libraries put what prints as one piece in print groups: `box()`
  its bottom and walls, `enclosure()` its body, `flex_box()` its strip
  and bottom and its lid, `drawers()` its carcass (lying on its back) and
  each drawer, `ring_stack()` its rings and cores, and `stand()` a sign
  with its base.
- A check for what needs supports: `kerf render --print` warns about each
  object of the print layout that hangs over air, steeper than 45 degrees
  with nothing under it, and `kerf check --print` lists them, with the
  parts, the area and the height above the bed. `overhangs(bodies)` gives
  the same from JavaScript.
- The playground downloads a 3MF or STL laid out to 3D print, and its 3D
  view has a Print layout button that shows the objects the files hold
  and the ones that need supports.
- The examples that print well as whole pieces have print groups: trays,
  bins, shelves, stands, lanterns, enclosures, reliefs and sculptures,
  with their lids, drawers and covers apart. Mechanisms keep their parts
  loose.

Changes:

- In the print layout, a stack of glued layers lies on its bigger end, so
  a lid glued over a smaller insert prints on the lid, not on the insert.

## 0.12.3 (2026-11-30)

Changes:

- Rendering the same program again with one setting changed is faster:
  fonts are parsed once per font source, and the results of unions,
  differences, intersections, offsets and strokes are kept between renders
  (up to 2 million points) and reused when the same outlines come in. A
  name batch that changes only the text redraws only the text. Each render
  still gets its own copy, and limits count as before.
  `forgetReusedShapes()` drops the kept results.

## 0.12.2 (2026-11-28)

New:

- `hinge()` and `slide()` take `stage`, a number or a name, to put moves
  in order that are not inside one another: a door swings open, then the
  drawer behind it slides out. `render()` returns the stages as `stages`,
  the 3D view gets a Next stage button that opens the model a stage at a
  time with each stage's name, and opening warnings say which stage they
  happen in.
- `drawers()` from `kerf/drawers` slides its drawers out when the model is
  opened in a 3D view, and the lids of `enclosure()` from `kerf/enclosure`
  and `flex_box()` from `kerf/hinge` lift off. Parts these make now have
  `moves`, and opening them is checked like any other.
- The lock box, jewel tray box, tally and marble lift examples open in the
  3D view.

Changes:

- `hinge()` and `slide()` inside one another now move one after another,
  the inner first, not all at once: a lid hooked under a ledge slides out,
  then lifts. Each such move has a `span`, the part of the opening it
  moves in, and `moveMatrix()` follows it. Moves not inside one another
  open together as before.

Fixes:

- The vault example's lid could not come out: its rear tongues reached
  2.5 mm into the wall with only 0.6 mm to slide forward. The lid is now
  2.6 mm shorter, leaving a 3.2 mm gap in front to push it by, so once
  the fence is off its catch it slides forward and lifts out; locked, the
  fence still stops it. It is shown locked, and opens in three named
  stages: slide the knob back, slide the lid forward, lift the lid out.

## 0.12.0 (2026-11-28)

New:

- `hinge(from, to, angle) { ... }` and `slide(by) { ... }` say how parts and
  hardware move when the model is opened: a lid turns on its hinge line, a
  drawer slides out. `render()` returns them as `moves` on each moving part,
  hardware item and light, in assembled coordinates. The 3D view has an
  Open button that turns the lids and slides out the drawers. The assembly
  is still built and checked closed.
- Opening the model is checked too: parts that run into one another on the
  way, such as a lid turned the wrong way into its box or a drawer slid
  through a wall, get a warning saying how far open and where.
- A part glued on a moving part, or on a part glued on one, moves with it.
- `hinge()` or `slide()` round shapes alone, as inside a part's shape,
  warns that nothing moves.
- `moveMatrix(moves, t)` gives where a moving part is when the model is
  opened by `t`, for 3D views of your own.
- The drawer stack example opens its drawers.
- A module of your own named `hinge` or `slide` still runs as before, with
  a warning that it hides the built-in.

Fixes:

- In the 3D view, a ball of hardware (`sides = 0`) now drops in with its
  step like the rest.
- A placed part of cut lines alone, such as a `living_hinge()` with no
  `rect()` under it, was left out of the assembly without a word. It now
  warns that it has no outline and says how to give it one.

## 0.11.1 (2026-11-27)

Fixes:

- 3MF files open in OrcaSlicer, Bambu Studio and the slicers based on them
  with each colour on its own filament, so the engraving and scoring print
  in their colours instead of all on the first filament.

## 0.11.0 (2026-11-18)

Language:

- `part(paint = "red")` paints a part: the 3D view, the 3D files and the
  print layout show it in that colour, while it stays on the sheet of its
  material. `layer(name, mode = "paint", color)` paints areas of a part,
  shown the same way and never in the files for the laser. The parts list
  says which parts are painted.
- Translucent materials: a part of vellum, tracing paper, parchment, rice
  paper, frosted acrylic or paper shows translucent in the 3D view, so a
  light behind it shows through, and GLB files make it partly transparent
  with transmission. `hardware("vellum")` is new, and `hardware("paper")`
  is translucent.
- A customizer menu can come from a library: `// [figure_names("easter")]`
  or any function call in the brackets is run with the program's built-in
  libraries, each item of the list a choice. `size_list(kind)` in
  `kerf/sizes` lists a table's names for one.
- A layer's colour can be a name, as `"red"`, as well as a hex colour.
- `$stands = true` checks that a model meant to stand does: it warns when
  its weight's centre is not over the outline of its lowest points. Parts
  weigh as plywood (`$density`), and `hardware(..., mass = 60)` counts an
  egg or bottle it holds.
- Parts too big for the bed: `part(split = true)` cuts a part into
  pieces that fit the sheet (or `split = [w, h]`), along lines that cross
  the least material and keep off engraving, joined by jigsaw knobs
  (`$knob`, `$knob_clearance`). Each piece is a part of its own in its
  place, and the parts list says which pieces it joins.
- Copies that differ: inside `part(qty = n)`, `$copy` is the copy being
  drawn, 0 to n - 1, so a set of tags takes a name each. Copies that come
  out alike stay one part; the parts list says which copies each part is.
- Hanging parts: `part(hang = [x, y], cord = 20)` hangs a part from a
  point on it, at `at`, on a cord, ring or pin, swung in its own plane
  until its weight is straight below, as a shelf sitter's legs; the cord
  is listed as hardware.
- Folds along any line for card and paper: `part(fold = [from, to,
angle])`, or a list of them, folds the part's panels in the assembled
  view and its 3D files, cut lines inside it (a pop-up's slits) parting
  the panels too; `fold_open` opens every fold part of the way, for a
  card shown half open. A fold that divides nothing warns.
  `foldPanels()` and `panelMarks()` give a viewer of your own the panels.
- Welded text: `text(name, size, weld = true)` slides each word's letters
  together until each overlaps the one before, so a name cuts out in one
  piece; `underline = h` adds a bar under it joining the words. A piece
  still loose, as an i's dot, warns.
- Text in lines: a `"\n"` in `text()` breaks a line, and
  `text(t, fit = [w, h], lines = 2)` breaks a long name at a space when
  two lines let it be bigger than one. `line_spacing` sets the distance
  between lines.
- Text on a path: `text(t, size, path = points)` lays the text along a
  path, each letter turned to it, and `text(t, size, arc = r)` round a
  circle, over the top or (r less than 0) along the bottom. Cut, engraved
  or bridged, as any text. A text longer than its path warns.
- `part(pieces = 2)` or `pieces = "any"` makes a part of loose pieces, as
  a pair of eyes, without the warning that it cuts into separate pieces.
- Light sources: `hardware("tealight", at)` stands a tealight whose flame
  flickers, LEDs (a strip when longer than 20 mm) and bulbs give off light,
  and `light(at, color, lumens)` adds a light with nothing to show for it.
  The 3D view lights the model with them, with "Dim the room" to see them
  glow, `render()` returns them as `lights`, and GLB files carry them as
  point lights with LEDs and flames emissive.

Command line:

- `kerf instructions -o out.pdf` writes the assembly instructions as a
  PDF, and `-o out.png` as a picture of each page: the parts, then a page
  for each step with the model as it stands, its new parts in orange and
  what it adds. No browser is needed. Folded parts are drawn folded.

Libraries:

- `kerf/inlay`: `inlaid()` cuts inlay shapes through a part, or engraves
  them as pockets, and cuts each again as an insert a press fit bigger, of
  its own stock or painted. `part(press_fit = true)` with `glue` lets an
  insert overlap the part it presses into without a collision warning.
- `kerf/sphere`: `ball()` makes a slot-together ball or dome of half-disc
  fins round an upright axis held by rings with halving joints, hollow
  with a floor and a rail for a scene inside if asked, and with holes for
  a ribbon to hang it by.
- `kerf/layered`: `layered()` makes multilayer art from its children, the
  layers back to front: each a part glued on the one behind and painted,
  grown to hold up everything in front of it with a rim, with an optional
  shadow layer and a hole through every layer to hang it by.
- `symbol(name, size, min_width = 1.6)` in `kerf/symbols` grows every
  line narrower than `min_width` to that width, so a symbol drawn small
  can be cut.
- `kerf/drawers`: `drawers()` makes a carcass of numbered sliding drawers
  in a grid, as for an advent calendar, with the numbers in order, from a
  list or shuffled, a notch or hole to pull each by, and a façade of any
  shape with the drawers' openings cut through it.
- `kerf/scene` for scene boxes and dioramas: `scene_floor()` and
  `scene_rails()` cut rows of rails, `standee()` gives a drawing feet that
  stand in any rail (with a mound under a narrow one, and clipped to a
  case if asked), `scene_figure()` stands a layered figure in a rail,
  `figure_base()` puts one on a base of its own, and `drip_edge()` and
  `wave_edge()` draw snow, icing and water edges.
- `kerf/figures`: 31 layered characters in five casts (Christmas, Easter,
  Halloween, nativity and animals). `figure_parts()` builds one as a
  backer, coloured pieces glued on it and details on those, each colour a
  painted part; `figure()` cuts one from a single sheet with the pieces
  scored and the details engraved; `figure_layer()` gives the shapes of
  any layer.
- `kerf/sizes`: `note_size()` gives banknote sizes (US, Canadian, euro,
  pound and Australian notes), `card_size("gift card")`, and
  `part_size()` has tealights, a maxi tealight, an LED tealight and puck,
  a fairy-light battery box, hen and chocolate eggs, a wine bottle, disc
  magnets, a key ring, AA battery boxes, a coin cell holder, a key fob and
  tissue boxes, with a `diameter` and `height` for round things and a
  `hole` to stand or press them in.
- `wall(outline, depth)` in `kerf/hinge`: a front plate, a back plate and
  a strip between them bent on living hinges round a closed outline, tabbed
  into slots in both plates where it runs straight. The seam goes where
  `join` asks, and a strip longer than `max_length` is cut into pieces that
  fit the bed. `wall_path()`, `wall_pieces()` and `path_part()` go with it.

3D files:

- The print layout, `--print` or `layout: "print"`, makes each part with
  everything glued on it (`glue =` and the layers of a `stack`) one object,
  each layer where the assembly puts it and in its own colour, lying on
  its lowest face. Marks show only where nothing covers them. `--print`
  laid the parts out flat and apart before.
- A layer's colour comes from a colour named in its material (green, blue,
  yellow, orange, purple, pink, grey, gold, brown) or a `#rrggbb` in it.
- `result.assembly` entries say which entry each is glued on (`glued`).

Changes to the output of existing programs, each a fix:

- A child of `intersection()` that makes nothing at all, as OpenSCAD
  counts it (an `if` whose condition is false and that has no `else`, an
  `echo()` or `assert()` with no children), no longer empties the
  intersection; in `difference()` it is not the shape cut from, the next
  child is.
- `flex_strip()` and `strip_bends()` keep a curve whose radius changes as
  several bends, one for each stretch of much the same radius, instead of
  one bend of the average radius. The cut file is unchanged; the bent strip
  in the 3D view, the exported models, the collision checks and the slots it
  cuts follow the path.
- A path given to `flex_strip()` or `strip_bends()` that repeats a point,
  as where a straight run and an arc share their end, bends where the arc
  starts; the repeated point had started the hinge and the bend a few mm
  early, on the straight.
- `flex_strip()` rounds each sharp corner of its path to the arc the strip
  bends round, radius `r` inside, and is as long as that rounded path, so
  it ends where the path ends; it ran on past it by about 1.6 mm a corner
  before, and was cut that much too long. `strip_path()`, `strip_loop()`
  and `strip_corner()` give the rounded path.
- Closed cuts on a sheet go deepest first: a part nested in another part's
  hole is cut before that hole, and a hole before the outline round it.
  Holes of every part used to come before every outline, so a part nested
  in a hole could be cut after the hole had freed the stock under it.
- With `$layout = "none"`, parts of different materials or thicknesses go
  on separate sheets, as when packed. They shared one sheet, labelled with
  the first part's material.
- A tab that only dips into a part, less than 1 mm or half its thickness,
  is not cut as a slot because another tab of its part goes deep enough:
  each piece that enters the part is judged on its own depth, and the
  shallow one is reported as a collision.
- A part glued to a stack (`glue =` a part with `stack = n`) goes on the
  stack's top layer, or under its bottom one, not on its first layer inside
  the stack; with as many copies as the stack has, one goes on each copy
  of the stack, not all on the first.
- A bent part inside `translate()`, `scale()` or `mirror()` bends where its
  drawing went; its bends stayed where they were drawn. Turning one with
  `rotate()` is an error: turn it with `part(rotate = ...)`.
- `measure()` counts what any layer of mode `"cut"` cuts, and leaves out
  any layer of mode `"guide"`; it went by the names `cut` and `guide`, so
  a custom cut layer was left out of `$area` and `$centroid`.
- `text(fit = w)` is no wider than `w` where a glyph reaches past its
  advance, as a `q`'s tail does; it was fitted by the advance alone.
- `pattern()` clips each tile that an edge of the area crosses. A tile with
  its corners inside the area and none of the area's corners inside it was
  kept whole, over a rib or a strip of the area running through it.

Fixes:

- A part with nothing in it warns: `Part "P" is empty`.
- `slots = []` asks for no slots, without a warning that none pass through.
- `flex_strip()` along a path with no curve or corner makes a straight
  strip; it stopped with "bend must be [x0, x1, angle]". `bend = []` is no
  bend.
- A `$kerf` or `$thickness` that is not a finite number, as `0/0` or
  `1/0` gives, is an error; a NaN kerf was taken as 0 and an infinite
  thickness accepted.
- A layer set again with `layer()` after marks went on its back face sets
  its back the same way, mode, colour and order; the back kept the first
  settings. Making it a cut layer then is an error.
- A library path in `use <...>` or `include <...>` may hold any character
  a folder name has, as `(`, `#` or `é`.
- The back-face docs say the back job is turned over within the file's
  width, and how far to move it on stock wider than the file.
- A stack whose layers take different blind slots, and so become a part
  each (`"top, layer 1"`), is still found by its own name for `halving`,
  and still prints as one stack with `--print`.
- `wall()` never cuts a piece longer than `max_length`; a cut it could not
  put on a straight could leave one longer. Without `join`, its seam is in
  the middle of the outline's longest side, not at its first point, which
  is often a corner.

## 0.10.0 (2026-11-16)

Language version 0.3, as in 0.9.0: programs run as before, except that
`color()` and `linear_extrude()` now warn instead of stopping.

Changes to the output of existing programs, each a fix (see Fixes below):

- Slots for parts that pass through at an angle are cut to what passes
  through the sheet, so they can be narrower than before; check the fit of
  angled tabs, tapered ones especially.
- `intersection()` with a part as its first child clips the part instead of
  emptying it.
- A default such as `w = $thickness` takes the `$thickness` passed with the
  call.
- Parts riding a bent part, and mirrored copies of bent parts, are placed,
  slotted and bored where they end up.
- SVG import reads units on shapes and keeps a viewBox's proportions.

Language:

- `text(fit = [w, h])` keeps text no wider than `w` and its capitals no
  taller than `h`; `valign = "cap"` centres the capitals on y = 0.
- `text_size()` gives a text's measurements as a record: `width`, `height`,
  `bounds`, `cap`, `ascent`, `descent` and the `size` used.
- `ellipse(d = [w, h])` takes the width and height, as `circle(d)` does.
- `color()` and `linear_extrude()` run as their children with a warning, so
  the 2D part of an OpenSCAD file runs unchanged.
- Recursion and step-limit errors say what to check, instead of assuming an
  endless loop.
- `use <...>` takes a Windows path, as `use <C:\Designs\lib\feet>`, and
  paths with spaces; a library named that way finds the libraries beside it.

Fixes:

- `intersection()` clips a part that is its first child to the other
  children, and warns when it leaves a part nothing to cut.
- A module's or function's defaults see the special variables passed with
  the call: `w = $thickness` called with `$thickness = 6` is 6.
- Slots for parts at an angle cut only what passes through the sheet: a
  tapered tab no longer cuts its wider part into the slot.
- Parts riding a bent part (`on = "host"`) have their slots, bores and
  halvings cut where they ride.
- `sort()` counts its comparisons against the step limit.
- A mirrored copy of a bent part bends as its mirror image, and the copies
  of a mirrored rider each ride their own host.
- Children that define a layer are evaluated each time they are used.
- Shaft capture fails when a part on the shaft can slide off over a bearing
  and its retainer.
- SVG import: lengths on shapes keep their units (`width="40mm"`), and a
  viewBox keeps its proportions as `preserveAspectRatio` says, centred by
  default.

3D files:

- `kerf render model.kerf -o model.glb` writes the model in 3D: `.glb` to view
  or render, `.3mf` to 3D print in colour, `.stl` as one mesh. Each part is a
  closed solid as thick as its sheet, where the assembly puts it, bent on its
  living hinges; engraving and scoring are thin coloured bodies on its faces,
  and hardware rods and balls. `--flat` lays the parts side by side, front
  face up, for printing; `--mark-height` sets how far the marks stand off,
  and `--print` is `--flat` with the marks 0.6 mm high.
- In JavaScript, `toModel(result, "glb" | "3mf" | "stl", options)`, with
  `meshBodies()` for the solid bodies and `result.flat` for every part flat.

Libraries:

- `kerf/shapes`: `heart`, `teardrop`, `egg`, `lens`, `crescent`, `capsule`,
  `diamond`, `rounded_polygon`, `shield`, `arrow`, `chevron`, `banner`,
  `house`, `tag`, `ring`, `scalloped`, `flower`, `cloud` and
  `speech_bubble`, each sized to a box and centred; shapes with one outline
  also give it as points, `heart_points()` and the like.
- `kerf/stand`: `stand()` stands a sign or a photo in a base, upright or
  leaning back, with `stand_tabs()` and `stand_slots()` for a base of your
  own.

Customizer:

- `kerf check --settings` tries each setting across its range and says what
  it changes: the files, only the assembled view, or nothing. It points out
  where a slider stops changing anything and menu choices that give the same
  result, and exits with 1 when a setting changes nothing or the program
  stops at its values.
  `settingEffects()` gives the same in JavaScript.
- A setting can end its comment with `when` and a condition on the other
  settings, `// [0:0.05:0.5] when mount == "stand"`: the playground and the
  desktop app show it only while the condition holds. `shown()` evaluates
  it in JavaScript.

## 0.9.0 (2026-11-09)

Language version 0.3, as in 0.8.0: programs run as before.

Language:

- `assert(c, msg) expr` and `echo(...) expr` check or trace before an
  expression, so a library function can refuse bad sizes itself; `let` (and
  a function literal) can follow an operator.
- `sort(values, key)`, `fold(values, initial, fn)` and `scan(values,
initial, fn)`; `bounds(points)` and `crossings(points, x | y)` for
  outlines as point lists.
- `intersection_for` intersects its iterations, as in OpenSCAD.
- `part(qty = 0)` makes nothing; `largest(n)` keeps the biggest pieces of the
  material; `join_islands(width)` joins every piece to the rest.
- `text(weight = "bold")` and `text(bridge = w)` for cut-out lettering;
  `symbol(solid = true, bridge)` cuts a pictogram in one piece with its
  detail engraved.

Plotting (line art as pen plotters draw it, for score and engrave lines):

- `noise(x, y, z, seed, octaves)`: smooth gradient noise, or of a point
  `noise(p / 30)`.
- `flow(field, spacing, step, min_length, seed)` fills an area with evenly
  spaced lines that follow a direction field: an angle, or a function of
  the point giving degrees, a vector, or `undef` where lines stop.
- `contours(field, levels, interval, cell)` draws where a height field
  crosses each level across an area.
- `occlude()` draws its children back to front, each opaque: lines and
  outlines hide behind later areas, with each `for` iteration a child of
  its own; `hide()` is an area that covers without being drawn. Stacked
  ridgelines, landscapes and overlapping shapes score without double lines.
- `$join_lines = true` joins lines that meet end to end and orders them
  nearest first, so the laser travels less between them.

Joints, mechanisms and layout:

- `part(bores = ["Crank axle"], fit = "turn" | "press" | mm)` cuts holes
  where hardware rods pass through, at any angle.
- `part(halving = ["Rib*"])`: crossing plates each slotted halfway, from
  opposite sides.
- `part(slot_extra = [dx, dy])` sweeps slots for parts that drop in.
- `kerf check` names two parts whose tabs meet in one slot.
- A setting marked `// [0:5:360] drive` is the one that moves the model:
  `kerf check --drive` tries every value, and the playground plays it.
- Copies of curved parts pack in rows, every other one turned, when that
  takes fewer sheets (24 S-curved ribs: four sheets to one).
- `kerf/fit`: `fit(size, mode, anchor)` and `align(anchor)` for drawings of
  unknown size.

Fixes:

- Slots: an edge lying on a face (a gable wall's top under its roof) is
  touching, not a slot the length of the contact. The slot spans the part
  only across from what goes deeper than the touching tolerance, so a tab's
  flared shoulder is still cut. This removes stray slots from roofs whose
  walls also tab through them.
- Sheet items of mirrored copies (`mirror = [false, true]`) keep their copy
  numbers from the assembly; both used to say copy 1.
- A module that uses `children(i)` past the last child it was given warns,
  with the call's line: `m() a(); b();` gives m() one child.
- Two libraries defining a module or function of the same name warn once,
  naming both files; the later one is still used.
- A collision is reported at a point inside the overlap, not the middle of
  the two parts' boxes.
- A line far longer than the area it is clipped to (a part's material, a
  `difference()`) is clipped where it crosses the area, instead of running
  on without reaching the step limit.

## 0.8.0 (2026-11-08)

Language version 0.3, as in 0.7.0: programs run as before.

- `hardware(shape = "ball")` (or `sides = 0`) is a ball of diameter `size`
  midway between `from` and `to`, which it may leave out: a bulb, a marble
  or a bead. The 3D view draws it, and verification gives it an envelope.
  New hardware kinds: `bulb`, `ball`, `tube`, `lens`, `mirror` and
  `movement`.
- `measure()` also sets `$area` and `$centroid`, the area of the material
  its first child cuts and its balance point.
- `offset_path(points, d, closed)` moves a path sideways with mitred
  corners: the two edges of a strip along a curve.
- `train_for(ratio, stages, pinion, wheel)` gives tooth counts for a gear
  train of 1 to 3 stages nearest a ratio.
- `kerf/linkage`: `circle_meet()`, `slider_crank()`, `slider_stroke()`,
  `four_bar()`, `four_bar_turns()` and `link_angle()` give where a
  linkage's joints are at a crank angle.
- `kerf/cones`: `cone_flat()` cuts a cone or cut-off cone flat, with a
  scored glue tab, and `cone_pattern()` gives its sector.
- `kerf/sizes`: `part_size()` gives the sizes of bought parts: a music box
  movement, a quartz clock movement and marbles.
- `kerf/gears`: `cam()` draws a cam from a lift curve for a knife or
  roller follower, with `cam_rise()` for dwells, rises and falls,
  `cam_follower()` to place the follower and `cam_pressure()` to check it
  won't jam. `geneva_wheel()`, `geneva_lock()`, `geneva_crank()` and
  `geneva_turn()` make a Geneva drive; `ratchet()` and `pawl()` a wheel
  that turns one way only.
- `kerf/sizes`: the instant film photo sizes are now `"instant mini"`,
  `"instant square"`, `"instant wide"` and `"instant classic"`. The old
  names still work.
- `part(material = "red acrylic")` names a part's material without a
  `material()` round it.

## 0.7.0 (2026-11-03)

Language version 0.3. Programs for 0.2 run as before, except that a
variable no longer hides a function or built-in of the same name: after
`len = 3;`, `len([1, 2])` is 2, where it was an error. Numbers followed by
a unit, which were errors, are now lengths. New warnings and the positions
added to old ones change the text of warnings.

Records: `{kind = "armchair", x = 10}` holds values by name, read as
`s.kind` or `s["kind"]` (a missing field is `undef`), with `keys()`,
`merge()`, `is_record()` and `len()`. `kerf fmt` lays them out as lists.
`call("roses", 40, 30)` calls a module by name, so a table entry can carry
the module that draws it.

Assembly:

- `kerf verify` and the JavaScript verification API check explicit rigid fit,
  shaft capture, conditional retention, material adaptation, cut invariance,
  insertion/tool access, assembly support, static stability, ideal joint mobility
  and continuous translation/rotation clearance. Reports distinguish pass, fail
  and unverified within their stated scope and record input fingerprints.
  `render(..., { analysis: true })` captures nominal cuts and native connections;
  `poseAssembly()` previews the checked paths. Viewer diagnostics highlight
  implicated bodies. Strength, friction and contact-driven mechanics remain
  uncovered. See `docs/verification.md`.

- `place(at, rotate) { ... }` places the parts and hardware inside it, with
  their own placements inside its. `box()` takes a `name` and shapes for
  its front, so a box can be set anywhere.
- `part()` takes `stack = n` (glued layers), `mirror = true` (the left of a
  pair, its text still reading; or one per copy, `mirror = [false, true]`,
  for a pair whose art faces out on both), `bend = [x0, x1, angle]` (a living hinge
  shown bent), `on = "part"` (glued to a bent part and moving with it),
  `glue = "part", face = "top"` (laid on another part's face) and `slots =
["part", ...]`: slots cut wherever those parts pass through it in the
  assembly, at any angle, so tabs are drawn once.
- `step(text) { ... }` makes assembly steps, and `hardware(kind, from, to,
size)` lists dowels, screws, magnets and paper. `render()` returns
  `steps` and `hardware`; `kerf check` lists them.
- `orient(x, z)`, `rotation(angles)` and `euler(matrix)` turn parts any way.
- Collisions are checked for each flat run of a bent part, and a collision
  warning says where in the assembly it is.

A 3D view in the playground (the Assembled tab) and on every model page
(Build it) shows the model put together from the program, bends and
hardware included, and builds it a step at a time.

Drawing:

- `spline(points, width)` and `spline_points()`, `hatch(angle, pitch,
width)`, `pattern(spacing, stagger)` that repeats a tile cheaply,
  `paint(layers)` for painter's order, `measure()` with `$bounds`,
  `fill_holes(min_area)`, `close(r)`, `line(a, b, width)` as an area,
  `text(fit = width)`, and `path(d, close = true)`.
- `intersection()` clips the lines of any child, not only the first, to the
  area of the other children. A child of lines alone leaves no area, so
  `intersection() { outline() circle(d = 20); square(40); }` gives only the
  clipped arc, whichever child comes first.
- `path_length()`, `point_at()`, `heading_at()` and `path_points()` work
  along paths.
- Lengths in real units, as `140cm`, `2in` or `1.2m`, divided by `$scale`.

Output:

- `engrave(side = "back")`, `score(side = "back")` and `layer(side =
"back")` mark the faces underneath, in a second job per sheet turned over
  left to right (`sheet.back`, `name-back.svg`).
- Line layers come after fill layers in the files, and `layer(order = n)`
  sets the order. `layer(bleed = mm)` lets a printed layer run past the
  part's edge, and `$registration = true` adds print-and-cut marks.
- `$nest = true` (`--nest`, the `nest` option) packs small parts into the
  holes of bigger ones.
- A project's `kerf.json` can give `"sheet": [w, h]` for every design in
  it that does not set `$sheet` (the `defaultSheet` option).
- Warnings about a part in pieces, a hole narrower than the kerf and a
  collision say where.
- `kerf check --stats` counts points by part and layer, and `--sweep
name=from:step:to` checks a design over every combination of settings.
- A library's own `use` looks next to it first.
- `use` takes an absolute path, as `use </home/me/lib/props>`.
- A module or function defined with a built-in's name warns that it hides
  the built-in.
- A stack glued under its host (`face = "bottom"`) grows down, away from it.
- A `step()` inside a step is a sub-step ("Add the chair: Glue the seat");
  `step(text, substeps = false)` takes inner steps into itself.
- `kerf verify --summary` (and `triage()`) groups what did not pass by status
  and reason, with the bodies involved and their measurements.
- A slot is cut through the whole thickness of the part, so a shoulder that
  flares just inside its face is covered; parts that only touch still cut
  nothing.
- A stack whose layers meet different parts in slots becomes a part per
  layer (`top, layer 1`), each cutting only its own slots.
- The collision check reports any overlap deeper than 0.1 mm, where it
  needed a cubic millimetre, and slots need a part to reach 1 mm in,
  so a part dipping 0.13 mm into a floor is reported, not slotted.
- `ring_stack()` refuses a hole that leaves its core plates or the base
  between their feet thinner than `$min_width`, naming the smallest hole.
- `children(i)` used several times in one call makes the child once (when it
  only makes a shape), and the point cap is on each shape kept, with ten
  times that for all the work along the way.
- `pattern()` over an area of many small shapes tests and clips each tile
  only against the shapes it may touch: 30 hearts on a facade take 0.2 s,
  not 6.
- `$label_parts = true` engraves each part's number on its back face and
  lists the numbers in `kerf check`'s parts and steps (`label` on each part).
- A `paint()` child lying wholly on an area of the same layer under it
  warns that it can't be seen.
- A fill lying wholly under fills of layers stacked above it in the files
  warns: printed it won't show, engraved it burns twice. Two `paint()`
  calls whose later piece went on an earlier layer do this. Fills narrower
  than 1 mm all along, a stroke's to cover, are left out.
- A part narrower than `$min_width` (1.5 mm unless set; 0 turns it off)
  somewhere warns, saying where.
- `symbol(..., box = "grid")` sizes and places a symbol by its icon set's
  grid, so a set lines up as drawn.
- `kerf render model.kerf -o model.png [--px 1200]` draws a picture of each
  sheet to check by eye: material, fills in their colours, lines on top.
- `kerf instructions model.kerf` (and `instructionsHtml()`) writes printable
  assembly instructions: parts, sheets, and a page per step with the model
  drawn so far, that step's parts picked out.
- `kerf diff a.kerf b.kerf` (and `diffRenders()`) lists what changed between
  two renders, by part and layer, with where.
- `kerf render lib.kerf --call 'roses(40, 30)'` renders one call of a
  library's module, with `-D` setting variables first.
- `--sweep 'w,d=100,80;200,150'` tries settings that go together as sets,
  and `--params-list sets.json` reads the sets from a file.
- Two different parts with one name warn, since slots, glue and `on` find
  parts by name. A length with a unit read before the program sets `$scale`
  warns. `hardware()` warns about a kind outside the documented list
  (`HARDWARE_KINDS`), which adds `steel`, `felt`, `wire` and `led`.
- A setting passed to `render()` (or `-D`, `--sweep`) that the program never
  assigns warns, with the nearest name.
- `hardware(sides = ...)` takes 3 to 128 sides, counted as work toward the
  point limit, and the 3D view never builds more. `kerf render -o x.png`
  keeps a picture to 16 million pixels, 16384 a side, drawing a long thin
  sheet smaller. Redefining a layer that is already another layer's back
  (`layer("score-back", ...)` after `layer("score", side = "back")`) is an
  error rather than quietly moving its marks to the front.
- A bend reaching beyond its part warns, and a 3D view cuts a part's bends
  into at most 2000 bands, only where there is material. `$label_parts`
  warns and leaves the parts unnumbered when the program has a front layer
  of its own named `engrave-back`.
- The playground's downloads include the back-face jobs: a sheet with back
  marks lists back SVG and DXF files, and one such sheet downloads as a ZIP
  of its front and back.
- `kerf verify`: a stability claim over several loads needs its retention
  links to join them into one assembly; loads held to separate roots are
  unverified rather than standing together.

New libraries:

- `kerf/gears`: spur gears, racks, lantern gears and peg wheels,
  eccentrics, snail cams and tappets.
- `kerf/lock`: a lock with a key, three layers deep.
- `kerf/rings`: round things of stacked rings on a crossed core.
- `kerf/joints`: `halved_pair()`, two profiles halved into each other (a
  cross on its foot, a font, a dome), checking the strips beside the slots.
- `kerf/sizes`: paper, card and photo sizes by name.
- `kerf/symbols`: 867 pictograms by name, from open icon sets (see
  THIRD-PARTY-NOTICES.md).
- `kerf/geo`: the world's land from Natural Earth, `world_map()` and
  `is_land()`.
- `kerf/hinge` adds `flex_strip()`, a strip that follows a profile with
  hinges on its curves and tabs on its straights, `strip_bends()` and
  `narrow_hinge()`; `flex_box()` now shows assembled.

## 0.6.0 (2026-11-02)

Language version 0.2, as in 0.5.0: programs run as before.

- Twenty-nine parametric examples, including a tea dispenser,
  jewellery box, drawer cabinet, workshop holders, miniature furniture,
  radial shade, sliding puzzle, game insert, cable chain, cantilever case,
  beam balance, tilting stand, screw press, wheel calendar and laced mat.
  Each has a 3D model in the gallery, and the mechanisms among them move.
- `kerf import` and `importSvg()` turn an SVG drawing into a program. They
  write circles, rectangles, polygons, tabs, slots, finger joints, hanger
  holes, keyholes and hanging loops as the modules that make them, and
  repeated holes as loops. Each part is checked against the drawing and
  written as drawn when it does not match. Colours and group names become
  layers, joint depth becomes `$thickness`, and outlines offset for a kerf
  are moved back with `$kerf` set. A path with bad data is read up to the
  error, as browsers draw it. `kerf import` does not replace a program
  already next to the drawing unless it is named with `-o`. See
  [Importing SVG drawings](docs/import.md).
- The playground imports SVG drawings: choose **Import SVG** or drop a file
  on the editor.
- Lines are clipped to a part reliably. Scoring or cutting a closed
  polyline inside a part could add lines that were not drawn, or stop with
  an out of memory error; lines along a part's edge are now always left
  out, where before some were kept (`topo-island` scores 34 mm less).
- Outlines with a spike drawn out and back, or points in a straight line
  with their neighbours, no longer make rendering run out of memory.

## 0.5.0 (2026-10-31)

Language version 0.2. Programs for 0.1 run as before, except where noted
below: `echo()` keeps the order of its arguments, built-in modules warn
about arguments they do not take, and `[(for ...)]` parses. The six new
standard libraries need 0.2, so a shared library that uses them can say so
with `"language": "0.2"` in its `kerf.json`.

- `@mylasertools/kerfscript/highlight`: syntax colouring as its own small
  module (4 KB), for editors and pages that show KerfScript code. The site,
  the playground and the desktop app use it. It also colours module and
  function names where they are defined, layer modules, `true`, `false`,
  `undef` and `PI`, the `* # %` modifiers, and customizer group headers
  and controls.
- The playground keeps a block comment coloured across all its lines.
- [Specification](docs/specification.md): the formal grammar and the exact
  rules for values, operators, scope, calls, libraries and errors.
- A conformance suite in `conformance/`: 92 small programs with their
  expected output, errors, parts and layers. Every example's output is also
  stored, so a change that alters a saved design fails a test.
- A library that uses or includes itself, directly or through others, is an
  error naming the loop, where it used to fail with "Recursion too deep".
- A comprehension in parentheses can be the first item of a list:
  `[(for (i = [0:2]) i)]`.
- `SIGNATURES` (also `@mylasertools/kerfscript/signatures`): every built-in
  module and function with its parameters, defaults and a line of
  documentation, for editors and help text. Tests keep it in step with the
  interpreter, the highlighter, the VS Code grammar and the reference.
- Built-in modules and `assert`, `text_width`, `text_metrics` and
  `finger_count` warn about named arguments they do not take, as user
  modules and functions already did: `rect(10, radius = 2)` warns that
  `radius` is unknown.
- [integrations/](integrations): four working laser-cutting generators, a
  batch script, a web service, a web page and a Python script, each run by
  the tests.
- Errors show where they are: `formatError()` and the command line print
  the source line with the problem underlined, the module and function calls
  it happened inside, and what a built-in takes when it was given an
  unusable argument. The playground and the desktop app show the same.
  `KerfError` has `reason`, `trace` and `call` for applications that show
  errors their own way.
- Unknown variables, functions, modules and named arguments suggest a close
  known name: `Unknown variable "widht". Did you mean "width"?`
- A function that calls itself without end reports the call and its line
  instead of a message with no position.
- Positional arguments past a module's or function's parameters, built-in or
  not, give a warning; they used to be dropped silently.
- `echo()` writes named and positional arguments in the order they are
  given; named ones used to come last.
- Errors in calls point at the name called, and a missing comma says what
  else could come next: `Expected "," or ")"`.
- `kerf fmt` and `format()`: the official formatter. It sets indentation,
  spacing, blank lines and line endings, keeps line breaks and every comment
  where it is, and checks that its output has the same tokens as the input.
  `kerf fmt --check` lists unformatted files for CI, and `kerf fmt -` reads
  standard input for editors. The examples and the standard library are
  formatted with it; their output is unchanged.
- A VS Code extension in `editors/vscode` with a TextMate grammar, snippets
  and file icons. A test checks that it colours every example the same way
  as the highlighter.
- `kerf lsp`, the KerfScript language server, for VS Code (the extension
  bundles it) and any editor with a Language Server Protocol client:
  problems while you type, hover, completion, parameter hints, go to
  definition, find references, rename, outline, links on library paths and
  formatting. Designs run in a worker thread and stop after 10 seconds. See
  [Editors](docs/editors.md).
- `@mylasertools/kerfscript/language`: the language server's answers as
  functions, for editors in a browser or your own tools.
- `KerfError` has `warnings`, the warnings before the error.
- Standard library: six new libraries, each with a picture, an example and
  tests, described in [Standard library](docs/library.md). `kerf/tabs`:
  tab and slot joints. `kerf/hinge`: living hinge panels, `bend_length()`
  and `flex_box()`, a box with round corners. `kerf/dividers`: egg-crate
  dividers. `kerf/hanging`: keyholes, holes and hanging loops.
  `kerf/enclosure`: boxes with a lid held by screws and nuts, with cutouts
  and vents. `kerf/calibration`: a kerf gauge, a slot gauge and finger
  joint test pairs.
- New examples built on them: a spice shelf, a flex box, a wall sign, a
  project enclosure and a calibration set. The drawer organizer, the kerf
  test and the hinge card now use the libraries; their output is unchanged,
  except that the drawer organizer's dividers are named `long divider` and
  `cross divider`.
- The editors colour the new library modules like `box()` and `divider()`.
- [Shared libraries](docs/shared-libraries.md): `kerf add`, `kerf remove`,
  `kerf install` and `kerf pack`. A project's `kerf.json` names the
  libraries it uses, from a GitHub tag, an https `.tar.gz` or a folder;
  `kerf install` copies them into `kerf_libraries/` and pins each in
  `kerf.lock` by its commit and a sha256 hash of its files. `--frozen`
  and `--check` keep CI to exactly what is pinned. Designs load them with
  `use <name/file>` in `kerf render`, the desktop app and the language
  server, which also completes their paths. `kerf pack` checks a library's
  files and `use` paths before it is published.
- `@mylasertools/kerfscript/libraries`: the same for Node.js, including
  `resolver(file)`, a `resolve` option that finds libraries as the command
  line does.

## 0.4.0 (2026-10-30)

- Assembly: `part()` takes `at` and `rotate` to place a part in 3D, rotated
  first and then moved, like OpenSCAD. `render()` returns the placed parts as
  `assembly` (outline, thickness and a 4 × 4 matrix per copy) so apps can show
  the design put together, and warns when two placed parts collide, which is
  how a wrong finger edge shows up. Overlaps under about 1 mm³ are ignored.
  Parts without a placement lie flat beside the assembly, marked
  `placed: false`, so a divider added to a `box()` still shows.
  `box()` from `kerf/box` places its own panels.
- Copies of a part that share one placement are drawn in the same place and
  get one warning that says so, instead of a collision warning for every pair.
- The collision check stops after `maxCollisionPairs` pairs of touching parts
  (20,000 by default) with a warning, so a program that places thousands of
  parts cannot hold up the render. It also skips parts far apart on x before
  comparing them, so large assemblies check faster.
- `kerfscript.wasm` returns `assembly` in its render response.

## 0.3.0 (2026-10-30)

- `kerfscript.wasm`: a WASI module that runs KerfScript from Python, Rust,
  Go, C# and other languages. It takes a JSON request on standard input and
  writes SVG, DXF, parts and warnings as JSON. `"command": "licenses"`
  returns the licence texts of the module and of the JavaScript engine built
  into it. Build it with `npm run wasm`; see
  [docs/webassembly.md](docs/webassembly.md).
- A desktop app for Windows, macOS and Linux: the playground with `.kerf`
  files on disk (Open, Save, Save as, double-click to open; Save as adds
  `.kerf` to a name without it and asks before replacing a file of that
  name), exports through a save dialog, `use`/`include` libraries read from
  the design's folder and the folders below it (`.kerf` files only), and an
  About window with the source link and the licences of everything in the
  app. Saving writes the whole file before it replaces the old one, and the
  app asks about unsaved changes before it closes, also on ⌘Q.
  Installers: Windows setup and MSI, a universal macOS dmg, and an AppImage,
  `.deb` and `.rpm` for Linux x64 and arm64; Flathub, winget, Chocolatey and
  AUR manifests. See [docs/desktop.md](docs/desktop.md).
- Open in LightBurn in the desktop app: sends the cut file (or one sheet) to
  LightBurn 2.2 or later through its REST API. KerfScript asks LightBurn only
  for permission to send files, and talks to it directly, past any proxy
  set on the computer.
- Chocolatey and MacPorts manifests for the command line.
- The playground does not load a shared link, draft or file longer than
  1,000,000 characters, and stops unpacking a compressed link at that size.
  Any code the editor runs fits in a link, whatever its script, and a link
  that cannot be opened says why in the console. Code over the limit is not
  coloured or read for settings, and Copy link refuses it. A link to an
  empty design opens it, instead of the draft.
- Settings for a list, such as `size = [10, 20]`, keep numbers changed in the
  code since the settings were drawn, instead of putting the old ones back.
  An empty or half-typed number box leaves the code as it is.
- The playground renders the newest code after fast edits to a slow design,
  instead of stopping with "Stopped after 15 seconds", and keeps working
  when the number of sheets drops to one in the laser file view. Edits after
  opening a shared link or moving a slider on an example are kept on reload.
- The website's licence page, and `assets/THIRD-PARTY-NOTICES.md` next to
  `kerfscript.js`, have the notices of the libraries bundled in its
  JavaScript.
- Standalone `kerf` binaries for Windows, macOS and Linux that need no
  Node.js, with the licences of the Deno runtime built into them,
  `kerfscript-cli` `.deb` and `.rpm` packages (which install next to the
  desktop app), a Docker image, a snap, and Homebrew,
  Scoop, winget and AUR manifests, all built by the release workflow with
  SHA-256, SHA-512 and GPG signatures. Nightly builds go to a rolling
  `nightly` prerelease.
- A `kerf(1)` man page and a `text/x-kerfscript` MIME type for `*.kerf` files
  in the Linux packages.
- The command line and `kerfscript.wasm` have a font built in, Atkinson
  Hyperlegible as `Atkinson` (the playground's font), so `text()` works
  without `--font`. The JavaScript library still takes fonts from the host.
- Memory limits, so a program cannot make a browser tab run out of memory:
  part copies, circle segments and polygon corners, list and string sizes,
  all list items together, `text()` length, shape points, exported points
  and sheets. Each stops the program with an error that says what to change.
  Defaults are in `DEFAULT_LIMITS` and the `limits` render option changes
  them. Every example stays well under them. Ranges in loops and built-in
  functions stop at `maxListLength` items, not at a fixed million.
- A list or string that grows past what JavaScript can hold now gives a
  KerfScript error instead of a `RangeError`.
- Lists are checked while they are built, so `each` in a long loop, list
  arithmetic and matrix products stop at the limit instead of first filling
  memory. Strings joined with `+`, strings from functions and `echo()` text
  count toward `maxListItems` too, and a repeated unknown argument warning
  is shown once.
- `echo()`, `str()`, `join()` and `==` on lists that hold the same list many
  times stop at the limits instead of running out of memory: text stops at
  `maxListLength` characters while it is written, and comparing lists does
  not compare the same pair of lists twice. Error messages, part names and
  other settings show only the start of a long list.
- Comparing lists, dot products and built-in functions that go through a list
  or string, such as `search()`, `contains()`, `max()` and `sum()`, take a
  step for each item, so a loop over a long list stops at `maxSteps` instead
  of running for minutes.
- `hull()` around named parts makes the hull of each part, the same as
  `hull()` inside the part. It left the parts unchanged before.
- DXF layers whose names come out the same in DXF, such as `a b` and `a_b`,
  stay separate layers: the later ones get `_2`, `_3` and so on. The
  built-in layers keep `CUT`, `SCORE`, `ENGRAVE` and `GUIDE`.
- Built-in functions take named arguments, such as `sin(x = 30)` and
  `pow(x = 2, y = 10)`; an unknown name gives a warning, and so does an
  argument given both by position and by name. They were ignored before.
- Errors and warnings in a library name it, as in
  `(line 3, column 5 in <lib/tabs>)`. The playground marks the line only for
  errors in the program itself.
- `toString()`, `constructor()` and other names every JavaScript object has
  are unknown functions and libraries, instead of a crash or a wrong value.
- `text_width()` and `text_metrics()` take a step per character, have the
  same length limit as `text()`, and are much faster for long text.
- A list times a matrix of the wrong size, and `params` values that are not
  numbers, strings, booleans or lists, are errors instead of a crash.
- A list times a list whose items multiply to lists is an error instead of
  text.
- The commercial licence for closed-source apps and services is free: email
  hi@mylasertools.com.

## 0.2.0 (2026-10-28)

First public release.

- `render()` returns `paths` (path data per layer), `width` and `height`, and
  every sheet has `paths`, so host apps can draw layers without parsing SVG.
  Each layer path has `d` (everything), `regions` (closed outlines, filled
  even-odd on fill layers) and `lines` (open lines, always stroked).
- `margin` render option and `--margin` flag: space between the parts and
  the sheet edge, separate from `gap` between parts (defaults to `gap`).
- Errors from a missing font carry `missingFonts`, so a host can load the
  fonts and render again.
- `parameters()` gives list settings `"type": "number"` with a list
  `initial`, the same as OpenSCAD's parameter JSON (was `"vector"`).
- Every setting has `span`, the source offsets of its value, so an editor
  can change the value without touching anything else.
- A setting's caption comes only from a comment on its own line above it,
  not from the end-of-line comment of the setting before.
- `text_width()` and `text_metrics()` errors report their line and column.
- A warning when kerf compensation closes a hole narrower than the kerf.
- `kerf check` lists every sheet with its material, thickness and pieces;
  `kerf render` warns when several sheets are stacked in one SVG, and
  `kerf --version` shows the language version too.
- Guides in `docs/`, calibration square and kerf test examples, and
  `npm run compat`, which checks SVG and DXF output in Inkscape.

## 0.1.0 (not published)

First version of the KerfScript language (language version 0.1).

- Language: numbers, strings, lists, ranges, functions and closures, list
  comprehensions, modules with children, dynamic `$` variables, `use` and
  `include`, customizer comments.
- Shapes: rect, circle, ellipse, regular_polygon, star, polygon, SVG path,
  text, line, polyline, arc.
- Booleans, hull, offset, stroke, outline and transforms.
- Laser layers (cut, score, engrave, guide, custom), parts, materials, kerf
  compensation, inner cuts first, sheet packing.
- Joinery: finger_rect, finger_holes, tslot, living_hinge; `kerf/box`.
- SVG and DXF output, `kerf` command line tool.
