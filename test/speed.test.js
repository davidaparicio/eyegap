// How it feels: the game keeps its pace, and an edit is drawn within a frame. Needs a quiet machine.
const { ok, run, open } = require('./helpers');

run(async (browser) => {
  const app = await open(browser), { page } = app;
  await page.keyboard.press('ArrowRight');
  const frames = await page.evaluate(() => new Promise((done) => {
    const frame = () => IOP.app.history.startFrame + IOP.app.at, began = performance.now(), from = frame();
    setTimeout(() => done(((frame() - from) / (performance.now() - began)) * 1000), 2000);
  }));
  ok('the game runs at 60 frames a second', frames > 50 && frames < 64, frames.toFixed(1));

  await page.click('#mode-drawing');
  await app.wait();
  await page.evaluate(() => {
    globalThis.times = [];
    const label = document.getElementById('speed');
    new MutationObserver(() => times.push(parseFloat(label.textContent.match(/[\d.]+/)))).observe(label, { childList: true });
  });
  const at = await app.find(3, '23');
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  for (let i = 1; i <= 80; i++) { await page.mouse.move(at.x + i * 2, at.y); await page.waitForTimeout(8); }
  await page.mouse.up();
  const times = (await page.evaluate(() => globalThis.times)).sort((a, b) => a - b), middle = times[times.length >> 1];
  ok('an edit to the tree is drawn within a frame', times.length > 10 && middle < 16, `median ${middle} ms of ${times.length}`);
});
