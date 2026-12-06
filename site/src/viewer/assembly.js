// Copyright (c) 2026 MyLaserTools. SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-MyLaserTools-Commercial

// The assembled model in 3D, built a step at a time. It takes what
// render() returns: the placed parts with their bends and marks, the
// assembly steps and the hardware. Bundled with three.js into
// /assets/assembly.js by scripts/prepare.mjs.

import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Path,
  PerspectiveCamera,
  PointLight,
  Scene,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  bendPoint,
  foldPanels,
  panelMarks,
  HARDWARE_COLORS,
  HARDWARE_KINDS,
  lightPoints,
  meshBodies,
  meshPieces,
  overhangs,
  moveMatrix,
} from './kerfscript.js';
import { referenceKey, verificationFindings } from './verification.js';

// Wood and other sheets by their material name; anything else a light wood
const MATERIALS = [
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
  [/clear|acrylic|perspex|glass/i, '#cfe6ee'],
  [/birch|plywood|poplar|maple|wood|material/i, '#dcc39a'],
];

const colorOf = (material) => (MATERIALS.find(([re]) => re.test(material)) ?? [0, '#dcc39a'])[1];
// Vellum, paper and frosted acrylic let light through, clear sheets more
const translucent = (material) =>
  /vellum|tracing|parchment|rice paper|frosted|translucent|\bpaper\b/i.test(material);
const transparent = (material) =>
  /clear|acrylic|perspex|glass/i.test(material) || translucent(material);
const opacityOf = (material) => (translucent(material) ? 0.72 : 0.55);

// A point light's candela in the model's millimetres, scaled to sit with
// the room's lights: a tealight lights a wall 5 cm away about as the sun does
const CANDELA = 5000;
// What the room's lights are turned down to with "Dim the room"
const DIM = 0.12;
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// A flame: a small glowing drop at the light
function flameObject(l) {
  const mesh = new Mesh(
    new SphereGeometry(3, 16, 12),
    new MeshStandardMaterial({ color: l.color, emissive: l.color, emissiveIntensity: 1 }),
  );
  mesh.material.userData.glow = l.color;
  mesh.scale.set(1, 1, 1.6);
  mesh.position.set(...l.from);
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// Each light as up to three point lights, a strip spread along it
function lightObjects(l) {
  return lightPoints(l, 3).map(({ at, lumens }) => {
    const o = new PointLight(l.color, (lumens / (4 * Math.PI)) * CANDELA, 0, 2);
    o.matrixAutoUpdate = false;
    o.matrix.makeTranslation(...at);
    o.userData = { base: o.intensity, flicker: l.flicker, seed: Math.random() * 100 };
    return o;
  });
}

// A folded part as its panels, each with the marks on it, folded
function foldedObjects(part) {
  const out = [];
  for (const f of foldPanels(part.outline, part.folds, part.thickness)) {
    const marks = panelMarks(part.marks ?? [], f.outline);
    const panel = { ...part, outline: f.outline, folds: undefined, marks };
    const m = new Matrix4().set(...f.matrix);
    out.push({
      geos: partGeometry(panel).map((g) => g.applyMatrix4(m)),
      marks: markObjects(panel),
      matrix: m,
    });
  }
  return out;
}

// A part's flat shape, cut into pieces that bend smoothly, extruded and
// bent in its own coordinates
function partGeometry(part) {
  const t = part.thickness;
  const geos = [];
  for (const piece of meshPieces(part.outline, part.bends)) {
    const [outer, ...holes] = piece;
    const shape = new Shape(outer.map(([x, y]) => new Vector3(x, y, 0)));
    for (const h of holes) shape.holes.push(new Path(h.map(([x, y]) => new Vector3(x, y, 0))));
    geos.push(new ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 1 }));
  }
  return geos.map((g) => (part.bends?.length ? bent(g, part.bends, t) : g));
}

function bent(geo, bends, t) {
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = bendPoint(bends, t, [p.getX(i), p.getY(i), p.getZ(i)]);
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Engraving as a thin layer on the face, scoring as lines on it
function markObjects(part) {
  const out = [];
  const t = part.thickness;
  for (const m of part.marks ?? []) {
    const z = m.side === 'back' ? -0.05 : t + 0.05;
    const black = /^#0{6}$/i.test(m.color);
    if (m.mode === 'fill' && m.regions.length) {
      const color = black ? '#4a3220' : m.color;
      for (const piece of meshPieces(m.regions, part.bends)) {
        const [outer, ...holes] = piece;
        const shape = new Shape(outer.map(([x, y]) => new Vector3(x, y, 0)));
        for (const h of holes) shape.holes.push(new Path(h.map(([x, y]) => new Vector3(x, y, 0))));
        const g = new ShapeGeometry(shape, 1);
        const pos = g.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const q = part.bends?.length
            ? bendPoint(part.bends, t, [pos.getX(i), pos.getY(i), z])
            : [pos.getX(i), pos.getY(i), z];
          pos.setXYZ(i, q[0], q[1], q[2]);
        }
        g.computeVertexNormals();
        out.push(
          new Mesh(g, new MeshStandardMaterial({ color, roughness: 0.95, side: DoubleSide })),
        );
      }
    }
    const lines = m.mode === 'line' ? [...m.lines, ...m.regions.map((r) => [...r, r[0]])] : m.lines;
    if (lines.length) {
      const pts = [];
      for (const l of lines)
        for (let i = 1; i < l.length; i++)
          for (const [x, y] of [l[i - 1], l[i]]) {
            const q = part.bends?.length ? bendPoint(part.bends, t, [x, y, z]) : [x, y, z];
            pts.push(q[0], q[1], q[2]);
          }
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pts, 3));
      out.push(new LineSegments(g, new LineBasicMaterial({ color: black ? '#5b3d26' : m.color })));
    }
  }
  return out;
}

// However a result came to be, never build more sides than a render allows
const sides = (n) => Math.min(128, Math.max(3, Math.floor(n) || 24));

function hardwareObject(h) {
  const a = new Vector3(...h.from);
  const b = new Vector3(...h.to);
  const length = a.distanceTo(b);
  // sides = 0 is a ball of diameter size, centred at from
  const ball = h.sides === 0 && !Array.isArray(h.size) && h.size > 0;
  if (!(length > 0) && !ball) return null;
  const look = HARDWARE_KINDS[h.kind];
  const color = HARDWARE_COLORS[h.kind] ?? look?.color ?? '#c8c8c8';
  const material = new MeshStandardMaterial({
    color,
    roughness: look?.metal ? 0.35 : 0.8,
    metalness: look?.metal ? 0.6 : 0,
    ...(look?.glow && { emissive: color, emissiveIntensity: 0.6 }),
    ...(look?.translucent && {
      transparent: true,
      opacity: 0.72,
      side: DoubleSide,
      depthWrite: false,
    }),
  });
  if (look?.glow) material.userData.glow = color;
  if (ball) {
    const mesh = new Mesh(new SphereGeometry(h.size / 2, 32, 16), material);
    // Placed by its matrix, as the rest, so steps and opening move it
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeTranslation(a.x, a.y, a.z);
    return mesh;
  }
  const geo = Array.isArray(h.size)
    ? new BoxGeometry(h.size[0], length, h.size[1])
    : new CylinderGeometry(h.size / 2, h.size / 2, length, sides(h.sides));
  const mesh = new Mesh(geo, material);
  // The box's y along the segment, its z along up
  const y = b.clone().sub(a).normalize();
  const up = new Vector3(...(h.up ?? [0, 0, 1]));
  let x = new Vector3().crossVectors(y, up);
  if (x.lengthSq() < 1e-9) x = new Vector3().crossVectors(y, new Vector3(1, 0, 0));
  x.normalize();
  const z = new Vector3().crossVectors(x, y).normalize();
  const m = new Matrix4().makeBasis(x, y, z);
  m.setPosition(a.clone().add(b).multiplyScalar(0.5));
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(m);
  return mesh;
}

const STYLE = `
.kv{position:relative;display:flex;flex-direction:column;gap:.5rem}
.kv-stage{position:relative;width:100%;aspect-ratio:4/3;border-radius:8px;overflow:hidden;background:var(--kv-bg,#f4f1ec)}
.kv-stage canvas{display:block;width:100%;height:100%;touch-action:none}
.kv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}
.kv-bar button{font:inherit;padding:.3rem .7rem;border-radius:6px;border:1px solid currentColor;background:none;color:inherit;cursor:pointer}
.kv-bar button[aria-pressed=true]{background:currentColor}
.kv-bar button[aria-pressed=true] span{color:var(--kv-bg,#f4f1ec)}
.kv-bar button:disabled{opacity:.35;cursor:default}
.kv-step{flex:1 1 14rem;margin:0;font-size:.95rem;min-height:1.4em}
.kv-empty{position:absolute;inset:0;display:grid;place-items:center;padding:1rem;text-align:center;color:#888}
.kv-checks{display:flex;flex-direction:column;gap:.35rem;font-size:.9rem}
.kv-checks button{font:inherit;text-align:left;border:1px solid #b88343;border-radius:5px;padding:.4rem .6rem;color:inherit;background:transparent;cursor:pointer}
.kv-checks button[data-status=fail]{border-color:#c84b3b}
.kv [hidden]{display:none!important}
@media (prefers-color-scheme: dark){.kv-stage{--kv-bg:#26231f}}
`;

export function createAssemblyView(el, options = {}) {
  if (!document.getElementById('kv-style'))
    document.head.append(
      Object.assign(document.createElement('style'), { id: 'kv-style', textContent: STYLE }),
    );
  el.classList.add('kv');
  el.innerHTML = `<div class="kv-stage"><div class="kv-empty" hidden></div></div>
<div class="kv-bar">
  <button type="button" data-kv="prev" aria-label="Previous step">◀</button>
  <button type="button" data-kv="next" aria-label="Next step">▶</button>
  <p class="kv-step" aria-live="polite"></p>
  <button type="button" data-kv="all"><span>Whole model</span></button>
  <button type="button" data-kv="open" aria-pressed="false" hidden><span>Open</span></button>
  <button type="button" data-kv="stage" hidden><span>Next stage</span></button>
  <button type="button" data-kv="front" aria-pressed="false"><span>Front view</span></button>
  <button type="button" data-kv="print" aria-pressed="false" hidden><span>Print layout</span></button>
  <button type="button" data-kv="dim" aria-pressed="false" hidden><span>Dim the room</span></button>
</div><div class="kv-checks" aria-live="polite" hidden></div>`;
  const stage = el.querySelector('.kv-stage');
  const empty = el.querySelector('.kv-empty');
  const label = el.querySelector('.kv-step');
  const checks = el.querySelector('.kv-checks');
  const btn = (k) => el.querySelector(`[data-kv="${k}"]`);

  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    empty.hidden = false;
    empty.textContent = 'This browser cannot show 3D views.';
    return { show() {}, verification() {}, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  stage.prepend(renderer.domElement);
  const scene = new Scene();
  const room = [
    new HemisphereLight('#ffffff', '#b8a58c', 1.1),
    new AmbientLight('#ffffff', 0.25),
    new DirectionalLight('#ffffff', 1.6),
  ];
  room[2].position.set(-0.6, -1, 1.4);
  for (const l of room) {
    l.userData.base = l.intensity;
    scene.add(l);
  }
  let dim = false;
  // Flames flicker while the model has any
  let flames = [];
  let flickering = null;
  function flicker(time) {
    for (const o of flames) {
      const t = time / 1000 + o.userData.seed;
      const f =
        0.82 + 0.1 * Math.sin(t * 7.3) + 0.05 * Math.sin(t * 13.1) + 0.03 * Math.sin(t * 23.7);
      o.intensity = o.userData.base * f;
    }
    draw();
    flickering = requestAnimationFrame(flicker);
  }
  function stopFlicker() {
    if (flickering) cancelAnimationFrame(flickering);
    flickering = null;
  }
  // KerfScript is z up
  const persp = new PerspectiveCamera(35, 4 / 3, 1, 1e5);
  persp.up.set(0, 0, 1);
  const ortho = new OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  ortho.up.set(0, 0, 1);
  let camera = persp;
  let controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener('change', draw);
  const model = new Group();
  scene.add(model);

  let items = []; // { object, step, matrix }
  let steps = [];
  let current = 0; // 0: whole model
  let box = null;
  let anim = null;
  // How open the model is, from hinge() and slide(): 0 closed, 1 open
  let open = 0;
  let opening = null;
  // The stages of opening it, from hinge(stage) and slide(stage)
  let stages = [];
  let front = false;
  // Which way the camera looks round the model, in radians: from the side
  // the program's $front names
  let facing = 0;
  const FACING = { '-y': 0, '+y': Math.PI, '-x': -Math.PI / 2, '+x': Math.PI / 2 };
  // A direction from the model's centre turned to face its front
  const turned = (x, y, z) =>
    new Vector3(
      x * Math.cos(facing) - y * Math.sin(facing),
      x * Math.sin(facing) + y * Math.cos(facing),
      z,
    );

  function draw() {
    renderer.render(scene, camera);
  }

  function resize() {
    const w = stage.clientWidth || 600;
    const h = stage.clientHeight || 450;
    renderer.setSize(w, h, false);
    persp.aspect = w / h;
    persp.updateProjectionMatrix();
    frame();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);

  // Fits the camera to the model
  function frame() {
    if (!box) return draw();
    const c = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const r = Math.max(size.length() / 2, 1);
    if (front) {
      const aspect = persp.aspect;
      const across = Math.abs(Math.sin(facing)) > 0.5 ? size.y : size.x;
      const half = Math.max(size.z / 2, across / 2 / aspect) * 1.15;
      Object.assign(ortho, {
        left: -half * aspect,
        right: half * aspect,
        top: half,
        bottom: -half,
      });
      ortho.position.copy(c).add(turned(0, -r * 4, 0));
      ortho.updateProjectionMatrix();
    } else {
      const d = r / Math.sin((persp.fov * Math.PI) / 360);
      persp.position.copy(c).add(
        turned(0.55, -1, 0.65)
          .normalize()
          .multiplyScalar(d * 1.05),
      );
      persp.near = d / 100;
      persp.far = d * 20;
      persp.updateProjectionMatrix();
    }
    controls.target.copy(c);
    controls.update();
    draw();
  }

  function clear() {
    stopFlicker();
    flames = [];
    for (const it of items)
      it.object.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose?.();
      });
    model.clear();
    items = [];
  }

  // The model laid out to 3D print, as the 3MF and STL downloads have it:
  // each print group, or part with what is glued on it, one object
  let printing = false;
  let shown = null;
  btn('print').hidden = !options.print;
  function showPrint(result) {
    facing = 0;
    steps = [];
    stages = [];
    let bodies = [];
    try {
      bodies = meshBodies(result, { layout: 'print', markHeight: 0.6 });
    } catch {
      bodies = [];
    }
    const objects = new Set();
    for (const b of bodies) {
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute(b.positions, 3));
      geo.setIndex(b.indices);
      // Flat shading: each triangle its own normal
      const flat = geo.toNonIndexed();
      geo.dispose();
      flat.computeVertexNormals();
      const mesh = new Mesh(
        flat,
        new MeshStandardMaterial({ color: b.color, roughness: 0.8, metalness: b.metal ? 0.6 : 0 }),
      );
      mesh.matrixAutoUpdate = false;
      model.add(mesh);
      items.push({ object: mesh, step: 0, base: new Matrix4(), ref: {} });
      objects.add(b.instance ?? b.name);
    }
    for (const k of ['open', 'stage', 'dim']) btn(k).hidden = true;
    setOpen(0, false);
    empty.hidden = items.length > 0;
    empty.textContent = 'Nothing to print: the program makes no parts.';
    model.updateMatrixWorld(true);
    box = items.length ? new Box().setFromObjects(items.map((i) => i.object)) : null;
    setStep(0, false);
    // What hangs over air, and needs supports or a bridge
    let hanging = [];
    try {
      hanging = overhangs(bodies);
    } catch {
      hanging = [];
    }
    const count = `${objects.size} object${objects.size === 1 ? '' : 's'}`;
    label.textContent = !items.length
      ? ''
      : hanging.length
        ? `Laid out to 3D print: ${count}. Needs supports: ${hanging
            .map((o) => `"${o.object}" (${o.area} mm² over air)`)
            .join(', ')}`
        : `Laid out to 3D print: ${count}, none hanging over air`;
    frame();
  }

  function show(result) {
    checks.replaceChildren();
    checks.hidden = true;
    clear();
    shown = result;
    if (printing) return showPrint(result);
    facing = FACING[result.front] ?? 0;
    const parts = (result.assembly ?? []).filter((p) => p.placed !== false);
    steps = result.steps ?? [];
    stages = result.stages ?? [];
    for (const part of parts) {
      const g = new Group();
      // A painted part shows its paint
      const color = part.paint ?? colorOf(part.material ?? part.name);
      const clear_ = !part.paint && transparent(part.material ?? '');
      const opacity = clear_ ? opacityOf(part.material ?? '') : 1;
      const face = new MeshStandardMaterial({
        color,
        roughness: 0.85,
        transparent: clear_,
        opacity,
        ...(clear_ && { side: DoubleSide, depthWrite: false }),
      });
      // Laser-cut edges come out darker
      const edge = new MeshStandardMaterial({
        color: new Color(color).multiplyScalar(0.55),
        roughness: 0.9,
        transparent: clear_,
        opacity,
      });
      if (part.folds?.length)
        for (const f of foldedObjects(part)) {
          for (const geo of f.geos) g.add(new Mesh(geo, [face, edge]));
          for (const o of f.marks) {
            o.applyMatrix4(f.matrix);
            g.add(o);
          }
        }
      else {
        for (const geo of partGeometry(part)) g.add(new Mesh(geo, [face, edge]));
        for (const o of markObjects(part)) g.add(o);
      }
      const m = new Matrix4().set(...part.matrix);
      g.matrixAutoUpdate = false;
      g.matrix.copy(m);
      g.userData = { face, base: m };
      model.add(g);
      items.push({
        object: g,
        step: part.step ?? 0,
        base: m,
        moves: part.moves,
        ref: { part: part.name, copy: part.copy },
      });
    }
    for (const h of result.hardware ?? []) {
      const o = hardwareObject(h);
      if (!o) continue;
      model.add(o);
      items.push({
        object: o,
        step: h.step ?? 0,
        base: o.matrix.clone(),
        moves: h.moves,
        ref: { hardware: h.label ?? '' },
      });
    }
    const lit = [];
    for (const l of result.lights ?? []) {
      if (l.flicker) {
        const o = flameObject(l);
        model.add(o);
        items.push({
          object: o,
          step: l.step ?? 0,
          base: o.matrix.clone(),
          moves: l.moves,
          ref: {},
        });
      }
      for (const o of lightObjects(l)) {
        model.add(o);
        lit.push({
          object: o,
          step: l.step ?? 0,
          base: o.matrix.clone(),
          moves: l.moves,
          ref: { light: l.label ?? '' },
        });
        if (l.flicker) flames.push(o);
      }
    }
    btn('dim').hidden = !lit.length;
    empty.hidden = items.length > 0;
    empty.textContent = 'Give parts at or rotate to see them assembled here.';
    model.updateMatrixWorld(true);
    box = items.length ? new Box().setFromObjects(items.map((i) => i.object)) : null;
    // The view takes in the model open too, so an open lid stays in sight
    const opens = items.filter((i) => i.moves?.length);
    if (box && opens.length) {
      for (const it of opens)
        it.object.matrix.copy(new Matrix4().set(...moveMatrix(it.moves, 1)).multiply(it.base));
      model.updateMatrixWorld(true);
      box.setFromObjects(opens.map((i) => i.object));
      for (const it of opens) it.object.matrix.copy(it.base);
      model.updateMatrixWorld(true);
    }
    items.push(...lit);
    const moves = items.some((i) => i.moves?.length);
    btn('open').hidden = !moves;
    btn('stage').hidden = !moves || stages.length < 2;
    if (stages.length) btn('stage').firstElementChild.textContent = stageLabel();
    if (!moves) setOpen(0, false);
    if (flames.length && !still()) flickering = requestAnimationFrame(flicker);
    // Keep the step when the model changes but has as many
    if (current > steps.length) current = 0;
    setStep(current, false);
    frame();
  }

  function setStep(k, animate = true) {
    current = k;
    if (anim) cancelAnimationFrame(anim);
    const now = items.filter((i) => k !== 0 && i.step === k);
    for (const it of items) {
      it.object.traverse((o) => {
        const materials = Array.isArray(o.material) ? o.material : [o.material];
        for (const material of materials)
          material?.emissive?.set(material.userData?.glow ?? '#000000');
      });
      it.object.visible = k === 0 || it.step <= k;
      it.object.matrix.copy(placed(it));
      const f = it.object.userData.face;
      if (f) f.emissive?.set(k !== 0 && it.step === k ? '#3a2a10' : '#000000');
    }
    btn('prev').disabled = !steps.length || k === 1;
    btn('next').disabled = !steps.length || k === steps.length;
    btn('prev').hidden = btn('next').hidden = !steps.length;
    btn('all').hidden = !steps.length;
    btn('all').setAttribute('aria-pressed', String(k === 0));
    label.textContent = !steps.length
      ? ''
      : k === 0
        ? `${steps.length} step${steps.length > 1 ? 's' : ''}: press ▶ to build it`
        : `Step ${k} of ${steps.length}: ${steps[k - 1]}`;
    // The new parts come down into place
    if (animate && now.length && box) {
      const lift = box.getSize(new Vector3()).length() * 0.25;
      const start = performance.now();
      const tick = (time) => {
        const u = Math.min(1, (time - start) / 700);
        const e = 1 - (1 - u) ** 3;
        for (const it of now)
          it.object.matrix.copy(
            new Matrix4().makeTranslation(0, 0, lift * (1 - e)).multiply(placed(it)),
          );
        draw();
        anim = u < 1 ? requestAnimationFrame(tick) : null;
      };
      anim = requestAnimationFrame(tick);
    } else draw();
  }

  // Where an item is as open as the model is now
  function placed(it) {
    if (!open || !it.moves?.length) return it.base;
    return new Matrix4().set(...moveMatrix(it.moves, open)).multiply(it.base);
  }

  // Open or close the model, turning lids and sliding drawers
  // The stage the model is opened to, and the label of the next stage
  // button: what pressing it does
  function stageLabel() {
    const S = stages.length;
    if (open >= 1 - 1e-9) return 'Start again';
    const k = Math.min(S, Math.floor(open * S + 1e-6) + 1);
    const name = stages[k - 1];
    return /^-?[\d.]+$/.test(name) ? `Stage ${k} of ${S}` : `Stage ${k} of ${S}: ${name}`;
  }

  function setOpen(to, animate = true) {
    if (opening) cancelAnimationFrame(opening);
    opening = null;
    btn('open').setAttribute('aria-pressed', String(to === 1));
    btn('open').firstElementChild.textContent = to === 1 ? 'Close' : 'Open';
    const pose = () => {
      for (const it of items) if (it.moves?.length) it.object.matrix.copy(placed(it));
      btn('stage').firstElementChild.textContent = stageLabel();
      draw();
    };
    if (!animate || still()) {
      open = to;
      pose();
      return;
    }
    const from = open;
    const start = performance.now();
    // Moves one after another take longer: 0.9 s for each stage it goes
    // through, each stage easing in and out on its own
    const per = Math.max(
      1,
      stages.length,
      ...items.flatMap((it) =>
        (it.moves ?? []).map((m) => (m.span ? Math.round(1 / (m.span[1] - m.span[0])) : 1)),
      ),
    );
    const n = Math.max(1, Math.round(Math.abs(to - from) * per));
    const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
    const tick = (time) => {
      const u = Math.min(1, (time - start) / (900 * n));
      const i = Math.min(n - 1, Math.floor(u * n));
      open = from + ((to - from) * (i + ease(u * n - i))) / n;
      pose();
      opening = u < 1 ? requestAnimationFrame(tick) : null;
    };
    opening = requestAnimationFrame(tick);
  }

  // One stage further open, or closed again once fully open
  function nextStage() {
    const S = stages.length;
    if (open >= 1 - 1e-9) return setOpen(0);
    setOpen(Math.min(1, (Math.floor(open * S + 1e-6) + 1) / S));
  }

  function verification(report, configuration) {
    const findings = verificationFindings(
      report,
      configuration,
      items.map((i) => i.ref),
    );
    checks.replaceChildren();
    checks.hidden = !findings.length;
    for (const finding of findings) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.status = finding.status;
      button.textContent = `${finding.status === 'fail' ? 'Failed' : 'Unverified'}: ${finding.message}`;
      button.addEventListener('click', () => {
        setStep(0, false);
        const selected = new Set(finding.references.map(referenceKey));
        for (const item of items)
          item.object.traverse((o) => {
            const materials = Array.isArray(o.material) ? o.material : [o.material];
            for (const material of materials)
              material?.emissive?.set(
                selected.has(referenceKey(item.ref))
                  ? finding.status === 'fail'
                    ? '#713020'
                    : '#64501e'
                  : '#000000',
              );
          });
        options.onVerificationSelect?.(finding);
        draw();
      });
      checks.append(button);
    }
  }

  btn('prev').addEventListener('click', () => setStep(Math.max(1, current - 1)));
  btn('next').addEventListener('click', () => setStep(Math.min(steps.length, current + 1)));
  btn('all').addEventListener('click', () => setStep(0));
  btn('open').addEventListener('click', () => setOpen(open >= 1 - 1e-9 ? 0 : 1));
  btn('stage').addEventListener('click', nextStage);
  btn('dim').addEventListener('click', () => {
    dim = !dim;
    btn('dim').setAttribute('aria-pressed', String(dim));
    for (const l of room) l.intensity = l.userData.base * (dim ? DIM : 1);
    draw();
  });
  btn('print').addEventListener('click', () => {
    printing = !printing;
    btn('print').setAttribute('aria-pressed', String(printing));
    if (shown) show(shown);
  });
  btn('front').addEventListener('click', () => {
    front = !front;
    btn('front').setAttribute('aria-pressed', String(front));
    controls.dispose();
    camera = front ? ortho : persp;
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = !front;
    controls.addEventListener('change', draw);
    frame();
  });

  return {
    show,
    verification,
    step: setStep,
    open: (on = true) => setOpen(on ? 1 : 0),
    nextStage,
    dispose() {
      if (opening) cancelAnimationFrame(opening);
      observer.disconnect();
      clear();
      stopFlicker();
      controls.dispose();
      renderer.dispose();
    },
  };
}

// Box3 from objects with matrices set by hand
class Box {
  constructor() {
    this.min = new Vector3(Infinity, Infinity, Infinity);
    this.max = new Vector3(-Infinity, -Infinity, -Infinity);
  }
  setFromObjects(objects) {
    const v = new Vector3();
    for (const o of objects)
      o.traverse((c) => {
        const p = c.geometry?.getAttribute('position');
        if (!p) return;
        for (let i = 0; i < p.count; i += Math.max(1, Math.floor(p.count / 400))) {
          v.fromBufferAttribute(p, i).applyMatrix4(c.matrixWorld);
          this.min.min(v);
          this.max.max(v);
        }
      });
    return this;
  }
  getCenter(t) {
    return t.copy(this.min).add(this.max).multiplyScalar(0.5);
  }
  getSize(t) {
    return t.copy(this.max).sub(this.min);
  }
}
