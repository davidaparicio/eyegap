/* The programs that are loaded when the page opens. These strings are what the
   person sees and edits, so they are written to be read, and to be scrubbed. */
(function () {
  'use strict';
  const IOP = (globalThis.IOP = globalThis.IOP || {});

  const game = `// Drag any number sideways. The path bends as you do.
// The star is just out of reach. Try more bounce.

const gravity = 0.6;
const jumpSpeed = 11;
const runSpeed = 3.6;
const bounce = 1.3;
const turtleSpeed = 0.8;

const platforms = [
  { x: -400, y: 510, w: 900 },
  { x: 590, y: 510, w: 600 },
  { x: 80, y: 385, w: 120 },
  { x: 530, y: 235, w: 170 },
];
const star = { x: 612, y: 185 };

function init() {
  return {
    x: 60, y: 510, vx: 0, vy: 0,
    onGround: true, facing: 1, gotStar: false,
    turtleX: 330, turtleDir: 1,
  };
}

function update(s, input) {
  s.vx = (input.right - input.left) * runSpeed;
  if (s.vx) s.facing = sign(s.vx);
  if (input.jump && s.onGround) s.vy = -jumpSpeed;
  s.vy += gravity;

  const oldY = s.y;
  s.x = clamp(s.x + s.vx, 15, WIDTH - 15);
  s.y += s.vy;

  s.onGround = false;
  for (const p of platforms) {
    const over = s.x > p.x - 8 && s.x < p.x + p.w + 8;
    if (over && oldY <= p.y && s.y >= p.y) {
      s.y = p.y;
      s.vy = 0;
      s.onGround = true;
    }
  }

  s.turtleX += s.turtleDir * turtleSpeed;
  if (s.turtleX > 460 || s.turtleX < 240) s.turtleDir *= -1;
  const onTurtle = abs(s.x - s.turtleX) < 36 && s.y > 478;
  if (onTurtle && s.vy > 0) s.vy = -jumpSpeed * bounce;

  if (abs(s.x - star.x) < 32 && abs(s.y - 25 - star.y) < 38) s.gotStar = true;
  if (s.y > HEIGHT + 80) { s.x = 60; s.y = 380; s.vy = 0; }
}

function draw(s) {
  background('#2f7f8c', '#fbc4ab');
  fill('#ffe9c9');
  circle(180, 150, 54);
  fill('#5d9c9b');
  ellipse(230, 700, 620, 330);
  fill('#3f8188');
  ellipse(720, 740, 560, 300);

  for (const p of platforms) {
    fill('#17404b');
    rect(p.x, p.y, p.w, p.y > 500 ? 600 : 22, 8);
    fill('#f2769a');
    rect(p.x, p.y, p.w, 7, 3);
  }

  drawStar(star.x, star.y, s.gotStar ? 30 : 19);
  drawTurtle(s.turtleX, 510, s.turtleDir);
  drawHero(s.x, s.y, s.facing, s.vy);
}

function drawStar(x, y, size) {
  const points = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? size * 0.48 : size;
    points.push(x + r * sin(i * 36), y - r * cos(i * 36));
  }
  fill('#fff3c4');
  stroke('#17404b', 3);
  poly(points);
  stroke(null);
}

function drawTurtle(x, y, dir) {
  fill('#f6d9a8');
  ellipse(x + dir * 28, y - 15, 10, 8);
  rect(x - 19, y - 9, 11, 9, 4);
  rect(x + 8, y - 9, 11, 9, 4);
  fill('#c23a63');
  arc(x, y - 7, 25, 180, 360);
  fill('#17404b');
  circle(x + dir * 31, y - 17, 2);
}

function drawHero(x, y, dir, vy) {
  const stretch = clamp(abs(vy) * 0.6, 0, 8);
  fill('#17404b');
  rect(x - 14, y - 44 - stretch, 28, 44 + stretch, 11);
  fill('#ffffff');
  circle(x + dir * 4 - 5, y - 32 - stretch, 4.5);
  circle(x + dir * 4 + 6, y - 32 - stretch, 4.5);
  fill('#17404b');
  circle(x + dir * 5.5 - 5, y - 32 - stretch, 2);
  circle(x + dir * 5.5 + 6, y - 32 - stretch, 2);
}

// Its path is drawn while time is stopped.
function trail(s) {
  return [s.x, s.y - 22];
}
`;

  const tree = `// Drag any number, or take hold of the picture itself.

const spread = 23;
const shrink = 0.79;
const levels = 9;
const trunk = 104;
const wind = 3;
const blossom = 6;

background('#1f5563', '#f9b9a6');

// moon
fill('#fff0d4');
circle(600, 165, 62);

// hills
fill('#4d8c90');
ellipse(140, 730, 700, 310);
fill('#2f6a74');
ellipse(680, 800, 760, 330);
fill('#17404b');
ellipse(400, 1240, 1500, 700);

function branch(x, y, angle, length, level) {
  const x2 = x + cos(angle) * length;
  const y2 = y - sin(angle) * length;
  stroke('#2c2230', level * 1.7);
  line(x, y, x2, y2);

  if (level > 1) {
    const sway = random(-9, 9) - wind;
    branch(x2, y2, angle + spread + sway, length * shrink, level - 1);
    branch(x2, y2, angle - spread + sway, length * shrink, level - 1);
  } else {
    stroke(null);
    fill(random() < 0.6 ? '#f2769a' : '#ffd3dc');
    alpha(0.85);
    circle(x2, y2, blossom * random(0.6, 1.4));
    alpha(1);
  }
}

branch(370, 546, 90, trunk, levels);

// fallen petals
fill('#f2769a');
for (let i = 0; i < 40; i++) {
  ellipse(random(160, 620), random(556, 592), 5, 2.5, random(0, 180));
}
`;

  const face = `// Drag an eye in the picture and watch eyeGap change.
// Drag the head and the whole face comes along.

const cx = 400;
const cy = 310;
const head = 170;
const eyeGap = 68;
const eyeSize = 30;
const look = 8;
const smile = 58;
const brow = 14;

background('#f2769a', '#fbc4ab');

// ears, then head
fill('#17404b');
circle(cx - head * 0.76, cy - head * 0.78, 62);
circle(cx + head * 0.76, cy - head * 0.78, 62);
fill('#fff0d4');
circle(cx, cy, head);

// cheeks
fill('#f9a08f');
alpha(0.7);
circle(cx - 108, cy + 44, 27);
circle(cx + 108, cy + 44, 27);
alpha(1);

function eye(x, y) {
  fill('#ffffff');
  stroke('#17404b', 6);
  circle(x, y, eyeSize);
  stroke(null);
  fill('#17404b');
  circle(x + look, y + 4, eyeSize * 0.5);
  fill('#ffffff');
  circle(x + look + 5, y - 2, eyeSize * 0.16);
}
eye(cx - eyeGap, cy - 26);
eye(cx + eyeGap, cy - 26);

// brows
stroke('#17404b', 10);
line(cx - eyeGap - 28, cy - 82 + brow, cx - eyeGap + 26, cy - 88 - brow);
line(cx + eyeGap - 26, cy - 88 - brow, cx + eyeGap + 28, cy - 82 + brow);

// nose and mouth
stroke(null);
fill('#17404b');
ellipse(cx, cy + 28, 17, 12);
fill(null);
stroke('#17404b', 8);
quad(cx - 62, cy + 76, cx, cy + 76 + smile, cx + 62, cy + 76);
`;

  const seeds = `// A sunflower turns by the same angle for every seed.
// Drag turn by a hair (hold Alt for finer steps).

const turn = 137.5;
const count = 620;
const spacing = 10.4;
const size = 7.5;
const hue = 345;

background('#123a45', '#1f5563');
fill('#17404b');
circle(400, 300, 276);

for (let i = 0; i < count; i++) {
  const angle = i * turn;
  const r = spacing * sqrt(i);
  const t = i / count;
  fill(hsl(hue + t * 50, 85, 58 + t * 22));
  circle(400 + cos(angle) * r, 300 + sin(angle) * r, size * (0.35 + t * 0.65));
}
`;

  const pendulum = `// Drag any number, even by a hair.
// The dashed line shows where it went before.

const gravity = 0.3;
const start = 125;
const arms = [130, 110];

function init() {
  let x = 400, y = 250;
  const balls = [];
  for (const arm of arms) {
    x += sin(start) * arm;
    y += cos(start) * arm;
    balls.push({ x, y, vx: 0, vy: 0 });
  }
  return { balls };
}

function update(s) {
  // Many small steps keep the arms stiff.
  const steps = 20;
  for (let i = 0; i < steps; i++) move(s.balls, 1 / steps);
}

function move(balls, time) {
  const before = balls.map((b) => [b.x, b.y]);
  for (const b of balls) {
    b.vy += gravity * time;
    b.x += b.vx * time;
    b.y += b.vy * time;
  }

  // Pull every ball back to the length of its arm.
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    const a = i ? balls[i - 1] : { x: 400, y: 250 };
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = sqrt(dx * dx + dy * dy);
    const pull = (length - arms[i]) / length;
    const share = i ? 0.5 : 0;   // the first arm hangs from the wall
    a.x += dx * pull * share;
    a.y += dy * pull * share;
    b.x -= dx * pull * (1 - share);
    b.y -= dy * pull * (1 - share);
  }

  balls.forEach((b, i) => {
    b.vx = (b.x - before[i][0]) / time;
    b.vy = (b.y - before[i][1]) / time;
  });
}

function draw(s) {
  background('#1f5563', '#f9b9a6');
  let x = 400, y = 250;
  s.balls.forEach((b) => {
    stroke('#17404b', 7);
    line(x, y, b.x, b.y);
    x = b.x;
    y = b.y;
  });
  stroke(null);
  fill('#17404b');
  circle(400, 250, 9);
  s.balls.forEach((b, i) => {
    fill(i % 2 ? '#fff0d4' : '#f2769a');
    circle(b.x, b.y, 20);
  });
}

function trail(s) {
  const last = s.balls[s.balls.length - 1];
  return [last.x, last.y];
}
`;

  const ball = `// Drag bounce. Every jump changes at once.

const gravity = 0.5;
const bounce = 0.86;
const push = 4.2;
const size = 34;
const floorY = 510;

function init() {
  return { x: 70, y: 90, vx: push, vy: 0, squash: 0 };
}

function update(s) {
  s.vy += gravity;
  s.x += s.vx;
  s.y += s.vy;
  s.squash *= 0.8;

  if (s.y > floorY - size) {
    s.squash = clamp(s.vy / 40, 0, 0.45);
    s.y = floorY - size;
    s.vy *= -bounce;
  }
  if (s.x < size || s.x > WIDTH - size) {
    s.x = clamp(s.x, size, WIDTH - size);
    s.vx *= -1;
  }
}

function draw(s) {
  background('#f2769a', '#fbc4ab');
  fill('#17404b');
  rect(-400, floorY, 1600, 600);

  // The shadow shrinks as the ball rises.
  const height = (floorY - size - s.y) / floorY;
  alpha(0.5);
  fill('#0c2932');
  ellipse(s.x, floorY + 14, size * (1.1 - height * 0.7), 6);
  alpha(1);

  const wide = size * (1 + s.squash);
  const tall = size * (1 - s.squash);
  fill('#fff0d4');
  ellipse(s.x, floorY - size > s.y ? s.y : floorY - tall, wide, tall);
}

function trail(s) {
  return [s.x, s.y];
}
`;

  const fountain = `// Every drop does three things: rise, fall, drift.

const power = 13;
const gravity = 0.24;
const wind = 0.01;
const spread = 11;
const drops = 2;
const size = 7;

function init() {
  return { water: [], count: 0 };
}

function update(s) {
  for (let i = 0; i < drops; i++) {
    const angle = random(-spread, spread);
    const speed = power * random(0.85, 1);
    s.water.push({ x: 400, y: 440, vx: sin(angle) * speed, vy: -cos(angle) * speed });
  }
  for (const d of s.water) {
    d.vx += wind;
    d.vy += gravity;
    d.x += d.vx;
    d.y += d.vy;
  }
  s.water = s.water.filter((d) => d.y < 500);
  s.count = s.water.length;
}

function draw(s) {
  background('#123a45', '#3f8188');

  // Fast drops are pale, slow ones pink.
  for (const d of s.water) {
    const speed = sqrt(d.vx * d.vx + d.vy * d.vy) / power;
    fill(hsl(345, 85, 64 + speed * 28));
    circle(d.x, d.y, size * (0.5 + speed * 0.5));
  }

  fill('#0c2932');
  ellipse(400, 505, 250, 34);
  fill('#5d9c9b');
  ellipse(400, 497, 236, 25);
  fill('#0c2932');
  rect(384, 432, 32, 74, 8);
}
`;

  const hole = `// Mass bends light. Drag mass to 0 to switch that off.
// The green code runs on the graphics card, per pixel.

const mass = 1;
const tilt = 9;
const distance = 24;
const inner = 3;
const outer = 11;
const spin = 1;
const glow = 1.6;
const detail = 130;

function init() {
  return { time: 0 };
}

function update(s) {
  s.time += 1 / 60;
}

function draw(s) {
  shader(light, {
    time: s.time, mass, tilt, distance,
    inner, outer, spin, glow, detail,
  });
}

const light = \`
float random(vec2 cell) {
  return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
}

// Smooth noise that joins up with itself after 'turns' cells.
float noise(vec2 at, float turns) {
  vec2 cell = floor(at), f = smoothstep(0.0, 1.0, at - cell);
  float a = mod(cell.x, turns), b = mod(cell.x + 1.0, turns);
  return mix(mix(random(vec2(a, cell.y)), random(vec2(b, cell.y)), f.x),
             mix(random(vec2(a, cell.y + 1.0)), random(vec2(b, cell.y + 1.0)), f.x), f.y);
}

// Glowing gas goes round faster on the inside, which draws it out into streaks.
float gas(float r, float angle, float age) {
  float turn = angle / 6.28318 + spin * age * pow(r, -1.5);
  return 0.5 * noise(vec2(turn * 7.0, r * 2.0), 7.0)
       + 0.3 * noise(vec2(turn * 16.0, r * 6.0), 16.0)
       + 0.2 * noise(vec2(turn * 34.0, r * 15.0), 34.0);
}

vec4 disc(vec3 at, vec3 ray) {
  float r = length(at.xz);
  if (r < inner || r > outer) return vec4(0.0);

  // Two layers take turns, so that the streaks never wind up too far.
  float angle = atan(at.z, at.x), t = time / 14.0;
  float streaks = mix(gas(r, angle, fract(t) * 14.0), gas(r, angle, fract(t + 0.5) * 14.0),
                      abs(2.0 * fract(t) - 1.0));
  float edge = smoothstep(inner, inner * 1.15, r) * smoothstep(outer, mix(inner, outer, 0.4), r);
  float heat = inner / r;

  // Gas that comes towards you looks brighter.
  vec3 flow = vec3(at.z, 0.0, -at.x) / r * sqrt(mass / (2.0 * r));
  float towards = pow(1.0 / (1.0 + dot(flow, normalize(ray))), 3.0);

  vec3 colour = mix(vec3(0.86, 0.2, 0.38), vec3(1.0, 0.8, 0.58), smoothstep(0.25, 0.95, heat));
  float dense = edge * smoothstep(0.15, 0.75, streaks);
  return vec4(colour * glow * (0.3 + 2.2 * heat * heat) * towards, dense * 0.9);
}

vec3 stars(vec3 ray) {
  vec2 sky = vec2(atan(ray.z, ray.x), asin(clamp(ray.y, -1.0, 1.0))) * 38.0;
  float chance = random(floor(sky)), spot = length(fract(sky) - 0.5);
  vec3 night = mix(vec3(0.008, 0.035, 0.05), vec3(0.03, 0.1, 0.12), 0.5 + 0.5 * ray.y);
  return night + vec3(0.9, 0.95, 1.0) * step(0.96, chance) * smoothstep(0.14, 0.0, spot);
}

vec3 pixel(vec2 p) {
  vec2 at = (p - vec2(400.0, 300.0)) / 300.0;
  float a = radians(tilt);
  vec3 eye = vec3(0.0, sin(a), cos(a)) * distance;
  vec3 ray = normalize(vec3(at.x, 0.0, 0.0) - at.y * vec3(0.0, cos(a), -sin(a)) - 2.3 * eye / distance);

  // Follow the light backwards from your eye, one small step after another.
  vec3 light = vec3(0.0), here = eye;
  float seen = 1.0;
  float swing = dot(cross(here, ray), cross(here, ray));
  for (float i = 0.0; i < detail; i++) {
    float r = length(here);
    if (r < mass) { seen = 0.0; break; }        // it fell in
    if (r > distance * 1.2) break;              // it got away
    float far = 8.0 / detail * max(r, 0.5);
    ray -= 1.5 * mass * swing * here / pow(max(r, 0.1), 5.0) * far;
    vec3 next = here + ray * far;
    if (here.y * next.y < 0.0) {                // it went through the disc
      vec4 hit = disc(mix(here, next, here.y / (here.y - next.y)), ray);
      light += seen * hit.a * hit.rgb;
      seen *= 1.0 - hit.a;
    }
    here = next;
  }
  light += seen * stars(normalize(ray));
  return pow(1.0 - exp(-light), vec3(0.8));
}
\`;
`;

  const christmas = `// Write your own greeting, then press Share to send it.
// Drag turns to wind the lights around the tree.

const greeting = 'Merry Christmas';
const tall = 400;
const wide = 190;
const tiers = 6;
const droop = 34;
const turns = 5.3;
const lights = 210;
const baubles = 26;
const flakes = 150;

background('#0f2f3d', '#c9798c');

// moon, stars and hills
fill('#fff0d4');
alpha(0.12);
circle(655, 120, 78);
alpha(1);
circle(655, 120, 46);
for (let i = 0; i < 60; i++) {
  alpha(random(0.3, 0.9));
  const size = random(0.6, 1.7);
  circle(random(-200, 1000), random(-60, 330), size);
}
alpha(1);
fill('#6d93a3');
ellipse(90, 640, 520, 190);
fill('#8fb3bd');
ellipse(760, 660, 560, 185);
fill('#eef6f6');
ellipse(400, 800, 1100, 275);

// How far the tree reaches at height t: 0 is the ground, 1 the top.
function reach(t) {
  const step = t * tiers - floor(t * tiers);
  return wide * (1 - t) * (1.1 - 0.38 * step) + 4;
}
const ground = 520;
const heightAt = (t) => ground - t * tall;

// shadow and trunk
fill('#b9d3da');
ellipse(400, 556, wide * 1.05, 15);
fill('#4a2a3b');
rect(387, 505, 26, 50, 4);

// needles, from the ground up
fill(null);
const needles = 1100;
for (let i = 0; i < needles; i++) {
  const t = i / needles;
  const side = random(-1, 1);
  const x = 400 + side * reach(t);
  const y = heightAt(t) + droop * abs(side) * (1.1 - t) + 8;
  const light = 13 + 19 * abs(side) + random(0, 9);
  stroke(hsl(168 - light * 0.5, 44, light), 6 - 3.5 * t);
  quad(400 + side * 12, heightAt(t) - 18, 400 + side * reach(t) * 0.6, heightAt(t) - 8, x, y);
  if (abs(side) > 0.72 && random() < 0.5) {
    stroke('#eef6f6', 3.6 - 2 * t);
    line(x, y - 2, x - side * 13 * (1.1 - t), y - 7);
  }
}
stroke(null);

// a string of lights, only where it passes in front
const colours = ['#ffd98a', '#ffd3dc', '#fff3c4', '#f2769a'];
for (let i = 0; i < lights; i++) {
  const t = 0.03 + (i / lights) * 0.9;
  const angle = t * turns * 360;
  if (cos(angle) < 0.2) continue;
  const x = 400 + sin(angle) * wide * (1 - t) * 0.8;
  const y = heightAt(t) + cos(angle) * 24 * (1.1 - t) + 4;
  fill(colours[i % 4]);
  alpha(0.22);
  circle(x, y, 9 - 4 * t);
  alpha(1);
  circle(x, y, 3.2 - 1.2 * t);
}

// baubles
function bauble(x, y, r, colour) {
  fill(colour);
  circle(x, y, r);
  fill('#ffffff');
  alpha(0.55);
  circle(x - r * 0.35, y - r * 0.35, r * 0.27);
  alpha(1);
  fill('#ffd98a');
  rect(x - r * 0.2, y - r * 1.25, r * 0.4, r * 0.35, 1);
}
for (let i = 0; i < baubles; i++) {
  const t = 0.09 + (i / baubles) * 0.78;
  const side = sin(i * 137.5) * 0.74;
  const y = heightAt(t) + droop * abs(side) * (1.1 - t) + 8;
  bauble(400 + side * reach(t), y, 11.5 - 5 * t, ['#d3215c', '#f6b65c', '#f7e6d8'][i % 3]);
}

// presents
function present(x, y, w, h, paper, ribbon) {
  fill(paper);
  rect(x, y - h, w, h, 3);
  fill(ribbon);
  rect(x + w * 0.42, y - h, w * 0.16, h);
  ellipse(x + w * 0.38, y - h - 4, w * 0.15, 5, 25);
  ellipse(x + w * 0.62, y - h - 4, w * 0.15, 5, -25);
}
present(258, 556, 62, 44, '#d3215c', '#ffe9c9');
present(474, 557, 78, 36, '#2f7f8c', '#ffd98a');
present(314, 562, 46, 30, '#f6b65c', '#d3215c');

// the star
const starX = 400;
const starY = heightAt(1) - 12;
const starSize = 27;
const points = [];
for (let i = 0; i < 10; i++) {
  const r = i % 2 ? starSize * 0.45 : starSize;
  points.push(starX + r * sin(i * 36), starY - r * cos(i * 36));
}
fill('#ffd98a');
alpha(0.13);
circle(starX, starY, starSize * 2.6);
circle(starX, starY, starSize * 1.7);
alpha(1);
fill('#fff3c4');
poly(points);

// snow
fill('#ffffff');
for (let i = 0; i < flakes; i++) {
  alpha(random(0.35, 0.95));
  circle(random(-200, 1000), random(-100, 700), random(1, 3.2));
}
alpha(1);

fill('#17404b');
text(greeting, 400 - greeting.length * 8.3, 592, 34);
`;

  // mode: the button it is under. The first of each mode opens first.
  // recording: what a program with an update() has already done when it opens, on a loop. Without one it just runs.
  //   keys that were held down: [key, first frame, last frame]
  IOP.demos = {
    game: { mode: 'game', name: 'Game', code: game, recording: { frames: 200, keys: [['right', 12, 168], ['jump', 78, 81]] } },
    pendulum: { mode: 'motion', name: 'Pendulum', code: pendulum, recording: { frames: 420, keys: [] } },
    ball: { mode: 'motion', name: 'Bouncing ball', code: ball, recording: { frames: 420, keys: [] } },
    fountain: { mode: 'motion', name: 'Fountain', code: fountain, recording: { frames: 300, keys: [] } },
    hole: { mode: 'motion', name: 'Black hole', code: hole },
    tree: { mode: 'drawing', name: 'Blossom tree', code: tree },
    face: { mode: 'drawing', name: 'Face', code: face },
    seeds: { mode: 'drawing', name: 'Sunflower', code: seeds },
    christmas: { mode: 'drawing', name: 'Christmas tree', code: christmas },
  };
})();
