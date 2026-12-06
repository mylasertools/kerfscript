import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../dist/index.js';

const cutOf = (r) => r.sheets[0].items[0].layers.get('cut');
const holes = (r) => cutOf(r).regions.length - 1;

test('pattern_fill() cuts whole openings inside the border, in one piece, for every pattern', () => {
  for (const name of ['hex', 'circles', 'squares', 'diamonds', 'brick', 'slots', 'voronoi']) {
    const r = render(
      `use <kerf/patterns>\n$thickness = 3;\npart("p") pattern_fill("${name}", cell = 12, web = 2.5) rect([100, 80], r = 10);`,
      { kerf: 0 },
    );
    assert.deepEqual(r.warnings, [], name);
    assert.equal(r.parts[0].pieces, 1, name);
    assert.ok(holes(r) >= 20, `${name}: ${holes(r)} openings`);
    // Nothing is cut within the border of the outline
    const cut = cutOf(r).regions;
    const box = (p) => [
      Math.min(...p.map((q) => q[0])),
      Math.min(...p.map((q) => q[1])),
      Math.max(...p.map((q) => q[0])),
      Math.max(...p.map((q) => q[1])),
    ];
    const boxes = cut
      .map(box)
      .sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
    const [outer, ...inner] = boxes;
    for (const b of inner)
      assert.ok(
        b[0] >= outer[0] + 3 - 1e-6 &&
          b[1] >= outer[1] + 3 - 1e-6 &&
          b[2] <= outer[2] - 3 + 1e-6 &&
          b[3] <= outer[3] - 3 + 1e-6,
        `${name}: an opening within the border`,
      );
  }
  assert.throws(
    () => render('use <kerf/patterns>\npattern_fill("stripes") rect(50);'),
    /Unknown pattern "stripes"/,
  );
});

test('a voronoi fill is the same for one seed and differs for another', () => {
  const cut = (seed) =>
    JSON.stringify(
      render(
        `use <kerf/patterns>\npart("p") pattern_fill("voronoi", seed = ${seed}) rect([80, 60]);`,
      ).sheets[0].svg,
    );
  assert.equal(cut(3), cut(3));
  assert.notEqual(cut(3), cut(4));
});

test('voronoi() gives each point the part of the box nearest it', () => {
  const r = render('echo(voronoi([[25, 50], [75, 50]], [0, 0, 100, 100]));');
  assert.equal(
    r.echoes[0],
    '[[[0, 0], [50, 0], [50, 100], [0, 100]], [[50, 0], [100, 0], [100, 100], [50, 100]]]',
  );
  const area = (p) =>
    Math.abs(
      p.reduce(
        (s, q, i) => s + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1],
        0,
      ),
    ) / 2;
  const many = render(
    'x = rands(0, 100, 40, 7); y = rands(0, 60, 40, 8); echo(voronoi([for (i = [0:39]) [x[i], y[i]]], [0, 0, 100, 60]));',
  );
  const cells = JSON.parse(many.echoes[0]);
  assert.equal(cells.length, 40);
  assert.ok(
    Math.abs(cells.reduce((s, c) => s + area(c), 0) - 6000) < 1e-6,
    'the cells fill the box',
  );
});

test('pattern(whole = true) leaves out the copies the edge would clip', () => {
  const count = (whole) =>
    cutOf(
      render(`pattern(10, whole = ${whole}) { circle(d = 6); rect([35, 35]); }`, {
        layout: 'none',
      }),
    ).regions.length;
  assert.equal(count(true), 9);
  assert.ok(count(false) > 9);
});

test('voronoi() cells tile the box with no corner twice, quickly for many points', () => {
  const r = render(
    'echo(voronoi([for (x = [0:4], y = [0:4]) [x * 10 + 5, y * 10 + 5]], [0, 0, 50, 50]));',
  );
  const cells = JSON.parse(r.echoes[0]);
  // A square grid: four corners to a cell, none repeated
  assert.ok(cells.every((c) => c.length === 4));
  const area = (c) =>
    c.reduce((s, [x, y], i) => s + x * c[(i + 1) % c.length][1] - c[(i + 1) % c.length][0] * y, 0) /
    2;
  const many = JSON.parse(
    render(
      'echo(voronoi([for (i = [0:2999]) [rands(0, 1000, 1, i)[0], rands(0, 600, 1, i + 9999)[0]]], [0, 0, 1000, 600]));',
    ).echoes[0],
  );
  assert.equal(many.length, 3000);
  assert.ok(Math.abs(many.reduce((s, c) => s + area(c), 0) - 600000) < 1e-3);
});

test('voronoi() handles clusters, lines, circles, outliers and repeated points', () => {
  const area = (c) =>
    c.reduce((s, [x, y], i) => s + x * c[(i + 1) % c.length][1] - c[(i + 1) % c.length][0] * y, 0) /
    2;
  const sets = {
    cluster: '[for (i = [0:999]) [50 + rands(0, 1, 1, i)[0], 50 + rands(0, 1, 1, i + 5000)[0]]]',
    circle: '[for (i = [0:999]) [50 + 40 * cos(i * 0.36), 50 + 40 * sin(i * 0.36)]]',
    line: '[for (i = [0:999]) [i / 10, 30]]',
    outlier:
      'concat([for (i = [0:998]) [rands(0, 100, 1, i)[0], rands(0, 100, 1, i + 5000)[0]]], [[1e7, 1e7]])',
  };
  for (const [name, pts] of Object.entries(sets)) {
    const cells = JSON.parse(render(`echo(voronoi(${pts}, [0, 0, 100, 100]));`).echoes[0]);
    assert.equal(cells.length, 1000, name);
    const inside = cells.filter((c) => c.length);
    assert.ok(Math.abs(inside.reduce((s, c) => s + area(c), 0) - 10000) < 1e-6, name);
    // No corner within a hair of the next, as where many bisectors meet
    for (const c of inside)
      for (let i = 0; i < c.length; i++) {
        const [a, b] = [c[i], c[(i + 1) % c.length]];
        assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9, name);
      }
  }
  // A repeated point shares its twin's cell
  const twins = JSON.parse(
    render('echo(voronoi([[25, 50], [25, 50], [75, 50]], [0, 0, 100, 100]));').echoes[0],
  );
  assert.deepEqual(twins[0], twins[1]);
});

test('voronoi() with most points padded out past the box stays under the step limit', () => {
  const r = render(
    'v = voronoi([for (i = [0:4999]) [-100 + 300 * rands(0, 1, 1, i)[0], -100 + 300 * rands(0, 1, 1, i + 9000)[0]]], [0, 0, 100, 100]); echo(len(v));',
  );
  assert.deepEqual(r.echoes, ['5000']);
});
