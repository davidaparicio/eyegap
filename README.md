# Eyegap

A live-coding playground that closes the gap between the code you write and the picture you see. There is no Run button: every change shows up on the next frame.

![Dragging the number bounce in the code. The hero's recorded path bends as the number grows, until it reaches the star.](docs/bounce.gif)

It rebuilds the core ideas of Bret Victor's talk [Inventing on Principle](https://www.youtube.com/watch?v=PUv66718DII).

## Open it

**[Try the live demo](https://davidaparicio.github.io/eyegap/)**, published from `main` by a GitHub Actions workflow once the tests pass.

To run it yourself, download `eyegap.html` and open it in a browser. That one file is the whole app. Or open `index.html` from a clone. There is nothing to install or build.

## What to try

- **Drag a number.** The game opens on a looping run that just misses a star. Drag `bounce` from 1.3 to about 1.7: the recorded run plays again under the new value and reaches it. The dashed line is the path as it was.
- **Move through time.** Drag the slider under the picture. An edit made while paused or looping replays the recording with the same key presses. An edit made while playing changes the rules from now on.
- **Play.** Arrow keys run and jump, `P` pauses. While paused, left and right step one frame.
- **Watch things move.** Motion has a double pendulum, a bouncing ball, a fountain and a black hole. They can be rewound and replayed like the game.
- **Bend light.** In the black hole, drag `mass` to 0 and gravity is off: the ring is flat again. Then try `tilt`.
- **Send a Christmas card.** Open the [Christmas tree](https://davidaparicio.github.io/eyegap/#christmas), write your own greeting in the code and press Share. Whoever opens the link sees the tree being drawn.
- **Drag the picture.** Open Drawing, choose Face and pull an eye outwards: `eyeGap` changes in the code. Drag the head and the whole face follows.
- **Step through a drawing.** In Drawing, the slider goes shape by shape and highlights the line that drew each one.

While dragging a number, Shift goes ten times faster and Alt ten times finer. Alt+Up and Alt+Down change the number at the caret. The round arrow next to Loop reloads the original code, and Undo brings yours back.

## Share what you made

**Share** copies a link that opens your version of the code. The code itself is in the link, compressed, so nothing is stored anywhere and the link keeps working. To link to an example as it is, put its name from `js/demos.js` after a `#`, as in `#hole` or `#christmas`. A link opens in a sandboxed frame, where the code can't reach anything else at the same address.

## Writing code for it

The left pane takes plain JavaScript with drawing functions in scope. The canvas is 800 by 600, and `sin`, `cos`, `arc` and `ellipse` take degrees.

| | |
|---|---|
| Style | `background(color, bottomColor)` `fill(color)` `stroke(color, width)` `alpha(0 to 1)` |
| Shapes | `circle(x, y, r)` `ellipse(x, y, rx, ry, angle)` `rect(x, y, w, h, radius)` `line(x1, y1, x2, y2)` `quad(x1, y1, cx, cy, x2, y2)` `arc(x, y, r, start, end)` `poly([x, y, ...])` `text(str, x, y, size)` |
| Maths | `sin cos abs min max floor ceil round sqrt pow sign clamp lerp random hsl PI WIDTH HEIGHT` |

A drawing is just top-level code. Under Game and Motion, a program has `init()`, `update(s, input)` and `draw(s)`, and optionally `trail(s)` for the path to show. Keep everything that changes in `s`: that is what makes rewinding possible.

### On the graphics card

`shader(code, values)` fills the picture with colours worked out pixel by pixel. The code is GLSL (WebGL 2) with a function `vec3 pixel(vec2 p)`, where `p` is a place on the same 800 by 600 page. The values become numbers of the same name in the GLSL, so they can be dragged like any other:

```js
const size = 90;
shader(`vec3 pixel(vec2 p) {
  return distance(p, vec2(400, 300)) < size ? vec3(1, .5, .6) : vec3(.1, .2, .3);
}`, { size });
```

This is much heavier than drawing shapes, and the black hole is heavy on purpose: it follows a ray of light for every pixel, in up to 130 steps. Eyegap measures how long the graphics card takes and draws with fewer pixels if it needs more than half a frame, so a slow machine gets a softer picture, not a slower one. Pausing with `P` stops the work.

## How it works

| File | Job |
|---|---|
| `js/engine.js` | Compiles the code, records and replays history, and works out which number a dragged shape should change. No DOM. |
| `js/editor.js` | CodeMirror, plus number scrubbing |
| `js/shapes.js`, `js/stage.js` | Painting, hit testing, highlights and the motion trail |
| `js/shader.js` | `shader()`: compiling, measuring and drawing with WebGL |
| `js/share.js` | Share links, and the sandbox they open in |
| `js/app.js` | The feedback loop that joins them, and the timeline |
| `js/demos.js` | The example programs |

`eyegap.html` is generated. After changing anything, run `node bundle.js`.

## Tests

```bash
npm install
npx playwright install
npm test
```

That uses Chromium. For the others, set `EYEGAP_BROWSER` to `firefox` or `webkit`, the engine of Safari. GitHub runs all three on every push. Each takes about a minute, and only the tests need anything installed. They drive the app in a real browser with mouse, keyboard and touch, both from `index.html` and from `eyegap.html`, so run `node bundle.js` first if you changed the code. Firefox only has WebGL when there is a screen; without one, use `xvfb-run -a npm test` or the black hole is skipped. To check another copy, such as the live demo, set `EYEGAP_URL` and run `node test/app.test.js`.

## Limits

- Tested in Chromium, Firefox and WebKit, the engine of Safari. Touch is only tested in Chromium.
- Code you type or paste runs in the page itself. Endless loops are stopped, but don't paste in code you don't trust. Only shared links are sandboxed.
- An endless or very long loop in GLSL can't be stopped. It may freeze the page until the browser steps in.
- A drawing can have up to 30,000 shapes, and the game remembers its last 10 seconds.

## Licence

[MIT](LICENSE). Uses [CodeMirror 5](https://codemirror.net/5/) and [Acorn](https://github.com/acornjs/acorn), both under the MIT licence, included in `vendor/`.
