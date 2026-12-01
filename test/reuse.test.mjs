import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forgetReusedShapes, render } from '../dist/index.js';

const font = readFileSync(new URL('../fonts/AtkinsonHyperlegible-Regular.ttf', import.meta.url));

const SOURCE = `
name = "Leo";
$kerf = 0.15;
part("Tag") difference() {
  offset(r = 2) union() { circle(r = 30, $fn = 120); translate([25, 0]) rect([30, 20], center = true); }
  translate([40, 0]) circle(r = 3);
  engrave() text(name, size = 9, halign = "center", valign = "center");
}
`;

const draw = (name, extra = {}) =>
  render(SOURCE, { params: { name, ...extra }, fonts: { A: font }, defaultFont: 'A', margin: 0 });

test('a render after other names matches a render from scratch', () => {
  forgetReusedShapes();
  const fresh = draw('Amelia');
  for (const name of ['Leo', 'Noah', 'Amelia', 'Sophia']) draw(name);
  const again = draw('Amelia');
  assert.deepEqual(again.paths, fresh.paths);
  assert.equal(again.svg, fresh.svg);
  forgetReusedShapes();
  assert.equal(draw('Amelia').svg, fresh.svg);
});

test('a changed setting is drawn, not reused', () => {
  forgetReusedShapes();
  const thin = draw('Leo', { $kerf: 0 });
  const wide = draw('Leo', { $kerf: 0.3 });
  assert.notDeepEqual(wide.paths, thin.paths);
  assert.deepEqual(draw('Leo', { $kerf: 0 }).paths, thin.paths);
});

test('reused results cannot be changed through a render', () => {
  forgetReusedShapes();
  const expected = JSON.stringify(draw('Leo').flat);
  const first = draw('Leo');
  for (const part of first.flat)
    for (const ring of part.outline) {
      for (const point of ring) point[0] = 999;
      ring.length = 1;
    }
  assert.equal(JSON.stringify(draw('Leo').flat), expected);
});

test('point limits still apply when every outline is reused', () => {
  const source = 'union() for (i = [0:9]) translate([i * 3, 0]) circle(r = 1, $fn = 4000);';
  const limits = { maxPoints: 20_000 };
  assert.throws(() => render(source, { limits }), /points/);
  assert.throws(() => render(source, { limits }), /points/);
});
