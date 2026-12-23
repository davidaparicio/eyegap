/*
 * engine.js: turns the text in the editor into pictures, and time into something you can hold.
 *
 *   compile(source)  -> Program      parse once, instrument, then run as often as you like
 *   History                          recorded game states that can be rewound and re-simulated
 *   createDrag(...)                  from "this shape was dragged" back to "these numbers change"
 *
 * No DOM in here; everything also runs in node (needs a global `acorn`).
 *
 * How the user's code is prepared (never adding or removing a line, so line numbers stay true):
 *   42                ->  __n[7]                   numbers can be overridden without re-parsing
 *   circle(a, b, c)   ->  circle.call(3, a, b, c)  every shape knows which call in the code drew it
 *   loops, functions  ->  get a counter            nothing can hang the page, and we know the call depth
 */
(function () {
  'use strict';

  const IOP = (globalThis.IOP = globalThis.IOP || {});

  // ------------------------------------------------------------------ errors

  class CodeError extends Error {
    constructor(message, line = null, col = null, phase = 'runtime') {
      super(message);
      this.name = 'CodeError';
      this.line = line;
      this.col = col;
      this.phase = phase;
    }
  }

  // ------------------------------------------------------------------ run state
  // User code is synchronous and never nested, so one set of plain variables describes "the run
  // that is going on now". That keeps the hot paths (shape calls, loop ticks) free of lookups.

  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

  const limits = { ms: 150, ops: 1e7, shapes: 30000 };
  // Code that has done this little is not in an endless loop, just on a slow computer. It gets PATIENCE times as long.
  const FEW_OPS = 50000;
  const PATIENCE = 10;
  const MAX_DEPTH = 4000; // comfortably before the browser's own stack overflow
  const CHECK_EVERY = 256; // ticks between two looks at the clock
  const STALL_MS = 50; // the most one look can add: when the computer itself hangs, the code isn't to blame

  let ops = 0;
  let nextCheck = 0;
  let began = 0;
  let spent = 0;
  let lastLook = 0;
  let aborted = false;
  let lastLine = null; // line of the latest tick: fallback when a browser's stack has no line numbers
  let depth = 0;
  let functions = []; // [{name, line}] of the running program, indexed by __in(k)

  let list = null; // display list being filled, or null when nothing is being drawn
  let instances = []; // per site: how often it ran in this render
  let sites = [];
  let drawing = null; // the program that is being drawn
  let fillColor = null;
  let strokeColor = null;
  let strokeWidth = 1;
  let alphaValue = 1;
  let seed = 0;

  // Separate random streams, so that what draw() uses never shifts what update() gets.
  const SALT = { top: 1, init: 2, step: 3, draw: 4, trail: 5 };

  function begin(salt, frame) {
    ops = 0;
    nextCheck = CHECK_EVERY;
    spent = 0;
    began = lastLook = now();
    aborted = false;
    lastLine = null;
    depth = 0;
    list = null;
    seed = Math.imul((frame | 0) + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b);
    nextRandom();
  }

  function beginDrawing(program) {
    list = [];
    drawing = program;
    sites = program.sites;
    instances = new Array(sites.length + 1).fill(0);
    fillColor = '#222';
    strokeColor = null;
    strokeWidth = 1;
    alphaValue = 1;
  }

  // mulberry32
  function nextRandom() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function overBudget() {
    const time = now();
    spent += Math.min(time - lastLook, STALL_MS);
    lastLook = time;
    const slow = ops > FEW_OPS ? spent > limits.ms : time - began > limits.ms * PATIENCE;
    if (aborted || ops > limits.ops || slow) {
      // Stay "over budget", so a try/catch in the user's code can't swallow the stop.
      aborted = true;
      nextCheck = -1;
      return true;
    }
    nextCheck = ops + CHECK_EVERY;
    return false;
  }

  /** Start of every loop iteration. */
  function tick(line) {
    lastLine = line;
    if (++ops > nextCheck && overBudget()) {
      throw new CodeError('This loops for too long. Does it ever stop?', line);
    }
  }

  /** Start of every function. Returns the depth to restore when it ends. */
  function enter(k) {
    if (++ops > nextCheck && overBudget()) {
      const { name, line } = functions[k];
      throw new CodeError(`This takes too long. ${name ? name + '()' : 'This function'} runs too many times.`, line);
    }
    if (depth >= MAX_DEPTH) throw endlessRecursion(k);
    return depth++;
  }

  function leave(previousDepth) {
    depth = previousDepth;
  }

  /** End of an arrow function without braces: `x => y` became `x => __r(__in(k), (y))`. */
  function leaveWith(previousDepth, value) {
    depth = previousDepth;
    return value;
  }

  function endlessRecursion(k) {
    const { name, line } = functions[k] || { name: null, line: lastLine };
    return new CodeError(`${name ? name + '()' : 'This function'} keeps calling itself and never stops.`, line);
  }

  // ------------------------------------------------------------------ the user's vocabulary

  const PARAMS = {
    circle: ['x', 'y', 'r'],
    ellipse: ['x', 'y', 'rx', 'ry', 'angle'],
    rect: ['x', 'y', 'w', 'h', 'radius'],
    line: ['x1', 'y1', 'x2', 'y2'],
    quad: ['x1', 'y1', 'cx', 'cy', 'x2', 'y2'],
    arc: ['x', 'y', 'r', 'start', 'end'],
    text: ['str', 'x', 'y', 'size'],
  };

  function describe(value) {
    if (typeof value === 'string') return JSON.stringify(value.length > 20 ? value.slice(0, 20) + '…' : value);
    if (typeof value === 'function') return 'a function';
    if (Array.isArray(value)) return 'a list';
    if (value !== null && typeof value === 'object') return 'an object';
    return String(value);
  }

  function badNumber(fn, param, value, site) {
    const at = typeof site === 'number' ? sites[site] : null;
    const message =
      value === undefined
        ? `${fn}() is missing a number for ${param}`
        : typeof value === 'number'
          ? `${fn}() got ${value} for ${param}`
          : `${fn}() needs a number for ${param}, but got ${describe(value)}`;
    return new CodeError(message, at ? at.line : null, at ? at.col : null);
  }

  // Number.isFinite is false for anything that isn't a number, so it is the only check on the happy path.
  function checkNumbers(fn, site, args, first) {
    for (let i = first; i < args.length; i++) {
      if (!Number.isFinite(args[i])) throw badNumber(fn, PARAMS[fn][i], args[i], site);
    }
  }

  function push(fn, site, args) {
    const known = typeof site === 'number'; // false for e.g. points.forEach(circle)
    if (list.length >= limits.shapes) {
      aborted = true;
      nextCheck = -1;
      throw new CodeError(`That is more than ${limits.shapes} shapes.`, known ? sites[site].line : lastLine);
    }
    const slot = known ? site : sites.length;
    list.push({
      fn,
      args,
      fill: fillColor,
      stroke: strokeColor,
      lineWidth: strokeWidth,
      alpha: alphaValue,
      site: known ? site : -1,
      inst: instances[slot]++,
      line: known ? sites[site].line : lastLine,
      depth,
    });
  }

  function color(fn, value) {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') throw new CodeError(`${fn}() needs a colour like '#f60', but got ${describe(value)}`);
    return value;
  }

  // `this` is the site id, see the header. Outside of drawing (list === null) shapes do nothing.
  const shapes = {
    background(top, bottom) {
      if (list === null) return;
      if (typeof top !== 'string') {
        const at = typeof this === 'number' ? sites[this] : {};
        throw new CodeError(`background() needs a colour like '#def', but got ${describe(top)}`, at.line, at.col);
      }
      push('background', this, [top, color('background', bottom)]);
    },
    circle(x, y, r) {
      if (list === null) return;
      const args = [x, y, r];
      checkNumbers('circle', this, args, 0);
      push('circle', this, args);
    },
    ellipse(x, y, rx, ry, angle = 0) {
      if (list === null) return;
      const args = [x, y, rx, ry, angle];
      checkNumbers('ellipse', this, args, 0);
      push('ellipse', this, args);
    },
    rect(x, y, w, h, radius = 0) {
      if (list === null) return;
      const args = [x, y, w, h, radius];
      checkNumbers('rect', this, args, 0);
      push('rect', this, args);
    },
    line(x1, y1, x2, y2) {
      if (list === null) return;
      const args = [x1, y1, x2, y2];
      checkNumbers('line', this, args, 0);
      push('line', this, args);
    },
    quad(x1, y1, cx, cy, x2, y2) {
      if (list === null) return;
      const args = [x1, y1, cx, cy, x2, y2];
      checkNumbers('quad', this, args, 0);
      push('quad', this, args);
    },
    arc(x, y, r, start, end) {
      if (list === null) return;
      const args = [x, y, r, start, end];
      checkNumbers('arc', this, args, 0);
      push('arc', this, args);
    },
    text(str, x, y, size = 16) {
      if (list === null) return;
      const args = [String(str), x, y, size];
      checkNumbers('text', this, args, 1);
      push('text', this, args);
    },
    poly(points) {
      if (list === null) return;
      const at = (typeof this === 'number' && sites[this]) || {};
      if (!Array.isArray(points)) {
        throw new CodeError(`poly() needs a list like [x0, y0, x1, y1], but got ${describe(points)}`, at.line, at.col);
      }
      const flat = points.slice();
      if (flat.length % 2) throw new CodeError('poly() has an x without a y at the end of its list', at.line, at.col);
      for (let i = 0; i < flat.length; i++) {
        if (!Number.isFinite(flat[i])) throw badNumber('poly', `${i % 2 ? 'y' : 'x'}${i >> 1}`, flat[i], this);
      }
      push('poly', this, [flat]);
    },
    /** Pixels worked out on the graphics card, see shader.js. `values` become numbers of the same name in the GLSL. */
    shader(code, values = {}) {
      if (list === null) return;
      const at = (typeof this === 'number' && sites[this]) || {};
      const fail = (message) => new CodeError(message, at.line, at.col);
      if (typeof code !== 'string') throw fail(`shader() needs GLSL code as text, but got ${describe(code)}`);
      if (values === null || typeof values !== 'object' || Array.isArray(values)) {
        throw fail(`shader() needs its values like { size: 3 }, but got ${describe(values)}`);
      }
      const args = [];
      const parts = [];
      for (const name of Object.keys(values)) {
        const value = values[name];
        const numbers = Array.isArray(value) ? value : [value];
        if (!/^[a-z]\w*$/i.test(name)) throw fail(`shader() can't use ${name} as a name in GLSL`);
        if (numbers.length < 1 || numbers.length > 4) throw fail(`shader() takes lists of up to 4 numbers, but ${name} has ${numbers.length}`);
        for (const v of numbers) if (!Number.isFinite(v)) throw badNumber('shader', name, v, this);
        args.push(...numbers);
        parts.push([name, numbers.length]);
      }
      push('shader', this, args);
      const from = drawing.source.indexOf(code); // to report a mistake in the GLSL on the right line
      Object.assign(list[list.length - 1], { code, values: parts, codeLine: from < 0 ? null : drawing._at(from).line });
    },
  };

  const DEGREE = Math.PI / 180;
  const hundredths = (v) => Math.round(v * 100) / 100; // also keeps 1e-7 style notation out of colours

  const seededMath = {};
  for (const key of Object.getOwnPropertyNames(Math)) seededMath[key] = Math[key];
  seededMath.random = nextRandom;
  Object.freeze(seededMath);

  const vocabulary = {
    ...shapes,
    fill(value) {
      fillColor = color('fill', value);
    },
    stroke(value, width = 1) {
      if (!Number.isFinite(width)) throw badNumber('stroke', 'width', width);
      strokeColor = color('stroke', value);
      strokeWidth = width;
    },
    alpha(value) {
      if (!Number.isFinite(value)) throw badNumber('alpha', 'its value', value);
      alphaValue = Math.min(1, Math.max(0, value));
    },
    sin: (degrees) => Math.sin(degrees * DEGREE),
    cos: (degrees) => Math.cos(degrees * DEGREE),
    abs: Math.abs,
    min: Math.min,
    max: Math.max,
    floor: Math.floor,
    ceil: Math.ceil,
    round: Math.round,
    sqrt: Math.sqrt,
    pow: Math.pow,
    sign: Math.sign,
    PI: Math.PI,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    lerp: (a, b, t) => a + (b - a) * t,
    random: (lo = 0, hi = 1) => lo + (hi - lo) * nextRandom(),
    hsl(h, s, l, a = 1) {
      if (!Number.isFinite(h + s + l + a)) {
        const i = [h, s, l, a].findIndex((v) => !Number.isFinite(v));
        throw badNumber('hsl', 'hsla'[i], [h, s, l, a][i]);
      }
      return `hsla(${hundredths(h)}, ${hundredths(s)}%, ${hundredths(l)}%, ${Math.round(a * 1000) / 1000})`;
    },
    Math: seededMath,
  };

  const SHAPES = new Set(Object.keys(shapes));
  const API_NAMES = [...Object.keys(vocabulary), 'WIDTH', 'HEIGHT'];
  const API = new Set(API_NAMES);
  const INTERNAL = { __n: 'numbers', __t: tick, __in: enter, __out: leave, __r: leaveWith };

  // Harmless parts of JavaScript that come from the page itself.
  const BUILTINS = new Set(
    ('undefined NaN Infinity isNaN isFinite parseInt parseFloat Array Object String Number Boolean JSON Map Set ' +
      'Symbol RegExp BigInt Error TypeError RangeError Int8Array Uint8Array Uint8ClampedArray Int16Array ' +
      'Uint16Array Int32Array Uint32Array Float32Array Float64Array arguments').split(' '),
  );

  // Things people will reach for, with the reason they aren't here.
  const UNAVAILABLE = {
    Date: "Date isn't available: time comes from update(), so that it can be rewound",
    performance: "performance isn't available: time comes from update(), so that it can be rewound",
    setTimeout: "setTimeout isn't available: count frames in update() instead",
    setInterval: "setInterval isn't available: count frames in update() instead",
    requestAnimationFrame: "requestAnimationFrame isn't needed: update() already runs once per frame",
    console: "console isn't available: show values in the picture with text(value, x, y)",
  };
  for (const name of ('window document globalThis self top parent global process require fetch localStorage sessionStorage ' +
    'alert prompt confirm Function eval Promise Worker navigator location history XMLHttpRequest WebSocket').split(' ')) {
    UNAVAILABLE[name] = `${name} isn't available here`;
  }

  // ------------------------------------------------------------------ parsing and instrumenting

  function lineIndex(source) {
    const starts = [0];
    for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) starts.push(i + 1);
    /** offset -> {line (1-based), col (0-based)} */
    return (offset) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return { line: lo + 1, col: offset - starts[lo] };
    };
  }

  const PARSE_OPTIONS = { ecmaVersion: 'latest', sourceType: 'module' };

  function parse(source, at) {
    try {
      // 'module' only because it makes acorn apply strict mode rules; import/export are refused later.
      return globalThis.acorn.parse(source, PARSE_OPTIONS);
    } catch (e) {
      if (typeof e.pos !== 'number') throw e;
      throw friendlySyntaxError(source, at, e);
    }
  }

  function friendlySyntaxError(source, at, e) {
    const make = (message, offset) => {
      const { line, col } = at(offset);
      return new CodeError(message, line, col, 'syntax');
    };
    const message = e.message.replace(/\s*\(\d+:\d+\)$/, '');
    const end = source.trimEnd().length;

    if (message === 'Unexpected token') {
      const unclosed = innermostUnclosed(source, e.pos);
      const rest = source.slice(e.pos);
      const atEnd = !rest.replace(/\/\/.*|\/\*[^]*?\*\//g, '').trim();
      if (atEnd) {
        return unclosed === null
          ? make('This is not finished yet', Math.max(0, end - 1))
          : make(`This ${source[unclosed]} is never closed`, unclosed);
      }
      const token = /^(?:[\w$]+|[^\s\w])/.exec(rest)[0];
      if (unclosed !== null && /^[\w$'"`]/.test(token)) {
        return make(`Unexpected ${token}. Is a comma or a closing ${CLOSER[source[unclosed]]} missing before it?`, e.pos);
      }
      return make(`Unexpected ${token}`, e.pos);
    }
    if (message === 'Unterminated string constant' || message === 'Unterminated template') {
      return make('This text never ends. Is a quote missing?', e.pos);
    }
    const declared = /^Identifier '(.+)' has already been declared$/.exec(message);
    if (declared) return make(`${declared[1]} is already declared`, e.pos);
    return make(message, Math.min(e.pos, Math.max(0, source.length - 1)));
  }

  const CLOSER = { '(': ')', '[': ']', '{': '}', '${': '}' };

  /** Offset of the innermost bracket that is still open at `until`, or null. */
  function innermostUnclosed(source, until) {
    const open = [];
    try {
      for (const token of globalThis.acorn.tokenizer(source, PARSE_OPTIONS)) {
        if (token.start >= until) break;
        const label = token.type.label;
        if (label === '(' || label === '[' || label === '{' || label === '${') open.push(token.start);
        else if (label === ')' || label === ']' || label === '}') open.pop();
      }
    } catch (e) {
      // The tokenizer can stumble over half-typed text; what we have so far is still useful.
    }
    return open.length ? open[open.length - 1] : null;
  }

  class Scope {
    constructor(parent, isFunction) {
      this.parent = parent;
      this.fn = isFunction ? this : parent.fn; // where `var` goes
      this.names = new Map(); // name -> 'var' | 'let' | 'const' | 'function' | 'class' | 'param'
    }
    lookup(name) {
      for (let s = this; s; s = s.parent) if (s.names.has(name)) return s;
      return null;
    }
  }

  const MUTATORS = new Set(['push', 'pop', 'shift', 'unshift', 'splice']);

  /**
   * One walk over the syntax tree: finds the numbers, the shape calls, every name that is used and where it
   * is declared, and the text edits that instrument the code.
   */
  function analyse(source, ast, at, withDepth) {
    const root = new Scope(null, true);
    const literals = [];
    const calls = []; // possible shape calls; whether `circle` is really ours is known once all scopes are
    const refs = [];
    const mutations = []; // `thing.x = 1`, `thing.push(1)`
    const fns = [];
    const edits = []; // {pos, end, text, closes}

    let scope = root;

    const fail = (message, node) => {
      const { line, col } = at(node.start);
      throw new CodeError(message, line, col, 'syntax');
    };
    const insert = (pos, text, closes = false) => edits.push({ pos, end: pos, text, closes });

    function within(newScope, work) {
      const outer = scope;
      scope = newScope;
      work();
      scope = outer;
    }

    function declare(name, kind, node, target = scope) {
      if (name in INTERNAL || name === '__s') fail(`${name} is reserved, please pick another name`, node);
      target.names.set(name, kind);
    }

    /** Walks a destructuring pattern; `onName` gets each identifier that is bound or assigned. */
    function pattern(node, onName) {
      if (!node) return;
      switch (node.type) {
        case 'Identifier':
          return onName(node);
        case 'ObjectPattern':
          for (const p of node.properties) {
            if (p.type === 'RestElement') pattern(p.argument, onName);
            else {
              if (p.computed) visit(p.key);
              pattern(p.value, onName);
            }
          }
          return;
        case 'ArrayPattern':
          for (const element of node.elements) pattern(element, onName);
          return;
        case 'AssignmentPattern':
          pattern(node.left, onName);
          return visit(node.right);
        case 'RestElement':
          return pattern(node.argument, onName);
        default: // a member expression as assignment target
          noteMutation(node);
          return visit(node);
      }
    }

    function noteMutation(node) {
      const start = node;
      while (node.type === 'MemberExpression') node = node.object;
      if (node.type === 'Identifier' && node !== start) mutations.push({ name: node.name, node, scope });
    }

    const written = (node) => refs.push({ name: node.name, node, scope, write: true });

    function visitFunction(node, name) {
      if (node.async) fail("async functions aren't available here", node);
      if (node.type === 'FunctionDeclaration') declare(node.id.name, 'function', node.id);
      within(new Scope(scope, true), () => {
        if (node.type === 'FunctionExpression' && node.id) declare(node.id.name, 'function', node.id);
        for (const p of node.params) pattern(p, (id) => declare(id.name, 'param', id));
        const k = fns.length;
        fns.push({ name: node.id ? node.id.name : name || null, line: at(node.start).line });
        const body = node.body;
        if (body.type !== 'BlockStatement') {
          insert(body.start, `__r(__in(${k}),(`);
          visit(body);
          insert(body.end, '))', true);
        } else if (node.generator || !withDepth) {
          insert(body.start + 1, `__out(__in(${k}));`);
          body.body.forEach(visit);
        } else {
          insert(body.start + 1, `const __s=__in(${k});try{`);
          body.body.forEach(visit);
          insert(body.end - 1, '}finally{__out(__s)}', true);
        }
      });
    }

    function visitLoopBody(loop) {
      const body = loop.body;
      const tickCall = `__t(${at(loop.start).line});`;
      if (body.type === 'BlockStatement') {
        insert(body.start + 1, tickCall);
        visit(body);
      } else {
        insert(body.start, '{' + tickCall);
        visit(body);
        insert(body.end, '}', true);
      }
    }

    function visitClass(node) {
      if (node.type === 'ClassDeclaration') declare(node.id.name, 'class', node.id);
      visit(node.superClass);
      within(new Scope(scope, false), () => {
        if (node.type === 'ClassExpression' && node.id) declare(node.id.name, 'class', node.id);
        node.body.body.forEach(visit);
      });
    }

    function visitNamed(node, name) {
      if (node && (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression')) visitFunction(node, name);
      else visit(node);
    }

    function visit(node) {
      if (!node) return;
      switch (node.type) {
        case 'Literal':
          if (typeof node.value === 'number') {
            const i = literals.length;
            literals.push({ i, from: node.start, to: node.end, line: at(node.start).line, value: node.value });
            edits.push({ pos: node.start, end: node.end, text: `__n[${i}]`, closes: false });
          }
          return;
        case 'Identifier':
          refs.push({ name: node.name, node, scope, write: false });
          return;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression':
          return visitFunction(node);
        case 'ClassDeclaration':
        case 'ClassExpression':
          return visitClass(node);
        case 'VariableDeclaration':
          for (const d of node.declarations) {
            const target = node.kind === 'var' ? scope.fn : scope;
            pattern(d.id, (id) => declare(id.name, node.kind, id, target));
            visitNamed(d.init, d.id.name);
          }
          return;
        case 'BlockStatement':
        case 'StaticBlock':
          return within(new Scope(scope, false), () => node.body.forEach(visit));
        case 'ForStatement':
          return within(new Scope(scope, false), () => {
            visit(node.init);
            visit(node.test);
            visit(node.update);
            visitLoopBody(node);
          });
        case 'ForInStatement':
        case 'ForOfStatement':
          if (node.await) fail("await isn't available here", node);
          return within(new Scope(scope, false), () => {
            if (node.left.type === 'VariableDeclaration') visit(node.left);
            else pattern(node.left, written);
            visit(node.right);
            visitLoopBody(node);
          });
        case 'WhileStatement':
          visit(node.test);
          return visitLoopBody(node);
        case 'DoWhileStatement':
          visitLoopBody(node);
          return visit(node.test);
        case 'SwitchStatement':
          visit(node.discriminant);
          return within(new Scope(scope, false), () => {
            for (const c of node.cases) {
              visit(c.test);
              c.consequent.forEach(visit);
            }
          });
        case 'CatchClause':
          return within(new Scope(scope, false), () => {
            pattern(node.param, (id) => declare(id.name, 'let', id));
            visit(node.body);
          });
        case 'AssignmentExpression':
          pattern(node.left, written);
          return visitNamed(node.right, node.left.name);
        case 'UpdateExpression':
          return pattern(node.argument, written);
        case 'MemberExpression':
          visit(node.object);
          if (node.computed) visit(node.property);
          return;
        case 'Property':
        case 'MethodDefinition':
        case 'PropertyDefinition':
          if (node.computed) visit(node.key);
          return visitNamed(node.value, node.computed ? null : node.key.name);
        case 'CallExpression': {
          const callee = node.callee;
          if (callee.type === 'Identifier' && SHAPES.has(callee.name)) calls.push({ node, scope });
          if (callee.type === 'MemberExpression' && !callee.computed && MUTATORS.has(callee.property.name)) {
            noteMutation(callee);
          }
          visit(callee);
          node.arguments.forEach(visit);
          return;
        }
        case 'LabeledStatement':
          return visit(node.body);
        case 'BreakStatement':
        case 'ContinueStatement':
        case 'MetaProperty':
          return;
        case 'AwaitExpression':
          return fail("await isn't available here", node);
        case 'ImportExpression':
        case 'ImportDeclaration':
          return fail("import isn't available here", node);
        case 'ExportNamedDeclaration':
        case 'ExportDefaultDeclaration':
        case 'ExportAllDeclaration':
          return fail("export isn't needed here", node);
        default:
          for (const key in node) {
            const child = node[key];
            if (Array.isArray(child)) {
              for (const c of child) if (c && typeof c.type === 'string') visit(c);
            } else if (child && typeof child.type === 'string') visit(child);
          }
      }
    }

    ast.body.forEach(visit);
    return { root, literals, calls, refs, mutations, fns, edits, fail };
  }

  function checkNames(info) {
    for (const { name, node, scope, write } of info.refs) {
      const owner = scope.lookup(name);
      if (owner) {
        if (write && owner.names.get(name) === 'const') {
          info.fail(`${name} is a const, so it can't change. Declare it with let instead`, node);
        }
      } else if (API.has(name)) {
        if (write) info.fail(`${name} is built in and can't be changed`, node);
      } else if (Object.hasOwn(UNAVAILABLE, name)) {
        info.fail(UNAVAILABLE[name], node);
      } else if (!BUILTINS.has(name)) {
        const guess = closestName(name, scope);
        info.fail(`${name} is not defined${guess ? `. Did you mean ${guess}?` : ''}`, node);
      }
    }
  }

  function closestName(name, scope) {
    const candidates = [];
    for (let s = scope; s; s = s.parent) candidates.push(...s.names.keys());
    candidates.push(...API_NAMES);
    let best = null;
    let bestDistance = name.length <= 3 ? 2 : 3;
    for (const candidate of candidates) {
      const d = candidate.toLowerCase() === name.toLowerCase() ? 0.5 : editDistance(name, candidate);
      if (d < bestDistance && d < candidate.length) {
        best = candidate;
        bestDistance = d;
      }
    }
    return best;
  }

  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      row = next;
    }
    return row[b.length];
  }

  function gameWarnings(info, at) {
    const warnings = [];
    const seen = new Set();
    const warn = (name, node) => {
      if (seen.has(name)) return;
      seen.add(name);
      warnings.push({
        line: at(node.start).line,
        message: `\`${name}\` lives outside the state, so rewinding can't restore it. Put it in init().`,
      });
    };
    const isGlobal = (scope, name) => scope.fn !== info.root && scope.lookup(name) === info.root;
    for (const r of info.refs) if (r.write && isGlobal(r.scope, r.name)) warn(r.name, r.node);
    for (const m of info.mutations) if (isGlobal(m.scope, m.name)) warn(m.name, m.node);
    for (const { node, scope } of info.calls) {
      if (scope.fn === info.root) {
        warnings.push({ line: at(node.start).line, message: `${node.callee.name}() only shows up when it is called from draw().` });
      }
    }
    return warnings.sort((a, b) => a.line - b.line);
  }

  /** Splices the edits into the source. At one position: what ends there, then what starts there. */
  function splice(source, edits) {
    edits.forEach((e, i) => (e.order = i));
    edits.sort((a, b) => a.pos - b.pos || b.closes - a.closes || a.order - b.order);
    const out = [];
    let pos = 0;
    for (const e of edits) {
      out.push(source.slice(pos, e.pos), e.text);
      pos = e.end;
    }
    out.push(source.slice(pos));
    return out.join('');
  }

  /** Offset in the instrumented code -> offset in the source. */
  function originalOffset(edits, offset) {
    let shift = 0; // instrumented minus original
    for (const e of edits) {
      const start = e.pos + shift;
      if (offset < start) break;
      if (offset < start + e.text.length) return e.pos;
      shift += e.text.length - (e.end - e.pos);
    }
    return offset - shift;
  }

  // Everything before the user's code goes on the line where that code starts.
  const SOURCE_NAME = 'iop-code.js';
  const HEAD =
    `"use strict";const {${[...API_NAMES, ...Object.keys(INTERNAL)].join(',')}}=__env;` + 'return function(){';
  const tail = (exports) => `\n;return {${exports}}}\n//# sourceURL=${SOURCE_NAME}`;

  // Chrome/Safari/Firefox honour sourceURL in stacks; older Firefox says "... > Function:3:7".
  const FRAME = /(?:iop-code\.js|> Function):(\d+):(\d+)/;

  // `new Function` puts a browser-dependent number of lines before the body: measure instead of assuming.
  const LINE_OFFSET = (() => {
    try {
      new Function('__env', `throw new Error("x")\n//# sourceURL=${SOURCE_NAME}`)();
    } catch (e) {
      const frame = FRAME.exec(e.stack || '');
      return frame ? Number(frame[1]) - 1 : null;
    }
    return null;
  })();

  // ------------------------------------------------------------------ Program

  const ROLES = ['init', 'update', 'draw', 'trail'];
  const NEEDED = {
    init: 'A game needs a function init() that returns the starting state',
    update: 'A game needs a function update(s, input) that moves things',
    draw: 'A game needs a function draw(s) that shows the state',
  };

  function compile(source, { width = 800, height = 600 } = {}) {
    if (!globalThis.acorn) throw new Error('engine.js needs acorn to be loaded first');
    const at = lineIndex(source);
    const ast = parse(source, at);

    // The fallback leaves out the call depth: its try/finally wrapper rejects a few legal oddities
    // (such as `var f; function f() {}` inside a function).
    for (const withDepth of [true, false]) {
      const info = analyse(source, ast, at, withDepth);
      checkNames(info);
      try {
        return new Program(source, info, at, width, height);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        if (!withDepth) throw new CodeError(e.message, null, null, 'syntax');
      }
    }
  }

  class Program {
    constructor(source, info, at, width, height) {
      const has = (name) => info.root.names.has(name);
      const used = (name) => info.refs.some((r) => r.name === name && r.scope.lookup(name) === info.root);

      this.source = source;
      this.literals = info.literals;
      this.kind = has('update') ? 'game' : 'art';
      // init and draw that nobody calls: a game whose `update` is being renamed or has gone missing.
      const lostGame = this.kind === 'art' && has('init') && has('draw') && !used('init') && !used('draw');
      if (this.kind === 'game' || lostGame) {
        for (const role in NEEDED) if (!has(role)) throw new CodeError(NEEDED[role], null, null, 'syntax');
      }
      this.warnings = this.kind === 'game' ? gameWarnings(info, at) : [];

      this.sites = [];
      const edits = info.edits;
      for (const { node, scope } of info.calls) {
        const name = node.callee.name;
        if (scope.lookup(name)) continue; // the user's own function of that name
        const paren = /^\s*\(/.exec(source.slice(node.callee.end, node.callee.end + 200));
        if (!paren) continue;
        const id = this.sites.length;
        const start = at(node.start);
        this.sites.push({
          id, fn: name, from: node.start, to: node.end, line: start.line, endLine: at(node.end).line, col: start.col,
        });
        const end = node.callee.end + paren[0].length;
        const breaks = paren[0].replace(/[^\n]/g, ''); // `circle` newline `(`: keep the line count
        const comma = node.arguments.length ? ',' : '';
        edits.push({ pos: node.callee.end, end, text: `.call(${breaks}${id}${comma}`, closes: false });
      }

      this._at = at;
      this._edits = edits;
      this._functions = info.fns;
      this._numbers = info.literals.map((l) => l.value);
      this._rounds = info.refs.some((r) => r.name === 'round' || r.name === 'floor' || r.name === 'ceil' || r.name === 'Math');
      this._code = splice(source, edits);
      const env = { ...vocabulary, ...INTERNAL, __n: this._numbers, WIDTH: width, HEIGHT: height };
      const exports = this.kind === 'game' ? ROLES.filter(has).join(',') : '';
      this._run = new Function('__env', HEAD + this._code + tail(exports))(env);

      // Running a game's top level gives its functions. Kept for the plain numbers and the latest overrides.
      this._plain = null;
      this._variant = null;
      this._variantKey = '';
    }

    /** Art: render(). Game: render(state, frame). Never changes `state`. */
    render(state, frame = 0, overrides) {
      this._override(overrides);
      try {
        if (this.kind === 'art') {
          begin(SALT.draw, 0);
          functions = this._functions;
          beginDrawing(this);
          this._run();
        } else {
          const game = this._game(overrides);
          const copy = clone(state);
          begin(SALT.draw, frame);
          functions = this._functions;
          beginDrawing(this);
          depth = -1; // so that depth 0 is the body of draw(), as it is the top level for art
          game.draw(copy);
        }
        return list;
      } catch (e) {
        throw this._explain(e);
      } finally {
        list = null;
        this._restore(overrides);
      }
    }

    init(overrides) {
      this._override(overrides);
      try {
        const game = this._game(overrides);
        begin(SALT.init, 0);
        functions = this._functions;
        const state = game.init();
        if (state === null || typeof state !== 'object' || Array.isArray(state)) {
          throw new CodeError('init() has to return an object, like { x: 100, y: 50 }', this._lineOf('init'));
        }
        return clone(state); // detached from anything the code may still hold on to
      } catch (e) {
        throw this._explain(e);
      } finally {
        this._restore(overrides);
      }
    }

    step(state, input, frame = 0, overrides) {
      this._override(overrides);
      try {
        const game = this._game(overrides);
        const next = clone(state);
        begin(SALT.step, frame);
        functions = this._functions;
        game.update(next, copyInput(input));
        return next;
      } catch (e) {
        throw this._explain(e);
      } finally {
        this._restore(overrides);
      }
    }

    /** Called for hundreds of states per edit, so trail() gets the state itself: it is expected to only read. */
    trailPoint(state) {
      if (this.kind !== 'game') return null;
      try {
        const game = this._game();
        if (typeof game.trail !== 'function') return null;
        begin(SALT.trail, 0);
        functions = this._functions;
        const p = game.trail(state);
        return Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
      } catch (e) {
        throw this._explain(e);
      }
    }

    _game(overrides) {
      if (this.kind !== 'game') throw new CodeError('This program has no update(), so there is nothing to play');
      const key = overrides ? JSON.stringify(overrides) : '';
      const kept = key ? (this._variantKey === key ? this._variant : null) : this._plain;
      if (kept) return kept;
      begin(SALT.top, 0);
      functions = this._functions;
      const game = this._run();
      for (const role in NEEDED) {
        if (typeof game[role] !== 'function') throw new CodeError(`${role} has to be a function`);
      }
      if (key) {
        this._variant = game;
        this._variantKey = key;
      } else this._plain = game;
      return game;
    }

    _override(overrides) {
      if (overrides) for (const i in overrides) this._numbers[i] = overrides[i];
    }

    _restore(overrides) {
      if (overrides) for (const i in overrides) this._numbers[i] = this.literals[i].value;
    }

    _lineOf(name) {
      const fn = this._functions.find((f) => f.name === name);
      return fn ? fn.line : null;
    }

    /** Any thrown value -> CodeError with a line. */
    _explain(e) {
      if (e instanceof CodeError) {
        if (e.line == null) Object.assign(e, this._locate(e));
        return e;
      }
      const { line, col } = this._locate(e);
      return new CodeError(this._friendly(e), line, col);
    }

    _locate(e) {
      const frame = LINE_OFFSET === null ? null : FRAME.exec((e && e.stack) || '');
      if (!frame) return { line: lastLine, col: null };
      const line = Number(frame[1]) - LINE_OFFSET;
      let col = Number(frame[2]) - 1;
      if (line === 1) col -= HEAD.length;
      const lines = this._code.split('\n');
      if (line < 1 || line > lines.length || col < 0) return { line: lastLine, col: null };
      let offset = col;
      for (let i = 0; i < line - 1; i++) offset += lines[i].length + 1;
      return this._at(Math.min(originalOffset(this._edits, offset), this.source.length));
    }

    _friendly(e) {
      if (!(e instanceof Error)) return `The code threw ${describe(e)}`;
      const message = String(e.message)
        .split('\n')[0]
        .replace(/__n\[(\d+)\]/g, (_, i) => this.source.slice(this.literals[i].from, this.literals[i].to));
      if (/call stack|too much recursion/i.test(message)) return 'A function keeps calling itself and never stops.';
      const read = /^Cannot (read|set) propert(?:y|ies) of (undefined|null) \((?:reading|setting) '(.+)'\)$/.exec(message);
      if (read) return `Can't ${read[1]} .${read[3]} here, because what comes before it is ${read[2]}`;
      const early = /^Cannot access '(.+)' before initialization$/.exec(message);
      if (early) return `${early[1]} is used before the line that declares it`;
      return message || 'Something went wrong here';
    }
  }

  function copyInput(input) {
    return { left: !!(input && input.left), right: !!(input && input.right), jump: !!(input && input.jump) };
  }

  // ------------------------------------------------------------------ plain data

  /** Deep copy that keeps shared references shared (`s.target = s.enemies[0]` still is that enemy afterwards). */
  function clone(value) {
    return typeof value === 'object' && value !== null ? cloneObject(value, new Map()) : value;
  }

  function cloneObject(value, seen) {
    let copy = seen.get(value);
    if (copy !== undefined) return copy;
    const isArray = Array.isArray(value);
    if (!isArray) {
      const proto = Object.getPrototypeOf(value);
      if (proto === Object.prototype) copy = {};
      else if (value instanceof Map) {
        seen.set(value, (copy = new Map()));
        for (const [k, v] of value) copy.set(cloneAny(k, seen), cloneAny(v, seen));
        return copy;
      } else if (value instanceof Set) {
        seen.set(value, (copy = new Set()));
        for (const v of value) copy.add(cloneAny(v, seen));
        return copy;
      } else if (ArrayBuffer.isView(value)) {
        seen.set(value, (copy = value.slice()));
        return copy;
      } else copy = Object.create(proto);
    } else copy = new Array(value.length);
    seen.set(value, copy);

    if (isArray) {
      for (let i = 0; i < value.length; i++) {
        const v = value[i];
        copy[i] = typeof v === 'object' && v !== null ? cloneObject(v, seen) : cloneAny(v);
      }
    } else {
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i++) {
        const v = value[keys[i]];
        copy[keys[i]] = typeof v === 'object' && v !== null ? cloneObject(v, seen) : cloneAny(v);
      }
    }
    return copy;
  }

  function cloneAny(value, seen) {
    if (typeof value === 'object' && value !== null) return cloneObject(value, seen);
    if (typeof value === 'function') {
      // It would keep running old code after an edit.
      throw new CodeError('The state can only hold data, but there is a function in it');
    }
    return value;
  }

  function sameData(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (a instanceof Map || a instanceof Set) return sameData([...a], [...b]);
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((k) => Object.hasOwn(b, k) && sameData(a[k], b[k]));
  }

  // ------------------------------------------------------------------ History

  const REPLAY_MS = 1500; // a whole replay may not take longer than this

  /** states[k] --inputs[k]--> states[k + 1]. States are never modified, only replaced. */
  class History {
    constructor(capacity = 600) {
      this.capacity = Math.max(1, capacity);
      this.states = [];
      this.inputs = [];
      this.startFrame = 0;
      this._init = null; // what init() of the adopted program returned
    }

    get length() {
      return this.states.length;
    }

    reset(program) {
      const init = program.init();
      this.states = [init];
      this.inputs = [];
      this.startFrame = 0;
      this._init = init;
    }

    advance(program, input) {
      const last = this.states.length - 1;
      const used = copyInput(input);
      const next = program.step(this.states[last], used, this.startFrame + last);
      this.states.push(next);
      this.inputs.push(used);
      while (this.states.length > this.capacity) {
        this.states.shift();
        this.inputs.shift();
        this.startFrame++;
      }
      return next;
    }

    truncate(k) {
      const last = Math.max(0, Math.min(k, this.states.length - 1));
      this.states.length = last + 1;
      this.inputs.length = last;
    }

    replay(program) {
      if (!this.states.length) return this.reset(program);
      const init = program.init();
      const states = [this.startFrame === 0 ? init : patchState(this.states[0], this._init, init)];
      const deadline = now() + REPLAY_MS;
      for (let k = 0; k < this.inputs.length; k++) {
        states.push(program.step(states[k], this.inputs[k], this.startFrame + k));
        if (now() > deadline) throw new CodeError('update() is too slow to play the past again', program._lineOf('update'));
      }
      this.states = states;
      this._init = init;
    }

    hotSwap(program) {
      if (!this.states.length) return this.reset(program);
      const init = program.init();
      const last = this.states.length - 1;
      this.states[last] = patchState(this.states[last], this._init, init);
      this._init = init;
    }
  }

  /** Carries edits to init() over into a state that is already under way. */
  function patchState(state, oldInit, newInit) {
    const stale = Object.keys(newInit).filter(
      (key) => !Object.hasOwn(state, key) || !Object.hasOwn(oldInit, key) || !sameData(oldInit[key], newInit[key]),
    );
    if (!stale.length) return state;
    const patched = clone(state);
    for (const key of stale) patched[key] = clone(newInit[key]);
    return patched;
  }

  // ------------------------------------------------------------------ measuring shapes

  function measure(cmd, handle) {
    const a = cmd.args;
    switch (handle) {
      case 'move':
        if (cmd.fn === 'background' || cmd.fn === 'shader') return null;
        if (cmd.fn === 'poly') return a[0].length >= 2 ? [a[0][0], a[0][1]] : null;
        return cmd.fn === 'text' ? [a[1], a[2]] : [a[0], a[1]];
      case 'size':
        if (cmd.fn === 'circle' || cmd.fn === 'arc') return [a[2], a[2]];
        if (cmd.fn === 'ellipse' || cmd.fn === 'rect') return [a[2], a[3]];
        return cmd.fn === 'text' ? [a[3], a[3]] : null;
      case 'start':
        return cmd.fn === 'line' || cmd.fn === 'quad' ? [a[0], a[1]] : null;
      case 'end':
        if (cmd.fn === 'line') return [a[2], a[3]];
        return cmd.fn === 'quad' ? [a[4], a[5]] : null;
      default:
        return null;
    }
  }

  /** True when a change did only what the handle is for: move without reshaping, resize without moving, ... */
  function isClean(before, after, handle) {
    const flat = (cmd) => (cmd.fn === 'poly' ? cmd.args[0] : cmd.fn === 'text' ? cmd.args.slice(1) : cmd.args);
    const a = flat(before);
    const b = flat(after);
    if (a.length !== b.length) return false;
    const moved = (i) => b[i] - a[i];
    const same = (p, q) => Math.abs(p - q) <= 1e-9;
    const points = before.fn === 'line' || before.fn === 'quad' || before.fn === 'poly';
    let from = 0; // the arguments the handle is supposed to change
    let to = 2;
    if (handle === 'end') [from, to] = [a.length - 2, a.length];
    else if (handle === 'size') [from, to] = [2, before.fn === 'circle' || before.fn === 'arc' || before.fn === 'text' ? 3 : 4];
    for (let i = 0; i < a.length; i++) {
      if (i >= from && i < to) continue;
      if (!same(moved(i), handle === 'move' && points ? moved(i % 2) : 0)) return false;
    }
    return true;
  }

  function changed(a, b) {
    if (a.fn !== b.fn || a.fill !== b.fill || a.stroke !== b.stroke || a.alpha !== b.alpha || a.lineWidth !== b.lineWidth) return true;
    const p = a.fn === 'poly' ? a.args[0] : a.args;
    const q = a.fn === 'poly' ? b.args[0] : b.args;
    if (p.length !== q.length) return true;
    for (let i = 0; i < p.length; i++) {
      if (p[i] !== q[i] && !(Math.abs(p[i] - q[i]) <= 1e-10)) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ dragging shapes

  // For finding the numbers; solving comes on top. The first is for finding the best one. A slow or busy
  // computer may go on to the second, because a drag that starts late beats one that does nothing.
  const DRAG_MS = 50;
  const DRAG_PATIENCE_MS = 1000;
  const SOLVE_MS = 12;
  const CLOSE_ENOUGH = 0.05; // logical pixels

  /**
   * Finds the one or two numbers in the code that put this shape where it is: nudge every number a little,
   * draw again, see what moved. No analysis of the code, so it works through variables, loops and recursion.
   */
  function createDrag(program, render, cmdIndex, handle) {
    const normal = { ...limits };
    const started = now();
    let astray = false; // did the latest nudge change more than positions and sizes?
    try {
      const base = render(undefined);
      const shape = base[cmdIndex];
      const origin = shape && measure(shape, handle);
      if (!origin) return null;

      // A nudge that sends the code astray (`if (n === 0) return`, now never true) should fail fast.
      limits.shapes = base.length;
      limits.ops = ops * 4 + 1e5;
      limits.ms = 100;

      const home = shape.site >= 0 ? program.sites[shape.site].from : 0;
      const distance = (l) => Math.abs(l.from - home);
      const nearest = program.literals.slice().sort((a, b) => distance(a) - distance(b));

      const oneAxis = handle === 'size' && shape.fn !== 'rect' && shape.fn !== 'ellipse'; // [r, r], [size, size]
      const usable = (found, axis) => found.some((c) => c.slope[axis] !== 0);
      let candidates = probeAll((l) => Math.max(Math.abs(l.value), 0.01) * 1e-3);
      if (program._rounds && !(usable(candidates, 0) && (oneAxis || usable(candidates, 1)))) {
        // round() and friends swallow small nudges: try whole steps.
        const bold = probeAll((l) => (Number.isInteger(l.value) ? 1 : 0));
        candidates = candidates.concat(bold.filter((b) => !candidates.some((c) => c.literal === b.literal)));
      }

      const chosen = choose(candidates, oneAxis);
      if (!chosen.length) return null;
      return makeDrag({ program, render, shape, count: base.length, cmdIndex, handle, origin, chosen, oneAxis, normal });

      function probeAll(nudgeOf) {
        const found = [];
        for (const literal of nearest) {
          const spent = now() - started;
          if (spent > DRAG_PATIENCE_MS || (spent > DRAG_MS && usable(found, 0) && (oneAxis || usable(found, 1)))) break;
          const nudge = nudgeOf(literal);
          if (!nudge) continue;
          // One direction may cross a threshold (`i < 5`) where the other doesn't.
          const c = probe(literal, nudge) || (astray && probe(literal, -nudge));
          if (c) found.push(c);
        }
        return found;
      }

      function probe(literal, nudge) {
        const value = literal.value + nudge;
        astray = true;
        let after;
        try {
          after = render({ [literal.i]: value });
        } catch (e) {
          return null;
        }
        const nudged = after[cmdIndex];
        if (after.length !== base.length || nudged.site !== shape.site || nudged.inst !== shape.inst) return null;
        astray = false;
        const m = measure(nudged, handle);
        const slope = [(m[0] - origin[0]) / nudge, oneAxis ? 0 : (m[1] - origin[1]) / nudge].map((d) => (Math.abs(d) < 1e-3 ? 0 : d));
        if (!slope[0] && !slope[1]) return null;
        let others = 0;
        for (let i = 0; i < base.length; i++) if (i !== cmdIndex && changed(base[i], after[i])) others++;
        return {
          literal, slope, nudge, others,
          messy: isClean(shape, nudged, handle) ? 0 : 1,
          structural: isStructural(program.source, literal) ? 1 : 0,
          distance: distance(literal),
        };
      }
    } finally {
      Object.assign(limits, normal);
    }
  }

  /** The 2 in `w / 2` or `r * 2` is part of a formula, not a position somebody chose. Last resort only. */
  function isStructural(source, literal) {
    const before = source.slice(0, literal.from).trimEnd();
    const after = source.slice(literal.to).trimStart();
    if (/[/%]$/.test(before) || before.endsWith('**')) return true;
    const isFactor = before.endsWith('*') || after.startsWith('*');
    return isFactor && (literal.value === 2 || literal.value === 0.5);
  }

  /** Picks one candidate per axis: [] | [one] | [forU, forV]. */
  function choose(candidates, oneAxis) {
    const steepness = (c, axis) => Math.round(Math.abs(Math.log(Math.abs(c.slope[axis]))) * 1000);
    // Has to change by more than five times its own size for a single pixel: leads to absurd numbers.
    const feeble = (c, axis) => Math.abs(c.slope[axis]) * Math.max(1, Math.abs(c.literal.value)) < 0.2;
    const ranked = (axis) =>
      candidates
        .filter((c) => c.slope[axis] !== 0)
        .sort(
          (a, b) =>
            feeble(a, axis) - feeble(b, axis) ||
            a.messy - b.messy ||
            a.structural - b.structural ||
            a.others - b.others ||
            steepness(a, axis) - steepness(b, axis) ||
            a.distance - b.distance,
        );
    // Two numbers that push the shape in (nearly) the same direction can't steer it in two.
    const independent = (a, b) => {
      const det = a.slope[0] * b.slope[1] - a.slope[1] * b.slope[0];
      return Math.abs(det) > 0.15 * Math.hypot(...a.slope) * Math.hypot(...b.slope);
    };
    const us = ranked(0);
    const vs = oneAxis ? [] : ranked(1);
    if (!us.length) return vs.slice(0, 1);
    if (!vs.length) return us.slice(0, 1);
    let [u, v] = [us[0], vs[0]];
    if (u === v || !independent(u, v)) {
      const keepU = Math.abs(u.slope[0]) >= Math.abs(v.slope[1]);
      if (keepU) v = vs.find((c) => c !== u && independent(u, c));
      else u = us.find((c) => c !== v && independent(c, v));
    }
    return [u, v].filter(Boolean);
  }

  function makeDrag({ program, render, shape, count, cmdIndex, handle, origin, chosen, oneAxis, normal }) {
    const literals = chosen.map((c) => c.literal);
    const start = literals.map((l) => l.value);
    let values = start; // continue from the previous solution: keeps rotations and the like continuous
    let slopes = chosen.map((c) => c.slope);

    function measureAt(vals) {
      const overrides = {};
      literals.forEach((l, k) => (overrides[l.i] = vals[k]));
      try {
        const drawn = render(overrides);
        const cmd =
          drawn.length === count ? drawn[cmdIndex] : drawn.find((c) => c.site === shape.site && c.inst === shape.inst);
        return cmd ? measure(cmd, handle) : null;
      } catch (e) {
        return null; // off the edge of what this code can do
      }
    }

    function slopesAt(vals, m) {
      return chosen.map((c, k) => {
        const nudged = vals.slice();
        nudged[k] += c.nudge;
        const moved = measureAt(nudged);
        return moved ? [(moved[0] - m[0]) / c.nudge, oneAxis ? 0 : (moved[1] - m[1]) / c.nudge] : slopes[k];
      });
    }

    /** Change of values that should close the gap [gu, gv]: exact for two numbers, closest point for one. */
    function stepFor(gap) {
      const [a, b] = slopes;
      if (b) {
        const det = a[0] * b[1] - a[1] * b[0];
        if (Math.abs(det) < 1e-4 * Math.hypot(...a) * Math.hypot(...b)) return null;
        return [(gap[0] * b[1] - gap[1] * b[0]) / det, (a[0] * gap[1] - a[1] * gap[0]) / det];
      }
      const norm = a[0] * a[0] + a[1] * a[1];
      return norm ? [(gap[0] * a[0] + gap[1] * a[1]) / norm] : null;
    }

    /** Moves `values` towards the target; returns how many pixels are left. */
    function search(target, stopAt) {
      const gapFrom = (m) => [target[0] - m[0], oneAxis ? 0 : target[1] - m[1]];
      let m = measureAt(values);
      if (!m) {
        values = start;
        m = origin;
      }
      let gap = gapFrom(m);
      for (let round = 0; round < 6 && Math.hypot(...gap) > CLOSE_ENOUGH && now() < stopAt; round++) {
        if (round > 0) slopes = slopesAt(values, m); // not a straight line: look again from here
        const step = stepFor(gap);
        if (!step) break;
        let better = false;
        for (let scale = 1; scale > 0.1 && !better; scale /= 2) {
          const next = values.map((v, k) => v + step[k] * scale);
          const nextM = measureAt(next);
          if (nextM && Math.hypot(...gapFrom(nextM)) < Math.hypot(...gap) - 1e-6) {
            values = next;
            m = nextM;
            gap = gapFrom(m);
            better = true;
          }
        }
        // With stale slopes a failed step means little; with fresh ones we are as close as it gets.
        if (!better && round > 0) break;
      }
      return Math.hypot(...gap);
    }

    function searchCarefully(target) {
      const stopAt = now() + SOLVE_MS;
      const left = search(target, stopAt);
      if (left < 1) return;
      // Stuck in a dead end. Start over and walk there in small steps, as a slower hand would have done.
      const found = { values, slopes };
      values = start;
      slopes = chosen.map((c) => c.slope);
      const strides = 6;
      for (let s = 1; s <= strides && now() < stopAt; s++) {
        search(origin.map((o, k) => o + ((target[k] - o) * s) / strides), stopAt);
      }
      const arrived = measureAt(values);
      const leftNow = arrived ? Math.hypot(target[0] - arrived[0], oneAxis ? 0 : target[1] - arrived[1]) : Infinity;
      if (!(leftNow < left - 0.5)) ({ values, slopes } = found);
    }

    return {
      literals: literals.map(({ i, from, to }) => ({ i, from, to })),
      solve(du, dv) {
        const target = [origin[0] + du, origin[1] + dv];
        if (handle === 'size') {
          // Never through zero: a shape with no size can't be grabbed again.
          for (const k of [0, 1]) target[k] = Math.max(target[k], Math.min(origin[k], 1));
        }
        limits.ms = 100;
        try {
          if (du === 0 && dv === 0) values = start;
          else searchCarefully(target);
        } finally {
          Object.assign(limits, normal);
        }
        return literals.map((l, k) => {
          const speed = Math.max(Math.hypot(...slopes[k]), Math.hypot(...chosen[k].slope));
          const text = formatNumber(values[k], l, program.source, speed);
          return { i: l.i, value: text.value, text: text.text };
        });
      },
    };
  }

  /**
   * Whole numbers stay whole while one unit is about a pixel or less; otherwise just enough decimals that the
   * shape follows the pointer smoothly. `speed` = pixels per unit.
   */
  function formatNumber(value, literal, source, speed) {
    const written = /\.(\d+)$/.exec(source.slice(literal.from, literal.to));
    const decimalsBefore = written ? written[1].length : (String(literal.value).split('.')[1] || '').length;
    const decimalsNeeded = speed > 1.1 ? Math.ceil(Math.log10(speed / 0.5)) : 0;
    const decimals = Math.min(12, Math.max(decimalsBefore, decimalsNeeded));
    if (value === literal.value) return { value, text: source.slice(literal.from, literal.to) };
    const rounded = Number(value.toFixed(decimals)) + 0; // + 0 turns -0 into 0
    let text = rounded.toFixed(decimals);
    if (text.includes('.')) text = text.replace(/\.?0+$/, '');

    // It has to stay valid where it stands: `a-5` -> `a- -1`, `5 ** 2` -> `(-1) ** 2`, `5.0.toFixed()`
    const next = source.slice(literal.to).trimStart();
    if (next[0] === '.' || (rounded < 0 && next.startsWith('**'))) text = `(${text})`;
    else if (rounded < 0 && source[literal.from - 1] === '-') text = ' ' + text;
    return { value: rounded, text };
  }

  IOP.engine = { compile, History, createDrag, measure, CodeError };
})();
