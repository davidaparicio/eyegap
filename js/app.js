/* The feedback loop.

   There is one rule: anything that changes what should be on screen sets `dirty` (code changed) or
   `stale` (time or highlight changed), and the next animation frame brings the picture up to date.
   So every change is visible within one frame, and fast typing or dragging never queues up work. */
(function () {
  'use strict';
  const IOP = globalThis.IOP;
  const $ = (id) => document.getElementById(id);
  const { compile, History, createDrag, measure } = IOP.engine;

  if (IOP.share.isShared() && !IOP.share.isSealed()) return IOP.share.seal();

  const STEP = 1000 / 60;      // one simulated frame, in ms
  const THUMB = 14;            // playhead width, same as #scrub's thumb in style.css
  const ICONS = { pause: 'M8 5v14M16 5v14', play: 'M8 5l11 7-11 7z' };
  const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'jump', ' ': 'jump' };

  // --- What is on screen ----------------------------------------------------
  let doc = 'game';            // which example is open: a key of IOP.demos
  let program = null;          // last program that compiled
  let broken = null;           // error in the code as a whole: time stops and the last good picture stays up
  let fault = null;            // error in this one moment: other moments can still be visited
  const sessions = {};         // how each demo was left, so switching back finds it again
  let list = [];               // the picture as a list of drawing commands
  let dirty = true, stale = true, edited = false;

  // --- Time -----------------------------------------------------------------
  // Game and Motion: `at` indexes history.states. Drawing: `at` is how many shapes have been drawn so far.
  // clock: 'live' runs the program (or replays the drawing), 'loop' repeats the recording, 'paused' holds still.
  let history = new History(600);
  let clock = 'loop', at = 0, carry = 0, then = 0;
  let path = [];               // trail point for every state in history
  let ghost = null;            // the path as it was before the current edit
  let ghostHeld = false, ghostTimer = 0;
  const held = { left: false, right: false, jump: false };
  const tapped = new Set();    // keys pressed since the last step, so a tap between two steps still counts

  let litSites = null, litShapes = null;   // code -> picture highlighting
  let grab = null;             // picture -> code drag in progress

  const isTimed = () => IOP.demos[doc].mode !== 'drawing';   // it has an update(), so it has a past
  const lastStep = () => (isTimed() ? history.length - 1 : list.length);
  const frameOf = (k) => history.startFrame + k;

  // --- Code -> program ------------------------------------------------------
  function rebuild() {
    const began = performance.now();
    try {
      const next = compile(editor.getValue(), { width: 800, height: 600 });
      if (isTimed()) adoptTimed(next);
      else adoptDrawing(next);
      program = next;
    } catch (e) {
      broken = e; fault = null;
      report();
      return;
    }
    broken = fault = null;
    redraw();
    report();
    if (edited && !fault) $('speed').textContent = `Last edit drawn in ${(performance.now() - began).toFixed(1)} ms`;
  }

  // Draw the present moment. In a game any moment can fail by itself.
  function redraw() {
    const before = fault;
    try {
      if (isTimed()) list = checked(program.render(history.states[at], frameOf(at)));
      fault = null;
      paint();
    } catch (e) {
      fault = e;
      paintStrip(); paintReadout();
    }
    if (before !== fault) report();
  }

  // The graphics card has a say too: refuse a picture it can't draw while the last good one is still up.
  function checked(next) { IOP.shader.check(next); return next; }

  function adoptTimed(next) {
    if (next.kind !== 'game') throw problem(`${IOP.demos[doc].name} needs an update(s, input) function`);
    const fresh = !history.length;
    if (fresh) {
      try { record(next); } catch (e) { history.states.length = 0; throw e; }
    } else if (clock === 'live') {
      history.hotSwap(next);       // the present carries on under the new rules
    } else {
      if (!ghostHeld) holdGhost(900);
      history.replay(next);        // the whole recording happens again under the new rules
    }
    path = history.states.map((s) => next.trailPoint(s));
    at = clock === 'live' ? lastStep() : Math.min(at, lastStep());
  }

  function record(next) {
    history.reset(next);
    const { frames, keys } = IOP.demos[doc].recording || { frames: 0, keys: [] };
    for (let f = 0; f < frames; f++) {
      const input = { left: false, right: false, jump: false };
      for (const [key, from, to] of keys) if (f >= from && f <= to) input[key] = true;
      history.advance(next, input);
    }
  }

  function adoptDrawing(next) {
    if (next.kind !== 'art') throw problem('This code has an update function. Open Motion to run it');
    const wasWhole = !list.length || at >= list.length;
    list = checked(next.render());
    at = wasWhole ? list.length : Math.min(at, list.length);
  }

  const problem = (message) => Object.assign(new Error(message), { line: null });

  function report() {
    const e = broken || fault;
    const warning = !e && program && program.warnings[0];
    $('stage').classList.toggle('broken', !!e);
    $('error').hidden = !e && !warning;
    $('error').classList.toggle('soft', !e);
    const said = e || warning;
    if (said) $('error').textContent = said.line ? `Line ${said.line}: ${said.message}` : said.message;
    editor.setError(e ? { line: e.line, message: e.message } : null);
    if (e && !(e instanceof IOP.engine.CodeError) && !('line' in e)) console.error(e);
  }

  // Keep the old path on screen for comparison: while a drag lasts, or for a moment after typing.
  function holdGhost(ms) {
    clearTimeout(ghostTimer);
    if (!ghost) ghost = path.slice();
    ghostTimer = setTimeout(() => { ghost = null; stale = true; }, ms);
  }
  function gesture(active) {
    if (!isTimed() || active === ghostHeld) return;     // the editor reports every step of a drag
    clearTimeout(ghostTimer);
    if (active) { ghost = clock === 'live' ? null : path.slice(); ghostHeld = true; }
    else { ghostHeld = false; if (ghost) holdGhost(900); }
    stale = true;
  }

  // --- The frame loop -------------------------------------------------------
  function tick(now) {
    requestAnimationFrame(tick);
    const steps = stepsDue(now);
    if (dirty) { dirty = stale = false; rebuild(); }
    // A live game whose update() failed waits at the last good frame for an edit, or for you to go back.
    const waiting = () => fault && clock === 'live';
    if (!program) return;
    if (steps && !broken && !waiting()) advance(steps);
    if (stale) { stale = false; if (!waiting()) redraw(); }
  }

  function stepsDue(now) {
    const passed = Math.min(now - then, 100);     // a tab coming back from sleep doesn't fast-forward
    then = now;
    if (clock === 'paused') { carry = 0; return 0; }
    carry += passed;
    // A 60 Hz screen should show exactly one step per frame, so allow a little jitter.
    const steps = Math.floor((carry + 1) / STEP);
    carry -= steps * STEP;
    return steps;
  }

  function advance(steps) {
    if (!isTimed()) {
      at = Math.min(lastStep(), at + steps * Math.max(1, Math.round(list.length / 240)));
      if (at >= lastStep()) setClock('paused');
    } else if (clock === 'loop') {
      at = (at + steps) % history.length;
    } else {
      try {
        for (let i = 0; i < steps; i++) {
          const full = history.startFrame;
          const input = { ...held };
          for (const key of tapped) input[key] = true;
          tapped.clear();
          history.advance(program, input);
          if (history.startFrame > full) path.shift();
          path.push(program.trailPoint(history.states[history.length - 1]));
        }
      } catch (e) { fault = e; report(); }
      at = lastStep();
    }
    stale = true;
  }

  // --- Painting -------------------------------------------------------------
  function paint() {
    const opts = { grabbable: true, sites: litSites, marks: litShapes };
    if (isTimed()) {
      if (clock !== 'live') opts.trail = { points: path, at, before: ghost };
    } else if (at < list.length) {
      opts.limit = at;
      opts.current = at - 1;
    }
    stage.show(list, opts);
    paintStrip();
    paintReadout();
  }

  // Behind the playhead: which keys were down and how high the hero was, or one tick per shape.
  const strip = $('strip'), ink = strip.getContext('2d');
  let stripW = 0, stripH = 0;
  new ResizeObserver(() => {
    const ratio = devicePixelRatio || 1;
    stripW = strip.clientWidth; stripH = strip.clientHeight;
    strip.width = Math.round(stripW * ratio); strip.height = Math.round(stripH * ratio);
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    stale = true;
  }).observe(strip);

  function paintStrip() {
    const end = Math.max(1, lastStep()), span = stripW - THUMB;
    const x = (k) => THUMB / 2 + (k / end) * span;
    ink.clearRect(0, 0, stripW, stripH);
    ink.fillStyle = '#0c2932';
    ink.fillRect(THUMB / 2, 9, span, stripH - 9);
    if (isTimed()) stripOfKeys(x); else stripOfShapes(x, span);
    // What hasn't happened yet, seen from the playhead, is quieter.
    ink.fillStyle = 'rgba(18, 53, 64, .55)';
    ink.fillRect(x(at), 9, THUMB / 2 + span - x(at), stripH - 9);
  }

  function stripOfKeys(x) {
    const top = 13, room = stripH - 32;
    let high = Infinity, low = -Infinity;
    for (const p of path) if (p) { high = Math.min(high, p[1]); low = Math.max(low, p[1]); }
    const tall = Math.max(60, low - high);
    const colours = { left: '#7cc4c4', right: '#7cc4c4', jump: '#f2769a' };
    ink.strokeStyle = '#e6f1f0'; ink.lineWidth = 1.5; ink.lineJoin = 'round';
    ink.beginPath();
    path.forEach((p, k) => { if (p) ink.lineTo(x(k), top + (1 - (low - p[1]) / tall) * room); });
    ink.stroke();
    ['jump', 'right', 'left'].forEach((key, row) => {
      ink.fillStyle = colours[key];
      let from = -1;
      for (let k = 0; k <= history.inputs.length; k++) {
        const down = k < history.inputs.length && history.inputs[k][key];
        if (down && from < 0) from = k;
        if (!down && from >= 0) { ink.fillRect(x(from), stripH - 16 + row * 5, Math.max(2, x(k) - x(from)), 3); from = -1; }
      }
    });
  }

  function stripOfShapes(x, span) {
    const n = list.length;
    let deepest = 1;
    for (const c of list) if (c.depth > deepest) deepest = c.depth;
    const stride = Math.max(1, Math.floor(n / span)), wide = span / n > 3 ? (span / n) * 0.85 : Math.max(1.5, (span / n) * stride + 0.5);
    for (let i = 0; i < n; i += stride) {
      const c = list[i];
      ink.fillStyle = (c.fn === 'background' ? c.args[0] : c.fill || c.stroke) || '#e6f1f0';
      const tall = (stripH - 13) * (1 - 0.8 * (c.depth / (deepest + 1)));
      ink.fillRect(x(i), stripH - tall, wide, tall);
    }
  }

  const range = $('scrub');
  let chips = '';
  function paintReadout() {
    range.max = Math.max(1, lastStep());
    range.value = at;
    let moment, ago = '', pairs;
    if (isTimed()) {
      moment = clock === 'live' ? `Live, frame ${frameOf(at)}` : `Frame ${frameOf(at)}`;
      if (clock !== 'live') ago = `, ${((lastStep() - at) / 60).toFixed(1)} s back`;
      pairs = Object.entries(history.states[at]).filter(([, v]) => typeof v !== 'object').map(([k, v]) => [k, tidy(v)]);
    } else {
      moment = `Shape ${at} of ${list.length}`;
      const c = list[at - 1];
      pairs = c ? [[c.fn, `(${c.args.flat().map((v) => tidy(v).trim()).join(', ')})`]] : [];
    }
    range.setAttribute('aria-valuetext', moment + ago);
    $('now').textContent = moment;
    $('ago').textContent = ago;        // hidden on narrow screens
    const next = pairs.map((p) => p.join(' ')).join('|');
    if (next === chips) return;
    chips = next;
    $('state').replaceChildren(...pairs.map(([k, v]) => {
      const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = k; dd.textContent = v; row.append(dt, dd);
      return row;
    }));
  }
  function tidy(v) {
    if (typeof v !== 'number') return v === null ? 'none' : String(v);
    return (Number.isInteger(v) && Math.abs(v) < 2 ? String(v) : v.toFixed(1)).replace('-', '\u2212').padStart(4);
  }

  // --- Moving through time --------------------------------------------------
  function setClock(next) {
    if (next === 'live') {
      if (broken || !program) return;       // nothing can run, so don't give up the recording for it
      if (!isTimed()) editor.setHighlight(null);
      ghost = null;
      if (isTimed()) { history.truncate(at); path.length = history.length; }   // the future starts from here
      else if (at >= lastStep()) at = 0;
    }
    showClock(next);
  }

  function showClock(next) {
    clock = next; carry = 0; stale = true;
    tapped.clear();
    const running = clock !== 'paused';
    $('play-icon').setAttribute('d', running ? ICONS.pause : ICONS.play);
    $('play').setAttribute('aria-label', running ? 'Pause' : 'Play from here');
    $('loop').setAttribute('aria-pressed', clock === 'loop');
    hint();
  }

  function seek(k) {
    if (clock !== 'paused') setClock('paused');
    at = Math.max(0, Math.min(lastStep(), k));
    stale = true;
    // In a drawing, time runs through the code: show the line that has just drawn.
    if (!isTimed()) editor.setHighlight(at && at < list.length ? [list[at - 1].line] : null, { scroll: true });
  }

  range.addEventListener('input', () => seek(+range.value));
  range.addEventListener('pointerup', () => letGo());
  $('play').onclick = () => { setClock(clock === 'paused' ? 'live' : 'paused'); };
  $('back').onclick = () => seek(at - 1);
  $('forward').onclick = () => seek(at + 1);
  $('loop').onclick = () => setClock(clock === 'loop' ? 'paused' : 'loop');
  // After a click on a control, the arrow keys go back to the game.
  $('transport').addEventListener('click', (e) => { if (e.detail) letGo(); });

  // The game listens to the whole page, so giving it the keys means taking them from whatever has them.
  function letGo() { document.activeElement?.blur(); }
  $('canvas').addEventListener('pointerdown', letGo);

  // --- Keys -----------------------------------------------------------------
  function press(key) {
    if (clock !== 'live') setClock('live');       // taking the controls takes over from the recording
    held[key] = true;
    if (clock === 'live') tapped.add(key);
  }
  addEventListener('keydown', (e) => {
    if (editor.hasFocus()) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return e.shiftKey ? editor.redo() : editor.undo();
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() === 'p') return $('play').click();
    const key = KEYS[e.key], on = e.target;
    if (!key || on === range || on.tagName === 'SELECT' || (e.key === ' ' && on.tagName === 'BUTTON')) return;
    e.preventDefault();
    if (clock === 'paused') {
      if (key === 'left') seek(at - (e.shiftKey ? 10 : 1));
      else if (key === 'right') seek(at + (e.shiftKey ? 10 : 1));
      else if (e.key === ' ' && !e.repeat) setClock('live');
    } else if (isTimed() && !e.repeat) press(key);
  });
  addEventListener('keyup', (e) => { if (KEYS[e.key]) held[KEYS[e.key]] = false; });
  // The same goes for the other buttons: after a click, space means jump again, not click again.
  for (const bar of document.querySelectorAll('header, footer')) {
    bar.addEventListener('click', (e) => { if (e.detail && e.target.closest('button')) letGo(); });
  }
  addEventListener('blur', () => { held.left = held.right = held.jump = false; tapped.clear(); });
  for (const button of document.querySelectorAll('#pad button')) {
    const key = button.dataset.key;
    button.addEventListener('pointerdown', (e) => { e.preventDefault(); button.setPointerCapture(e.pointerId); press(key); });
    for (const end of ['pointerup', 'pointercancel']) button.addEventListener(end, () => { held[key] = false; });
  }

  // --- Code <-> picture -----------------------------------------------------
  // Pointing at a line lights up what it draws; pointing at a constant lights up everything it controls.
  function pointAtLine(line) {
    litSites = litShapes = null;
    stale = true;
    if (line === null || broken || !program) return;
    const sites = program.sites.filter((s) => s.fn !== 'background' && s.fn !== 'shader' && line >= s.line && line <= s.endLine);
    if (sites.length) { litSites = new Set(sites.map((s) => s.id)); return; }
    const numbers = program.literals.filter((l) => l.line === line);
    if (!numbers.length || numbers.length > 8) return;
    try {
      const base = renderNow(), touched = new Set();
      for (const { i, value } of numbers) {
        const nudged = renderNow({ [i]: value + Math.max(0.01, Math.abs(value) * 0.01) });
        if (nudged.length !== base.length) continue;
        base.forEach((c, k) => { if (c.fn !== 'background' && c.fn !== 'shader' && String(c.args) !== String(nudged[k].args)) touched.add(k); });
      }
      // Lighting up everything says nothing.
      if (touched.size && touched.size <= 60) litShapes = touched;
    } catch { /* a nudge can push a program over the edge; then there is just nothing to light up */ }
  }

  function renderNow(overrides) {
    return isTimed() ? program.render(history.states[at], frameOf(at), overrides) : program.render(null, 0, overrides);
  }

  // Something the game moves (the hero, the turtle) has no fixed position in the code. The nearest
  // number would be some small offset inside its drawing, and changing that pulls it apart.
  // To find out, nudge each number in the state and see whether the shape goes with it.
  function movesByItself({ cmd, handle }, state, frame) {
    if (!state || handle === 'size') return false;
    const place = (s) => {
      const same = program.render(s, frame).find((c) => c.site === cmd.site && c.inst === cmd.inst);
      return same ? String(measure(same, handle)) : '';
    };
    const copy = structuredClone(state), here = place(copy);
    const nudge = (part) => Object.keys(part).some((key) => {
      const was = part[key];
      if (was && typeof was === 'object') return nudge(was);
      if (typeof was !== 'number') return false;
      part[key] = was + 7;
      const moved = place(copy) !== here;
      part[key] = was;
      return moved;
    });
    return nudge(copy);
  }

  function onGrab(hit) {
    if (broken || !program) return false;
    const source = program, state = isTimed() ? history.states[at] : null, frame = isTimed() ? frameOf(at) : 0;
    let drag = null;
    try { if (!movesByItself(hit, state, frame)) drag = createDrag(source, (o) => source.render(state, frame, o), hit.index, hit.handle); } catch { /* same as no handle */ }
    if (!drag) {
      note(isTimed() ? 'This moves as the code runs, so there is no single number to change.'
        : 'No single number in the code controls this.');
      return false;
    }
    grab = { drag, edit: editor.beginLiteralEdit(drag.literals) };
    gesture(true);
    return true;
  }
  function onDrag(dx, dy) {
    if (!grab) return;
    try { grab.edit.set(grab.drag.solve(dx, dy).map((v) => v.text)); } catch { /* unreachable spot: stay at the last good one */ }
  }
  function onDrop() {
    if (!grab) return;
    grab.edit.end(); grab = null; gesture(false);
  }

  let noteTimer = 0;
  function note(message) {
    $('note').textContent = message; $('note').hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { $('note').hidden = true; }, 3200);
  }

  // --- Which program is open ------------------------------------------------
  const MODES = ['game', 'motion', 'drawing'];
  const examples = (mode) => Object.keys(IOP.demos).filter((name) => IOP.demos[name].mode === mode);
  const chosen = {};           // mode -> the example last seen there

  function open(name, afresh) {
    if (program) sessions[doc] = { program, list, at, clock, history, path };
    if (afresh) delete sessions[name];
    doc = name;
    const { mode, code, recording } = IOP.demos[name], names = examples(mode);
    chosen[mode] = name;
    document.body.classList.toggle('game', mode === 'game');
    for (const each of MODES) $(`mode-${each}`).setAttribute('aria-pressed', each === mode);
    $('sketch').replaceChildren(...names.map((each) => new Option(IOP.demos[each].name, each, false, each === name)));
    $('sketch-field').hidden = names.length < 2;
    $('loop').hidden = !isTimed();
    litSites = litShapes = ghost = null; ghostHeld = false;
    editor.open(name, code);
    const left = sessions[name] || { program: null, list: [], at: isTimed() && still ? 90 : 0, clock: still ? 'paused' : 'loop', history: new History(600), path: [] };
    ({ program, list, at, history, path } = left);
    // A drawing is shown whole. The rest carries on, but a game doesn't run on without its player.
    showClock(!isTimed() || left.clock === 'paused' ? 'paused' : recording ? 'loop' : 'live');
    if (program) paint();        // if the code was left broken, this is the last good picture
    dirty = true;
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const touch = matchMedia('(pointer: coarse)').matches;
  function hint() {
    const { mode } = IOP.demos[doc];
    $('hint').textContent = mode === 'drawing' ? 'Drag a number, or drag a shape in the picture.'
      : clock === 'paused' && !touch ? 'Arrow keys step through time. P plays on.'
      : mode === 'motion' ? (clock === 'loop' ? 'Drag a number: the whole run happens again.' : 'Drag a number while it runs.')
      : clock === 'live' ? (touch ? 'Drag a number while you play.' : 'Arrow keys to run and jump. P pauses.')
      : touch ? 'Drag a number, or tap an arrow to play.'
      : 'Drag a number. Press an arrow to play.';
  }

  for (const mode of MODES) {
    $(`mode-${mode}`).onclick = () => { if (IOP.demos[doc].mode !== mode) open(chosen[mode] || examples(mode)[0]); };
  }
  $('sketch').onchange = () => open($('sketch').value);
  $('undo').onclick = () => editor.undo();
  $('reset').onclick = $('restore').onclick = () => {
    if (editor.getValue() !== IOP.demos[doc].code) note('This is the original code again. Undo brings back your version.');
    editor.reset(doc, IOP.demos[doc].code);
    open(doc, true);
  };

  // --- Sharing --------------------------------------------------------------
  $('share').onclick = async () => {
    const link = IOP.share.link(doc, editor.getValue());
    try {
      // Handed over as a promise, because Safari only allows copying during the click itself.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then((text) => new Blob([text], { type: 'text/plain' })) })]);
      note('Link copied. It opens this code, just as it is now.');
    } catch {                                     // not allowed here: put it where it can be copied by hand
      $('link').value = await link;
      $('link').hidden = false;
      $('link').select();
      const copied = document.execCommand('copy');
      note(copied ? 'Link copied. It opens this code, just as it is now.' : 'Copy the link below the code. It opens this code, just as it is now.');
      if (copied) $('link').hidden = true;
    }
  };
  $('link').onblur = () => { $('link').hidden = true; };

  const stage = IOP.createStage($('canvas'), {
    width: 800, height: 600, onGrab, onDrag, onDrop,
    onHover: (hit) => editor.setHighlight(hit ? [hit.cmd.line] : null),
  });
  const editor = IOP.createEditor($('editor'), {
    onChange: () => { dirty = edited = true; litSites = litShapes = null; },
    onHoverLine: pointAtLine,
    onScrub: gesture,
  });

  function start() {
    document.fonts?.ready.then(() => editor.refresh());
    requestAnimationFrame((now) => { then = now; requestAnimationFrame(tick); });
  }
  // Whoever follows a link to a drawing gets to see it being drawn.
  function arrive(name) {
    open(name);
    if (isTimed() || still) return;
    dirty = false;
    rebuild();
    setClock('live');
    if (!broken) redraw();
  }
  // The address can end in the name of an example, such as #christmas.
  const named = () => { const name = location.hash.slice(1); return Object.hasOwn(IOP.demos, name) ? name : null; };
  addEventListener('hashchange', () => { if (named()) arrive(named()); });

  if (!IOP.share.isShared()) { arrive(named() || 'game'); start(); }
  else {
    IOP.share.read().then(({ name, code }) => {
      editor.open(name, code);     // first, so that open() finds it there
      arrive(name);
      note('Someone shared this version. Reset code shows the original.');
    }, () => {
      open('game');
      note('Part of this link is missing, so here is the original.');
    }).then(start);
  }

  IOP.app = { get at() { return at; }, get clock() { return clock; }, get list() { return list; }, get path() { return path; }, get error() { return broken || fault; }, get history() { return history; }, editor, stage, seek, setClock };
})();
