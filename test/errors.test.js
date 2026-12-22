// Broken code must never cost the person anything: not the picture, the recording or the way back.
const { ok, run, each } = require('./helpers');

const inDraw = (code) => [`background('#2f7f8c'`, `${code}\n  background('#2f7f8c'`];

run((browser) => each(browser, [syntax, oneBadFrame, liveError, endlessLoop, brokenRecording, buttonsAndSpace, parts, brokenSketch]));

async function syntax(app) {
  const { page } = app;
  await app.replace('0.6;', '0.6(;');
  ok('an error shows its line', (await page.textContent('#error')).startsWith('Line 4:'), await page.textContent('#error'));
  const { at } = await app.state();
  await app.wait(150);
  ok('and holds the game still', (await app.state()).at === at);
  await page.click('#mode-drawing');
  await app.wait();
  await page.click('#mode-game');
  await app.wait();
  await page.keyboard.press('ArrowRight');
  let s = await app.state();
  ok('the recording survives switching away and pressing keys', s.frames === 201 && !!s.error);
  ok('the last good picture is the game', s.shapes < 60, s.shapes);
  await app.replace('0.6(;', '0.6;');
  s = await app.state();
  ok('it recovers by itself', !s.error && s.frames === 201 && (await page.isHidden('#error')));
}

async function oneBadFrame(app) {
  const { page } = app;
  await app.replace(...inDraw('if (s.vy < -3) s.a.b = 1;'));
  await app.seek(20);
  ok('a good frame has no error', !(await app.state()).error);
  await app.seek(82);
  ok('a bad frame has one', !!(await app.state()).error);
  await app.seek(20);
  ok('and the good frame is still there', !(await app.state()).error && (await page.isHidden('#error')));
  await app.setClock('loop');
  await app.wait(1500);
  const { at } = await app.state();
  await app.wait(200);
  ok('looping carries on past it', (await app.state()).at !== at);

  await page.click('#reset');
  await app.wait();
  await app.replace(...inDraw('if (s.x > 200) s.a.b = 1;'));
  await app.seek(20);
  await app.drag(await app.spot(600, 250), 20, 20);
  const s = await app.state();
  ok('shapes can be dragged on a good frame', !(await app.code()).includes('x: 530, y: 235'), `at ${s.at}, ${s.clock}, ${s.error}, note ${await page.textContent('#note')}`);
}

async function liveError(app) {
  await app.page.keyboard.press('ArrowRight');
  await app.wait(200);
  await app.replace('s.vy += gravity;', 's.vy += gravity * (s.x > 0 ? s.a.b : 1);');
  ok('a failing update() stops the live game', !!(await app.state()).error);
  await app.seek(3);
  const s = await app.state();
  ok('but time still runs backward', s.at === 3 && !s.error);
}

async function endlessLoop(app) {
  await app.replace('s.vy += gravity;', 'while (true) {}');
  await app.wait(700);
  ok('an endless loop is stopped', /too long/.test((await app.state()).error), (await app.state()).error);
  await app.undo();
  await app.wait();
  ok('and can be undone', !(await app.state()).error);
}

async function brokenRecording(app) {
  const { page } = app;
  await app.replace('s.vy += gravity;', 's.vy += gravity * s.a.b;');
  await page.click('#mode-drawing');
  await app.wait();
  await page.click('#mode-game');
  await app.wait();
  await app.undo();
  await app.wait();
  const s = await app.state();
  ok('the whole recording is back after a fix', s.frames === 201 && !s.error, s.frames);
}

async function buttonsAndSpace(app) {
  const { page } = app;
  await page.click('#reset');
  await app.wait();
  await page.keyboard.press('ArrowRight');
  await app.replace('gravity = 0.6;', 'gravity = 0.5;');
  const jumps = () => page.evaluate(() => IOP.app.history.inputs.filter((input) => input.jump).length);
  const before = await jumps();
  await page.keyboard.down('Space');
  await app.wait(100);
  await page.keyboard.up('Space');
  ok('space jumps after a click on a button', (await jumps()) > before && (await app.state()).clock === 'live');
  ok('and leaves the code alone', (await app.code()).includes('gravity = 0.5;'));

  await app.wait(100);
  const after = await jumps();
  await page.evaluate(() => {
    for (const type of ['keydown', 'keyup']) dispatchEvent(new KeyboardEvent(type, { key: ' ' }));
  });
  await app.wait(100);
  ok('a tap shorter than a frame still jumps', (await jumps()) === after + 1, (await jumps()) - after);
}

async function parts(app) {
  const { page } = app;
  await app.seek(0);
  await page.keyboard.press('p');
  await app.wait(500);
  await page.keyboard.press('p');
  await app.drag(await app.spot(60, 480), 30, -20);
  ok('a hero who stood still is not pulled apart', (await app.code()).includes('rect(x - 14, y - 44') && (await page.isVisible('#note')));
}

async function brokenSketch(app) {
  const { page } = app;
  await page.click('#mode-drawing');
  await app.wait();
  await app.replace('levels = 9', 'levels = 9(');
  await page.selectOption('#sketch', 'face');
  await app.wait();
  await page.selectOption('#sketch', 'tree');
  await app.wait();
  let s = await app.state();
  ok('a broken tree still shows the tree', s.shapes === 812 && !!s.error, `${s.shapes} shapes, ${s.error}`);
  await app.replace('levels = 9(', 'levels = 5');
  s = await app.state();
  ok('and redraws when fixed', s.shapes < 200 && !s.error, s.shapes);
}
