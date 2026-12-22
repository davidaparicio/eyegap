// The canvas: painting, fitting, hit testing, dragging and touch. Shapes are made by hand, without the engine.
const { launch, canTouch, hearsOutside } = require('./browser');
const D = __dirname + '/';
let bad = 0;
const J = JSON.stringify;
const ok = (c, m) => {
  if (!c) bad++;
  console.log((c ? 'ok   ' : 'FAIL ') + m);
};
(async () => {
  const b = await launch();
  for (const dpr of [1, 1.5, 2]) {
    const p = await b.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: dpr });
    p.on('pageerror', (e) => ok(false, 'pageerror ' + e));
    await p.goto('file://' + D + 'stage.html');
    for (const [w, h] of [
      [800, 600],
      [333.3, 650.7],
      [901.7, 301.3],
      [37.5, 20.2],
      [4, 4],
    ]) {
      const r = await p.evaluate(
        async ([w, h]) => {
          box.style.width = w + 'px';
          box.style.height = h + 'px';
          box.style.margin = '10.3px';
          stage.show(scene(0), {});
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          stage.show([C('background', ['#00ff00', null]), C('circle', [400, 300, 280], { fill: '#0000ff' })], {});
          const W = c.width,
            H = c.height;
          const d = c.getContext('2d').getImageData(0, 0, W, H).data;
          let edge = true;
          const chk = (x, y) => {
            const i = (y * W + x) * 4;
            if (d[i] || (d[i + 1] !== 255 && w > 40) || (d[i + 2] && w > 40)) edge = false;
          };
          for (let x = 0; x < W; x++) {
            chk(x, 0);
            chk(x, H - 1);
          }
          for (let y = 0; y < H; y++) {
            chk(0, y);
            chk(W - 1, y);
          }
          const m = (Math.floor(H / 2) * W + Math.floor(W / 2)) * 4;
          const q = c.getBoundingClientRect(),
            t = stage.toLogical(q.left + q.width / 2, q.top + q.height / 2);
          return { W, H, edge, mid: [d[m], d[m + 1], d[m + 2]], t };
        },
        [w, h],
      );
      ok(Math.abs(r.W - w * dpr) <= 1 && Math.abs(r.H - h * dpr) <= 1, `dpr${dpr} ${w}x${h} -> ${r.W}x${r.H}`);
      ok(r.edge, '  bleeds to all edges');
      ok(r.mid[2] === 255, '  centred');
      ok(Math.abs(r.t.x - 400) < 0.01 && Math.abs(r.t.y - 300) < 0.01, '  toLogical centre');
    }
    await p.close();
  }
  const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
  p.on('pageerror', (e) => ok(false, 'pageerror ' + e));
  await p.goto('file://' + D + 'stage.html');
  await p.evaluate(() => stage.show(all()));
  // leaks: every command must look the same whatever ran before it
  const leak = await p.evaluate(() => {
    const g = c.getContext('2d'),
      L = all().slice(1),
      out = [];
    const snap = (pre, cmd) => {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.setLineDash([]);
      g.globalAlpha = 1;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, 800, 600);
      for (const q of pre) S.paint(g, q);
      g.globalAlpha = 1;
      g.fillStyle = '#fff';
      g.save();
      g.fillRect(0, 0, 800, 600);
      g.restore();
      S.paint(g, cmd);
      const d = g.getImageData(0, 0, 800, 600).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] * 7 + d[i + 1] * 3 + d[i + 2]) | 0;
      return h;
    };
    const odd = [
      C('text', ['x', 0, 0, 9], { alpha: 0.1, fill: 'red' }),
      C('rect', [0, 0, 5, 5, 0], { stroke: 'blue', lineWidth: 20, alpha: 0.2 }),
      C('background', ['red', 'blue'], { alpha: 0.3 }),
      C('line', [0, 0, 1, 1], { alpha: NaN, lineWidth: -3, stroke: 'nonsense' }),
    ];
    for (const cmd of L) if (snap([], cmd) !== snap(odd, cmd)) out.push(cmd.fn);
    return { out, dash: g.getLineDash().length };
  });
  ok(!leak.out.length, 'no state leaks ' + leak.out);
  const mis = await p.evaluate(() => {
    stage.show(
      [
        C('background', ['#ffffff', null]),
        C('rect', [0, 0, 50, 50, 0], { fill: '#ff0000' }),
        C('rect', [100, 100, 50, 50, 0], { fill: 'tomat' }),
        C('circle', [300, 300, -30]),
        C('rect', [500, 500, -40, -40, 9]),
        C('poly', [[]]),
        C('poly', [[1, 2]]),
        C('text', ['', 1, 1, 10]),
        C('text', [12, 1, 1, -10]),
        C('background', ['oops', 'nope']),
      ],
      { limit: 9 },
    );
    const r = [px(120, 120), px(300, 300), px(480, 480)];
    stage.show([], {});
    stage.show([C('background', ['#000', '#fff'])], { limit: 0 });
    r.push(px(5, 5));
    stage.show([C('background', ['#000', '#fff'])]);
    r.push(px(5, 0), px(5, 599));
    return r;
  });
  ok(
    JSON.stringify(mis).replace('[0,0,0]', '[1,1,1]') === '[[34,34,34],[34,34,34],[34,34,34],[255,255,255],[1,1,1],[255,255,255]]',
    'bad colours, negatives, limit 0, gradient ' + JSON.stringify(mis),
  );
  // hit tests
  const hits = await p.evaluate(() => {
    const t = [];
    const T = (n, a, b) => t.push([n, a === b]);
    let L = C('line', [100, 100, 300, 100], { stroke: 'red' });
    T('line tol', S.hit(L, 200, 108, 9), true);
    T('line miss', S.hit(L, 200, 111, 9), false);
    T('line past end', S.hit(L, 315, 100, 9), false);
    const E = C('ellipse', [400, 300, 100, 20, 45]);
    T('rot in', S.hit(E, 460, 360, 0), true);
    T('rot out', S.hit(E, 460, 240, 0), false);
    T('rot stroke-only centre', S.hit({ ...E, fill: null, stroke: 'red' }, 400, 300, 3), false);
    T('rot stroke-only tip', S.hit({ ...E, fill: null, stroke: 'red' }, 470.7, 370.7, 3), true);
    T('invisible', S.hit(C('circle', [0, 0, 50], { fill: null }), 0, 0, 5), false);
    T('alpha0', S.hit(C('circle', [0, 0, 50], { alpha: 0 }), 0, 0, 5), false);
    T('arc gap', S.hit(C('arc', [0, 0, 50, 0, 90], { stroke: 'red' }), -50, 0, 5), false);
    T('arc on', S.hit(C('arc', [0, 0, 50, 0, 90], { stroke: 'red' }), 35, 35, 2), true);
    T('arc neg sweep', S.hit(C('arc', [0, 0, 50, 0, -90], { stroke: 'red' }), 35, -35, 2), true);
    T('chord fill', S.hit(C('arc', [0, 0, 50, 0, 180]), 0, 20, 0), true);
    T('poly concave out', S.hit(C('poly', [[0, 0, 50, 40, 100, 0, 50, 100]]), 50, 20, 0), false);
    T('poly in', S.hit(C('poly', [[0, 0, 50, 40, 100, 0, 50, 100]]), 50, 60, 0), true);
    T('rect corner', S.hit(C('rect', [0, 0, 100, 100, 50]), 5, 5, 0), false);
    T('quad', S.hit(C('quad', [0, 0, 50, 100, 100, 0], { stroke: 'red' }), 50, 50, 2), true);
    T('text', S.hit(C('text', ['hello', 0, 50, 20]), 20, 45, 0), true);
    // agreement of hit() with painted pixels
    const g = c.getContext('2d');
    for (const cmd of all().slice(1)) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, 800, 600);
      S.paint(g, { ...cmd, alpha: 1 });
      const d = g.getImageData(0, 0, 800, 600).data;
      let bad = 0;
      const b = S.bounds(cmd);
      for (let y = 1; y < 600; y += 1)
        for (let x = 1; x < 800; x += 1) {
          const i = (y * 800 + x) * 4,
            on = d[i] + d[i + 1] + d[i + 2] < 764;
          if (on && (x + 0.5 < b[0] - 1 || x + 0.5 > b[2] + 1 || y + 0.5 < b[1] - 1 || y + 0.5 > b[3] + 1)) bad += 100;
          if (cmd.fn !== 'text' && !(cmd.fn === 'rect' && cmd.args[4] === 0) && Math.abs(x - cmd.args[0]) < 900) {
            const h1 = S.hit(cmd, x + 0.5, y + 0.5, 1),
              h0 = S.hit(cmd, x + 0.5, y + 0.5, -1);
            if ((on && !h1) || (h0 && !on)) bad++;
          }
        }
      if (bad) t.push([`pixels vs hit ${cmd.fn} fill=${cmd.fill} stroke=${cmd.stroke} ${cmd.lineWidth}: ${bad}`, false]);
    }
    return t;
  });
  for (const [m, o] of hits) ok(o, 'hit ' + m);
  // gestures at scale 0.5 with offset
  await p.evaluate(() => {
    box.style.cssText = 'width:400px;height:500px;margin:20px';
    stage.resize();
    window.L = scene(0);
    stage.show(L, { grabbable: true });
    log = [];
  });
  const at = (x, y) => [20 + x / 2, 20 + 100 + y / 2];
  const lg = () =>
    p.evaluate(() => {
      const l = log;
      log = [];
      return l;
    });
  await p.mouse.move(...at(145, 455));
  let l = await lg();
  ok(J(l) === '[["hover",3,"move"]]', 'hover rect ' + J(l));
  ok((await p.evaluate(() => c.style.cursor)) === 'grab', 'cursor grab');
  await p.mouse.down();
  await p.mouse.move(...at(147, 455));
  await p.mouse.move(...at(245, 435), { steps: 2 });
  ok((await p.evaluate(() => c.style.cursor)) === 'grabbing', 'cursor grabbing');
  await p.mouse.move(...at(-300, -900));
  await p.mouse.up();
  l = await lg();
  ok(l[0][0] === 'grab' && l[0][2] === 'move' && Math.abs(l[0][3] - 145) <= 1, 'grab ' + J(l[0]));
  ok(!l.some((e) => e[0] === 'drag' && Math.hypot(e[1], e[2]) < 4), 'slop');
  ok(
    l.some((e) => e[0] === 'drag' && Math.abs(e[1] - 100) < 0.01 && Math.abs(e[2] + 20) < 0.01),
    'dx,dy total since grab',
  );
  if (hearsOutside) ok(l.filter((e) => e[0] === 'drop').length === 1 && l.some((e) => Math.abs(e[1] + 445) <= 1), 'drag outside element, single drop');
  await p.mouse.move(...at(145, 455));
  if (!hearsOutside) ok((await lg()).filter((e) => e[0] === 'drop').length === 1, 'a release nobody saw still drops');
  await p.mouse.move(...at(172, 482));
  l = await lg();
  ok(l.at(-1)[2] === 'size' && (await p.evaluate(() => c.style.cursor)) === 'nwse-resize', 'size handle ' + J(l));
  await p.mouse.move(...at(590, 425));
  await lg();
  await p.mouse.move(...at(490, 450));
  l = await lg();
  ok(J(l) === '[["hover",5,"start"]]', 'line start handle ' + J(l));
  await p.mouse.move(...at(360, 300));
  await lg();
  for (let i = 1; i <= 10; i++) await p.mouse.move(...at(360 + 9 * i, 300 + 4 * i));
  l = await lg();
  ok(J(l) === '[["hover",4,"size"]]', 'ellipse handle reachable ' + J(l));
  await p.mouse.move(...at(20, 560));
  l = await lg();
  ok(l.at(-1)[1] === 1, 'ground not hoverable? ' + J(l));
  await p.evaluate(() => {
    allow = false;
  });
  await p.mouse.move(...at(145, 455));
  await p.mouse.down();
  ok((await p.evaluate(() => c.style.cursor)) === 'not-allowed', 'refused grab');
  await p.mouse.move(...at(245, 455));
  await p.mouse.up();
  l = await lg();
  ok(!l.some((e) => e[0] === 'drag' || e[0] === 'drop'), 'no drag after refusal');
  await p.evaluate(() => {
    allow = true;
  });
  const top = await p.evaluate(() => {
    log = [];
    stage.show(
      [
        C('circle', [400, 300, 100]),
        C('circle', [420, 300, 50]),
        C('circle', [400, 300, 3], { fill: null, stroke: 'red' }),
        C('rect', [0, 0, 800, 600, 0], { alpha: 0.2 }),
      ],
      { grabbable: true },
    );
    return 1;
  });
  await p.mouse.move(...at(420, 320));
  l = await lg();
  ok(l.at(-1)[1] === 1, 'topmost wins, wash skipped ' + J(l));
  await p.mouse.move(...at(400, 303));
  l = await lg();
  ok(l.at(-1)[1] === 2, 'tiny shape on top ' + J(l));
  await p.evaluate(() => {
    log = [];
    stage.show(scene(0), { grabbable: false });
  });
  await p.mouse.move(...at(145, 455));
  l = await lg();
  ok(J(l) === '[["hover",null,null]]', 'not grabbable ' + J(l));
  // resting pointer & re-render
  await p.evaluate(() => {
    log = [];
    stage.show(L, { grabbable: true });
  });
  l = await lg();
  ok(J(l) === '[["hover",3,"move"]]', 'hover appears under resting pointer ' + J(l));
  await p.evaluate(() => {
    const M = L.slice();
    M.splice(1, 0, C('circle', [10, 10, 5]));
    stage.show(M, { grabbable: true });
  });
  l = await lg();
  ok(J(l) === '[]', 'same shape, new index -> silent ' + J(l));
  // overlays
  for (const d of [0, 1])
    for (const [nm, o] of Object.entries({
      hover: 'hover',
      sites: 'sites',
      current: 'current',
      trail: 'trail',
      before: 'before',
    })) {
      await p.mouse.move(990, 690);
      await p.evaluate(
        ([d, nm]) => {
          box.style.cssText = 'width:800px;height:600px;margin:0';
          stage.resize();
          const L = scene(d);
          const o = { grabbable: true };
          if (nm === 'sites') o.sites = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9].slice(1));
          if (nm === 'current') o.current = 5;
          if (nm === 'trail') o.trail = { points: trail(9), at: 60, before: null };
          if (nm === 'before') o.trail = { points: trail(11.5), at: 75, before: trail(9) };
          stage.show(L, o);
        },
        [d, nm],
      );
      if (nm === 'hover') await p.mouse.move(360, 300);
    }
  // tree
  await p.evaluate(() => {
    n = 0;
    const L = [C('background', ['#faf6ee', null])];
    let i = 0;
    (function b(x, y, l, a, d) {
      if (!d) return;
      const X = x + Math.cos(a) * l,
        Y = y + Math.sin(a) * l;
      L.push(C('line', [x, y, X, Y], { stroke: '#5b4636', lineWidth: d * 1.4, site: 'b', inst: i++ }));
      b(X, Y, l * 0.76, a - 0.4, d - 1);
      b(X, Y, l * 0.76, a + 0.36, d - 1);
    })(400, 590, 130, -Math.PI / 2, 10);
    stage.show(L, { sites: new Set(['b']) });
  });
  await p.evaluate(() => {
    const L = [C('background', ['#1a1a2e', null])];
    for (let i = 0; i < 60; i++) {
      L.push(
        C('circle', [60 + (i % 12) * 60, 80 + ((i / 12) | 0) * 70, 22], { fill: `hsl(${i * 6},60%,55%)`, site: 'd', inst: i }),
      );
      L.push(C('text', ['ab', 50 + (i % 12) * 60, 86 + ((i / 12) | 0) * 70, 18], { fill: '#fff', site: 't', inst: i }));
    }
    L.push(C('rect', [300, 200, 150, 100, 0], { fill: '#fff' }));
    stage.show(L, { sites: new Set(['d']) });
  });
  // perf
  const perf = await p.evaluate(() => {
    const L = [C('background', ['#fff', '#eee'])],
      f = ['circle', 'ellipse', 'rect', 'line', 'quad', 'arc', 'poly', 'text'];
    for (let i = 0; i < 3000; i++) {
      const x = Math.random() * 760,
        y = Math.random() * 560,
        k = f[i % 8];
      const a = {
        circle: [x, y, 12],
        ellipse: [x, y, 15, 8, i],
        rect: [x, y, 20, 14, i % 3 ? 0 : 4],
        line: [x, y, x + 20, y + 9],
        quad: [x, y, x + 10, y + 20, x + 20, y],
        arc: [x, y, 10, 0, 200],
        poly: [[x, y, x + 12, y + 4, x + 3, y + 14]],
        text: ['a' + (i % 50), x, y, 12],
      }[k];
      L.push(C(k, a, { fill: `hsl(${i % 360},60%,50%)`, stroke: i % 2 ? '#333' : null, lineWidth: 2, alpha: i % 5 ? 1 : 0.5 }));
    }
    const q = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    const run = (o, g) => {
      const t = [];
      for (let i = 0; i < 40; i++) {
        const s = performance.now();
        stage.show(L, o);
        if (g) px(0, 0);
        t.push(performance.now() - s);
      }
      return +q(t).toFixed(2);
    };
    const s = performance.now();
    for (let i = 0; i < 200; i++) stage.show(L.slice(0, 1), {});
    const r = { show: run({ grabbable: true }), raster: run({}, 1), sitesAll: run({ sites: new Set(L.map((x) => x.site)) }) };
    return r;
  });
  console.log(perf);
  if (canTouch) await touch(b);
  else console.log('skipped: touch');
  console.log(bad ? bad + ' FAILED' : 'ALL OK');
  await b.close();
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

async function touch(b) {
  const cx = await b.newContext({ viewport: { width: 800, height: 700 }, hasTouch: true, isMobile: true });
  const t = await cx.newPage();
  await t.goto('file://' + D + 'stage.html');
  await t.evaluate(() => {
    stage.show(scene(0), { grabbable: true });
    log = [];
  });
  const s = await cx.newCDPSession(t);
  const sw = async (x, y, dx, dy) => {
    await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 10; i++) {
      await s.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }],
      });
      await t.waitForTimeout(16);
    }
    await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await t.waitForTimeout(200);
  };
  await sw(145, 455, 20, -150);
  let tl = await t.evaluate(() => [log, scrollY]);
  ok(
    tl[1] === 0 && tl[0].some((e) => e[0] === 'drag' && e[2] === -150) && tl[0].at(-1)[0] === 'drop',
    'touch drag on shape, no scroll ' + J(tl[0].slice(0, 2)) + J(tl[0].slice(-2)) + tl[1],
  );
  await t.evaluate(() => {
    log = [];
  });
  await sw(185, 488, 40, 30);
  tl = await t.evaluate(() => [log, scrollY]);
  ok(tl[0][0] && tl[0].some((e) => e[0] === 'grab' && e[2] === 'size'), 'touch: selected shape handle ' + J(tl[0].slice(0, 2)));
  await t.evaluate(() => {
    log = [];
  });
  await sw(300, 400, 0, -150);
  tl = await t.evaluate(() => [log, scrollY]);
  ok(tl[1] > 100 && !tl[0].some((e) => e[0] === 'grab'), 'touch beside shape scrolls ' + J(tl));
}
