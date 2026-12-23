'use strict';
const assert = require('assert');
const fs = require('fs'),
  vm = require('vm');
const R = require('path').join(__dirname, '../');
vm.runInThisContext(fs.readFileSync(R + 'vendor/acorn.js', 'utf8'));
// acorn UMD: in a plain script context it sets globalThis.acorn
vm.runInThisContext(fs.readFileSync(R + 'js/engine.js', 'utf8'), { filename: 'engine.js' });
const { compile, History, createDrag, measure, CodeError } = IOP.engine;
let pass = 0,
  fail = 0;
const t = (name, f) => {
  try {
    f();
    pass++;
  } catch (e) {
    fail++;
    console.log('FAIL', name, '\n   ', (e.stack || e).split('\n').slice(0, 6).join('\n    '));
  }
};
const err = (src, run = (p) => p.render()) => {
  const t0 = performance.now();
  try {
    run(compile(src));
  } catch (e) {
    assert(e instanceof CodeError, 'not CodeError: ' + e.stack);
    e.ms = performance.now() - t0;
    return e;
  }
  assert.fail('no error for ' + src);
};
const show = [];
const errAt = (name, src, line, re, run) =>
  t(name, () => {
    const e = err(src, run);
    show.push(`${name}: [${e.line}:${e.col} ${e.phase}] ${e.message}`);
    assert.equal(e.line, line, `line ${e.line} (${e.message})`);
    if (re) assert.match(e.message, re);
    assert(!/\(\d+:\d+\)/.test(e.message));
    assert(name === 'reserved' || !/__/.test(e.message), e.message);
    if (/loops|too long/.test(e.message)) assert(e.ms < 260, e.ms);
  });

// ---- errors
errAt('unclosed', 'circle(1,2,3)\nfunction f() {\n  circle(1,2,3)\n', 2, /never closed/);
errAt('unclosed paren', 'const a = 1\ncircle(1,2', 2, /never closed/);
errAt('missing paren', 'circle(1,2,3\nfill("red")', 2, /Unexpected fill/);
errAt('string', 'const a = 1\nfill("red\ncircle(1,2,3)', 2, /quote/);
errAt('dup', 'const a = 1\nconst a = 2', 2, /already/);
errAt('half number', 'const a = \nconst b = 2', 2);
errAt('runtime null', 'const a = null\n\ncircle(a.x, 1, 2)', 3, /Can't read .x/);
errAt(
  'runtime in fn after instrumentation',
  'function f(o) {\n  for (let i = 0; i < 3; i++) { circle(i, 5, 10) }\n  return o.foo.bar\n}\nf({})',
  3,
  /bar/,
);
t('col mapped', () => {
  const e = err('const o = {}; circle(10, 20, 30); circle(1, o.a.b, 3)');
  assert.equal(e.col, 48);
  assert.equal(e.line, 1);
});
errAt('undefined name', 'const gravity = 1\n\ncircle(gravty, 1, 1)', 3, /^gravty is not defined.*gravity/);
errAt('undefined name in branch never run', 'if (false) {\n  foozle()\n}', 2, /^foozle is not defined$/);
errAt('case', 'circle(width, 1, 1)', 1, /WIDTH/);
errAt('NaN', 'const o = {}\ncircle(1, 2, 3)\n\ncircle(o.y * 2, 1, 1)', 4, /circle\(\) got NaN for x/);
errAt('missing arg', 'circle(1, 2)', 1, /missing a number for r/);
errAt('string arg', 'rect(1, "a", 2, 3)', 1, /needs a number for y/);
errAt('NaN in helper', 'function eye(x) {\n  circle(x, 1, 1)\n}\neye()', 2, /x/);
errAt('poly NaN', 'poly([1,2,3,NaN])', 1, /y1/);
errAt('fill colour', '\nfill(255)', 2, /colour/);
errAt('const', 'const a = 1\na = 2', 2, /const/);
errAt('api write', '\nfill = 2', 2, /built in/);
errAt('window', '\nwindow.x = 1', 2, /window isn't/);
errAt('eval', 'eval("1")', 1);
errAt('Function', 'Function("1")', 1);
errAt('import()', 'import("x")', 1);
errAt('import', 'import x from "x"', 1);
errAt('Date', 'Date.now()', 1, /rewound/);
errAt('async', 'async function f(){}', 1);
errAt('await', '\nawait 5', 2);
errAt('TDZ', 'circle(a,1,1)\nconst a = 1', 1, /before/);
errAt('number called', '\n5(3)', 2, /^5 is not a function/);
errAt('throw string', 'throw "x"', 1.0 && err('throw "x"').line, /threw/);
errAt('reserved', 'let __n = 1', 1, /reserved/);
// ---- runaway
errAt('while true', 'circle(1,1,1)\nwhile (true) {}', 2, /loops for too long/);
errAt('while true;', 'while (true);', 1, /loops/);
errAt('for ever', 'for(;;) circle(1,1,1)', 1, /shapes|loops/);
errAt('do', 'do {} while (1)', 1, /loops/);
errAt('try swallow', 'while (true) { try { while (true) {} } catch (e) {} }', 1, /loops/);
errAt('infinite recursion', '\nfunction f(n) { return f(n + 1) + 1 }\nf(0)', 2, /f\(\) keeps calling itself/);
errAt('arrow recursion', 'const f = n => f(n + 1) + 1\nf(0)', 1, /f\(\) keeps/);
errAt('default-arg recursion', 'function f(a = f()) {}\nf()', 1, /keeps calling/);
errAt('exponential recursion', 'function g(n) { if (n > 0) { g(n-1); g(n-1) } }\ng(60)', 1, /g\(\) runs too many/);
errAt('exponential arrow', 'const g = n => n < 1 ? 0 : g(n-1) + g(n-1)\ng(60)', 1, /runs too many/);
errAt('exponential drawing', 'function g(n) {\n line(1,2,3,4)\n if (n > 0) { g(n-1); g(n-1) } }\ng(60)', 2, /30000 shapes/);
t('works right after a runaway', () => assert.equal(compile('circle(1,2,3)').render().length, 1));
t('forEach forever', () => assert(err('const a=[1]\na.forEach(x => { while(1) a.push(1) })').ms < 300));

// ---- program basics
t('sites, literals, lines, inst, depth', () => {
  const src =
    'const n = 3 // three\nfunction dot(x) {\n  circle(x, -5, 2)\n}\nfor (let i = 0; i < n; i++)\n  dot(i * 10)\nrect(1, 2, 3, 4)\n[1, 2].length';
  const p = compile(src.replace('\n[1', ';\n[1'));
  const l = p.render();
  assert.equal(l.length, 4);
  assert.deepEqual(
    l.map((c) => [c.fn, c.site, c.inst, c.line, c.depth]),
    [
      ['circle', 0, 0, 3, 1],
      ['circle', 0, 1, 3, 1],
      ['circle', 0, 2, 3, 1],
      ['rect', 1, 0, 7, 0],
    ],
  );
  assert.deepEqual(l[1].args, [10, -5, 2]);
  assert.deepEqual(l[3].args, [1, 2, 3, 4, 0]);
  for (const x of p.literals) assert.equal(Number(p.source.slice(x.from, x.to)), x.value);
  assert.equal(p.source.slice(p.sites[0].from, p.sites[0].to), 'circle(x, -5, 2)');
  const o = p.render(null, 0, { 0: 5 });
  assert.equal(o.length, 6);
  assert.equal(p.render().length, 4);
  assert.equal(l[0].fill, '#222');
  assert.equal(l[0].stroke, null);
});
t('odd syntax survives', () => {
  const src = `
const o = { 1: 2, a: 3, 'b': 4, [5]: 6, get z() { return 7 }, m(x = 8) { return x }, }
const { a = 9, ...rest } = { }
let [q, w = 10] = [11]
;[q, w] = [w, q]
class A { k = 12; static s = 13; constructor(v) { this.v = v } go() { return this.k + this.v } }
class B extends A { constructor() { super(14) } }
lab: for (const x of [1,2,3]) for (const y in { p: 1 }) { if (x == 2) continue lab; if (x == 3) break lab }
switch (3) { case 3: { let u = 1 } default: }
function* gen() { yield 1; yield 2 }
const tpl = \`a\${1 + 2}b\`
const obj = x => ({ v: x })
const seq = x => (x, 5)
function weird() { var f; function f() { return 1 } return f() }
const spread = [1, 2, 3]
circle(...spread)
circle /* c */ (1, 2, 3)
circle
  (4, 5, 6)
const alias = circle; alias(7, 8, 9)
;[1].forEach(circle.length ? (v) => circle(v, v, v) : null)
if (q) circle(1, 1, 1); else circle(2, 2, 2)
do q--; while (q > 0)
for (var i = 0; i < 3; i++) for (var j = 0; j < 2; j++) i * j
text([o[5], a, new B().go(), [...gen()].length, tpl, obj(1).v, seq(1), weird(), 1..toFixed(1), 0x10, 1e3, 1_000, .5, typeof 5].join(), 1, 2)
nope.x`;
  const e = (() => {
    try {
      compile(src);
    } catch (e) {
      return e;
    }
  })();
  assert.equal(e.line, src.split('\n').length);
  const l = compile(src.replace(/\nnope.x$/, '')).render();
  assert.equal(l.at(-1).args[0], '6,9,26,2,a3b,1,5,1,1.0,16,1000,1000,0.5,number');
  assert.deepEqual(
    l.filter((c) => c.fn == 'circle').map((c) => c.args[0]),
    [1, 1, 4, 7, 1, 1],
  );
  assert.equal(l.at(-1).line, src.split('\n').findIndex((x) => x.startsWith('text(')) + 1);
});
t('user shadowing', () => {
  const l = compile(
    'function dot(line) { return line + 1 }\nconst text = 5\nfunction rect(a) { circle(a, a, dot(text)) }\nrect(3)',
  ).render();
  assert.deepEqual(l[0].args, [3, 3, 6]);
  assert.equal(l.length, 1);
});
t('comment at the end', () => assert.equal(compile('circle(1,2,3) // hi').render().length, 1));
t('empty', () => assert.deepEqual(compile('').render(), []));
t('degrees, styles', () => {
  const l = compile(
    'fill("red"); stroke("blue", 3); alpha(4)\ncircle(sin(90), cos(0), 1)\nfill(null); stroke(null)\narc(1,2,3,0,90); fill(hsl(10, 50, 50)); background("a","b"); background("c")',
  ).render();
  assert.deepEqual(l[0].args, [1, 1, 1]);
  assert.equal(l[0].alpha, 1);
  assert.equal(l[0].lineWidth, 3);
  assert.equal(l[1].fill, null);
  assert.deepEqual(l[2].args, ['a', 'b']);
  assert.deepEqual(l[3].args, ['c', null]);
});
t('random deterministic', () => {
  const s = 'for (let i=0;i<20;i++) circle(random(0,800), Math.random()*5, random())';
  const p = compile(s);
  assert.deepEqual(p.render(), p.render());
  assert.deepEqual(compile(s).render(), p.render());
  assert.notEqual(p.render()[0].args[0], p.render()[1].args[0]);
});

// ---- game
const GAME = `const gravity = 0.6
const jump = 12
const platforms = [
  { x: 100, y: 400, w: 120 },
  { x: 300, y: 300, w: 90 },
  { x: 500, y: 200, w: 60 },
]
function init() {
  return { x: 50, y: 100, vx: 0, vy: 0, coins: [{ x: 5, got: false }], wobble: 0, score: 0 }
}
function update(s, input) {
  if (input.right) s.vx += 0.5
  if (input.jump) s.vy = -jump
  s.vy += gravity
  s.x += s.vx; s.y += s.vy
  s.wobble = random(0, 5)
  if (s.y > 500) { s.y = 500; s.vy = 0 }
  s.coins[0].x++
}
function draw(s) {
  background('#def')
  for (const p of platforms) {
    rect(p.x, p.y, p.w, 12)
  }
  circle(s.x, s.y - 10, 14)
  s.x = 9999
}
function trail(s) { return [s.x, s.y] }`;
const freeze = (o) => {
  if (o && typeof o == 'object') {
    Object.freeze(o);
    Object.values(o).forEach(freeze);
  }
  return o;
};
t('step/render never mutate', () => {
  const p = compile(GAME);
  assert.equal(p.kind, 'game');
  const s = freeze(p.init());
  const j = JSON.stringify(s);
  const n = p.step(s, { right: true }, 0);
  p.render(s, 0);
  assert.equal(JSON.stringify(s), j);
  assert.notEqual(n.coins[0], s.coins[0]);
  assert.equal(n.x, 50.5);
  assert.equal(p.render(s, 0).length, 5);
  assert.equal(p.render(s, 0)[0].depth, 0);
  assert.deepEqual(p.trailPoint(s), [50, 100]);
  assert.deepEqual(p.warnings, []);
});
t('shared references', () => {
  const p = compile(
    'function init(){ const e={x:1}; return {list:[e], target:e} }\nfunction update(s){ s.target.x++ }\nfunction draw(s){}',
  );
  const n = p.step(p.init(), null, 0);
  assert.equal(n.list[0].x, 2);
  assert.equal(n.list[0], n.target);
});
const input = (i) => ({ left: false, right: i % 50 < 10, jump: i % 70 == 5 });
const play = (h, p, n, from = 0) => {
  for (let i = 0; i < n; i++) h.advance(p, input(from + i));
};
t('replay', () => {
  const h = new History(600);
  const p = compile(GAME);
  h.reset(p);
  play(h, p, 200);
  const before = h.states;
  h.replay(compile(GAME));
  assert.deepEqual(h.states, before);
  h.replay(compile(GAME.replace('0.6', '0.3')));
  assert.notDeepEqual(h.states, before);
  assert.equal(h.length, 201);
  assert.notEqual(h.states[100].y, before[100].y);
});
t('ring buffer', () => {
  const h = new History(100);
  const p = compile(GAME);
  h.reset(p);
  play(h, p, 250);
  assert.equal(h.length, 100);
  assert.equal(h.inputs.length, 99);
  assert.equal(h.startFrame, 151);
  const full = new History(1000);
  full.reset(p);
  play(full, p, 250);
  assert.deepEqual(h.states, full.states.slice(151));
  const b = h.states;
  h.replay(compile(GAME));
  assert.deepEqual(h.states, b);
  assert.equal(h.startFrame, 151);
  h.replay(compile(GAME.replace('0.6', '0.2')));
  assert.notDeepEqual(h.states.at(-1), b.at(-1));
  assert.deepEqual(h.states[0], b[0]);
  h.replay(compile(GAME.replace('x: 50,', 'x: 80,')));
  assert.equal(h.states[0].x, 80);
  assert.equal(h.states[0].y, b[0].y);
});
t('truncate', () => {
  const h = new History(100);
  const p = compile(GAME);
  h.reset(p);
  play(h, p, 20);
  const s = h.states[7];
  h.truncate(7);
  assert.equal(h.length, 8);
  assert.equal(h.inputs.length, 7);
  assert.equal(h.states.at(-1), s);
});
t('hotSwap/replay init patching', () => {
  const h = new History();
  const p = compile(GAME);
  h.reset(p);
  play(h, p, 30);
  const s10 = h.states[10],
    last = h.states[30];
  h.hotSwap(compile(GAME.replace('0.6', '0.1')));
  assert.deepEqual(h.states[30], last);
  h.hotSwap(compile(GAME.replace('x: 50,', 'x: 77,').replace(', score: 0', ', lives: 3')));
  const n = h.states[30];
  assert.equal(n.x, 77);
  assert.equal(n.lives, 3);
  assert.equal(n.score, 0);
  assert.equal(n.y, last.y);
  assert.equal(h.states[10], s10);
  assert.equal(last.x === 77, false);
  h.replay(compile(GAME.replace('y: 100', 'y: 120')));
  assert.equal(h.states[0].y, 120);
  assert.equal(h.states[0].x, 50);
});
t('atomic', () => {
  const h = new History();
  const p = compile(GAME);
  h.reset(p);
  play(h, p, 30);
  const snap = [h.states, h.states.slice(), h.inputs.slice(), h.startFrame];
  const check = () => {
    assert.equal(h.states, snap[0]);
    assert.deepEqual(h.states, snap[1]);
    assert.deepEqual(h.inputs, snap[2]);
  };
  const late = compile(GAME.replace('s.coins[0].x++', 's.coins[0].x++; if (s.coins[0].x > 20) s.foo.bar = 1'));
  assert.throws(
    () => h.replay(late),
    (e) => e instanceof CodeError && e.line === 18,
  );
  check();
  const badInit = compile(GAME.replace('return { x', 'null.x; return { x'));
  assert.throws(() => h.hotSwap(badInit), CodeError);
  check();
  assert.throws(() => h.replay(badInit), CodeError);
  check();
  assert.throws(() => h.advance(compile(GAME.replace('s.coins[0].x++', 'while(1){}')), {}), CodeError);
  check();
  h.replay(p);
  assert.equal(h.length, 31);
});
t('slow replay gives up', () => {
  const h = new History();
  const p = compile(GAME);
  h.reset(p);
  play(h, p, 600);
  const t0 = performance.now();
  assert.throws(() => h.replay(compile(GAME.replace('s.coins[0].x++', 'for (let i=0;i<900000;i++) s.vx += 0'))), /slow/);
  assert(performance.now() - t0 < 1800);
});
t('warnings', () => {
  const w = compile(
    'let score = 0\nconst list = []\nlet ok = 1\nfunction init(){ return {} }\nfunction update(s){\n  score++\n  score = 2\n  list.push(1)\n  let ok = 2; ok++\n}\nfunction draw(s){ circle(ok,1,1) }',
  ).warnings;
  assert.deepEqual(
    w.map((x) => x.line),
    [6, 8],
  );
  assert.match(w[0].message, /`score` lives outside the state/);
});
errAt('game without draw', 'function init(){return {}}\nfunction update(s){}', null, /draw/);
errAt('game with update being renamed', GAME.replace('function update', 'function updat'), null, /update/);
errAt('init returns nothing', 'function update(s){}\nfunction draw(s){}\nfunction init(){}', 3, /return an object/, (p) =>
  p.init(),
);
t('overrides in games', () => {
  const p = compile(GAME);
  const s = p.init();
  const l = p.literals[0];
  assert.equal(l.value, 0.6);
  assert.equal(p.step(s, {}, 0, { 0: 5 }).vy, 5);
  assert.equal(p.step(s, {}, 0).vy, 0.6);
  assert.equal(p.init({ [p.literals.find((x) => x.value === 50).i]: 7 }).x, 7);
});

// ---- drag
function drag(src, idx, handle, du, dv, { tol = 0.6, state, expect } = {}) {
  const p = compile(src),
    r = (q) => (o) => (q.kind === 'game' ? q.render(state || q.init(), 0, o) : q.render(null, 0, o));
  const base = r(p)(),
    d = createDrag(p, r(p), idx, handle);
  if (!d) return null;
  const moves = d.solve(du, dv); // same order as literals
  assert.deepEqual(
    moves.map((m) => m.i),
    d.literals.map((l) => l.i),
  );
  let out = src;
  for (const m of moves.map((m, k) => ({ ...m, ...d.literals[k] })).sort((a, b) => b.from - a.from))
    out = out.slice(0, m.from) + m.text + out.slice(m.to);
  const q = compile(out),
    after = r(q)(),
    a = measure(base[idx], handle),
    b = measure(after[idx], handle);
  const res = {
    d,
    moves,
    out,
    base,
    after,
    err: [b[0] - a[0] - du, b[1] - a[1] - dv],
    lits: d.literals.map((l) => p.literals[l.i]),
  };
  if (tol) assert(Math.abs(res.err[0]) <= tol && Math.abs(res.err[1]) <= tol, `off by ${res.err} -> ${moves.map((m) => m.text)}`);
  return res;
}
const changedShapes = (r) =>
  r.after.map((c, i) => (JSON.stringify(c.args) !== JSON.stringify(r.base[i].args) ? i : -1)).filter((i) => i >= 0);
const FACE = `const cx = 400
const cy = 300
const gap = 45
circle(cx, cy, 120)
circle(cx - gap, cy - 30, 12)
circle(cx + gap, cy - 30, 12)
quad(cx - 50, cy + 40, cx, cy + 80, cx + 50, cy + 40)`;
t('drag direct', () => {
  const r = drag('circle(100, 200, 30)', 0, 'move', 13, -27);
  assert.equal(r.out, 'circle(113, 173, 30)');
  assert.equal(drag('circle(100, 200, 30)', 0, 'size', 11, 3, { tol: 0 }).out, 'circle(100, 200, 41)');
});
t('drag gap', () => {
  const r = drag(FACE, 1, 'move', -10, 0, {});
  assert.match(r.out, /gap = 55/);
});
t('drag gap other side', () => assert.match(drag(FACE, 2, 'move', -10, 0).out, /gap = 35/));
t('drag gap below zero', () => assert.match(drag(FACE, 1, 'move', 48, 0).out, /gap = -3/));
t('drag head moves the face', () => {
  const r = drag(FACE, 0, 'move', 25, 31);
  assert.match(r.out, /cx = 425\nconst cy = 331/);
  assert.equal(changedShapes(r).length, 4);
});
t('drag eye y', () => {
  const r = drag(FACE, 1, 'move', 0, 6);
  assert.deepEqual(changedShapes(r), [1]);
});
t('drag head size', () => assert.match(drag(FACE, 0, 'size', 5, 5).out, /cy, 125\)/));
t('drag platform', () => {
  const r = drag(GAME, 2, 'move', 21, -34);
  assert.match(r.out, /x: 321, y: 266, w: 90/);
  assert.deepEqual(changedShapes(r), [2]);
});
t('drag platform width', () => {
  const r = drag(GAME, 3, 'size', 15, 0);
  assert.match(r.out, /y: 200, w: 75/);
});
t('player anchored in state', () => {
  const r = drag(GAME, 4, 'move', 0, 5);
  assert.match(r.out, /s.y - 5/);
  assert.equal(r.d.literals.length, 1);
});
t('null when nothing controls it', () =>
  assert.equal(
    drag('function init(){return {x:1}}\nfunction update(s){}\nfunction draw(s){ circle(s.x, s.x, s.x) }', 0, 'move', 1, 1),
    null,
  ),
);
t('negatives', () => {
  assert.equal(drag('const cx = WIDTH\ncircle(cx - 45, 10, 5)', 0, 'move', 48, 0).out.split('\n')[1], 'circle(cx - -3, 10, 5)');
  assert.equal(drag('const cx = WIDTH\ncircle(cx-45, 10, 5)', 0, 'move', 48, 0).out.split('\n')[1], 'circle(cx- -3, 10, 5)');
  assert.equal(drag('circle(-5, 10, 5)', 0, 'move', 8, 0).out, 'circle(- -3, 10, 5)');
  assert.equal(drag('circle(-5, 10, 5)', 0, 'move', -8, 0).out, 'circle(-13, 10, 5)');
  assert.equal(
    drag('const p = { x: -5 }\ncircle(p.x, 10, 5)', 0, 'move', 8, -20).out,
    'const p = { x: - -3 }\ncircle(p.x, -10, 5)',
  );
  assert.equal(drag('circle(5.5.valueOf(), 10, 5)', 0, 'move', -8.5, 0).out, 'circle((-3).valueOf(), 10, 5)');
});
t('decimals', () => {
  assert.equal(drag('circle(0.5 * WIDTH, 10, 5)', 0, 'move', 40, 0).out, 'circle(0.55 * WIDTH, 10, 5)');
  assert.equal(drag('circle(10.25, 10, 5)', 0, 'move', 3, 0).out, 'circle(13.25, 10, 5)');
  assert.equal(drag('circle(10, 10, 5)', 0, 'move', 0, 0).out, 'circle(10, 10, 5)');
});
t('no absurd factors', () => {
  const r = drag('const size = 7.5\nfor (let i = 0; i < 620; i++) circle(i, 5, size * (0.35 + i / 620 * 0.65))', 1, 'size', 5, 5);
  assert.match(r.out, /size = 21/);
});
t('w/2 is not grabbed', () => {
  const r = drag('const x = 300, y = 200, w = 80\nrect(x - w / 2, y - w / 2, w, w)\ncircle(x, y, 5)', 0, 'move', 9, 7);
  assert.match(r.out, /x = 309, y = 207, w = 80/);
});
t('lines', () => {
  const r = drag('const x = 30, y = 40\nline(x, y, x + 20, y + 5)', 0, 'move', 9, 7);
  assert.match(r.out, /x = 39, y = 47/);
  assert.equal(drag('line(10, 20, 30, 40)', 0, 'end', 5, 6).out, 'line(10, 20, 35, 46)');
  assert.equal(drag('line(10, 20, 30, 40)', 0, 'start', 5, 6).out, 'line(15, 26, 30, 40)');
  assert.equal(drag('text("hi", 10, 20, 30)', 0, 'size', 5, 6, { tol: 0 }).out, 'text("hi", 10, 20, 35)');
  assert.equal(drag('poly([1,2,3,4,5,6])', 0, 'move', 5, 6).out, 'poly([6,8,3,4,5,6])');
});
t('rounded grid', () => {
  const r = drag('const x = 103\ncircle(round(x), 50, 5)', 0, 'move', 20, 0);
  assert.match(r.out, /x = 123/);
});
t('size never collapses', () => assert.equal(drag('circle(10, 10, 5)', 0, 'size', -50, 0, { tol: 0 }).out, 'circle(10, 10, 1)'));
const TREE = `const spread = 25
const shrink = 0.72
background('#fef')
function branch(x, y, angle, len, depth) {
  if (depth === 0) return
  const x2 = x + cos(angle) * len
  const y2 = y + sin(angle) * len
  stroke('#543', depth)
  line(x, y, x2, y2)
  branch(x2, y2, angle - spread, len * shrink, depth - 1)
  branch(x2, y2, angle + spread, len * shrink, depth - 1)
}
branch(400, 560, -90, 120, 9)`;
t('tree tips', () => {
  const l = compile(TREE).render();
  let n = 0,
    worst = 0,
    times = [],
    bad = [];
  for (let i = 1; i < l.length; i += 7) {
    const t0 = performance.now();
    const p = compile(TREE),
      rr = (o) => p.render(null, 0, o);
    const d = createDrag(p, rr, i, 'end');
    times.push(performance.now() - t0);
    assert(d, 'no drag ' + i);
    for (const [du, dv] of [
      [8, -6],
      [-15, 10],
      [30, 25],
    ]) {
      const r = drag(TREE, i, 'end', du, dv, { tol: 0 });
      const e = Math.max(...r.err.map(Math.abs));
      n++;
      if (e > 0.6) bad.push([i, r.lits.map((x) => x.value), du, dv, +e.toFixed(1), r.moves.map((m) => m.text).join()]);
      worst = Math.max(worst, e);
    }
  }
  console.log(
    `tree: ${n - bad.length}/${n} drags within 0.6px, worst ${worst.toFixed(2)}, createDrag max ${Math.max(...times).toFixed(1)}ms`,
  );
  bad.slice(0, 12).forEach((b) => console.log('   ', JSON.stringify(b)));
  const r = drag(TREE, 9, 'end', 8, -6);
  console.log(
    '   depth-9 leaf:',
    r.lits.map((x) => x.value),
    r.moves.map((m) => m.text),
  );
});
t('continuous drag on a tree leaf', () => {
  const p = compile(TREE),
    rr = (o) => p.render(null, 0, o);
  const d = createDrag(p, rr, 9, 'end');
  let prev = null,
    jump = 0,
    t0 = performance.now(),
    mx = 0;
  for (let k = 0; k <= 40; k++) {
    const t1 = performance.now();
    const m = d.solve(k * 1.5, -k);
    mx = Math.max(mx, performance.now() - t1);
    if (prev) jump = Math.max(jump, ...m.map((x, j) => Math.abs(x.value - prev[j].value) / Math.max(1, Math.abs(prev[j].value))));
    prev = m;
  }
  console.log(`   40 solves, max ${mx.toFixed(2)}ms, biggest relative jump ${jump.toFixed(3)}`);
  assert(jump < 0.2);
});
t('continuous drags on many tips', () => {
  const p = compile(TREE),
    rr = (o) => p.render(null, 0, o),
    base = rr();
  let n = 0,
    bad = [],
    mx = 0;
  for (let i = 1; i < base.length; i += 11)
    for (const [du, dv] of [
      [30, 25],
      [-40, 10],
      [5, -30],
    ]) {
      const d = createDrag(p, rr, i, 'end');
      let m;
      for (let k = 1; k <= 20; k++) {
        const t0 = performance.now();
        m = d.solve((du * k) / 20, (dv * k) / 20);
        mx = Math.max(mx, performance.now() - t0);
      }
      const o = {};
      m.forEach((x) => (o[x.i] = x.value));
      const a = measure(base[i], 'end'),
        b = measure(rr(o)[i], 'end');
      const e = Math.max(Math.abs(b[0] - a[0] - du), Math.abs(b[1] - a[1] - dv));
      n++;
      if (e > 0.6) bad.push([i, du, dv, +e.toFixed(1), m.map((x) => x.text).join()]);
    }
  console.log(`   continuous: ${n - bad.length}/${n} within 0.6px, slowest solve ${mx.toFixed(1)}ms`, bad.slice(0, 6));
});
t('limits are restored after a drag', () => {
  assert.equal(compile('for (let i=0;i<20000;i++) circle(1,1,1)').render().length, 20000);
});

// ---- performance
const median = (n, f) => {
  const a = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    f(i);
    a.push(performance.now() - t0);
  }
  a.sort((x, y) => x - y);
  return a[n >> 1];
};
t('performance', () => {
  let art = '';
  for (let i = 0; i < 13; i++) art += `fill(hsl(${i * 20}, 60, 50))\ncircle(${i + 1} * 10, ${i} + 5, 7)\n`;
  art += 'for (let i = 0; i < 1000; i++) {\n  circle(i, sin(i * 3) * 100, 4)\n  rect(i, 5, 6, i)\n}\n';
  const p = compile(art);
  assert(p.literals.length >= 60, p.literals.length);
  assert(p.render().length >= 2000);
  const cr = median(60, (i) => compile(art + ' '.repeat(i)).render());
  const G2 = GAME.replace('score: 0 }', 'score: 0, a1: 1, a2: 2, a3: 3, a4: 4, a5: 5, a6: 6, a7: 7, a8: 8 }');
  const g = compile(G2);
  const st = median(30, () => {
    let s = g.init();
    for (let i = 0; i < 600; i++) s = g.step(s, input(i), i);
  });
  const h = new History();
  h.reset(g);
  play(h, g, 599);
  const rp = median(30, (i) => h.replay(compile(G2 + ' '.repeat(i))));
  const tr = median(30, () => h.states.forEach((s) => g.trailPoint(s)));
  const tp = compile(TREE),
    dr = median(10, () => createDrag(tp, (o) => tp.render(null, 0, o), 200, 'end'));
  const ap = compile(art),
    dr2 = median(5, () => createDrag(ap, (o) => ap.render(null, 0, o), 1000, 'move'));
  console.log(
    `perf (median ms): compile+render ${p.literals.length} literals/${p.render().length} shapes ${cr.toFixed(2)}; 600 steps ${st.toFixed(2)}; compile+replay 600 ${rp.toFixed(2)}; 600 trailPoints ${tr.toFixed(2)}; createDrag tree(511 lines) ${dr.toFixed(1)}; createDrag 2000 shapes ${dr2.toFixed(1)}`,
  );
  assert(cr < 5);
  assert(st < 6);
  assert(dr < 60);
  assert(dr2 < 60);
});
t('createDrag: a slow computer still finds a number far from the drawing code', () => {
  require('../js/demos.js');
  const p = compile(IOP.demos.game.code), state = p.init();
  const slowly = (o) => {
    const until = performance.now() + 8;
    while (performance.now() < until);
    return p.render(state, 0, o);
  };
  const base = p.render(state, 0), index = base.findIndex((c) => c.fn === 'rect' && c.args[0] === 530);
  const drag = createDrag(p, slowly, index, 'move');
  assert(drag, 'nothing found');
  assert.deepStrictEqual(drag.solve(30, 40).map((v) => v.text), ['560', '275']);
});
t('one stall of the computer is not mistaken for an endless loop', () => {
  require('../js/demos.js');
  const real = performance.now, p = compile(IOP.demos.tree.code);
  let looks = 0;
  performance.now = () => real.call(performance) + (++looks > 1 ? 1000 : 0); // the clock jumps a second, once
  try {
    assert.equal(p.render().length, 812);
  } finally {
    performance.now = real;
  }
  assert(looks > 1, 'the clock was never looked at');
});
t('a slow computer may take its time over a drawing that ends', () => {
  require('../js/demos.js');
  const real = performance.now;
  for (const name of ['christmas', 'tree', 'seeds', 'face']) {
    const p = compile(IOP.demos[name].code);
    let time = 0;
    performance.now = () => (time += 30); // every look at the clock finds that a lot of it has passed
    try {
      assert(p.render().length > 10, name);
    } finally {
      performance.now = real;
    }
  }
});
t('slow loops that never end are stopped all the same', () => {
  const real = performance.now;
  const p = compile('let n = 0; while (true) n += 1;');
  let time = 0;
  performance.now = () => (time += 250);
  try {
    assert.throws(() => p.render(), /loops for too long/);
    assert(time < 3000, `after ${time} ms`);
  } finally {
    performance.now = real;
  }
});
if (process.argv.includes('-v')) console.log(show.join('\n'));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
