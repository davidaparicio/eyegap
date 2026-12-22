// Share links: the code travels in the address, and somebody else's code runs in a sealed frame.
const http = require('http'), fs = require('fs'), path = require('path');
const { ok, run, open } = require('./helpers');

const root = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

run(async (browser) => {
  // Sealing only matters at a web address, so give the page one.
  const server = http.createServer((ask, reply) => {
    const file = path.join(root, path.normalize(new URL(ask.url, 'http://x').pathname));
    fs.readFile(file, (error, data) => { reply.writeHead(error ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'text/plain' }); reply.end(data); });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = process.env.EYEGAP_URL || `http://127.0.0.1:${server.address().port}/index.html`;

  const app = await open(browser, {}, base), { page } = app;
  await app.replace('bounce = 1.3', 'bounce = 1.7 /* é → 🌸 */');
  const mine = await app.code();

  await page.evaluate(() => { navigator.clipboard.write = async ([item]) => { globalThis.copied = await (await item.getType('text/plain')).text(); }; });
  await page.click('#share');
  await page.waitForFunction(() => globalThis.copied);
  const link = await page.evaluate(() => globalThis.copied);
  ok('Share copies a link to this page', link.startsWith(`${base}#code=game.`) && (await page.textContent('#note')).startsWith('Link copied'), `${link.length} characters`);

  await page.evaluate(() => { navigator.clipboard.write = () => Promise.reject(new Error('no')); document.execCommand = () => false; });
  await page.click('#share');
  await page.waitForSelector('#link:not([hidden])');
  ok('where copying is not allowed, it shows the link', (await page.inputValue('#link')) === link);
  await page.evaluate(() => { globalThis.stay = true; localStorage.setItem('secret', 'yes'); });

  // Pasting a link over the address of the page that is open.
  await page.evaluate((to) => { location.href = to; }, link);
  let inside = await shared(page);
  ok('pasting a link into an open page opens it', (await page.evaluate(() => globalThis.stay)) === undefined);
  ok('and shows exactly the code that was shared', (await inside.evaluate(() => IOP.app.editor.getValue())) === mine);
  await inside.waitForFunction(() => IOP.app.history.length === 201);
  ok('running', await inside.evaluate(() => IOP.app.history.states.at(-1).gotStar && IOP.app.clock === 'loop'));
  ok('and says so', (await inside.textContent('#note')).startsWith('Someone shared'));
  await inside.click('#reset');
  ok('Reset code shows the original', (await inside.evaluate(() => IOP.app.editor.getValue())).includes('bounce = 1.3;'));
  await inside.click('#undo');
  ok('Undo goes back to the shared version', (await inside.evaluate(() => IOP.app.editor.getValue())) === mine);
  ok('sharing it again gives the same link', (await inside.evaluate(() => IOP.share.link('game', IOP.app.editor.getValue()))) === link);

  // The engine's list of forbidden names can be walked around. The frame has to hold.
  const attack = `const page = [].constructor.constructor('return globalThis')();
const tries = { storage: () => page.localStorage.getItem('secret'), cookie: () => page.document.cookie, parent: () => page.parent.document.title };
page.found = Object.keys(tries).map((name) => { try { return name + ' ' + tries[name](); } catch { return 'blocked'; } });
circle(1, 2, 3);`;
  const bad = await page.evaluate((code) => IOP.share.link('face', code), attack);
  await page.evaluate((to) => { location.href = to; }, bad);
  await page.waitForFunction((was) => location.href === was && !globalThis.IOP?.app, bad);
  inside = await shared(page, () => globalThis.found);
  const found = await inside.evaluate(() => globalThis.found);
  ok('shared code reaches the page it runs in', found.length === 3);
  ok('but not the storage, cookies or page of this address', found.every((f) => f === 'blocked'), found);

  await page.evaluate((to) => { location.href = to; }, `${link.slice(0, -40)}`);
  inside = await shared(page, () => document.getElementById('note').textContent.startsWith('Part of this link'));
  ok('half a link explains itself and opens the original', (await inside.evaluate(() => IOP.app.editor.getValue())).includes('bounce = 1.3;'));
  server.close();
});

// The app inside the sealed frame, once it runs.
async function shared(page, ready = () => globalThis.IOP?.app?.history.length > 1) {
  for (let i = 0; i < 100; i++) {
    await page.waitForTimeout(100);
    const frame = page.frames()[1];
    if (frame && await frame.evaluate(ready).catch(() => false)) return frame;
  }
  throw new Error('the shared program did not open');
}
