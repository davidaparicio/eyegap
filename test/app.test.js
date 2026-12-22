// The feedback loop from end to end: scrubbing numbers, time travel, dragging the picture.
const { ok, run, open } = require('./helpers');

run(async (browser) => {
  await Promise.all([game(browser), drawing(browser), original(browser)]);
});

async function game(browser) {
  const app = await open(browser), { page } = app;
  let s = await app.state();
  ok('opens on the looping recording', s.clock === 'loop' && s.frames === 201);
  ok('which misses the star', !s.last.gotStar);

  await app.drag(await app.find(7, '1.3'), 50);
  s = await app.state();
  ok('dragging bounce changes the code', (await app.line(7)) !== 'const bounce = 1.3;', await app.line(7));
  ok('and the recorded past now reaches the star', s.last.gotStar && s.frames === 201);
  ok('without taking the keyboard', !s.focused);
  await page.keyboard.press('Control+z');
  await app.wait();
  ok('one undo takes the whole drag back', (await app.line(7)) === 'const bounce = 1.3;' && !(await app.state()).last.gotStar);

  const slider = await page.locator('#scrub').boundingBox();
  await app.drag({ x: slider.x + slider.width * 0.5, y: slider.y + 30 }, slider.width * 0.12);
  s = await app.state();
  ok('the slider pauses', s.clock === 'paused' && s.at > 110 && s.at < 135, s.at);
  await app.wait(200);
  ok('and time stays put', (await app.state()).at === s.at);
  await page.keyboard.press('ArrowLeft');
  await app.wait();
  ok('left steps one frame back', (await app.state()).at === s.at - 1);

  await app.drag(await app.spot(660, 250), 30, 40);
  ok('dragging a platform rewrites its numbers', /x: 5[4-9]\d, y: 2[5-9]\d, w: 170/.test(await app.line(14)), await app.line(14));
  await page.keyboard.press('Control+z');
  await app.wait();
  ok('as one undo step', (await app.line(14)).includes('x: 530, y: 235'));
  const hero = (await app.state()).now, before = await app.code();
  await app.drag(await app.spot(hero.x, hero.y - 8), 20);
  ok('the hero explains why it cannot be dragged', (await page.isVisible('#note')) && (await app.code()) === before);

  await page.keyboard.press('p');
  await app.wait(100);
  s = await app.state();
  ok('P plays on from here', s.clock === 'live');
  await page.keyboard.down('ArrowLeft');
  await app.wait(300);
  await app.drag(await app.find(6, '3.6'), 60);
  const after = await app.state();
  ok('numbers can be dragged while running', after.last.x < s.last.x && after.last.vx < -3.7, after.last.vx);
  await page.keyboard.up('ArrowLeft');
  const frames = await page.evaluate(() => new Promise((done) => {
    const frame = () => IOP.app.history.startFrame + IOP.app.at, began = performance.now(), from = frame();
    setTimeout(() => done(((frame() - from) / (performance.now() - began)) * 1000), 1000);
  }));
  ok('the game runs at 60 frames a second', frames > 50 && frames < 64, frames.toFixed(1));
}

async function drawing(browser) {
  const app = await open(browser), { page } = app;
  await page.click('#mode-drawing');
  await page.selectOption('#sketch', 'face');
  await app.wait();
  await app.drag(await app.spot(312, 284), -25);
  ok('dragging an eye out changes eyeGap', /eyeGap = (8|9)\d;/.test(await app.line(7)), await app.line(7));
  await app.drag(await app.spot(400, 440), 40, 20);
  ok('dragging the head moves the centre', (await app.line(4)) !== 'const cx = 400;' && (await app.line(5)) !== 'const cy = 310;');

  await page.selectOption('#sketch', 'tree');
  await app.wait();
  ok('the tree is drawn', (await app.state()).shapes === 812);
  await app.seek(300);
  ok('the slider steps through the drawing', (await page.textContent('#moment')) === 'Shape 300 of 812');

  await page.evaluate(() => {
    globalThis.times = [];
    const label = document.getElementById('speed');
    new MutationObserver(() => times.push(parseFloat(label.textContent.match(/[\d.]+/)))).observe(label, { childList: true });
  });
  const at = await app.find(3, '23');
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  for (let i = 1; i <= 80; i++) { await page.mouse.move(at.x + i * 2, at.y); await app.wait(8); }
  await page.mouse.up();
  const times = (await page.evaluate(() => globalThis.times)).sort((a, b) => a - b), middle = times[times.length >> 1];
  ok('an edit to the tree is drawn within a frame', times.length > 10 && middle < 16, `median ${middle} ms of ${times.length}`);

  await app.setClock('live');
  await app.wait(300);
  const s = await app.state();
  ok('play draws it again', s.clock === 'live' && s.at > 0 && s.at < s.shapes, s.at);
}

// The two ways to get the original code back: the round arrow and Reset code.
async function original(browser) {
  const app = await open(browser), { page } = app, first = await app.code();
  await page.click('#restore');
  ok('nothing to say when the code is unchanged', await page.isHidden('#note'));
  for (const button of ['#restore', '#reset']) {
    await app.replace('runSpeed = 3.6', 'runSpeed = 2');
    const mine = await app.code();
    await page.click(button);
    await app.wait();
    const s = await app.state();
    ok(`${button} brings back the code and the recording`, (await app.code()) === first && s.frames === 201 && s.clock === 'loop');
    await page.click('#undo');
    await app.wait();
    ok(`and undo brings back mine`, (await app.code()) === mine);
    await app.replace('gravity = 0.6;', 'gravity = 0.6(;');
    await page.click(button);
    await app.wait();
    ok(`${button} repairs broken code`, (await app.code()) === first && (await page.isHidden('#error')));
  }
}
