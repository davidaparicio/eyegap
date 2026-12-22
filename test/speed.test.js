// How it feels: the game keeps its pace, and an edit is drawn within a frame.
// A busy machine gives the page fewer frames. That is not the app's doing, so both checks go by the frames it got.
const { ok, run, open } = require('./helpers');

run(async (browser) => {
  const app = await open(browser), { page } = app;
  await page.keyboard.press('ArrowRight');
  const { steps, due, rate } = await page.evaluate(() => new Promise((done) => {
    const step = () => IOP.app.history.startFrame + IOP.app.at;
    let began, before, from, passed = 0;
    requestAnimationFrame(function frame(now) {
      if (began === undefined) { began = now; from = step(); }
      else passed += Math.min(now - before, 100);     // the app doesn't fast-forward through longer gaps either
      before = now;
      if (now - began < 2000) return requestAnimationFrame(frame);
      const steps = step() - from;
      done({ steps, due: passed * 60 / 1000, rate: steps / (now - began) * 1000 });
    });
  }));
  // One step early or late at either end, depending on whose turn comes first in a frame.
  ok('the game runs at 60 frames a second', due > 5 && Math.abs(steps - due) < 8, `${steps} steps, ${due.toFixed(1)} due, ${rate.toFixed(1)} a second`);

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
  for (let i = 1; i <= 30; i++) { await page.mouse.move(at.x + i * 5, at.y); await app.wait(); }
  await page.mouse.up();
  const times = (await page.evaluate(() => globalThis.times)).sort((a, b) => a - b), middle = times[times.length >> 1];
  ok('an edit to the tree is drawn within a frame', times.length > 20 && middle < 16, `median ${middle} ms of ${times.length}`);
});
