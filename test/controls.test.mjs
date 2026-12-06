import test from 'node:test';
import assert from 'node:assert/strict';

// controls.js imports the library from the page's assets folder, so point that
// import at the build, and give it a small stand-in for the page.
const { buildControls } = await import(
  `data:text/javascript,${encodeURIComponent(
    (await import('node:fs'))
      .readFileSync(new URL('../site/public/assets/controls.js', import.meta.url), 'utf8')
      .replace("'./kerfscript.js'", `'${new URL('../dist/index.js', import.meta.url)}'`),
  )}`
);

class Node {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.value = '';
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
    if (k === 'value') this.value = v;
  }
  append(...kids) {
    this.children.push(...kids.filter((k) => typeof k === 'object'));
  }
  replaceChildren() {
    this.children = [];
  }
  addEventListener(type, f) {
    this.listeners[type] = f;
  }
  all(tag) {
    return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]);
  }
  querySelectorAll(sel) {
    return this.all(sel);
  }
}
globalThis.document = { createElement: (tag) => new Node(tag) };

test('a vector control keeps numbers the code changed since it was made', () => {
  const container = new Node('div');
  const changes = [];
  const params = [{ name: 'size', group: 'G', caption: '', type: 'number', initial: [10, 20] }];
  buildControls(container, params, { size: [10, 20] }, (name, value) => changes.push(value));
  const [first, second] = container.all('input');
  // The code now says size = [30, 20]; the settings refresh shows it
  first.value = '30';
  second.value = '40';
  second.listeners.input();
  assert.deepEqual(changes.at(-1), [30, 40]);
});

test('a setting marked when shows only while its condition holds', async () => {
  const { parameters } = await import('../dist/index.js');
  const params = parameters(
    'mount = "wall"; // [wall, stand]\nclearance = 0.2; // [0:0.05:1] when mount == "stand"\n/* [Stand] */\nfeet = 2; // [1:4] when mount == "stand"',
  ).parameters;
  const container = new Node('div');
  const values = {};
  buildControls(container, params, values, () => {});
  const rows = container.all('div').filter((d) => d.attrs.class === 'control');
  const [, clearance, feet] = rows;
  const stand = container.all('fieldset')[1];
  assert.equal(clearance.hidden, true);
  assert.equal(feet.hidden, true);
  assert.equal(stand.hidden, true, 'a group with nothing shown is hidden');
  const select = container.all('select')[0];
  select.value = 'stand';
  select.listeners.change();
  assert.equal(clearance.hidden, false);
  assert.equal(stand.hidden, false);
});

test('settings shown by when follow values the code changes', async () => {
  const { parameters } = await import('../dist/index.js');
  const params = parameters(
    'mount = "wall"; // [wall, stand]\nclearance = 0.2; // [0:0.05:1] when mount == "stand"',
  ).parameters;
  const container = new Node('div');
  const controls = buildControls(container, params, {}, () => {});
  const clearance = container.all('div').filter((d) => d.attrs.class === 'control')[1];
  assert.equal(clearance.hidden, true);
  controls.refresh({ mount: 'stand', clearance: 0.2 });
  assert.equal(clearance.hidden, false);
  controls.refresh({ mount: 'wall', clearance: 0.2 });
  assert.equal(clearance.hidden, true);
});

test('a when condition runs as the language runs it', async () => {
  const { parameters, shown, render } = await import('../dist/index.js');
  const src =
    'name = "Anna"; // [Anna, Bo]\nsize = -5; // [-10:10]\nlabel = "kiwi";\n' +
    'a = 1; // when name[0] == "A"\nb = 1; // when +size < 0\nc = 1; // when label < "m"\nd = 1; // when size < "x"';
  const params = parameters(src).parameters;
  const by = (n) => params.find((p) => p.name === n);
  const lang = (cond, values = {}) =>
    render(
      Object.entries({ name: '"Anna"', size: -5, label: '"kiwi"', ...values })
        .map(([k, v]) => `${k} = ${v};`)
        .join('\n') + `\necho((${cond}) ? 1 : 0);`,
    ).echoes[0] === '1';
  assert.equal(shown(by('a'), {}, params), lang('name[0] == "A"'));
  assert.equal(shown(by('a'), { name: 'Bo' }, params), false);
  assert.equal(shown(by('b'), {}, params), lang('+size < 0'));
  assert.equal(shown(by('b'), {}, params), true);
  assert.equal(shown(by('c'), {}, params), true);
  assert.equal(shown(by('c'), { label: 'pear' }, params), false);
  // A condition the language can't work out (a number against text) shows
  assert.equal(shown(by('d'), {}, params), true);
});

test('a comment that only begins with "when" stays a comment', async () => {
  const { parameters, render } = await import('../dist/index.js');
  const src = 'lid = 5; // when the lid is closed\nsize = 3; // [1:5] when lid >\nrect(10);';
  const [lid, size] = parameters(src).parameters;
  assert.equal(lid.when, undefined);
  assert.equal(lid.whenProblem, undefined);
  // After [...] it is meant as a condition, so a broken one is reported
  assert.match(size.whenProblem, /not an expression/);
  assert.equal(render(src).warnings.length, 1);
});

test('$view says how a flat picture shows the design and is never a setting', async () => {
  const { parameters, render } = await import('../dist/index.js');
  const src = (v) => `width = 40;\n${v}\npart("a") rect([width, 20]);`;
  assert.equal(render(src('')).view, undefined);
  assert.equal('view' in render(src('')), false);
  assert.equal(render(src('$view = "assembled";')).view, 'assembled');
  assert.equal(render(src('$view = "apart";')).view, 'apart');
  assert.equal(render(src('$view = width > 30 ? "apart" : "assembled";')).view, 'apart');
  assert.equal(render(src('module m() { $view = "apart"; rect(1); }')).view, undefined);
  const bad = render(src('$view = "exploded";'));
  assert.equal(bad.view, undefined);
  assert.ok(bad.warnings.some((w) => w.includes('$view must be "assembled" or "apart"')));
  assert.equal(render(src('$view = "apart";')).warnings.length, render(src('')).warnings.length);
  assert.equal(render(src('$view = "apart";')).svg, render(src('')).svg);
  assert.deepEqual(
    parameters(src('$view = "apart";')).parameters.map((p) => p.name),
    ['width'],
  );
});

test('$front names the side a model faces, for pictures, and is never a setting', async () => {
  const { parameters, render, instructionsHtml } = await import('../dist/index.js');
  const src = (f) => `depth = 30;
${f}
part("wall", at = [0, 0, 0], rotate = [90, 0, 0]) rect([60, 40]);
part("post", at = [0, depth, 0]) rect([8, 8]);`;
  assert.equal(render(src('')).front, undefined);
  for (const f of ['-y', '+y', '-x', '+x']) assert.equal(render(src(`$front = "${f}";`)).front, f);
  const bad = render(src('$front = "north";'));
  assert.equal(bad.front, undefined);
  assert.ok(bad.warnings.some((w) => w.includes('$front must be "-y", "+y", "-x" or "+x"')));
  assert.equal(render(src('$front = "+y";')).svg, render(src('')).svg);
  assert.deepEqual(
    parameters(src('$front = "+y";')).parameters.map((p) => p.name),
    ['depth'],
  );
  // The instructions draw the model from its front
  const page = (f) => instructionsHtml(render(src(f)), 'm');
  assert.equal(page('$front = "-y";'), page(''));
  assert.notEqual(page('$front = "+y";'), page(''));
  assert.notEqual(page('$front = "+x";'), page('$front = "-x";'));
});

test('an inch mark in a menu label stays part of it', async () => {
  const { parameters } = await import('../dist/index.js');
  const { parameters: p } = parameters(
    'insert = 37; // [28:28 mm, 35:35 mm (1 3/8"), 37:37 mm (1 7/16"), 55:55 mm (2 1/8")]\nw = 12; // [12:12" wide, 6:6" wide]',
  );
  assert.deepEqual(
    p[0].options.map((o) => o.name),
    ['28 mm', '35 mm (1 3/8")', '37 mm (1 7/16")', '55 mm (2 1/8")'],
  );
  assert.deepEqual(
    p[1].options.map((o) => o.name),
    ['12" wide', '6" wide'],
  );
  // A label that ends in an inch mark keeps it
  assert.deepEqual(
    parameters('w = 12; // [12:12", 6:6"]').parameters[0].options.map((o) => o.name),
    ['12"', '6"'],
  );
});

test('a menu label in quotes keeps its commas and colons', async () => {
  const { parameters } = await import('../dist/index.js');
  const { parameters: p } = parameters(
    'c = "a"; // [a:"Red, cream and blue", b:Green, c:"Ratio 1:2"]\nd = 1; // [1:One, 2:Two]',
  );
  assert.deepEqual(p[0].options, [
    { name: 'Red, cream and blue', value: 'a' },
    { name: 'Green', value: 'b' },
    { name: 'Ratio 1:2', value: 'c' },
  ]);
  assert.deepEqual(p[1].options, [
    { name: 'One', value: 1 },
    { name: 'Two', value: 2 },
  ]);
});
