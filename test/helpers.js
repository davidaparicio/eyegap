// Shared by the tests that drive the whole app in a real browser.
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, canTouch, sideBySide } = require('./browser');

// EYEGAP_URL points the same tests at another copy, such as eyegap.html or the live demo.
const url = process.env.EYEGAP_URL || pathToFileURL(path.join(__dirname, '../index.html')).href;

let failures = 0;
function ok(name, passed, detail = '') {
  if (!passed) failures++;
  console.log(passed ? 'ok  ' : 'FAIL', name, detail);
}

async function run(tests) {
  const browser = await launch();
  try {
    await tests(browser);
  } catch (e) {
    ok(e.stack, false);
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
}

// Runs each test on a page of its own, side by side where the browser can keep them apart.
async function each(browser, tests) {
  const one = async (test) => {
    const app = await open(browser);
    await test(app);
    await app.page.context().close();
  };
  if (sideBySide) return Promise.all(tests.map(one));
  for (const test of tests) await one(test);
}

// Opens the app and returns the page with a few shortcuts on it.
async function open(browser, options = {}, address = url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => ok(`page error: ${e.message}`, false));
  await page.goto(address);
  await page.waitForFunction(() => globalThis.IOP?.app?.history.length > 1);

  const app = {
    page,
    // The app answers everything on its next frame. On a busy machine that can take a while,
    // so wait for frames to have happened, and for some time only where time itself matters.
    wait: async (ms = 0) => {
      if (ms) await page.waitForTimeout(ms);
      await page.evaluate(() => new Promise((done) => {
        let frames = 3;
        const next = () => (frames-- ? requestAnimationFrame(next) : done());
        next();
      }));
    },
    code: () => page.evaluate(() => IOP.app.editor.getValue()),
    line: async (n) => (await app.code()).split('\n')[n - 1],
    undo: () => page.evaluate(() => IOP.app.editor.undo()),
    seek: async (k) => { await page.evaluate((to) => IOP.app.seek(to), k); await app.wait(); },
    setClock: (clock) => page.evaluate((next) => IOP.app.setClock(next), clock),
    state: () => page.evaluate(() => {
      const { app } = IOP;
      return {
        at: app.at, clock: app.clock, shapes: app.list.length, frames: app.history.length,
        error: app.error && app.error.message, last: app.history.states.at(-1), now: app.history.states[app.at],
        focused: app.editor.hasFocus(),
      };
    }),
    // Change the first match in the code, as typing would.
    replace: async (from, to) => {
      await page.evaluate(([a, b]) => {
        const { cm } = IOP.app.editor, i = cm.getValue().indexOf(a);
        if (i < 0) throw new Error(`"${a}" is not in the code`);
        cm.replaceRange(b, cm.posFromIndex(i), cm.posFromIndex(i + a.length));
      }, [from, to]);
      await app.wait();
    },
    // Where some text of a line is on screen.
    find: (n, text) => page.evaluate(([row, part]) => {
      const { cm } = IOP.app.editor, ch = cm.getLine(row).indexOf(part);
      const a = cm.charCoords({ line: row, ch }, 'window'), b = cm.charCoords({ line: row, ch: ch + part.length }, 'window');
      return { x: (a.left + b.left) / 2, y: (a.top + a.bottom) / 2 };
    }, [n - 1, text]),
    // Where a point of the 800 x 600 picture is on screen.
    spot: (x, y) => page.evaluate(([px, py]) => {
      const r = document.getElementById('canvas').getBoundingClientRect(), s = Math.min(r.width / 800, r.height / 600);
      return { x: r.left + (r.width - 800 * s) / 2 + px * s, y: r.top + (r.height - 600 * s) / 2 + py * s };
    }, [x, y]),
    drag: async (from, dx, dy = 0) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 });
      await app.wait();
      await page.mouse.up();
      await app.wait(40);
    },
  };
  return app;
}

module.exports = { ok, run, each, open, url, canTouch };
