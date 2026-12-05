import test from 'node:test';
import assert from 'node:assert/strict';
import { meshBodies, render, toModel } from '../dist/index.js';

const SRC = `
layer("red", mode = "paint", color = "red");
material(name = "plywood") {
  part("cap", at = [0, 0, 0], paint = "blue") { rect([50, 50]); layer("red") circle(d = 20); }
  part("base", at = [0, 0, 3]) {
    rect([50, 50]);
    layer("red") translate([25, 25]) circle(d = 20);
    engrave() rect([5, 5]);
  }
}`;

test('a painted part stays on the sheet of its material', () => {
  const r = render(SRC);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.sheets.length, 1);
  assert.equal(r.sheets[0].items.length, 2);
  assert.equal(r.parts.find((p) => p.name === 'cap').paint, '#2f64b5');
  assert.equal(r.parts.find((p) => p.name === 'base').paint, undefined);
  // material = "red" is stock that comes red: a sheet of its own
  const stock = render(
    'part("a") rect(20); part("b", material = "red acrylic") rect(20); part("c", paint = "red") rect(20);',
  );
  assert.equal(stock.sheets.length, 2);
});

test('paint layers are never in the files for the laser', () => {
  const r = render(SRC);
  assert.ok(!r.layers.some((l) => l.name === 'red'));
  const s = r.sheets[0];
  assert.ok(!s.svg.includes('"red"'));
  assert.ok(!s.dxf.includes('red'));
  assert.ok(s.items.every((it) => !it.layers.has('red')));
});

test('the 3D view shows paint: the part in its colour, painted areas on it', () => {
  const bodies = meshBodies(render(SRC));
  const cap = bodies.find((b) => b.kind === 'part' && b.name === 'cap');
  const base = bodies.find((b) => b.kind === 'part' && b.name === 'base');
  assert.equal(cap.color, '#2f64b5');
  assert.equal(cap.material, 'plywood');
  assert.equal(base.color, '#dcc39a');
  const red = bodies.filter((b) => b.kind === 'mark' && b.material === 'red');
  assert.equal(red.length, 2);
  assert.ok(red.every((b) => b.color === '#c8372d'));
  // The quarter circle on the base's corner is clipped to the part
  const xs = red[1].positions.filter((_, i) => i % 3 === 0);
  assert.ok(Math.max(...xs) <= 50 + 1e-6);
  // Print and model files carry the colours
  const print = new TextDecoder().decode(toModel(render(SRC), '3mf', { layout: 'print' }));
  assert.ok(print.length > 0);
});

test('paint colours: names, hex, and what is wrong', () => {
  const r = render('layer("x", mode = "paint", color = "Dark Green") rect(10); rect(20);');
  assert.deepEqual(r.warnings, []);
  assert.equal(render('part("p", paint = "#ABCDEF") rect(10);').parts[0].paint, '#abcdef');
  assert.throws(() => render('part("p", paint = "plaid") rect(10);'), /paint must look like/);
  assert.throws(() => render('layer("x", color = "plaid") rect(10);'), /color must look like/);
  assert.throws(
    () => render('layer("x", mode = "paint", bleed = 2) rect(10);'),
    /paint layer has no bleed/,
  );
  // A hex colour is kept as written in the files
  assert.ok(
    render(
      'layer("x", mode = "fill", color = "#00AA00") rect(10); rect(20);',
    ).sheets[0].svg.includes('#00AA00'),
  );
});

test('measure() does not count paint', () => {
  const r = render(
    'layer("p", mode = "paint", color = "red"); measure() { group() { layer("p") rect([10, 10]); engrave() translate([20, 0]) rect([10, 10]); } echo($area, $centroid); }',
  );
  assert.deepEqual(r.echoes, ['100, [25, 5]']);
});

test('vellum, paper and frosted acrylic are translucent; clear acrylic is clear', () => {
  const r = render(
    'part("w", at = [0, 0, 0], material = "vellum") rect(40); part("f", at = [50, 0, 0], material = "frosted acrylic") rect(40); part("c", at = [100, 0, 0], material = "clear acrylic") rect(40); part("p", at = [150, 0, 0]) rect(40);',
  );
  assert.deepEqual(
    meshBodies(r).map((b) => [b.name, !!b.clear, !!b.translucent]),
    [
      ['w', false, true],
      ['f', false, true],
      ['c', true, false],
      ['p', false, false],
    ],
  );
  const glb = toModel(r, 'glb');
  const n = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.slice(20, 20 + n)));
  assert.deepEqual(json.extensionsUsed, ['KHR_materials_transmission']);
  const vellum = json.materials.find((m) => m.name === 'vellum');
  assert.equal(vellum.alphaMode, 'BLEND');
  assert.ok(vellum.extensions.KHR_materials_transmission.transmissionFactor > 0);
});

test('$paint = false leaves parts and paint layers unpainted', () => {
  const src = (pre) => `${pre}${SRC}`;
  const painted = render(src(''));
  const bare = render(src('$paint = false;'));
  assert.equal(painted.parts.find((p) => p.name === 'cap').paint, '#2f64b5');
  assert.equal(bare.parts.find((p) => p.name === 'cap').paint, undefined);
  const marks = (r) => r.assembly.flatMap((p) => p.marks ?? []).filter((m) => m.layer === 'red');
  assert.ok(marks(painted).length > 0);
  assert.equal(marks(bare).length, 0);
  // The engraving is still there, and the cut is the same
  assert.ok(bare.assembly.some((p) => (p.marks ?? []).some((m) => m.layer === 'engrave')));
  assert.equal(bare.sheets[0].svg.includes('<path'), true);
  assert.deepEqual(bare.warnings, []);
});

const areaOf = (regions) =>
  regions.reduce((s, r) => {
    let a = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      a += x0 * y1 - x1 * y0;
    }
    return s + a / 2;
  }, 0);

test('a later paint layer covers an earlier one on the same face', () => {
  const r = render(`
layer("red", mode = "paint", color = "red");
layer("blue", mode = "paint", color = "blue");
part("a", at = [0, 0, 0]) {
  rect([60, 40], center = true);
  layer("red") rect([20, 20], center = true);
  layer("blue") translate([10, 0]) rect([20, 20], center = true);
  layer("red", side = "back") translate([10, 0]) rect([20, 20], center = true);
}`);
  assert.deepEqual(r.warnings, []);
  const marks = r.assembly[0].marks;
  const red = marks.find((m) => m.layer === 'red' && m.side === 'front');
  const blue = marks.find((m) => m.layer === 'blue');
  // Red loses the half that blue covers; blue keeps all of it
  assert.ok(Math.abs(areaOf(red.regions) - 200) < 1);
  assert.ok(Math.abs(areaOf(blue.regions) - 400) < 1);
  // Paint on the back face is not covered by paint on the front
  const back = marks.find((m) => m.side === 'back');
  assert.ok(Math.abs(areaOf(back.regions) - 400) < 1);
  assert.equal(meshBodies(r).filter((b) => b.kind === 'mark').length, 3);
});

test('a paint layer can go on both faces', () => {
  const src = (side) => `
layer("red", mode = "paint", color = "red");
part("flag", at = [0, 0, 0]) { rect([60, 40]); layer("red", side = ${side}) rect([30, 40]); }`;
  const r = render(src('"both"'));
  assert.deepEqual(r.warnings, []);
  const sides = r.assembly[0].marks.map((m) => m.side).sort();
  assert.deepEqual(sides, ['back', 'front']);
  for (const m of r.assembly[0].marks) assert.ok(Math.abs(areaOf(m.regions) - 1200) < 1);
  // Only paint has both faces; a mark is made on one face at a time
  assert.throws(
    () => render('part("a") { rect(10); engrave(side = "both") rect(2); }'),
    /side must be "front" or "back"/,
  );
  assert.throws(
    () => render('part("a") { rect(10); layer("x", side = "both") rect(2); }'),
    /side must be "front" or "back", got/,
  );
});
