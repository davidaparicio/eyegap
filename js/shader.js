/*
 * shader.js - pictures worked out pixel by pixel on the graphics card, for shader(code, values).
 *
 * The user's GLSL has a function `vec3 pixel(vec2 p)`, where p is a place on the same 800 x 600 page that
 * circle() and friends use. Every entry of `values` is a uniform, so dragging a number in the
 * JavaScript never recompiles anything.
 *
 * How heavy that is depends on the code and the machine, so the cost is measured, and the picture is
 * made with as many pixels as fit in BUDGET_MS and then stretched.
 */
(function () {
  'use strict';

  const IOP = (globalThis.IOP = globalThis.IOP || {});

  const BUDGET_MS = 8;          // half of a frame
  const FEWEST = 30000;         // pixels; any blurrier and there is nothing left to see
  const MEASURE_EVERY = 10;     // draws; measuring makes the page wait for the graphics card
  const KEEP = 6;               // compiled programs
  const OURS = 1000000;         // line number from which the GLSL is ours, not the user's

  let canvas = null, gl = null;
  let programs = new Map();     // GLSL -> {program, places} or {problem}
  let last = {};                // what the canvas shows
  let size = 0, draws = 0;      // pixels that fit in the budget, and draws since the program changed

  function forget() {
    canvas = gl = null;
    programs = new Map();
    last = {};
  }

  function start() {
    if (gl) return true;
    canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
    if (!gl) return false;
    const mine = canvas;
    canvas.addEventListener('webglcontextlost', () => { if (mine === canvas) forget(); });
    return true;
  }

  // ---------------------------------------------------------------- compiling

  const TYPES = [null, 'float', 'vec2', 'vec3', 'vec4'];

  function wrap(cmd) {
    const uniforms = cmd.values.map(([name, parts]) => `uniform ${TYPES[parts]} ${name};`).join('\n');
    return `#version 300 es
precision highp float;
precision highp int;
uniform vec4 _page;
uniform float _tall;
out vec4 _ink;
${uniforms}
#line 1
${cmd.code}
#line ${OURS}
void main() { _ink = vec4(pixel(vec2(gl_FragCoord.x, _tall - gl_FragCoord.y) * _page.xy + _page.zw), 1.0); }`;
  }

  function build(cmd) {
    const code = wrap(cmd);
    let made = programs.get(code);
    if (made) return made;
    made = compile(code, cmd);
    programs.set(code, made);
    if (programs.size > KEEP) {
      const [oldest, { program }] = programs.entries().next().value;
      if (program) gl.deleteProgram(program);
      programs.delete(oldest);
    }
    return made;
  }

  function compile(code, cmd) {
    const program = gl.createProgram();
    const corners = '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }';
    const parts = [[gl.VERTEX_SHADER, corners], [gl.FRAGMENT_SHADER, code]].map(([type, text]) => {
      const part = gl.createShader(type);
      gl.shaderSource(part, text);
      gl.compileShader(part);
      gl.attachShader(program, part);
      return part;
    });
    gl.linkProgram(program);
    const works = gl.getProgramParameter(program, gl.LINK_STATUS);
    const log = works ? '' : gl.getShaderInfoLog(parts[1]) || gl.getProgramInfoLog(program) || '';
    for (const part of parts) gl.deleteShader(part);
    if (!works) {
      gl.deleteProgram(program);
      return { problem: explain(log) };
    }
    const place = (name) => gl.getUniformLocation(program, name);
    return { program, page: place('_page'), tall: place('_tall'), places: cmd.values.map(([name]) => place(name)) };
  }

  /** The first complaint of the GLSL compiler -> {message, line}, line counted within the user's GLSL. */
  function explain(log) {
    const found = /ERROR:\s*\d+:(\d+):\s*(.*)/.exec(log);
    if (!found) return { message: 'The graphics card refuses this GLSL', line: null };
    const line = Number(found[1]), message = found[2].replace(/^'' : /, '').replace(/\0/g, '').trim();
    if (line < OURS) return { message: `GLSL: ${message}`, line };
    return {
      message: /pixel/.test(message) ? 'The GLSL needs a function vec3 pixel(vec2 p)' : 'The GLSL is not finished. Is a } missing?',
      line: null,
    };
  }

  /** Throws, with a line, if a picture has a shader that can't be drawn. */
  function check(list) {
    for (const cmd of list) {
      if (cmd.fn !== 'shader') continue;
      const { problem } = start() ? build(cmd) : { problem: { message: 'shader() needs WebGL 2, which is missing or turned off in this browser', line: null } };
      if (!problem) continue;
      const line = problem.line && cmd.codeLine ? cmd.codeLine + problem.line - 1 : cmd.line;
      throw Object.assign(new Error(problem.message), { line });
    }
  }

  // ---------------------------------------------------------------- drawing

  function draw(made, cmd, view, pixels) {
    const share = Math.min(1, Math.sqrt(pixels / (view.w * view.h)));
    const w = Math.max(1, Math.round(view.w * share)), h = Math.max(1, Math.round(view.h * share));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    gl.useProgram(made.program);
    gl.uniform4f(made.page, view.w / w / view.scale, view.h / h / view.scale, -view.ox / view.scale, -view.oy / view.scale);
    gl.uniform1f(made.tall, h);
    let from = 0;
    cmd.values.forEach(([, parts], i) => {
      gl[`uniform${parts}fv`](made.places[i], cmd.args.slice(from, from + parts));
      from += parts;
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Reading a pixel back is the one way to find out in every browser when the card is done.
  const pixel = new Uint8Array(4);
  function timed(...args) {
    const began = performance.now();
    draw(...args);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return Math.max(0.5, performance.now() - began);     // some browsers only count whole milliseconds
  }

  function render(made, cmd, view) {
    const all = view.w * view.h;
    if (made !== last.made) {
      // Start small, so that a slow machine isn't stuck on its first picture. The very first draw is slower than the rest.
      timed(made, cmd, view, 1);
      let tried = FEWEST, ms = timed(made, cmd, view, tried);
      while (ms < BUDGET_MS / 4 && tried < all) { tried *= 4; ms = timed(made, cmd, view, tried); }
      size = Math.max(FEWEST, (Math.min(tried, all) / ms) * BUDGET_MS);
      draws = 0;
    }
    if (++draws % MEASURE_EVERY) return draw(made, cmd, view, size);
    const ms = timed(made, cmd, view, size), fits = Math.max(FEWEST, (Math.min(size, all) / ms) * BUDGET_MS);
    if (fits < size * 0.75 || fits > size * 1.3) size = fits;    // small changes would only make it flicker
  }

  function paint(ctx, cmd) {
    const { width: w, height: h } = ctx.canvas, { a: scale, e: ox, f: oy } = ctx.getTransform();
    if (!w || !h || !start() || gl.isContextLost()) return;
    const made = build(cmd);
    if (made.problem) return;                            // check() has reported it
    const key = [w, h, scale, ox, oy, ...cmd.args].join();
    if (made !== last.made || key !== last.key) {        // hovering repaints, but changes nothing in here
      render(made, cmd, { w, h, scale, ox, oy });
      last = { made, key };
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, w, h);
    ctx.restore();
  }

  IOP.shader = { check, paint, get pixels() { return canvas ? canvas.width * canvas.height : 0; } };
})();
