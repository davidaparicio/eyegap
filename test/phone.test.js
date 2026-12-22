// Small touch screens: everything fits, and two fingers can run and scrub at once.
const { ok, run, open, canTouch } = require('./helpers');

run(async (browser) => {
  for (const width of [360, 390]) {
    const app = await open(browser, { viewport: { width, height: 800 }, hasTouch: true });
    const { page } = app;
    const fit = await page.evaluate(() => {
      const bar = document.getElementById('transport');
      return { page: document.documentElement.scrollWidth, bar: bar.scrollWidth <= bar.clientWidth, counter: document.getElementById('moment').offsetHeight };
    });
    ok(`${width}px wide: nothing overflows`, fit.page === width && fit.bar);
    ok(`${width}px wide: the counter stays on one line`, fit.counter < 30, fit.counter);
  }

  if (!canTouch) return console.log('skipped: two fingers at once');
  const app = await open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const { page } = app, client = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const pad = await page.locator('[data-key=right]').boundingBox(), number = await app.find(6, '3.6');
  const thumb = { x: pad.x + 28, y: pad.y + 28, id: 1 };
  await touch('touchStart', [thumb]);
  await app.wait(150);
  await touch('touchStart', [thumb, { ...number, id: 2 }]);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [thumb, { x: number.x + i * 5, y: number.y, id: 2 }]);
    await app.wait(12);
  }
  const s = await app.state();
  ok('one finger runs while another drags runSpeed', s.clock === 'live' && s.last.vx > 3.7, s.last.vx);
  await touch('touchEnd', []);
});
