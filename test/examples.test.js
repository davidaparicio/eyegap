// The Motion examples, and shader() on the graphics card. Machines without one draw it in software: slower, but the same picture.
const { ok, run, each, open, url } = require('./helpers');

run((browser) => each(browser, [motion, hole, card]).then(() => without(browser)));

const show = async (app, name) => { await app.page.selectOption('#sketch', name); await app.wait(50); };

async function motion(app) {
  const { page } = app;
  await app.seek(50);
  await page.click('#mode-motion');
  await app.wait(50);
  for (const [name, frames] of [['pendulum', 421], ['ball', 421], ['fountain', 301]]) {
    await show(app, name);
    const s = await app.state();
    ok(`${name} opens on its recording`, !s.error && s.clock === 'loop' && s.frames === frames, `${s.frames} ${s.error || ''}`);
  }

  await show(app, 'ball');
  await app.seek(420);
  const low = (await app.state()).last;
  await app.drag(await app.find(4, '0.86'), 30);
  const s = await app.state();
  ok('dragging bounce replays the whole run', s.frames === 421 && s.last.y < low.y - 30, `${low.y} to ${s.last.y}`);

  await page.click('#mode-game');
  await app.wait();
  let back = await app.state();
  ok('the game is where it was left', back.clock === 'paused' && back.at === 50 && back.frames === 201);
  await page.click('#mode-motion');
  await app.wait();
  back = await app.state();
  ok('and so is the ball', back.clock === 'paused' && back.at === 420 && back.last.y === s.last.y && (await page.inputValue('#sketch')) === 'ball');
  await page.click('#restore');
  await app.wait();
  back = await app.state();
  ok('the round arrow restores the example that is open', back.frames === 421 && back.last.y === low.y && (await app.code()).includes('bounce = 0.86;'));
}

async function hole(app) {
  const { page } = app;
  // Firefox has no WebGL on a machine without a screen. On GitHub there is one, so there this may not be skipped.
  const able = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  if (!able && !process.env.CI) return console.log('skipped: the black hole, for lack of WebGL 2');
  await page.click('#mode-motion');
  await show(app, 'hole');
  await app.wait(300);
  let s = await app.state();
  ok('the black hole runs', !s.error && s.clock === 'live' && s.frames > 2, `${s.frames} frames ${s.error || ''}`);
  await page.click('#play');
  await app.wait();

  // How bright the picture is, from 0 to 765, on average over a box 60 wide. The gas moves and has gaps in it.
  const look = async (y, tall) => {
    const a = await app.spot(370, y), b = await app.spot(430, y + tall);
    return page.evaluate(([from, to]) => {
      const canvas = document.getElementById('canvas'), r = canvas.getBoundingClientRect(), k = canvas.width / r.width;
      const { data } = canvas.getContext('2d').getImageData((from.x - r.left) * k, (from.y - r.top) * k, (to.x - from.x) * k, (to.y - from.y) * k);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
      return Math.round(sum / (data.length / 4));
    }, [a, b]);
  };
  const centre = () => look(240, 40), arch = () => look(165, 35), sky = () => look(20, 40);
  let seen = [await centre(), await arch(), await sky()];
  ok('black in the middle, light bent over it, night around it', seen[0] < 6 && seen[1] > 150 && seen[2] > 10 && seen[2] < 110, seen);

  await app.replace('mass = 1;', 'mass = 0;');
  seen = [await centre(), await arch()];
  ok('without mass the hole and the arch are gone', seen[0] > 10 && seen[1] < 110, seen);
  await app.undo();
  await app.wait();

  const frame = (await app.state()).at;
  await app.seek(0);
  ok('it can be rewound', (await app.state()).now.time === 0 && frame > 0);

  const lineOf = async (text) => (await app.code()).split('\n').findIndex((l) => l.includes(text)) + 1;
  await app.replace('float heat = inner / r;', 'float heat = iner / r;');
  const said = await page.textContent('#error'), line = await lineOf('iner / r');
  ok('a mistake in the GLSL shows its line', said.startsWith(`Line ${line}: GLSL`) && said.includes('iner'), said);
  ok('and keeps the last good picture', (await arch()) > 150, await arch());
  await app.replace('iner / r;', 'inner / r;');
  ok('until it is fixed', await page.isHidden('#error'));
  await app.replace('vec3 pixel(', 'vec3 pixels(');
  ok('without pixel() it says what is missing', (await page.textContent('#error')).includes('needs a function vec3 pixel(vec2 p)'), await page.textContent('#error'));
  await app.undo();
  await app.wait();
  await app.replace('shader(light, {', "shader(light, { extra: 'a',");
  ok('a value that is no number is named', (await page.textContent('#error')).includes('needs a number for extra'), await page.textContent('#error'));
}

async function card(app) {
  const { page } = app;
  await page.evaluate(() => { location.hash = '#christmas'; });
  await app.wait();
  let s = await app.state();
  ok('#christmas opens the tree and starts to draw it', !s.error && s.clock === 'live' && s.at < s.shapes && (await page.inputValue('#sketch')) === 'christmas', `${s.at} of ${s.shapes} ${s.error || ''}`);
  await page.waitForFunction(() => IOP.app.clock === 'paused', null, { timeout: 20000 });
  s = await app.state();
  ok('until it is whole', s.at === s.shapes && s.shapes > 1000);
  await app.replace("'Merry Christmas'", "'Joyeux Noël'");
  ok('the greeting is what the code says', (await page.evaluate(() => IOP.app.list.at(-1).args[0])) === 'Joyeux Noël');
  const star = () => page.evaluate(() => IOP.app.list.filter((c) => c.fn === 'poly').map((c) => c.args[0][1])[0]);
  const before = await star();
  await app.drag(await app.find(5, '400'), -40);
  ok('a smaller tree takes its star down with it', (await star()) > before + 15, await app.line(5));

  await page.goto('about:blank');
  await page.goto(`${url}#christmas`);
  await page.waitForFunction(() => globalThis.IOP?.app?.list.length > 1000);
  ok('the address works from outside too', (await app.code()).includes('Merry Christmas') && !(await app.state()).error);
}

async function without(browser) {
  const app = await open(browser), { page } = app;
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : real.call(this, type, ...rest); };
  });
  await page.click('#mode-motion');
  await page.selectOption('#sketch', 'hole');
  await app.wait(50);
  ok('without WebGL it says so', (await page.textContent('#error')).includes('needs WebGL 2'), await page.textContent('#error'));
  await page.selectOption('#sketch', 'ball');
  await app.wait(50);
  ok('and the other examples still work', (await page.isHidden('#error')) && (await app.state()).frames === 421);
}
