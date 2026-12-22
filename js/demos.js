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

  IOP.demos = {
    game: {
      code: game,
      // Keys held down during the recording that loops when the page opens: [key, first frame, last frame]
      recording: { frames: 200, keys: [['right', 12, 168], ['jump', 78, 81]] },
    },
    tree: { code: tree },
    face: { code: face },
    seeds: { code: seeds },
  };
})();
