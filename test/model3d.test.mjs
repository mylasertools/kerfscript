// 3D files of a model: triangulation, solid bodies, and the GLB, 3MF and
// STL writers.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  meshBodies,
  overhangs,
  render,
  to3mf,
  toGlb,
  toModel,
  toStl,
  triangulate,
} from '../dist/index.js';

const font = {
  fonts: { A: readFileSync('fonts/AtkinsonHyperlegible-Regular.ttf') },
  defaultFont: 'A',
};

const triArea = (pts, tris) =>
  tris.reduce(
    (a, [i, j, k]) =>
      a +
      ((pts[j][0] - pts[i][0]) * (pts[k][1] - pts[i][1]) -
        (pts[j][1] - pts[i][1]) * (pts[k][0] - pts[i][0])) /
        2,
    0,
  );
const square = (x, y, s) => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];

// Every edge of a closed surface is shared by two triangles that run along
// it in opposite directions
function openEdges(b) {
  const ids = new Map();
  const id = (i) => {
    const k = b.positions
      .slice(i * 3, i * 3 + 3)
      .map((v) => v.toFixed(5))
      .join();
    if (!ids.has(k)) ids.set(k, ids.size);
    return ids.get(k);
  };
  const edges = new Map();
  for (let i = 0; i < b.indices.length; i += 3) {
    const t = [b.indices[i], b.indices[i + 1], b.indices[i + 2]].map(id);
    for (let k = 0; k < 3; k++) {
      const e = `${t[k]}>${t[(k + 1) % 3]}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const [e, n] of edges) {
    const [a, c] = e.split('>');
    if (n !== 1 || edges.get(`${c}>${a}`) !== 1) open++;
  }
  return open;
}

const box = (b) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < b.positions.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], b.positions[i]);
    hi[i % 3] = Math.max(hi[i % 3], b.positions[i]);
  }
  return [lo, hi].map((v) => v.map((x) => Math.round(x * 1000) / 1000));
};

test('triangulate covers an outline less its holes, either way round', () => {
  const outer = square(0, 0, 10);
  const hole = square(3, 3, 4).reverse();
  assert.equal(triArea([...outer, ...hole], triangulate(outer, [hole])), 84);
  const u = [
    [0, 0],
    [30, 0],
    [30, 20],
    [20, 20],
    [20, 8],
    [10, 8],
    [10, 20],
    [0, 20],
  ];
  assert.equal(
    triArea(
      u,
      triangulate([...u].reverse()).map(([i, j, k]) => [7 - i, 7 - j, 7 - k]),
    ),
    480,
  );
  const holes = [square(2, 2, 4), square(24, 2, 4)];
  assert.equal(triArea([...u, ...holes.flat()], triangulate(u, holes)), 448);
});

test('each part is a closed solid of its thickness, its marks closed too', () => {
  const r = render(
    'part("sign") { rect([120, 50], r = 6); engrave() translate([60, 25]) text("Hello 8&g", fit = [100, 20], halign = "center", valign = "cap"); score() translate([20, 10]) circle(5); }\npart("ring", at = [0, 80, 0]) difference() { circle(30); circle(20); }',
    font,
  );
  const bodies = meshBodies(r, { layout: 'flat' });
  assert.deepEqual(bodies.map((b) => [b.name, b.kind]).sort(), [
    ['ring', 'part'],
    ['sign engrave', 'mark'],
    ['sign score', 'mark'],
    ['sign', 'part'],
  ]);
  for (const b of bodies) assert.equal(openEdges(b), 0, b.name);
  const named = (n) => bodies.find((b) => b.name === n);
  const [lo, hi] = box(named('sign'));
  assert.deepEqual([hi[0] - lo[0], hi[1] - lo[1], lo[2], hi[2]], [120, 50, 0, 3]);
  // The engraving stands 0.1 mm off the top face, overlapping it a hair
  const mark = box(named('sign engrave'));
  assert.deepEqual([mark[0][2], mark[1][2]], [2.99, 3.1]);
});

test('parts go where the assembly puts them, or lie flat side by side', () => {
  const src =
    '$thickness = 4;\npart("base", at = [0, 0, 0]) rect([100, 60]);\npart("back", at = [0, 60, 4], rotate = [90, 0, 0]) rect([100, 40]);';
  const [base, back] = meshBodies(render(src)).filter((b) => b.kind === 'part');
  assert.deepEqual(box(base), [
    [0, 0, 0],
    [100, 60, 4],
  ]);
  assert.deepEqual(box(back), [
    [0, 56, 4],
    [100, 60, 44],
  ]);
  const flat = meshBodies(render(src), { layout: 'flat' }).map(box);
  for (const [lo, hi] of flat) assert.deepEqual([lo[2], hi[2]], [0, 4]);
  const [a, b] = flat;
  assert.ok(a[1][1] <= b[0][1] || b[1][1] <= a[0][1] || a[1][0] <= b[0][0] || b[1][0] <= a[0][0]);
});

test('a cut inside a part goes through it; back-face marks stay off the bed when flat', () => {
  const r = render(
    'part("p", at = [0, 0, 0]) { rect([40, 20]); translate([10, 5]) line([0, 0], [0, 10]); engrave(side = "back") translate([20, 10]) circle(4); }',
  );
  const solid = meshBodies(r, { layout: 'flat' });
  assert.deepEqual(
    solid.map((b) => b.name),
    ['p'],
  );
  assert.equal(openEdges(solid[0]), 0);
  // The slit's walls add triangles to a plain box's 12
  assert.ok(solid[0].indices.length / 3 > 12);
  const assembled = meshBodies(r);
  assert.deepEqual(
    assembled.map((b) => b.name),
    ['p', 'p engrave-back'],
  );
  assert.ok(box(assembled[1])[0][2] < 0);
});

test('hardware becomes rods and balls in the assembled model', () => {
  const r = render(
    'part("p", at = [0, 0, 0]) rect(20);\nhardware("dowel", [10, 10, 0], [10, 10, 30], 4);\nhardware("steel", [0, 0, 40], [0, 0, 40], 6, sides = 0);',
  );
  const hw = meshBodies(r).filter((b) => b.kind === 'hardware');
  assert.deepEqual(
    hw.map((b) => b.name),
    ['dowel', 'steel'],
  );
  assert.deepEqual(box(hw[0])[1][2], 30);
  assert.ok(Math.abs(box(hw[1])[1][2] - 43) < 0.01);
  assert.equal(meshBodies(r, { layout: 'flat' }).filter((b) => b.kind === 'hardware').length, 0);
});

test('STL, 3MF and GLB files hold the bodies', () => {
  const r = render(
    'part("lid", qty = 2, at = [[0, 0, 0], [50, 0, 0]]) { rect([40, 30]); engrave() translate([5, 5]) rect([10, 4]); }',
  );
  const bodies = meshBodies(r);
  const tris = bodies.reduce((s, b) => s + b.indices.length / 3, 0);
  const stl = toStl(bodies);
  const v = new DataView(stl.buffer);
  assert.equal(v.getUint32(80, true), tris);
  assert.equal(stl.length, 84 + 50 * tris);

  const zip = Buffer.from(to3mf(bodies)).toString('latin1');
  for (const name of ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model'])
    assert.ok(zip.includes(name));
  const model = zip.slice(zip.indexOf('<?xml', zip.indexOf('3D/3dmodel.model')));
  assert.match(model, /<model unit="millimeter"/);
  // The lid with its engraving is one object of two coloured parts
  assert.match(
    model,
    /<components><component objectid="\d+"\/><component objectid="\d+"\/><\/components>/,
  );
  assert.equal((model.match(/<item /g) ?? []).length, 2);
  assert.match(model, /<base name="engrave" displaycolor="#000000FF"\/>/);

  const glb = toGlb(bodies);
  const g = new DataView(glb.buffer, glb.byteOffset);
  assert.equal(g.getUint32(0, true), 0x46546c67);
  assert.equal(g.getUint32(8, true), glb.length);
  const jsonLength = g.getUint32(12, true);
  const json = JSON.parse(Buffer.from(glb.slice(20, 20 + jsonLength)).toString('utf8'));
  assert.deepEqual(
    json.nodes.map((n) => n.name),
    ['lid', 'lid engrave', 'lid (2)', 'lid engrave (2)'],
  );
  assert.deepEqual(json.nodes[2].extras, {
    kind: 'part',
    material: 'material',
    part: 'lid',
    copy: 2,
  });
  // Metres, y up: the lid is 40 x 30 mm on the ground, 3 mm tall
  const pos = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  assert.deepEqual(
    pos.max.map((x, i) => Math.round((x - pos.min[i]) * 1e4) / 10),
    [40, 3, 30],
  );
  assert.equal(toModel(r, 'stl').length, stl.length);
});

test('3MF files give each colour its own filament for Orca-based slicers', () => {
  const r = render(
    'hardware("steel", [5, 5, -5], [5, 5, 10], 2, label = "pin");\n' +
      'part("lid", qty = 2, at = [[0, 0, 0], [50, 0, 0]]) { rect([40, 30]); engrave() translate([5, 5]) rect([10, 4]); }',
  );
  const bodies = meshBodies(r);
  const zip = Buffer.from(to3mf(bodies)).toString('latin1');
  assert.match(zip, /<Default Extension="config" ContentType="text\/xml"\/>/);
  const model = zip.slice(zip.indexOf('<?xml', zip.indexOf('3D/3dmodel.model')));
  const config = zip.slice(
    zip.indexOf('<?xml', zip.indexOf('Metadata/model_settings.config')),
    zip.indexOf('</config>') + 9,
  );
  // Filaments follow the order of the base materials
  const objects = [...config.matchAll(/<object id="(\d+)">(.*?)<\/object>/g)];
  const items = [...model.matchAll(/<item objectid="(\d+)"\/>/g)].map((m) => m[1]);
  // One settings object per build item
  assert.deepEqual(
    objects.map((o) => o[1]),
    items,
  );
  const ext = (s) => Number(/key="extruder" value="(\d+)"/.exec(s)[1]);
  const seen = new Map();
  for (const [, oid, body] of objects) {
    const comps = /<object id="(\d+)"[^>]*><components>(.*?)<\/components>/.exec(
      model.slice(model.indexOf(`<object id="${oid}"`)),
    );
    const parts = [...body.matchAll(/<part id="(\d+)" subtype="normal_part">(.*?)<\/part>/g)];
    if (!comps) {
      // A single mesh, as the hardware: only its own extruder
      assert.equal(parts.length, 0);
      continue;
    }
    // The parts are the component objects, each on its colour's filament
    assert.deepEqual(
      parts.map((p) => p[1]),
      [...comps[2].matchAll(/objectid="(\d+)"/g)].map((m) => m[1]),
    );
    for (const [, pid, p] of parts) {
      const pindex = Number(new RegExp(`<object id="${pid}"[^>]*pindex="(\\d+)"`).exec(model)[1]);
      assert.equal(ext(p), pindex + 1);
      const name = /key="name" value="([^"]*)"/.exec(p)[1].replace(/ \(\d+\)$/, '');
      if (seen.has(name)) assert.equal(seen.get(name), ext(p), name);
      seen.set(name, ext(p));
    }
  }
  // The lid and its engraving on two filaments, both copies the same
  assert.deepEqual(
    [...seen.entries()],
    [
      ['lid', 1],
      ['lid engrave', 2],
    ],
  );
  assert.equal(objects.length, 3);
  assert.ok(new Set(objects.map((o) => ext(o[2]))).size >= 2);
});

test('kerf render writes a 3D file by its extension', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kerf-3d-'));
  const src = join(dir, 'm.kerf');
  execFileSync('node', [
    '-e',
    `require('fs').writeFileSync(${JSON.stringify(src)}, 'part("a", at = [0, 0, 0]) rect(10);')`,
  ]);
  for (const ext of ['glb', '3mf', 'stl']) {
    const out = join(dir, `m.${ext}`);
    execFileSync(
      'node',
      ['dist/cli.js', 'render', src, '-o', out, '--flat', '--mark-height', '0.6'],
      {
        stdio: 'pipe',
      },
    );
    assert.ok(readFileSync(out).length > 80, ext);
  }
});

test('a rod in the 3D file fits the bore cut for it, square or many-sided', () => {
  for (const [size, sides, up] of [
    ['[2, 4]', 24, '[0, 1, 1]'],
    ['6', 6, '[0, 0, 1]'],
    ['5', 5, '[1, 1, 0]'],
  ]) {
    const r = render(
      `hardware("steel", [20, 20, -5], [20, 20, 10], ${size}, sides = ${sides}, up = ${up}, label = "pin");\npart("p", at = [0, 0, 0], bores = ["pin"], fit = 0) rect(40);`,
    );
    const rod = meshBodies(r).find((b) => b.kind === 'hardware');
    assert.ok(!rod.positions.some(Number.isNaN));
    // The hole in the part, and the rod's corners where it starts
    const hole = r.assembly[0].outline.find((ring) => ring.every(([x, y]) => x > 5 && y > 5));
    const corners = [];
    for (let i = 0; i < rod.positions.length; i += 3)
      if (Math.abs(rod.positions[i + 2] + 5) < 1e-6)
        corners.push([rod.positions[i], rod.positions[i + 1]]);
    for (const [x, y] of corners)
      assert.ok(
        hole.some(([hx, hy]) => Math.hypot(hx - x, hy - y) < 0.01),
        `${size}: rod corner [${x}, ${y}] is not on the bore`,
      );
  }
});

test('the print layout makes each part and what is glued on it one object', () => {
  const r = render(`
part("Base", rotate = [90, 0, 0], material = "white") { rect([60, 40]); engrave() translate([5, 5]) rect([50, 30]); }
part("Hill", glue = "Base", face = "top", at = [10, 0, 0], material = "green") { rect([40, 20]); engrave() translate([2, 2]) rect([36, 16]); }
part("House", glue = "Hill", face = "top", at = [5, 5, 0], material = "#cc3333 card") rect([10, 10]);
part("Back", glue = "Base", face = "bottom", material = "black") { rect([60, 10]); engrave(side = "back") rect([60, 10]); }
part("Post", stack = 3, at = [100, 0, 0]) { rect([10, 10]); engrave() translate([2, 2]) rect([6, 6]); }
`);
  assert.deepEqual(
    r.assembly.map((a) => [a.name, a.glued]),
    [
      ['Base', undefined],
      ['Hill', 0],
      ['House', 1],
      ['Back', 0],
      ['Post', undefined],
      ['Post', 4],
      ['Post', 4],
    ],
  );
  const bodies = meshBodies(r, { layout: 'print', markHeight: 0.6, split: false });
  for (const b of bodies) assert.equal(openEdges(b), 0, b.name);
  const z = (name, kind = 'part') =>
    bodies.filter((b) => b.name === name && b.kind === kind).map((b) => box(b).map((v) => v[2]));
  // The upright standee lies on its lowest layer, each layer on the one under it
  assert.deepEqual(z('Back'), [[0, 3]]);
  assert.deepEqual(z('Base'), [[3, 6]]);
  assert.deepEqual(z('Hill'), [[6, 9]]);
  assert.deepEqual(z('House'), [[9, 12]]);
  assert.deepEqual(z('Post'), [
    [0, 3],
    [3, 6],
    [6, 9],
  ]);
  // One object per stack, each layer in its material's colour
  assert.deepEqual(
    [...new Set(bodies.map((b) => b.instance))].map((i) =>
      bodies.filter((b) => b.instance === i && b.kind === 'part').map((b) => b.name),
    ),
    [
      ['Base', 'Hill', 'House', 'Back'],
      ['Post', 'Post', 'Post'],
    ],
  );
  assert.deepEqual(
    ['Base', 'Hill', 'House', 'Back'].map((n) => bodies.find((b) => b.name === n).color),
    ['#f1f1ee', '#4f8a4b', '#cc3333', '#2b2b2b'],
  );
  // Marks show only where nothing covers them: none on the bed, none under
  // a layer, the post's only on top
  assert.equal(bodies.filter((b) => b.name === 'Back engrave').length, 0);
  assert.deepEqual(z('Post engrave', 'mark'), [[8.99, 9.6]]);
  const area = (b) => {
    let a = 0;
    const p = b.positions;
    for (let i = 0; i < b.indices.length; i += 3) {
      const [u, v, w] = [b.indices[i], b.indices[i + 1], b.indices[i + 2]];
      if (Math.abs(p[u * 3 + 2] - box(b)[1][2]) > 1e-6) continue;
      if (
        Math.abs(p[v * 3 + 2] - p[u * 3 + 2]) > 1e-6 ||
        Math.abs(p[w * 3 + 2] - p[u * 3 + 2]) > 1e-6
      )
        continue;
      a +=
        ((p[v * 3] - p[u * 3]) * (p[w * 3 + 1] - p[u * 3 + 1]) -
          (p[v * 3 + 1] - p[u * 3 + 1]) * (p[w * 3] - p[u * 3])) /
        2;
    }
    return Math.round(a);
  };
  // The base's 50 x 30 engraving less the hill's 40 x 20 footprint over it
  // (y 0..20 of the part, the engraving's y 5..20 under it)
  assert.equal(area(bodies.find((b) => b.name === 'Base engrave')), 50 * 30 - 40 * 15);
  // the hill's 36 x 16 less the house's 10 x 10
  assert.equal(area(bodies.find((b) => b.name === 'Hill engrave')), 36 * 16 - 100);

  const items = (options) => {
    const zip = Buffer.from(toModel(r, '3mf', options)).toString('latin1');
    const model = zip.slice(zip.indexOf('<?xml', zip.indexOf('3D/3dmodel.model')));
    return (model.match(/<item /g) ?? []).length;
  };
  assert.equal(items({ layout: 'print', split: false }), 2);
  // To print without supports the standee is two objects: the base with
  // the strip under it, and the hill with its house
  assert.equal(items({ layout: 'print' }), 3);
  assert.deepEqual(overhangs(meshBodies(r, { layout: 'print' })), []);
});

test('the print layout makes a bent part bent, with what is glued on it, and a model with nothing placed flat', () => {
  const bent = render(`
part("strip", at = [0, 0, 0], bend = [20, 30, 90]) rect([60, 20]);
part("badge", glue = "strip", at = [2, 2, 0]) rect([10, 10]);
`);
  const bodies = meshBodies(bent, { layout: 'print' });
  // One object, standing on the strip's edge: 20 mm tall, and bent, so
  // shorter than the strip's 60 mm
  assert.equal(new Set(bodies.map((b) => b.instance)).size, 1);
  const strip = box(bodies.find((b) => b.name === 'strip'));
  assert.equal(strip[0][2], 0);
  assert.equal(Math.round(strip[1][2]), 20);
  assert.ok(strip[1][0] - strip[0][0] < 45 && strip[1][1] - strip[0][1] < 45);
  // The badge is on the strip's face still
  const badge = box(bodies.find((b) => b.name === 'badge'));
  assert.ok(badge[0][2] >= 2 - 1e-6 && badge[1][2] <= 12 + 1e-6);
  const loose = render('part("a") rect(10); part("b") rect(20);');
  assert.deepEqual(
    meshBodies(loose, { layout: 'print' }).map(box),
    meshBodies(loose, { layout: 'flat' }).map(box),
  );
});

test('the print layout leaves a living hinge uncut, and keeps every other cut', () => {
  const src = (hinge) => `use <kerf/hinge>
$thickness = 3;
part("strip", at = [0, 0, 0], bend = [[30, 45, 90]]) {
  difference() {
    ${hinge ? 'flex_rect([80, 30], [37.5], width = 15)' : 'rect([80, 30])'};
    translate([10, 15]) circle(d = 6);
  }
  translate([65, 5]) line([0, 0], [0, 12]);
}`;
  const cut = render(src(true));
  const plain = render(src(false));
  // The hinge's cuts are told from the line beside them
  const marks = cut.assembly[0].marks.filter((m) => m.side === 'front');
  assert.deepEqual(
    marks.map((m) => [m.layer, !!m.hinge, m.lines.length > 1]),
    [
      ['cut', false, false],
      ['cut', true, true],
    ],
  );
  const size = (bodies) => bodies.reduce((n, b) => n + b.indices.length, 0);
  // Printed, it is the part without a hinge, bent the same
  const printed = meshBodies(cut, { layout: 'print' });
  assert.deepEqual(printed[0].positions, meshBodies(plain, { layout: 'print' })[0].positions);
  // The line is still cut: without it the part is simpler
  const solid = render(src(false).replace(/translate\(\[65.*\n/, ''));
  assert.ok(size(printed) > size(meshBodies(solid, { layout: 'print' })));
  // Asked for, the hinge is cut; in the other layouts it always is
  assert.ok(size(meshBodies(cut, { layout: 'print', hinges: true })) > size(printed));
  assert.ok(
    size(meshBodies(cut, { layout: 'assembled' })) >
      size(meshBodies(plain, { layout: 'assembled' })),
  );
  assert.ok(
    size(meshBodies(cut, { layout: 'flat' })) > size(meshBodies(plain, { layout: 'flat' })),
  );
  // The laser's file is as it was: the hinge on the cut layer, and no other
  for (const sheet of cut.sheets)
    for (const item of sheet.items) assert.deepEqual([...item.layers.keys()], ['cut']);
  assert.ok(cut.sheets[0].items[0].layers.get('cut').lines.length > 10);
  assert.deepEqual(cut.warnings, []);
});

test('a hinge with nothing placed prints uncut, and a scored hinge is no hinge', () => {
  const loose = render('rect([60, 30]); translate([20, 0]) living_hinge([20, 30]);');
  const solid = render('rect([60, 30]);');
  assert.deepEqual(
    meshBodies(loose, { layout: 'print' })[0].positions,
    meshBodies(solid, { layout: 'print' })[0].positions,
  );
  const scored = render(
    'part("a", at = [0, 0, 0]) { rect([60, 30]); translate([20, 0]) score() living_hinge([20, 30]); }',
  );
  assert.ok(scored.assembly[0].marks.every((m) => !m.hinge && m.layer === 'score'));
  const kept = render(
    'part("a", at = [0, 0, 0]) { rect([60, 30]); translate([20, 0]) cut() living_hinge([20, 30]); }',
  );
  assert.ok(kept.assembly[0].marks.every((m) => m.hinge));
});

test('print = "name" makes the parts one print object: a box stands as one cup, its lid apart', () => {
  const r = render('use <kerf/box>\n$thickness = 3;\nbox([120, 80, 50], lid = true);');
  const bodies = meshBodies(r, { layout: 'print' });
  const objects = [...new Set(bodies.map((b) => b.instance))].map((i) =>
    bodies.filter((b) => b.instance === i),
  );
  assert.deepEqual(
    objects.map((o) => [o[0].object, o.map((b) => b.name)]),
    [
      ['box', ['bottom', 'front', 'back', 'left', 'right']],
      ['lid', ['lid']],
    ],
  );
  const span = (o) => {
    const bs = o.map(box);
    return [0, 1, 2].map((k) =>
      Math.round(Math.max(...bs.map((b) => b[1][k])) - Math.min(...bs.map((b) => b[0][k]))),
    );
  };
  // The cup stands as assembled, on the bed; the lid lies flat
  assert.deepEqual(span(objects[0]), [120, 80, 50]);
  assert.deepEqual(span(objects[1]), [120, 80, 3]);
  for (const o of objects) assert.equal(Math.min(...o.map((b) => box(b)[0][2])), 0);
  // One 3MF object named after the group, and one for the lid
  const zip = Buffer.from(toModel(r, '3mf', { layout: 'print' })).toString('latin1');
  const model = zip.slice(zip.indexOf('<?xml', zip.indexOf('3D/3dmodel.model')));
  assert.equal((model.match(/<item /g) ?? []).length, 2);
  assert.match(model, /<object id="\d+" type="model" name="box"><components>/);
});

test('a print group splits where its parts do not touch, and lies on its first part however it is placed', () => {
  const objectsOf = (src) => {
    const bodies = meshBodies(render(src), { layout: 'print' });
    return [...new Set(bodies.map((b) => b.instance))].map((i) =>
      bodies.filter((b) => b.instance === i),
    );
  };
  const apart = objectsOf(
    '$thickness = 3; part("a", print = "x", at = [0, 0, 0]) rect(10); part("b", print = "x", at = [0, 0, 20]) rect(10);',
  );
  assert.deepEqual(
    apart.map((o) => [o[0].object, o.map((b) => b.name)]),
    [
      ['x', ['a']],
      ['x', ['b']],
    ],
  );
  const two = objectsOf(
    'use <kerf/box>\n$thickness = 3;\nbox([60, 40, 30]);\nplace(at = [100, 0, 0]) box([60, 40, 30]);',
  );
  assert.equal(two.length, 2);
  const span = (o) => {
    const bs = o.map(box);
    return [0, 1, 2].map((k) =>
      Math.round(Math.max(...bs.map((b) => b[1][k])) - Math.min(...bs.map((b) => b[0][k]))),
    );
  };
  for (const turn of ['[30, 0, 0]', '[90, 0, 0]', '[180, 0, 0]']) {
    const [cup] = objectsOf(
      `use <kerf/box>\n$thickness = 3;\nplace(rotate = ${turn}) box([60, 40, 30]);`,
    );
    assert.deepEqual(span(cup), [60, 40, 30], turn);
    // The bottom on the bed, the walls up from it
    assert.deepEqual(
      box(cup.find((b) => b.name === 'bottom')).map((v) => Math.round(v[2])),
      [0, 3],
      turn,
    );
  }
});

test('a flat stack lies on its bigger end, and print_on picks the face an object lies on', () => {
  const z = (src) =>
    Object.fromEntries(
      meshBodies(render(src), { layout: 'print' })
        .filter((b) => b.kind === 'part')
        .map((b) => [b.name, box(b).map((v) => Math.round(v[2]))]),
    );
  // A lid glued over a smaller insert prints on the lid, not the insert
  assert.deepEqual(
    z(`$thickness = 3;
part("lid", at = [0, 0, 50]) rect([160, 120]);
part("insert", glue = "lid", face = "bottom", at = [5, 5, 0]) rect([150, 110]);`),
    { lid: [0, 3], insert: [3, 6] },
  );
  // A shelf unit lies on its back, its shelves standing up from it
  const shelf = z(`$thickness = 3;
part("back", print = "shelf", print_on = "front", at = [0, 0, 0], rotate = [90, 0, 0]) rect([100, 240]);
part("board", print = "shelf", at = [0, 0, 0]) rect([100, 60]);`);
  assert.deepEqual(shelf.back, [0, 3]);
  assert.deepEqual(shelf.board, [3, 63]);
  assert.throws(() => render('part("x", print_on = "top") rect(5);'), /print_on must be/);
  // Without print_on, the first part lies on the face away from the rest:
  // a back panel with shelves on its +y side lies under them
  const auto = z(`$thickness = 3;
part("back", print = "unit", at = [0, 0, 0], rotate = [90, 0, 0]) rect([100, 240]);
part("board", print = "unit", qty = 2, at = [[0, 0, 0], [0, 0, 120]]) rect([100, 60]);`);
  assert.deepEqual(auto.back, [0, 3]);
  assert.deepEqual(auto.board, [3, 63]);
  // and the reverse: shelves on the panel's -y side
  const other = z(`$thickness = 3;
part("back", print = "unit", at = [0, 63, 0], rotate = [90, 0, 0]) rect([100, 240]);
part("board", print = "unit", at = [0, 0, 0]) rect([100, 60]);`);
  assert.deepEqual(other.back, [0, 3]);
});

test('print_on = true lies on that part, away from the rest; $print leaves glued parts with their host', () => {
  const r = render(`$thickness = 3;
$print = "unit";
part("side", qty = 2, at = [[0, 0, 0], [97, 0, 0]], rotate = [90, 0, 90]) rect([40, 60]);
part("top", print_on = true, at = [0, 0, 60]) rect([100, 40]);
part("lid", print = "lid", at = [0, 0, 100]) rect([50, 50]);
part("knob", glue = "lid", at = [20, 20, 0]) circle(d = 10);`);
  const bodies = meshBodies(r, { layout: 'print' });
  const z = (name) =>
    bodies.filter((b) => b.name === name).map((b) => box(b).map((v) => Math.round(v[2])));
  // Upside down on its top, the sides standing up from it
  assert.deepEqual(z('top'), [[0, 3]]);
  assert.deepEqual(z('side'), [
    [3, 63],
    [3, 63],
  ]);
  // The knob prints with the lid it is glued on, not in "unit"
  assert.equal(bodies.find((b) => b.name === 'knob').object, 'lid');
  assert.equal(
    bodies.find((b) => b.name === 'knob').instance,
    bodies.find((b) => b.name === 'lid').instance,
  );
});

test('a glued part with a print name of its own prints apart, flat; $print groups every part', () => {
  const r = render(`
$thickness = 3;
part("base", print = "stand", at = [0, 0, 0]) rect([80, 40]);
part("back", print = "stand", at = [0, 37, 3], rotate = [90, 0, 0]) rect([80, 60]);
part("badge", print = "badge", glue = "back", at = [20, 20, 0]) circle(d = 30);
part("tag", print = "", glue = "back", at = [60, 40, 0]) circle(d = 10);
$print = "set";
part("a", at = [0, 0, 100]) rect([10, 10]);
part("b", at = [10, 0, 100]) rect([10, 10]);
`);
  const bodies = meshBodies(r, { layout: 'print' });
  const groups = [...new Set(bodies.map((b) => b.instance))].map((i) =>
    bodies.filter((b) => b.instance === i),
  );
  assert.deepEqual(
    groups.map((o) => [o[0].object, o.map((b) => b.name)]),
    [
      ['stand', ['base', 'back', 'tag']],
      ['badge', ['badge']],
      ['set', ['a', 'b']],
    ],
  );
  // The badge on its own lies flat, not upright as it is glued
  const [lo, hi] = box(groups[1][0]);
  assert.equal(Math.round(hi[2] - lo[2]), 3);
  assert.throws(() => render('part("x", print = 1) rect(5);'), /print must be a name/);
});

test('kerf render --print lays glued stacks out as one object each', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kerf-print-'));
  const src = join(dir, 'm.kerf');
  execFileSync('node', [
    '-e',
    `require('fs').writeFileSync(${JSON.stringify(src)}, 'part("a", rotate = [90, 0, 0]) rect(20); part("b", glue = "a", at = [5, 5, 0]) rect(5);')`,
  ]);
  const out = join(dir, 'm.3mf');
  execFileSync('node', ['dist/cli.js', 'render', src, '-o', out, '--print'], { stdio: 'pipe' });
  const zip = readFileSync(out).toString('latin1');
  const model = zip.slice(zip.indexOf('<?xml', zip.indexOf('3D/3dmodel.model')));
  assert.equal((model.match(/<item /g) ?? []).length, 1);
});

test('overhangs() finds what hangs over air in the print layout, and not what a ledge or slope holds', () => {
  const over = (src) => overhangs(meshBodies(render(src), { layout: 'print', split: false }));
  // An upright cup and a stack of rings each a little wider: nothing
  assert.deepEqual(over('use <kerf/box>\n$thickness = 3;\nbox([60, 40, 30], lid = true);'), []);
  assert.deepEqual(
    over(`$thickness = 3;
$print = "vase";
for (i = [0:5]) part(str("ring ", i), at = [0, 0, 3 * i]) circle(d = 40 + 2 * i);`),
    [],
  );
  // A table: its top bridges the legs, 3 mm up
  const table = over(`$thickness = 3;
$print = "table";
part("top", print_on = "back", at = [0, 0, 40]) rect([100, 60]);
part("leg", qty = 2, at = [[0, 0, 0], [97, 0, 0]], rotate = [90, 0, 90]) rect([60, 40]);`);
  assert.equal(table.length, 1);
  assert.equal(table[0].object, 'table');
  assert.deepEqual(table[0].parts, ['top']);
  assert.equal(table[0].height, 40);
  assert.ok(Math.abs(table[0].area - 94 * 60) < 200, String(table[0].area));
  // A program's own $print that is not a name is no print group
  assert.equal(
    render('$print = true; part("x", at = [0, 0, 0]) rect(5);').assembly[0].print,
    undefined,
  );
});

test('a part with its tabs through a part printed bent prints with it', () => {
  // The strip of a flex box is bent round its bottom, the bottom's tabs in
  // its slots: printed apart, the bottom could not be put in the loop
  const r = render(`use <kerf/hinge>
$thickness = 3;
flex_box([80, 60, 40], r = 15);`);
  const bodies = meshBodies(r, { layout: 'print' });
  const objects = [...new Set(bodies.map((b) => b.instance))].map((i) => ({
    object: bodies.find((b) => b.instance === i).object,
    parts: bodies.filter((b) => b.instance === i && b.kind === 'part').map((b) => b.name),
  }));
  assert.deepEqual(
    objects.map((o) => [o.object, o.parts.sort().join(' ')]),
    [
      ['box', 'bottom side'],
      ['lid', 'lid lid insert'],
    ],
  );
  // It hangs over air inside the strip, and says so
  assert.deepEqual(
    overhangs(bodies).map((o) => [o.object, o.parts]),
    [['box', ['bottom']]],
  );
});

test('a mark on a face next to the bed does not lift the object off it', () => {
  // The wall reaches a hundredth of a millimetre lower than the bottom, so
  // the bottom's back face is just off the bed: its engraving cannot print
  const r = render(`$thickness = 3;
$print = "cup";
part("bottom", print_on = "back", at = [0, 0, 0.01]) { rect([60, 40]); engrave(side = "back") translate([10, 10]) rect([20, 10]); }
part("wall", at = [0, 3, 0], rotate = [90, 0, 0]) rect([60, 30]);`);
  const bodies = meshBodies(r, { layout: 'print', markHeight: 0.6 });
  const low = (b) => Math.min(...b.positions.filter((_, k) => k % 3 === 2));
  assert.ok(Math.abs(Math.min(...bodies.filter((b) => b.kind === 'part').map(low))) < 1e-6);
  assert.ok(bodies.every((b) => low(b) > -1e-6));
  assert.deepEqual(overhangs(bodies), []);
});

test('a print group that would need support prints as a few objects that do not', () => {
  const objects = (bodies) =>
    [...new Set(bodies.map((b) => b.instance))].map((i) => ({
      object: bodies.find((b) => b.instance === i).object,
      parts: bodies.filter((b) => b.instance === i && b.kind === 'part').map((b) => b.name),
    }));
  // A cabinet: the front closes it, so whichever way it lies a panel is
  // over air. The carcass with its shelf is one object, the front another
  const cabinet = render(`$thickness = 3;
$print = "cabinet";
part("Floor", at = [0, 0, 0]) rect([60, 40]);
part("Top", at = [0, 0, 97]) rect([60, 40]);
part("Side", qty = 2, at = [[0, 0, 0], [57, 0, 0]], rotate = [90, 0, 90]) rect([40, 100]);
part("Back", at = [0, 40, 0], rotate = [90, 0, 0]) rect([60, 100]);
part("Shelf", at = [3, 0, 50]) rect([54, 37]);
part("Front", at = [0, 3, 0], rotate = [90, 0, 0]) difference() { rect([60, 100]); translate([10, 20]) rect([40, 60]); }`);
  const whole = meshBodies(cabinet, { layout: 'print', split: false });
  assert.equal(objects(whole).length, 1);
  assert.equal(overhangs(whole).length, 1);
  const shared = meshBodies(cabinet, { layout: 'print' });
  assert.deepEqual(overhangs(shared), []);
  assert.deepEqual(
    objects(shared).map((o) => [o.object, o.parts.sort().join(' ')]),
    [
      ['cabinet - Back', 'Back Floor Shelf Side Side Top'],
      ['cabinet - Front', 'Front'],
    ],
  );
  // The same solids either way, only laid out otherwise
  assert.equal(
    shared.reduce((n, b) => n + b.indices.length, 0),
    whole.reduce((n, b) => n + b.indices.length, 0),
  );
  // A table told to lie on its top's back: the top is over air, and
  // prints apart from its legs
  const table = render(`$thickness = 3;
$print = "table";
part("top", print_on = "back", at = [0, 0, 40]) rect([100, 60]);
part("leg", qty = 2, at = [[0, 0, 0], [97, 0, 0]], rotate = [90, 0, 90]) rect([60, 40]);`);
  const tabled = meshBodies(table, { layout: 'print' });
  assert.deepEqual(overhangs(tabled), []);
  assert.deepEqual(
    objects(tabled).map((o) => o.object),
    ['table - leg', 'table - leg (2)', 'table - top'],
  );
  // The lintel of a window is a short bridge: a cup with a window in two
  // walls has one over air however it lies, and stays one object
  const windowed = render(`$thickness = 3;
$print = "cup";
part("bottom", at = [0, 0, 0]) rect([60, 40]);
part("wall", at = [0, 3, 3], rotate = [90, 0, 0]) difference() { rect([60, 30]); translate([20, 8]) rect([20, 10]); }
part("end", at = [0, 0, 3], rotate = [90, 0, 90]) difference() { rect([40, 30]); translate([10, 8]) rect([20, 10]); }`);
  const cup = meshBodies(windowed, { layout: 'print' });
  assert.equal(objects(cup).length, 1);
  assert.equal(overhangs(cup).length, 1);
  assert.ok(overhangs(cup)[0].area < 100);
  // ...unless less than that is asked to be shared out
  assert.equal(objects(meshBodies(windowed, { layout: 'print', split: 20 })).length, 2);
});

test('parts that move as the model opens print apart from the body they move against', () => {
  const r = render(`$thickness = 3;
$print = "case";
part("bottom", at = [0, 0, 0]) rect([60, 40]);
part("wall", qty = 2, at = [[0, 3, 3], [0, 40, 3]], rotate = [90, 0, 0]) rect([60, 20]);
hinge([0, 40, 23], [60, 40, 23], -100) {
  part("lid", at = [0, 0, 23]) rect([60, 40]);
  part("lid plate", at = [5, 5, 26]) rect([50, 30]);
}`);
  const bodies = meshBodies(r, { layout: 'print' });
  assert.deepEqual(
    [...new Set(bodies.map((b) => b.instance))].map((i) =>
      bodies.filter((b) => b.instance === i).map((b) => b.name),
    ),
    [
      ['bottom', 'wall', 'wall'],
      ['lid', 'lid plate'],
    ],
  );
});

test('print = "each" prints every copy apart; $print anywhere in the file names every part and is no setting', async () => {
  const { parameters } = await import('../dist/index.js');
  const src = `$thickness = 3;
part("coaster", print = "each", qty = 3, at = [for (i = [0:2]) [0, 0, 3 * i]]) circle(d = 90);
part("ring", qty = 3, at = [for (i = [0:2]) [100, 0, 3 * i]]) difference() { circle(d = 40); circle(d = 30); }
/* [Size] */
size = 4;
$print = "set";`;
  const bodies = meshBodies(render(src), { layout: 'print' });
  assert.deepEqual(
    [...new Set(bodies.map((b) => b.instance))].map((i) =>
      bodies.filter((b) => b.instance === i).map((b) => `${b.name} ${b.copy}`),
    ),
    [['coaster 1'], ['coaster 2'], ['coaster 3'], ['ring 1', 'ring 2', 'ring 3']],
  );
  assert.equal(bodies.find((b) => b.name === 'ring').object, 'set');
  // An object in no group is named after its part, and copy
  assert.deepEqual(
    bodies.filter((b) => b.name === 'coaster').map((b) => b.object),
    ['coaster', 'coaster (2)', 'coaster (3)'],
  );
  // and so is each part of a model with nothing placed
  const loose = meshBodies(render('part("piece", qty = 2) square(20);'), { layout: 'print' });
  assert.deepEqual(
    loose.map((b) => b.object),
    ['piece', 'piece (2)'],
  );
  assert.deepEqual(
    parameters(src).parameters.map((p) => p.name),
    ['$thickness', 'size'],
  );
});

test('copies of parts with print = "each" join where the same copy touches; print() sets the group of a block', () => {
  // Three pieces on a board, each a base with an upright plate across it,
  // standing side by side so the bases touch; checkers on the board,
  // left out of the program's group by print("")
  const src = `$thickness = 3;
part("board", at = [-10, -10, -3]) rect([100, 40]);
part("base", print = "each", qty = 3, at = [for (i = [0:2]) [20 * i, 0, 0]]) rect([20, 20]);
part("plate", print = "each", qty = 3, at = [for (i = [0:2]) [20 * i, 8.5, 3]], rotate = [90, 0, 0])
  rect([20, 30]);
print("") for (k = [0:1]) part(str("Checker ", k), at = [60 + 25 * k, 20, 0]) circle(d = 20);
$print = "set";`;
  const bodies = meshBodies(render(src), { layout: 'print' });
  const objects = [...new Set(bodies.map((b) => b.instance))].map((i) =>
    bodies
      .filter((b) => b.instance === i)
      .map((b) => `${b.name} ${b.copy}`)
      .join(' + '),
  );
  assert.deepEqual(objects.sort(), [
    'Checker 0 1',
    'Checker 1 1',
    'base 1 + plate 1',
    'base 2 + plate 2',
    'base 3 + plate 3',
    'board 1',
  ]);
  // A piece stands on its base, the plate upright on it
  const piece = bodies.filter(
    (b) => b.instance === bodies.find((x) => x.name === 'plate').instance,
  );
  assert.deepEqual(
    box(piece.find((b) => b.name === 'base')).map((v) => Math.round(v[2])),
    [0, 3],
  );
  assert.equal(piece[0].object, 'base');
  assert.throws(() => render('print(3) part("a") square(5);'), /print\(\) needs a name/);
});

test('print_whole keeps a print object whole where it needs supports', () => {
  const src = (whole) => `$thickness = 3;
$print = "cabinet";
part("Floor", at = [0, 0, 0]) rect([60, 40]);
part("Top", at = [0, 0, 97]) rect([60, 40]);
part("Side", qty = 2, at = [[0, 0, 0], [57, 0, 0]], rotate = [90, 0, 90]) rect([40, 100]);
part("Back", at = [0, 40, 0], rotate = [90, 0, 0]) rect([60, 100]);
part("Front", ${whole} at = [0, 3, 0], rotate = [90, 0, 0]) rect([60, 100]);`;
  const count = (bodies) => new Set(bodies.map((b) => b.instance)).size;
  assert.equal(count(meshBodies(render(src('')), { layout: 'print' })), 2);
  const kept = meshBodies(render(src('print_whole = true,')), { layout: 'print' });
  assert.equal(count(kept), 1);
  assert.equal(overhangs(kept).length, 1);
  assert.equal(count(meshBodies(render(src('print_whole = false,')), { layout: 'print' })), 2);
  assert.throws(() => render(src('print_whole = "yes",')), /print_whole must be true or false/);
});

test('without print_on, an object that would hang over air lies the way that needs least support', () => {
  // A table whose first part is a leg: on that leg the other leg would be
  // a roof, so it lies upside down on its top instead
  const r = render(`$thickness = 3;
$print = "table";
part("leg", qty = 2, at = [[0, 0, 0], [97, 0, 0]], rotate = [90, 0, 90]) rect([60, 40]);
part("top", at = [0, 0, 40]) rect([100, 60]);`);
  const bodies = meshBodies(r, { layout: 'print' });
  assert.deepEqual(overhangs(bodies), []);
  const top = bodies.find((b) => b.name === 'top');
  assert.deepEqual(
    box(top).map((v) => Math.round(v[2])),
    [0, 3],
  );
});

test('spin() turns parts on an axle, a spin inside another along with it, and they print apart', () => {
  const r = render(`$thickness = 3;
$print = "orrery";
part("frame", at = [0, 0, 0]) square([80, 80]);
spin([40, 40, 0], [40, 40, 10]) {
  part("carrier", at = [0, 0, 3]) translate([20, 35]) square([40, 10]);
  spin([55, 40, 0], [55, 40, 10], ratio = -2) part("planet", at = [55, 40, 6]) circle(d = 10);
}`);
  const moves = Object.fromEntries(r.assembly.map((a) => [a.name, a.moves]));
  assert.equal(moves.frame, undefined);
  assert.deepEqual(moves.carrier, [{ turn: { from: [40, 40, 0], to: [40, 40, 10], angle: 360 } }]);
  // The planet turns twice the other way while riding the carrier, both
  // all through the opening
  assert.deepEqual(moves.planet, [
    { turn: { from: [55, 40, 0], to: [55, 40, 10], angle: -720 } },
    { turn: { from: [40, 40, 0], to: [40, 40, 10], angle: 360 } },
  ]);
  const bodies = meshBodies(r, { layout: 'print' });
  assert.equal(new Set(bodies.map((b) => b.instance)).size, 3);
  assert.throws(() => render('spin([0, 0, 0], [0, 0, 0]) part("x") rect(5);'), /different points/);
});

// The edges of a body that are not shared by two triangles facing
// opposite ways, its corners matched by where they are
const looseEdges = (b) => {
  const ids = new Map();
  const at = [];
  for (let i = 0; i < b.positions.length; i += 3) {
    const k = [0, 1, 2].map((a) => Math.round(b.positions[i + a] * 1e4)).join(',');
    if (!ids.has(k)) ids.set(k, ids.size);
    at.push(ids.get(k));
  }
  const edges = new Map();
  for (let i = 0; i < b.indices.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const p = at[b.indices[i + a]];
      const q = at[b.indices[i + ((a + 1) % 3)]];
      if (p === q) continue;
      const k = p < q ? `${p},${q}` : `${q},${p}`;
      const e = edges.get(k) ?? [0, 0];
      e[p < q ? 0 : 1]++;
      edges.set(k, e);
    }
  return [...edges.values()].filter((e) => e[0] !== 1 || e[1] !== 1).length;
};

test('a bent part and the marks on it are closed solids', () => {
  const r = render(`use <kerf/hinge>
$thickness = 3;
part("strip", at = [0, 0, 0], bend = [[30, 45, 90], [70, 85, -90]]) {
  difference() {
    flex_rect([120, 30], [37.5, 77.5], width = 15);
    translate([37.5, 15]) circle(d = 8);
    translate([45, 5]) rect([10, 4]);
  }
  engrave() translate([20, 8]) rect([70, 6]);
  score() translate([10, 24]) line([0, 0], [100, 0]);
}`);
  for (const options of [
    { layout: 'print', markHeight: 0.6 },
    { layout: 'assembled' },
    { layout: 'print', hinges: true },
  ])
    for (const b of meshBodies(r, options)) {
      assert.ok(b.indices.length > 0, b.name);
      assert.equal(looseEdges(b), 0, `${b.name} ${JSON.stringify(options)}`);
    }
});

test('marks that touch at a corner are closed solids', () => {
  const r = render(`part("board", at = [0, 0, 0]) {
  rect([40, 40]);
  engrave() for (x = [0:3], y = [0:3]) if ((x + y) % 2 == 0) translate([10 * x, 10 * y]) rect([10, 10]);
}`);
  for (const b of meshBodies(r, { layout: 'print', markHeight: 0.6 }))
    assert.equal(looseEdges(b), 0, b.name);
});

test('a part or mark body has the matrix that lays its part where the body is', () => {
  const r = render(`use <kerf/box>
$thickness = 3;
box([60, 40, 30], lid = true);
part("tag", at = [80, 0, 0], rotate = [90, 0, 30]) {
  rect([20, 12]);
  engrave() translate([4, 4]) rect([6, 4]);
}
part("strip", at = [0, 60, 0], bend = [[20, 30, 90]]) rect([60, 10]);
part("loose") circle(d = 9);`);
  for (const layout of ['print', 'flat', 'assembled']) {
    const bodies = meshBodies(r, { layout, markHeight: 0.6 });
    const parts = bodies.filter((b) => b.kind === 'part');
    assert.ok(parts.length >= 7, layout);
    for (const b of bodies) {
      if (b.kind === 'hardware') continue;
      const bent = b.part === 'strip' && layout !== 'flat';
      assert.equal(!!b.matrix, !bent, `${layout} ${b.name}`);
      if (!b.matrix || b.kind !== 'part') continue;
      // The part's outline, at its back and its front, moved by the matrix,
      // has the box the body has
      const source =
        r.assembly.find((p) => p.name === b.part) ?? r.flat.find((p) => p.name === b.part);
      const m = b.matrix;
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const ring of source.outline)
        for (const [x, y] of ring)
          for (const z of [0, source.thickness])
            for (const k of [0, 1, 2]) {
              const v = m[4 * k] * x + m[4 * k + 1] * y + m[4 * k + 2] * z + m[4 * k + 3];
              lo[k] = Math.min(lo[k], v);
              hi[k] = Math.max(hi[k], v);
            }
      const [b0, b1] = box(b);
      for (const k of [0, 1, 2]) {
        assert.ok(
          Math.abs(lo[k] - b0[k]) < 0.02,
          `${layout} ${b.name} low ${k}: ${lo[k]} ${b0[k]}`,
        );
        assert.ok(
          Math.abs(hi[k] - b1[k]) < 0.02,
          `${layout} ${b.name} high ${k}: ${hi[k]} ${b1[k]}`,
        );
      }
    }
    // A mark has its part's matrix
    const mark = bodies.find((b) => b.kind === 'mark');
    assert.deepEqual(
      mark.matrix,
      bodies.find((b) => b.kind === 'part' && b.part === mark.part).matrix,
    );
  }
});
