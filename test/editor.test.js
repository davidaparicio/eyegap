// Number scrubbing and the rest of the editor, driven with a real mouse, keyboard and touch.
const { launch, canTouch, hearsOutside } = require('./browser');
const assert = require('assert');
const T = __dirname,
  U = 'file://' + T + '/editor.html';
let pass = 0,
  fail = 0;
(async () => {
  const b = await launch();
  let ctx = await b.newContext({ viewport: { width: 1000, height: 640 } }),
    page;
  const errs = [];
  async function fresh(text, c = ctx) {
    if (page) await page.close();
    page = await c.newPage();
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(U);
    await page.evaluate((t) => ed.open('a', t), text);
  }
  const val = () => page.evaluate(() => ed.getValue());
  const st = () =>
    page.evaluate(() => ({
      v: ed.getValue(),
      focus: ed.hasFocus(),
      cur: ed.cm.getCursor(),
      sel: ed.cm.getSelection(),
      undo: ed.cm.historySize(),
      changes,
      scr: document.body.className,
      active: document.activeElement.tagName,
      log,
    }));
  const at = (line, ch) =>
    page.evaluate(
      ([l, c]) => {
        const a = ed.cm.charCoords({ line: l, ch: c }, 'window'),
          z = ed.cm.charCoords({ line: l, ch: c + 1 }, 'window');
        return { x: (a.left + z.left) / 2, y: (a.top + a.bottom) / 2 };
      },
      [line, ch],
    );
  async function drag(line, ch, dx, { steps = 10, up = true, dy = 0 } = {}) {
    const p = await at(line, ch);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + dx, p.y + dy, { steps });
    if (up) await page.mouse.up();
    return p;
  }
  async function t(name, f) {
    try {
      await f();
      pass++;
      console.log('ok  ', name);
    } catch (e) {
      fail++;
      console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 12).join('\n     '));
    }
  }
  const eq = assert.deepStrictEqual;
  async function table(rows) {
    for (const [src, ch, dx, want, line = 0] of rows) {
      await t(`${src.replace(/\n/g, '\\n')} [${ch}] ${dx}px`, async () => {
        await fresh(src);
        await drag(line, ch, dx);
        const v = await val();
        if (want instanceof RegExp) assert.match(v, want);
        else eq(v, want);
        const p = await page.evaluate(() => {
          try {
            new Function('a', 'x', 'y', ed.getValue());
            return true;
          } catch (e) {
            return e.message;
          }
        });
        eq(p, true);
        const s = await st();
        eq([s.focus, s.sel, s.cur.ch, s.scr, s.undo.undo], [false, '', 0, '', 1]);
        await page.evaluate(() => ed.undo());
        eq(await val(), src);
        await page.evaluate(() => ed.redo());
        eq(await val(), v);
      });
    }
  }
  await table([
    ['x = 200', 5, 52, 'x = 250'],
    ['x = 200', 5, -52, 'x = 150'],
    ['x = 8;', 4, 27, 'x = 13;'],
    ['x = 8;', 4, -27, 'x = 3;'],
    ['x = 0;', 4, 37, 'x = 5;'],
    ['x = 0;', 4, -37, 'x = -5;'],
    ['x = 0.6;', 5, 22, 'x = 0.7;'],
    ['x = 0.6;', 5, -23, /^x = 0\.(49|5);$/],
    ['x = 0.05;', 5, 42, 'x = 0.07;'],
    ['x = 1.5;', 5, 55, 'x = 2.03;'],
    ['x = -5;', 5, 58, 'x = 3;'],
    ['x = -5;', 4, 58, 'x = 3;'],
    ['x = -5;', 5, -23, 'x = -8;'],
    ['a - 5', 4, -44, 'a - -1'],
    ['a-5', 2, -44, 'a- -1'],
    ['a - 5', 4, -37, 'a - 0'],
    ['a\n - 5', 3, -44, 'a\n - -1', 1],
    ['f = [\n-5,\n]', 1, 44, 'f = [\n1,\n]', 1],
    ['5 + a', 0, 16, '7 + a'],
    ['x=5', 2, 16, 'x=7'],
    ['return-5', 7, 58, 'return 3'],
    ['x = 2 ** 2', 4, -30, 'x = (-2) ** 2'],
    ['x = 0xff', 5, 12, 'x = 0x109'],
    ['x = 2.5e3', 5, 52, /^x = 3\.\d+e3$/],
    ['x = 98', 4, 30, /^x = 1[12]\d$/],
    ['x = .5', 5, 22, /^x = 0\.6$/],
    ['x = a ? -5 : 5', 9, 16, 'x = a ? -3 : 5'],
    ['x = `${5}`', 7, 16, 'x = `${7}`'],
    ['x = (y) - 5', 10, -44, 'x = (y) - -1'],
    ['x = 3.14159', 5, 42, /^x = 3\.\d{3,5}$/],
    ['x = 0.0', 5, 52, 'x = 0.5'],
    ['x = 5000', 5, 52, 'x = 5250'],
  ]);
  await t('back to origin: verbatim, no undo step', async () => {
    await fresh('x = 0.60');
    const p = await drag(0, 5, 40, { up: false });
    assert.notEqual(await val(), 'x = 0.60');
    await page.mouse.move(p.x + 2, p.y);
    eq(await val(), 'x = 0.60');
    await page.mouse.up();
    const s = await st();
    eq([s.v, s.undo.undo], ['x = 0.60', 0]);
  });
  await t('digits grow and shrink mid-drag, fixed decimals, leaving pane & window', async () => {
    await fresh('x = 95; y = 3');
    const p = await at(0, 4);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    const moves = [
      [60, /^x = 1\d\d; y = 3$/],
      [800, /^x = [6-9]\d\d; y = 3$/],
      [2000, /^x = \d{4}; y = 3$/],
      [-200, /^x = -\d+; y = 3$/],
      [-60, /^x = \d\d; y = 3$/],
      [2, /^x = 95; y = 3$/],
      [12, /^x = 10\d; y = 3$/],
    ];
    for (const [dx, re] of moves.filter(([dx]) => hearsOutside || (dx > -50 && dx <= 800))) {
      await page.mouse.move(p.x + dx, p.y + (dx > 500 ? 300 : 0), { steps: 7 });
      assert.match(await val(), re);
    }
    await page.mouse.up();
    const s = await st();
    eq(s.undo.undo, 1);
    eq(s.log.filter((l) => l[0] == 'scrub').at(-1), ['scrub', false, null]);
    eq(
      s.log.find((l) => l[0] == 'scrub'),
      ['scrub', true, { line: 1, value: 95 }],
    );
  });
  await t('decimals steady during drag; onChange only on real change', async () => {
    await fresh('x = 0.6');
    const p = await at(0, 5);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    for (let i = 0; i < 120; i++) await page.mouse.move(p.x + i, p.y);
    await page.mouse.up();
    const v = await page.evaluate(() => values);
    v.slice(0, -1).forEach((x) => assert.match(x, /^x = \d\.\d\d$/));
    eq(new Set(v).size, v.length);
  });
  for (const src of ['x = 0.6', 'x = 40'])
    await t('modifiers mid-drag do not jump ' + src, async () => {
      await fresh(src);
      const p = await at(0, 4);
      const n = async () => +(await val()).slice(4);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x + 42, p.y, { steps: 5 });
      const a = await n();
      await page.keyboard.down('Alt');
      await page.mouse.move(p.x + 42, p.y + 1);
      eq(await n(), a);
      await page.mouse.move(p.x + 62, p.y + 1, { steps: 5 });
      const c = await n();
      assert(c > a - 1e-9 && c - a <= (src == 'x = 40' ? 2 : 0.0101), c + ' ' + a);
      await page.keyboard.up('Alt');
      await page.mouse.move(p.x + 62, p.y);
      eq(await n(), c);
      await page.keyboard.down('Shift');
      await page.mouse.move(p.x + 62, p.y + 1);
      eq(await n(), c);
      await page.mouse.move(p.x + 72, p.y + 1);
      const d = await n();
      assert(d - c > (src == 'x = 40' ? 10 : 0.4), d + ' ' + c);
      await page.keyboard.up('Shift');
      await page.mouse.move(p.x + 72, p.y);
      eq(await n(), d);
      await page.mouse.up();
      eq((await st()).undo.undo, 1);
    });
  await t('escape restores', async () => {
    await fresh('x = 200');
    const p = await drag(0, 5, 80, { up: false });
    assert.notEqual(await val(), 'x = 200');
    eq((await st()).scr, 'scrubbing');
    await page.keyboard.press('Escape');
    let s = await st();
    eq([s.v, s.scr, s.undo.undo, s.focus], ['x = 200', '', 0, false]);
    await page.mouse.move(p.x + 150, p.y);
    eq(await val(), 'x = 200');
    await page.mouse.up();
    s = await st();
    eq([s.v, s.focus, s.cur.ch], ['x = 200', false, 0]);
    await drag(0, 5, 52);
    eq(await val(), 'x = 250');
  });
  await t('two gestures = two undos, next to typing', async () => {
    await fresh('x = 200');
    await page.evaluate(() => {
      ed.cm.setCursor(0, 7);
      ed.focus();
    });
    await page.keyboard.type(';');
    await drag(0, 5, 52);
    await drag(0, 5, 52);
    eq(await val(), 'x = 300;');
    let s = await st();
    eq([s.undo.undo, s.focus, s.cur.ch], [3, true, 8]);
    await page.keyboard.type('a');
    for (const w of ['x = 300;', 'x = 250;', 'x = 200;', 'x = 200']) {
      await page.keyboard.press('Control+z');
      eq(await val(), w);
    }
  });
  await t('caret inside / after the number survives digits changing; selection kept', async () => {
    await fresh('x = 95; yy');
    await page.evaluate(() => {
      ed.cm.setCursor(0, 5);
      ed.focus();
    });
    await drag(0, 4, 60);
    eq((await st()).cur.ch, 5);
    await page.evaluate(() => {
      ed.cm.setSelection({ line: 0, ch: 10 }, { line: 0, ch: 12 });
    });
    eq((await st()).sel, 'y');
    await drag(0, 4, -230);
    eq((await st()).sel, 'y');
    eq((await st()).focus, true);
  });
  await t('plain click places caret + focus; dblclick selects literal; shift-click extends', async () => {
    await fresh('x = 12345; y');
    const p = await at(0, 6);
    await page.mouse.click(p.x - 2, p.y);
    let s = await st();
    eq([s.focus, s.cur.ch, s.sel, s.v], [true, 6, '', 'x = 12345; y']);
    await page.waitForTimeout(600);
    await page.mouse.dblclick(p.x, p.y);
    eq((await st()).sel, '12345');
    await page.keyboard.type('7');
    eq(await val(), 'x = 7; y');
    await page.waitForTimeout(600);
    await page.evaluate(() => ed.cm.setCursor(0, 0));
    const q = await at(0, 4);
    await page.keyboard.down('Shift');
    await page.mouse.click(q.x + 3, q.y);
    await page.keyboard.up('Shift');
    eq((await st()).sel, 'x = 7');
  });
  await t('strings, comments, keys, names not draggable; ordinary selection works', async () => {
    const src = 'a = "12 34" // 56\nb = {7: x1}\n/* 88\n99 */ `42`';
    await fresh(src);
    for (const [l, c] of [
      [0, 6],
      [0, 15],
      [1, 5],
      [1, 9],
      [2, 3],
      [3, 0],
      [3, 7],
    ]) {
      await page.evaluate(() => ed.cm.setCursor(0, 0));
      await drag(l, c, 40);
      eq(await val(), src);
      const s = await st();
      eq([s.scr, s.focus, s.log.some((x) => x[0] == 'scrub')], ['', true, false]);
    }
    await drag(0, 0, 60);
    assert((await st()).sel.length > 4);
  });
  await t('hover pill, cursor, line callback', async () => {
    await fresh('x = 5\n\nfoo');
    const p = await at(0, 4);
    await page.mouse.move(p.x, p.y);
    const q = () =>
      page
        .evaluate(
          () =>
            [...document.querySelectorAll('.iop-pill')].filter((e) => !e.hidden).length +
            ' ' +
            getComputedStyle(document.elementFromPoint(...arguments0)).cursor,
        )
        .catch(() => 0);
    const h = await page.evaluate(
      ([x, y]) => [
        document.querySelectorAll('.iop-pill:not([hidden])').length,
        getComputedStyle(document.elementFromPoint(x, y)).cursor,
      ],
      [p.x, p.y],
    );
    eq(h, [1, 'ew-resize']);
    const o = await at(2, 1);
    await page.mouse.move(o.x, o.y);
    eq(await page.evaluate(() => document.querySelectorAll('.iop-pill:not([hidden])').length), 0);
    await page.mouse.move(o.x, o.y + 200);
    await page.mouse.move(p.x, p.y);
    await page.mouse.move(800, 100);
    eq((await st()).log, [
      ['hover', 1],
      ['hover', 3],
      ['hover', null],
      ['hover', 1],
      ['hover', null],
    ]);
    await drag(0, 4, 60, { up: false });
    eq((await st()).log.filter((l) => l[0] == 'hover').at(-1), ['hover', null]);
    await page.mouse.up();
  });
  await t('focused button keeps focus while scrubbing', async () => {
    await fresh('x = 200');
    await page.focus('#after');
    await drag(0, 5, 50);
    eq((await st()).active, 'BUTTON');
  });
  await t('alt+up/down', async () => {
    await fresh('x = 9; y = 0.65');
    await page.evaluate(() => {
      ed.cm.setCursor(0, 5);
      ed.focus();
    });
    await page.keyboard.press('Alt+ArrowUp');
    eq(await val(), 'x = 10; y = 0.65');
    await page.keyboard.press('Shift+Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowDown');
    eq(await val(), 'x = -1; y = 0.65');
    eq((await st()).undo.undo, 1);
    await page.keyboard.press('Control+z');
    eq(await val(), 'x = 9; y = 0.65');
    await page.evaluate(() => ed.cm.setCursor(0, 13));
    await page.keyboard.press('Alt+ArrowUp');
    eq(await val(), 'x = 9; y = 0.66');
    await page.evaluate(() => ed.cm.setCursor(0, 1));
    await page.keyboard.press('Alt+ArrowUp');
    eq(await val(), 'x = 9; y = 0.66');
  });
  await t('beginLiteralEdit two ranges', async () => {
    await fresh('circle(100, 20, 5)');
    const c = await page.evaluate(() => {
      const h = ed.beginLiteralEdit([
        { from: 12, to: 14 },
        { from: 7, to: 10 },
      ]);
      const c0 = changes;
      h.set(['9', '1000']);
      h.set(['-150', '7']);
      h.set(['-150', '7']);
      h.set(['31', '42']);
      const n = document.querySelectorAll('.iop-pill.is-editing:not([hidden])').length;
      h.end();
      h.end();
      return [changes - c0, n];
    });
    eq(c, [3, 2]);
    eq(await val(), 'circle(42, 31, 5)');
    eq((await st()).undo.undo, 1);
    await page.evaluate(() => ed.undo());
    eq(await val(), 'circle(100, 20, 5)');
  });
  await t('beginLiteralEdit survives foreign edits', async () => {
    await fresh('circle(100, 20, 5)');
    await page.evaluate(() => {
      const h = ed.beginLiteralEdit([{ from: 7, to: 10 }]);
      h.set(['9']);
      ed.cm.replaceRange('zz\n', { line: 0, ch: 0 });
      h.set(['1234']);
      h.end();
    });
    eq(await val(), 'zz\ncircle(1234, 20, 5)');
    for (let i = 0; i < 4; i++) await page.evaluate(() => ed.undo());
    eq(await val(), 'circle(100, 20, 5)');
  });
  await t('open/reset docs with separate undo', async () => {
    await fresh('x = 200');
    await drag(0, 5, 52);
    const r = await page.evaluate(() => {
      const o = [];
      const c = changes;
      ed.open('b', 'y = 1');
      o.push(changes - c, ed.getValue());
      ed.undo();
      o.push(ed.getValue());
      ed.reset('b', 'y = 2');
      o.push(changes - c, ed.getValue());
      ed.undo();
      o.push(ed.getValue());
      ed.open('a', 'ignored');
      o.push(ed.getValue());
      ed.undo();
      o.push(ed.getValue());
      ed.reset('b', 'bg');
      ed.open('b');
      o.push(ed.getValue());
      return o;
    });
    eq(r, [0, 'y = 1', 'y = 1', 1, 'y = 2', 'y = 1', 'x = 250', 'x = 200', 'bg']);
  });
  await t('open() mid-scrub commits cleanly', async () => {
    await fresh('x = 200');
    await drag(0, 5, 52, { up: false });
    await page.evaluate(() => ed.open('b', 'y = 1'));
    await page.mouse.move(300, 300);
    await page.mouse.up();
    const s = await st();
    eq([s.v, s.scr], ['y = 1', '']);
    await page.evaluate(() => ed.open('a'));
    eq(await val(), 'x = 250');
  });
  await t('Tab / Esc Tab', async () => {
    await fresh('');
    await page.evaluate(() => ed.focus());
    await page.keyboard.press('Tab');
    eq(await val(), '  ');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    eq(await page.evaluate(() => document.activeElement.id), 'after');
    await page.evaluate(() => ed.focus());
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    eq(await page.evaluate(() => document.activeElement.id), 'before');
  });
  await t('error/highlight', async () => {
    await fresh(Array.from({ length: 100 }, (_, i) => 'a' + i).join('\n'));
    const r = await page.evaluate(() => {
      const n = (s) => document.querySelectorAll(s).length,
        o = [];
      ed.setError({ line: 2, message: 'boo' });
      ed.setError({ line: 2, message: 'boo' });
      o.push(n('.iop-error-line'), n('.iop-error-dot'));
      ed.setHighlight([3, 4, 999]);
      o.push(n('.iop-highlight-line'), ed.cm.getScrollInfo().top);
      ed.setHighlight([80], { scroll: true });
      o.push(ed.cm.getScrollInfo().top > 500);
      ed.setError(null);
      ed.setHighlight(null);
      ed.cm.scrollTo(0, 0);
      ed.refresh();
      o.push(n('.iop-error-line') + n('.iop-error-dot') + n('.iop-highlight-line'));
      ed.setError({ line: null, message: 'q' });
      ed.setError({ line: 500, message: 'q' });
      ed.open('b', 'z');
      o.push(n('.iop-error-line'));
      return o;
    });
    eq(r, [1, 1, 2, 0, true, 0, 0]);
  });
  await t('horizontally scrolled + number under gutter', async () => {
    await fresh('x = 200; ' + 'y '.repeat(80) + '77');
    await page.evaluate(() => {
      ed.cm.scrollTo(9999, 0);
    });
    await drag(0, 169, -30);
    assert.match(await val(), / 6\d$/);
    const s0 = await val();
    await page.evaluate(() => ed.cm.scrollTo(40, 0));
    await page.waitForTimeout(50);
    const p = await at(0, 4);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 50, p.y);
    await page.mouse.up();
    if (p.x < 46) eq(await val(), s0);
  });
  await t('performance', async () => {
    await fresh(Array.from({ length: 150 }, (_, i) => `circle(${i}, 20 * cos(${i}), 5.5) // hi`).join('\n'));
    const ms = await page.evaluate(() => {
      const h = ed.beginLiteralEdit([{ from: 7, to: 8 }]);
      const t = performance.now();
      for (let i = 0; i < 500; i++) {
        h.set([String(i)]);
        document.body.offsetWidth;
      }
      const a = (performance.now() - t) / 500;
      const u = performance.now();
      h.end();
      return [a, performance.now() - u];
    });
    console.log('     ms/set, end:', ms);
    assert(ms[0] < 4);
  });

  // touch
  if (!canTouch) console.log('skipped: touch');
  const phones = [
    ['desktop UA', {}],
    [
      'android',
      {
        userAgent:
          'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
        isMobile: true,
      },
    ],
  ];
  for (const [n, o] of canTouch ? phones : []) {
    const tc = await b.newContext({ viewport: { width: 390, height: 500 }, hasTouch: true, ...o });
    const src = Array.from({ length: 60 }, (_, i) => `hello world = ${i + 200}`).join('\n');
    const touch = async (pts, delay = 0) => {
      const c = await tc.newCDPSession(page);
      const P = (p) => [{ x: p[0], y: p[1], radiusX: 8, radiusY: 8 }];
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: P(pts[0]) });
      for (const p of pts.slice(1)) {
        await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: P(p) });
        await page.waitForTimeout(16);
      }
      await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(150);
    };
    const path = (p, dx, dy, k = 12) => Array.from({ length: k + 1 }, (_, i) => [p.x + (dx * i) / k, p.y + (dy * i) / k]);
    const top = () => page.evaluate(() => ed.cm.getScrollInfo().top);
    await t(n + ': touch scrubs a number', async () => {
      await fresh(src, tc);
      const p = await at(8, 15);
      await touch(path(p, 80, 10));
      const s = await st();
      const l = s.v.split('\n')[8];
      assert.match(l, /= 2[5-9]\d$/, l);
      eq([await top(), s.focus, s.undo.undo, s.scr], [0, false, 1, '']);
    });
    await t(n + ': touch elsewhere scrolls', async () => {
      await fresh(src, tc);
      const p = await at(12, 2);
      await touch(path(p, 5, -150));
      eq(await val(), src);
      assert((await top()) > 50);
      eq((await st()).focus, false);
    });
    await t(n + ': vertical swipe starting on a number scrolls', async () => {
      await fresh(src, tc);
      const p = await at(12, 15);
      await touch(path(p, 5, -150));
      eq(await val(), src);
      assert((await top()) > 50);
    });
    await t(n + ': tap on number puts the caret', async () => {
      await fresh(src, tc);
      const p = await at(3, 15);
      await touch([[p.x, p.y]]);
      const s = await st();
      eq([s.v, s.focus, s.cur.line], [src, true, 3]);
      assert(s.cur.ch >= 14);
    });
  }
  eq(errs, []);
  console.log(pass, 'passed', fail, 'failed');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
