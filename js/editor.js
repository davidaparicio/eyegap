/*
 * editor.js - the left pane: CodeMirror 5 plus numbers you can drag.
 *
 *   IOP.createEditor(parentEl, { onChange, onHoverLine, onScrub }) -> editor
 *
 * The file is laid out bottom-up:
 *   1. reading a number literal and deciding how fast it should move  (pure)
 *   2. finding the literal under a pointer or caret                   (needs CodeMirror's tokens)
 *   3. LiteralEdit: rewriting literals as ONE undo step
 *   4. pills: the highlight drawn around a number
 *   5. the scrub gesture itself (mouse, pen, touch) and its keyboard twin
 *   6. documents, error / highlight decorations, the public object
 */
(function () {
  'use strict';

  const IOP = (globalThis.IOP = globalThis.IOP || {});
  const Pos = CodeMirror.Pos;

  const CLICK_SLOP = 2;        // px a press may wander and still count as a click
  const MOUSE_REACH = 2;       // px around a number that still count as "on" it...
  const TOUCH_REACH = 10;      // ...and for fingers
  const PILL_POOL = 2;         // direct manipulation edits at most two literals at once

  // ------------------------------------------------------------------ 1. numbers

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const decimalsIn = (text) => (text.split('.')[1] || '').length;

  /** Nearest 1, 2 or 5 times a power of ten, so that values land on familiar steps. */
  function niceStep(x) {
    const unit = Math.pow(10, Math.floor(Math.log10(x) + 1e-9));
    const lead = x / unit;
    return unit * (lead < 1.5 ? 1 : lead < 3.5 ? 2 : lead < 7.5 ? 5 : 10);
  }

  /**
   * Takes the text of a literal (optionally with its sign) apart. The exponent of `2.5e3` is kept aside and
   * never changes, so dragging moves the mantissa. Returns null for things we do not scrub (BigInt).
   */
  function parseNumber(text) {
    const negative = text[0] === '-';
    const body = text.replace(/^-\s*/, '').replace(/_/g, '');
    if (/n$/.test(body)) return null;
    const radix = /^0[xob]/i.test(body);
    const [, mantissa, exponent] = radix ? [null, body, ''] : /^([^e]*)(e.*)?$/i.exec(body);
    const magnitude = Number(mantissa);
    if (!isFinite(magnitude)) return null;
    return {
      value: negative ? -magnitude : magnitude,
      decimals: radix ? 0 : decimalsIn(mantissa),
      hex: /^0x/i.test(body),
      exponent: exponent || ''
    };
  }

  /** Whole numbers per pixel: unhurried where each unit matters, one per pixel from 100 on. */
  function integerRate(size) {
    if (size <= 5) return 1 / 7;
    if (size <= 20) return 1 / 5;
    if (size < 100) return 1 / (5 - 4 * (size - 20) / 80);
    if (size <= 1000) return 1;
    return niceStep(size / 1000);
  }

  /** {rate: value per pixel, decimals: digits shown}. Fixed at grab time so the width of the text stays calm. */
  function scrubSpeed(number) {
    const size = Math.abs(number.value);
    if (number.decimals === 0) return { rate: integerRate(size), decimals: 0 };
    // Decimals move in proportion to their size: 120 px doubles the value (0.6 -> 0.005 per px).
    const wanted = Math.min(1, niceStep((size || 1) / 120));
    const needed = Math.ceil(-Math.log10(wanted * 2) - 1e-9);
    const decimals = clamp(needed, Math.min(number.decimals, 3), number.decimals + 1);
    return { rate: Math.max(wanted, Math.pow(10, -decimals) / 4), decimals: Math.max(1, decimals) };
  }

  const roundTo = (value, decimals) => Number(value.toFixed(decimals));

  /**
   * Text for `value` that is valid in place of `literal`. The sign is the delicate part:
   *   a - 5  ->  a - -1        a-5  ->  a- -1  (never `--1`)
   *   return-5 -> return 5     2 ** 5 stays, but 2 as the base becomes (-2) ** 5
   */
  function literalText(literal, value, decimals) {
    const { hex, exponent } = literal.number;
    const digits = hex ? '0x' + Math.abs(Math.round(value)).toString(16) : Math.abs(value).toFixed(decimals);
    const negative = value < 0 && Number(digits) !== 0;
    let text = (negative ? '-' : '') + digits + exponent;
    if (negative && literal.isPowerBase) text = '(' + text + ')';
    const glued = negative ? literal.charBefore === '-' : /[\w$]/.test(literal.charBefore);
    return (glued ? ' ' : '') + text;
  }

  // ------------------------------------------------------------------ 2. finding literals

  const TAKES_A_VALUE = /^(return|typeof|case|in|of|new|delete|void|throw|else|do|instanceof|yield|await)$/;
  const isBlank = (token) => !token.string.trim() || /\bcomment\b/.test(token.type || '');
  // A numeric property key (`{1: x}`) has type "number property"; the program can't vary it, so leave it alone.
  const isNumber = (token) => /\bnumber\b/.test(token.type || '') && !/\bproperty\b/.test(token.type);

  /** Is the `-` at tokens[index] a sign rather than a subtraction? Looks at what comes before it, across lines. */
  function isSign(cm, line, tokens, index) {
    let before = null;
    for (let i = index - 1; ; i--) {
      if (i < 0) {
        if (--line < 0) return true;
        tokens = cm.getLineTokens(line);
        i = tokens.length;
        continue;
      }
      if (!isBlank(tokens[i])) { before = tokens[i]; break; }
    }
    if (/\boperator\b/.test(before.type || '')) return before.string !== '++' && before.string !== '--';
    if (/\bkeyword\b/.test(before.type || '')) return TAKES_A_VALUE.test(before.string);
    return /^[([{,;:?}]$/.test(before.string);
  }

  /** All draggable numbers of a line: [{line, from, to, text, number, charBefore, isPowerBase}] (from/to = columns). */
  function literalsOnLine(cm, line) {
    const source = cm.getLine(line);
    const tokens = cm.getLineTokens(line);
    const found = [];
    tokens.forEach((token, i) => {
      if (!isNumber(token)) return;
      const minus = i > 0 && tokens[i - 1].string === '-' && isSign(cm, line, tokens, i - 1);
      const from = minus ? tokens[i - 1].start : token.start;
      const text = source.slice(from, token.end);
      const number = parseNumber(text);
      if (!number) return;
      found.push({
        line, from, to: token.end, text, number,
        charBefore: from > 0 ? source[from - 1] : '',
        isPowerBase: /^\s*\*\*/.test(source.slice(token.end))
      });
    });
    return found;
  }

  /** Purely cosmetic: lets the CSS paint a sign in the colour of its number. */
  const signOverlay = {
    token(stream) {
      if (stream.peek() === '-') {
        const base = stream.baseToken();
        const before = stream.string.slice(0, stream.pos);
        stream.next();
        const isSignHere = /[\d.]/.test(stream.peek() || '') && base && /operator/.test(base.type || '') &&
          /(^|[([{,;:?=<>+*\/%&|!~^]|-\s|\b(return|case))\s*$/.test(before);
        return isSignHere ? 'sign' : null;
      }
      stream.eatWhile(/[^-]/);
      return null;
    }
  };

  // ------------------------------------------------------------------ 3. editing literals

  let editCount = 0;

  /**
   * Rewrites a few literals over and over. However many times set() ran, end() leaves exactly one undo step
   * behind (or none, when the text ended up where it began), and the caret stays on the character it was on.
   */
  class LiteralEdit {
    /** ranges: [{line, from, to}] in columns. */
    constructor(cm, ranges) {
      this.cm = cm;
      this.origin = '*literal' + (++editCount);      // "*": CodeMirror merges consecutive edits of one origin
      this.ranges = ranges;
      this.original = ranges.map((r) => cm.getLine(r.line).slice(r.from, r.to));
      this.current = this.original.slice();
      this.marks = ranges.map((r) => cm.markText(Pos(r.line, r.from), Pos(r.line, r.to),
        { inclusiveLeft: true, inclusiveRight: true, clearWhenEmpty: false }));
      this.before = null;       // {history, selections}, taken just before the first real change
      this.disturbed = false;   // someone else edited the document meanwhile
      this.open = true;
    }

    /** Current {from, to} positions of literal i, or null if it was deleted. */
    range(i) { return this.marks[i].find() || null; }

    set(texts) {
      if (!this.open || texts.every((t, i) => t === this.current[i])) return;
      if (!this.before) {
        const selections = this.cm.listSelections().map((s) => ({ anchor: s.anchor, head: s.head }));
        const caret = this.cm.getCursor();
        this.before = {
          history: this.cm.getHistory(),
          selections,
          primary: selections.findIndex((s) => CodeMirror.cmpPos(s.head, caret) === 0)
        };
      }
      this.cm.operation(() => this.write(texts));
    }

    write(texts) {
      this.marks.forEach((mark, i) => {
        const at = mark.find();
        if (at && texts[i] !== this.current[i]) this.cm.replaceRange(texts[i], at.from, at.to, this.origin);
      });
      this.current = texts.slice();
      if (!this.disturbed) this.restoreSelection();
    }

    /** CodeMirror pushes a caret inside a replaced range to its end. Put it back where it was. */
    restoreSelection() {
      this.cm.setSelections(
        this.before.selections.map((s) => ({ anchor: this.mapPosition(s.anchor), head: this.mapPosition(s.head) })),
        Math.max(0, this.before.primary), { scroll: false, origin: this.origin });
    }

    mapPosition(pos) {
      let ch = pos.ch;
      this.ranges.forEach((r, i) => {
        if (r.line !== pos.line || pos.ch <= r.from) return;
        const length = this.current[i].length;
        if (pos.ch >= r.to) ch += length - this.original[i].length;
        else ch += Math.min(pos.ch - r.from, length) - (pos.ch - r.from);
      });
      return Pos(pos.line, ch);
    }

    end(finalTexts) {
      if (!this.open) return;
      const texts = finalTexts || this.current;
      if (this.before) {
        this.cm.operation(() => {
          if (this.disturbed) return this.write(texts);
          // Rewind to the untouched document and history, then make the change once.
          this.write(this.original);
          this.cm.setHistory(this.before.history);
          if (texts.some((t, i) => t !== this.original[i])) this.write(texts);
        });
      } else if (finalTexts) {
        this.set(finalTexts);
      }
      this.open = false;
      this.marks.forEach((mark) => mark.clear());
    }

    cancel() { this.end(this.original); }
  }

  // ------------------------------------------------------------------ the editor

  IOP.createEditor = function createEditor(parentEl, callbacks) {
    const cb = Object.assign({ onChange() {}, onHoverLine() {}, onScrub() {} }, callbacks);

    const cm = CodeMirror(parentEl, {
      mode: 'javascript',
      theme: 'iop',
      lineNumbers: true,
      gutters: ['iop-gutter', 'CodeMirror-linenumbers'],
      matchBrackets: true,
      indentUnit: 2,
      tabSize: 2,
      indentWithTabs: false,
      lineWrapping: false,
      spellcheck: false,
      screenReaderLabel: 'Code editor. Alt with Up or Down changes the number at the caret. Escape, then Tab, leaves the editor.',
      extraKeys: {
        Tab: (c) => (c.somethingSelected() ? c.execCommand('indentMore') : c.replaceSelection('  ', 'end', '+input')),
        'Shift-Tab': 'indentLess',
        'Alt-Up': () => nudge(1),
        'Alt-Down': () => nudge(-1),
        'Shift-Alt-Up': () => nudge(10),
        'Shift-Alt-Down': () => nudge(-10)
      }
    });
    const wrapper = cm.getWrapperElement();
    cm.addOverlay(signOverlay);

    const docs = new Map();      // id -> CodeMirror.Doc; the Doc carries undo history, selection and scroll
    let currentId = null;
    let lastValue = cm.getValue();
    let edit = null;             // the LiteralEdit in progress, if any

    cm.on('changes', (_, changes) => {
      if (edit && changes.some((c) => c.origin !== edit.origin)) edit.disturbed = true;
      if (!gesture) hidePills();
      placeEditPills();
      emitChange();
    });

    function emitChange() {
      const value = cm.getValue();
      if (value === lastValue) return;
      lastValue = value;
      cb.onChange(value);
    }

    // ---------------------------------------------------------------- 4. pills
    // Drawn in their own elements behind the text, so highlighting a number never moves or re-renders the code.

    const pills = Array.from({ length: PILL_POOL }, () => {
      const el = document.createElement('div');
      el.className = 'iop-pill';
      el.setAttribute('aria-hidden', 'true');
      cm.addWidget(Pos(0, 0), el, false);       // puts it in the scrolling layer
      el.hidden = true;
      return el;
    });
    let hoverKey = '';

    function showPill(el, line, from, to, state) {
      const { from: top, to: bottom } = cm.getViewport();
      el.hidden = line < top || line >= bottom;
      if (el.hidden) return;
      const a = cm.charCoords(Pos(line, from), 'local');
      const b = cm.charCoords(Pos(line, to), 'local');
      el.style.left = a.left + 'px';
      el.style.top = a.top + 'px';
      el.style.width = b.left - a.left + 'px';
      el.style.height = a.bottom - a.top + 'px';
      el.className = 'iop-pill ' + state;
    }

    function hidePills() {
      hoverKey = '';
      pills.forEach((el) => { el.hidden = true; });
      wrapper.classList.remove('iop-over-number');
    }

    function placeEditPills() {
      if (!edit) return;
      edit.marks.forEach((_, i) => {
        const at = edit.range(i);
        if (!pills[i]) return;
        if (!at) { pills[i].hidden = true; return; }
        // The text may start with a space that only keeps it valid (`a- -1`); don't highlight that.
        const lead = /^\s*/.exec(edit.current[i])[0].length;
        showPill(pills[i], at.from.line, at.from.ch + lead, at.to.ch, edit.isScrub ? 'is-scrubbing' : 'is-editing');
      });
    }

    function startEdit(ranges, isScrub) {
      finishEverything();
      hidePills();
      edit = new LiteralEdit(cm, ranges);
      edit.isScrub = isScrub;
      placeEditPills();
      return edit;
    }

    function stopEdit(finalTexts) {
      const finished = edit;
      if (!finished) return;
      finished.end(finalTexts);       // still `edit` here, so its own changes don't count as a disturbance
      edit = null;
      hidePills();
    }

    // ---------------------------------------------------------------- hover

    let pointer = null;               // last mouse position over the editor, {x, y}
    let hoverLine = null;

    /** The draggable number at a window position, or null. */
    function literalAt(x, y, reach, target) {
      target = target || document.elementFromPoint(x, y);
      if (!target || !cm.getScrollerElement().contains(target) || target.closest('.CodeMirror-gutter-wrapper, .CodeMirror-gutters')) return null;
      const line = lineAt(y);
      if (line == null) return null;
      let best = null, bestDistance = reach;
      for (const literal of literalsOnLine(cm, line)) {
        const left = cm.charCoords(Pos(line, literal.from), 'window').left;
        const right = cm.charCoords(Pos(line, literal.to), 'window').left;
        const distance = Math.max(left - x, x - right, 0);
        if (distance <= bestDistance) { best = literal; bestDistance = distance - 0.01; }
      }
      return best;
    }

    /** 0-based line at a window y, null below the last one. */
    function lineAt(y) {
      const line = cm.lineAtHeight(y, 'window');
      const bottom = cm.heightAtLine(line, 'window') + cm.defaultTextHeight();
      return line > cm.lastLine() || y > bottom || y < cm.heightAtLine(line, 'window') ? null : line;
    }

    function setHoverLine(line) {
      if (line === hoverLine) return;
      hoverLine = line;
      cb.onHoverLine(line);
    }

    function updateHover() {
      if (gesture || edit) return setHoverLine(null);
      const target = pointer && document.elementFromPoint(pointer.x, pointer.y);
      if (!target || !wrapper.contains(target)) {
        hidePills();
        return setHoverLine(null);
      }
      const line = lineAt(pointer.y);
      setHoverLine(line == null ? null : line + 1);
      const literal = literalAt(pointer.x, pointer.y, MOUSE_REACH, target);
      const key = literal ? [literal.line, literal.from, literal.to].join() : '';
      if (key === hoverKey) return;
      hidePills();
      if (literal) {
        showPill(pills[0], literal.line, literal.from, literal.to, 'is-hover');
        wrapper.classList.add('iop-over-number');
      }
      hoverKey = key;
    }

    wrapper.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || gesture) return;
      pointer = { x: e.clientX, y: e.clientY };
      if (e.buttons) { hidePills(); setHoverLine(null); } else updateHover();     // buttons: selecting text
    });
    wrapper.addEventListener('pointerleave', () => { pointer = null; if (!gesture) updateHover(); });
    cm.on('scroll', () => { if (pointer && !gesture) updateHover(); });

    // ---------------------------------------------------------------- 5. the scrub gesture
    //
    //   press on a number -> 'armed' -> moved sideways  -> 'scrubbing' -> release
    //                                -> released         -> it was a click: do what CodeMirror would have done
    //                                                      'dead' = cancelled with Escape, waiting for release
    //
    // Mouse: CodeMirror acts on `mousedown`, which arrives right after our `pointerdown`. We mark that event as
    // "ignore" and prevent its default, so nothing is focused, no caret moves and no selection starts.
    // Touch: CodeMirror handles taps itself on `touchend`, and only if the finger didn't move. So taps are left
    // to it, and we decide on the first `touchmove`: sideways is ours (preventDefault stops the scroll before it
    // begins), up/down is a normal scroll. touch-action can't express this as it has no effect on inline text.

    let gesture = null;

    wrapper.addEventListener('pointerdown', (e) => {
      if (gesture || e.button !== 0 || e.ctrlKey || e.metaKey) return;
      const touch = e.pointerType !== 'mouse';        // a pen scrolls like a finger
      const literal = literalAt(e.clientX, e.clientY, touch ? TOUCH_REACH : MOUSE_REACH, e.target);
      if (!literal) return;
      gesture = { state: 'armed', touch, literal, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, lastX: e.clientX, clicks: 1, withheld: false };
      // Capture on the wrapper, not the token: the token's element is replaced on every change.
      // (Listeners sit on window so the gesture survives even where capture is refused.)
      try { wrapper.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or already released pointer */ }
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', onPointerUp, true);
      window.addEventListener('pointercancel', onPointerCancel, true);
      window.addEventListener('keydown', onGestureKey, true);
      window.addEventListener('keyup', onGestureKey, true);
    }, true);

    wrapper.addEventListener('mousedown', (e) => {
      if (!gesture) return;
      if (e.button === 0) gesture.clicks = e.detail || 1;
      gesture.withheld = true;
      e.preventDefault();
      e.codemirrorIgnore = true;
    }, true);

    wrapper.addEventListener('touchstart', (e) => {
      if (!gesture || e.touches.length !== 1) return;
      // Touch events keep going to the element first touched even after it has left the document, where they no
      // longer bubble to us - hence a listener on the element itself.
      const target = e.target;
      const onMove = (ev) => {
        if (!gesture) return;
        track(ev.touches[0].clientX, ev.touches[0].clientY, ev);
        if (gesture && ev.cancelable) ev.preventDefault();
      };
      const onDone = () => {
        target.removeEventListener('touchmove', onMove);
        target.removeEventListener('touchend', onDone);
        target.removeEventListener('touchcancel', onDone);
      };
      target.addEventListener('touchmove', onMove, { passive: false });
      target.addEventListener('touchend', onDone);
      target.addEventListener('touchcancel', onDone);
    }, { capture: true, passive: true });

    wrapper.addEventListener('contextmenu', (e) => {      // long-press while a finger is scrubbing
      if (gesture && gesture.touch && gesture.state !== 'armed') { e.preventDefault(); e.stopPropagation(); }
    }, true);

    function onPointerMove(e) {
      if (!gesture || e.pointerId !== gesture.pointerId) return;
      if (e.pointerType !== 'touch') pointer = { x: e.clientX, y: e.clientY };
      if (e.buttons === 0) return onPointerUp(e);         // the release happened where we couldn't see it
      track(e.clientX, e.clientY, e);
    }

    function track(x, y, modifiers) {
      const g = gesture;
      if (g.state === 'armed') {
        const dx = x - g.x0, dy = y - g.y0;
        if (g.touch && Math.abs(dy) > Math.abs(dx)) return dropGesture();       // scrolling
        if (Math.abs(dx) <= CLICK_SLOP) return;
        startScrub(modifiers);
        // Count from where the gesture was recognised so the value takes off smoothly. A browser may swallow
        // the first ~15 px of a touch, which would otherwise show up as a jump.
        g.lastX = g.touch ? x : g.x0 + Math.sign(dx) * CLICK_SLOP;
      }
      if (g.state === 'scrubbing') scrubTo(x, modifiers);
    }

    function startScrub(modifiers) {
      const g = gesture, { literal } = g;
      Object.assign(g, scrubSpeed(literal.number));
      g.value = g.base = literal.number.value;    // shown value; value at the last change of modifiers
      g.travel = 0;                               // px since then
      g.shift = modifiers.shiftKey;
      g.alt = modifiers.altKey;
      if (g.alt && g.decimals) g.decimals++;
      startEdit([literal], true);
      g.state = 'scrubbing';
      document.body.classList.add('scrubbing');
      setHoverLine(null);
      cb.onScrub(true, { line: literal.line + 1, value: g.value });
    }

    function scrubTo(x, { shiftKey, altKey }) {
      const g = gesture;
      if (shiftKey !== g.shift || altKey !== g.alt) {
        // New speed: carry on from the value on screen, so that switching never jumps.
        if (altKey && !g.alt && g.decimals && g.decimals <= scrubSpeed(g.literal.number).decimals) g.decimals++;
        g.shift = shiftKey;
        g.alt = altKey;
        g.base = g.value;
        g.travel = 0;
      }
      g.travel += x - g.lastX;
      g.lastX = x;
      const speed = g.rate * (g.shift ? 10 : 1) * (g.alt ? 0.1 : 1);
      const value = roundTo(g.base + g.travel * speed, g.decimals) || 0;        // || 0 turns -0 into 0
      if (value === g.value) return;
      g.value = value;
      cb.onScrub(true, { line: g.literal.line + 1, value });
      edit.set([literalText(g.literal, value, g.decimals)]);
    }

    /** During the drag the number of decimals is fixed; once released, drop zeros that say nothing. */
    function settledText(g) {
      const { number, text } = g.literal;
      if (g.value === number.value) return text;
      let decimals = g.decimals;
      const keep = Math.max(number.decimals, Math.min(1, g.decimals));
      while (decimals > keep && roundTo(g.value, decimals - 1) === g.value) decimals--;
      return literalText(g.literal, g.value, decimals);
    }

    function onPointerUp(e) {
      if (!gesture || e.pointerId !== gesture.pointerId) return;
      const g = gesture;
      if (g.state === 'scrubbing') return finishScrub(settledText(g));
      dropGesture();
      if (g.state === 'armed' && g.withheld) click(g, e);
      updateHover();
    }

    function onPointerCancel(e) {
      if (!gesture || e.pointerId !== gesture.pointerId) return;
      if (gesture.state === 'scrubbing') finishScrub(settledText(gesture));
      else dropGesture();
    }

    function onGestureKey(e) {
      if (!gesture || gesture.state !== 'scrubbing') return;
      if (e.key === 'Alt') e.preventDefault();            // would otherwise focus the browser's menu bar
      if (e.key !== 'Escape' || e.type !== 'keydown') return;
      e.preventDefault();
      e.stopPropagation();
      const g = gesture;
      finishScrub(g.literal.text);
      listenUntilRelease(g);
    }

    /** After Escape the button is still down; swallow the rest of the movement. */
    function listenUntilRelease(g) {
      g.state = 'dead';
      gesture = g;
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', onPointerUp, true);
      window.addEventListener('pointercancel', onPointerCancel, true);
    }

    function dropGesture() {
      gesture = null;
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('keydown', onGestureKey, true);
      window.removeEventListener('keyup', onGestureKey, true);
    }

    function finishScrub(text) {
      stopEdit([text]);
      dropGesture();
      document.body.classList.remove('scrubbing');
      cb.onScrub(false, null);
      updateHover();
    }

    /** Anything that swaps or rewrites the document must not pull it from under a running gesture. */
    function finishEverything() {
      if (gesture && gesture.state === 'scrubbing') finishScrub(settledText(gesture));
      stopEdit();
    }

    /** What CodeMirror would have done with the press we withheld from it. */
    function click(g, e) {
      const pos = cm.coordsChar({ left: g.x0, top: g.y0 }, 'window');
      cm.focus();
      if (g.clicks === 2) cm.setSelection(Pos(g.literal.line, g.literal.from), Pos(g.literal.line, g.literal.to));
      else if (g.clicks > 2) cm.setSelection(Pos(pos.line, 0), Pos(pos.line + 1, 0));
      else if (e.shiftKey) cm.setSelection(cm.getCursor('anchor'), pos);
      else cm.setCursor(pos);
    }

    /** Alt+Up / Alt+Down: the same idea from the keyboard. Holding the key makes one undo step. */
    function nudge(amount) {
      const caret = cm.getCursor();
      const literal = literalsOnLine(cm, caret.line).find((l) => l.from <= caret.ch && caret.ch <= l.to);
      if (!literal) return CodeMirror.Pass;
      finishEverything();
      const { value, decimals } = literal.number;
      const step = Math.pow(10, -decimals);
      const nudging = new LiteralEdit(cm, [literal]);
      nudging.origin = '+nudge' + literal.line + ':' + literal.from;    // "+": merge when in quick succession
      nudging.set([literalText(literal, roundTo(value + amount * step, decimals), decimals)]);
      nudging.marks.forEach((mark) => mark.clear());
      return undefined;
    }

    // Escape, then Tab: move focus on instead of indenting, so the keyboard is never trapped in here.
    let leaving = false;
    cm.on('keydown', (_, e) => {
      if (e.key === 'Tab' && leaving) e.codemirrorIgnore = true;
      else if (!/^(Shift|Control|Alt|Meta)$/.test(e.key)) leaving = e.key === 'Escape';
    });
    cm.on('blur', () => { leaving = false; });

    // ---------------------------------------------------------------- 6. decorations and documents

    let error = null;            // {doc, handle, line, message}

    function setError(next) {
      const doc = cm.getDoc();
      const line = next && next.line != null ? clamp(next.line - 1, 0, doc.lastLine()) : null;
      if (error && line != null && error.doc === doc && error.message === next.message &&
          doc.getLineNumber(error.handle) === line) return;
      if (!error && line == null) return;
      cm.operation(() => {
        if (error) {
          error.doc.removeLineClass(error.handle, 'wrap', 'iop-error-line');
          error.doc.setGutterMarker(error.handle, 'iop-gutter', null);
          error = null;
        }
        if (line == null) return;
        const dot = document.createElement('div');
        dot.className = 'iop-error-dot';
        dot.title = next.message;
        dot.setAttribute('role', 'img');
        dot.setAttribute('aria-label', 'Error: ' + next.message);
        const handle = doc.addLineClass(line, 'wrap', 'iop-error-line');
        doc.setGutterMarker(line, 'iop-gutter', dot);
        error = { doc, handle, message: next.message };
      });
    }

    let highlight = { doc: null, handles: [] };

    function setHighlight(lines, options) {
      const doc = cm.getDoc();
      const wanted = [...new Set(lines || [])].map((l) => l - 1).filter((l) => l >= 0 && l <= doc.lastLine()).sort((a, b) => a - b);
      const same = highlight.handles.length === wanted.length && (!wanted.length || highlight.doc === doc) &&
        highlight.handles.every((h, i) => doc.getLineNumber(h) === wanted[i]);
      if (!same) {
        cm.operation(() => {
          highlight.handles.forEach((h) => highlight.doc.removeLineClass(h, 'wrap', 'iop-highlight-line'));
          highlight = { doc, handles: wanted.map((l) => doc.addLineClass(l, 'wrap', 'iop-highlight-line')) };
        });
      }
      if (options && options.scroll && wanted.length) scrollLineIntoView(wanted[0]);
    }

    function scrollLineIntoView(line) {
      const top = cm.heightAtLine(line, 'local');
      const view = cm.getScrollInfo();
      const visible = top >= view.top && top + cm.defaultTextHeight() <= view.top + view.clientHeight;
      if (!visible) cm.scrollTo(null, Math.max(0, top - view.clientHeight / 3));
    }

    const makeDoc = (text) => CodeMirror.Doc(text, 'javascript');

    function open(id, text) {
      if (id === currentId) return;
      finishEverything();
      setError(null);
      setHighlight(null);
      hidePills();
      if (!docs.has(id)) docs.set(id, makeDoc(text == null ? '' : text));
      currentId = id;
      lastValue = docs.get(id).getValue();      // the caller asked for this text; it is not a change
      cm.swapDoc(docs.get(id));
      updateHover();
    }

    function reset(id, text) {
      if (!docs.has(id)) { docs.set(id, makeDoc(text)); return; }
      if (id === currentId) finishEverything();
      const doc = docs.get(id);
      if (doc.getValue() !== text) doc.setValue(text);
    }

    /** from/to are character offsets into the current text. */
    function beginLiteralEdit(ranges) {
      finishEverything();
      const mine = startEdit(ranges.map(({ from, to }) => {
        const a = cm.posFromIndex(from);
        return { line: a.line, from: a.ch, to: a.ch + (to - from) };
      }), false);
      return {
        set(texts) { mine.set(texts); },
        end() { if (edit === mine) { stopEdit(); updateHover(); } },
        cancel() { if (edit === mine) { stopEdit(mine.original); updateHover(); } }
      };
    }

    // Column positions are measured from the font, so measure again once a web font has arrived.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => cm.refresh());

    return {
      cm, open, reset, setError, setHighlight, beginLiteralEdit,
      getValue: () => cm.getValue(),
      focus: () => cm.focus(),
      blur: () => cm.getInputField().blur(),
      hasFocus: () => cm.hasFocus(),
      refresh: () => cm.refresh(),
      undo() { finishEverything(); cm.undo(); },
      redo() { finishEverything(); cm.redo(); }
    };
  };
})();
