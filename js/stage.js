/*
 * stage.js - the picture on the right.
 *
 * Fits the logical 800 x 600 page into whatever size the canvas element has, paints display
 * lists synchronously, draws the overlays (highlights, handles, motion trail) and turns
 * pointer gestures on shapes into onHover / onGrab / onDrag / onDrop.
 *
 * Units: shapes live in logical units, overlays are specified in CSS pixels so that they
 * look the same at every zoom. `view.px` is the size of one CSS pixel in logical units.
 */
(function () {
  'use strict';

  const IOP = (globalThis.IOP = globalThis.IOP || {});

  const PAPER = '#fff';          // what shows when a program has no background()
  const DARK = '18, 20, 32';     // overlays pair this with white so they show on any colour
  const MARK = '211, 33, 92';    // the moving things: trail and playhead
  const CROWD = 40;              // more shapes than this from one line are outlined as a whole
  const REACH = { mouse: 9, pen: 9, touch: 18 };  // how near (CSS px) counts as "on" a handle
  const SLOP = { mouse: 2, pen: 3, touch: 4 };    // movement before a press becomes a drag

  IOP.createStage = function createStage(canvas, options) {
    const shapes = IOP.shapes;
    const { width = 800, height = 600, onHover, onGrab, onDrag, onDrop } = options || {};
    const ctx = canvas.getContext('2d', { alpha: false });

    let list = null;      // last display list shown, null before the first show()
    let opts = {};
    let paints = 0;       // counts draws, to notice when a callback has already redrawn
    let hover = null;     // hit under the pointer, or the last touched shape
    let pointer = null;   // {x, y, reach}: where a hovering mouse/pen is, logical units
    let drag = null;      // {id, hit, x, y, moved, slop} while a shape is held
    let cursor = '';
    const view = { w: 0, h: 0, ratio: 0, scale: 1, ox: 0, oy: 0, px: 1 };

    // -------------------------------------------------------------- fitting

    // Size the backing store in device pixels. Only touches canvas.width/height when they
    // really change, because assigning them clears the picture.
    function fit(deviceW, deviceH) {
      const px = window.devicePixelRatio || 1;
      const w = Math.max(0, Math.round(deviceW)), h = Math.max(0, Math.round(deviceH));
      if (list && w === view.w && h === view.h && view.ratio === px) return;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      view.w = w;
      view.h = h;
      view.scale = Math.min(w / width, h / height);
      view.ox = (w - width * view.scale) / 2;
      view.oy = (h - height * view.scale) / 2;
      view.ratio = px;
      view.px = px / (view.scale || 1);
      draw();
    }

    function contentRect() {
      const r = canvas.getBoundingClientRect();
      return {
        left: r.left + canvas.clientLeft,
        top: r.top + canvas.clientTop,
        width: r.width - (canvas.offsetWidth - canvas.clientWidth),
        height: r.height - (canvas.offsetHeight - canvas.clientHeight),
      };
    }

    function resize() {
      const r = contentRect(), dpr = window.devicePixelRatio || 1;
      // Browsers snap both edges of a box to device pixels, so round edges, not lengths.
      fit(Math.round((r.left + r.width) * dpr) - Math.round(r.left * dpr),
        Math.round((r.top + r.height) * dpr) - Math.round(r.top * dpr));
    }

    // Fires after layout but before the browser paints, so the redraw in fit() is never seen
    // as a flash. The device-pixel box is exact; Safari doesn't have it and measures instead.
    const observer = new ResizeObserver((entries) => {
      const exact = entries[entries.length - 1].devicePixelContentBoxSize;
      resize();
      // Emulated pixel ratios (device toolbar, headless tests) report this box unscaled, so
      // only trust it as the last word on rounding.
      if (exact && exact[0] && Math.abs(exact[0].inlineSize - view.w) <= 1 &&
          Math.abs(exact[0].blockSize - view.h) <= 1) fit(exact[0].inlineSize, exact[0].blockSize);
    });
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch (e) {
      observer.observe(canvas);
    }

    // Moving the window to another screen, or zooming, can change the pixel ratio alone.
    (function watchPixelRatio() {
      const query = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
      query.addEventListener('change', () => { resize(); watchPixelRatio(); }, { once: true });
    })();

    function toLogical(clientX, clientY) {
      const r = contentRect();
      const scale = Math.min(r.width / width, r.height / height) || 1;
      return {
        x: (clientX - r.left - (r.width - width * scale) / 2) / scale,
        y: (clientY - r.top - (r.height - height * scale) / 2) / scale,
      };
    }

    // -------------------------------------------------------------- drawing

    const shown = () => (opts.limit == null ? list.length : Math.max(0, Math.min(list.length, opts.limit)));

    function draw() {
      paints++;
      if (!list || !view.w || !view.h) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, view.w, view.h);
      ctx.setTransform(view.scale, 0, 0, view.scale, view.ox, view.oy);

      const n = shown();
      const lit = litShapes(n);
      const haloAt = lit.length > CROWD ? lit[0] : -1;
      for (let i = 0; i < n; i++) {
        if (i === haloAt) drawHalo(lit);
        shapes.paint(ctx, list[i]);
      }

      ctx.save(); // overlays use dashes, caps and alpha freely
      ctx.globalAlpha = 1;
      ctx.lineCap = ctx.lineJoin = 'round';
      if (lit.length && haloAt < 0) drawOutlines(lit);
      if (opts.trail) drawTrail(opts.trail);
      if (opts.current != null && opts.current < n && list[opts.current]) drawCurrent(list[opts.current]);
      if (hover) drawHover(hover);
      ctx.restore();
    }

    const white = (alpha) => 'rgba(255, 255, 255, ' + alpha + ')';
    const dark = (alpha) => 'rgba(' + DARK + ', ' + alpha + ')';

    const mark = (alpha) => 'rgba(' + MARK + ', ' + alpha + ')';

    function strokePx(style, cssWidth) {
      ctx.strokeStyle = style;
      ctx.lineWidth = cssWidth * view.px;
      ctx.stroke();
    }

    // Highlighting background() means framing the whole element.
    function frame(inset) {
      const p = view.px * inset, k = view.scale;
      ctx.rect(-view.ox / k + p, -view.oy / k + p, view.w / k - 2 * p, view.h / k - 2 * p);
    }

    function trace(cmd, gap) {
      if (cmd.fn === 'background') frame(3);
      else shapes.outline(ctx, cmd, gap * view.px);
    }

    // Indices of the shapes to outline: drawn by the call sites in opts.sites, or listed
    // one by one in opts.marks (a Set of indices).
    function litShapes(n) {
      const lit = [], { sites, marks } = opts;
      if ((sites && sites.size) || (marks && marks.size)) {
        for (let i = 0; i < n; i++) {
          if ((sites && sites.has(list[i].site)) || (marks && marks.has(i))) lit.push(i);
        }
      }
      return lit;
    }

    function drawOutlines(lit) {
      ctx.beginPath();
      for (const i of lit) trace(list[i], 1.5);
      strokePx(dark(0.65), 3.25);
      strokePx(white(1), 1.5);
    }

    // A recursive tree draws a thousand branches from a single call; outlining each would bury
    // the picture. Instead lay fattened copies underneath, just before the first of them is
    // painted: only the rim of the whole group stays visible, and it costs little.
    function drawHalo(lit) {
      for (const [style, grow] of [['#2b2d3c', 2.75], ['#fff', 1.9]]) {
        for (const i of lit) {
          const cmd = list[i];
          if (cmd.fn === 'background') continue;
          const ink = shapes.strokeOf(cmd) != null ? cmd.lineWidth || 1 : 0;
          shapes.paint(ctx, {
            fn: cmd.fn, args: cmd.args, alpha: 1, stroke: style, lineWidth: ink + 2 * grow * view.px,
            fill: shapes.fillOf(cmd) != null ? style : null,
          });
        }
      }
    }

    // The command that has just run, marked in the colour of the playhead.
    function drawCurrent(cmd) {
      ctx.beginPath();
      trace(cmd, 2);
      strokePx(mark(0.22), 11);
      strokePx(white(1), 4.5);
      strokePx(mark(1), 2);
    }

    function drawHover(hit) {
      const px = view.px;
      ctx.beginPath();
      trace(hit.cmd, 1.5);
      strokePx(dark(0.7), 3);
      strokePx(white(1), 1.25);
      for (const h of shapes.handles(hit.cmd)) {
        const active = h.name === hit.handle;
        ctx.beginPath();
        ctx.arc(h.x, h.y, (active ? 6 : 4.5) * px, 0, Math.PI * 2);
        ctx.fillStyle = active ? dark(1) : white(1);
        ctx.fill();
        if (active) {
          strokePx(dark(0.7), 4);
          strokePx(white(1), 2);
        } else {
          strokePx(dark(0.8), 1.25);
        }
      }
    }

    // -------------------------------------------------------------- trail

    const DOT_GAP = 7; // CSS px between dots; faster motion keeps one dot per frame

    function drawTrail(trail) {
      const { points, before } = trail;
      const at = trail.at == null ? points.length - 1 : trail.at;
      const px = view.px;
      if (before) drawBefore(before, points);

      // Thin out by walking from the start, whatever `at` is, so the dots hold still while
      // the playhead moves along them.
      const past = [], future = [];
      let lx = NaN, ly = NaN;
      const now = points[at];
      const gap = DOT_GAP * px;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (!p) { lx = NaN; continue; }
        if (Math.hypot(p[0] - lx, p[1] - ly) < gap) continue;
        lx = p[0]; ly = p[1];
        if (now && Math.hypot(lx - now[0], ly - now[1]) < 20 * px) continue; // don't cover the thing itself
        (i <= at ? past : future).push(p);
      }

      dots(future, 2.3);
      ctx.fillStyle = white(0.6);
      ctx.fill();
      strokePx(mark(0.75), 0.9);

      dots(past, 3.2);
      ctx.fillStyle = white(0.95);
      ctx.fill();
      dots(past, 2.2);
      ctx.fillStyle = mark(1);
      ctx.fill();
    }

    function dots(points, cssRadius) {
      const r = cssRadius * view.px;
      ctx.beginPath();
      for (const p of points) {
        ctx.moveTo(p[0] + r, p[1]);
        ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      }
    }

    // The path as it was before the edit, only where it differs from the new one.
    function drawBefore(before, points) {
      const px = view.px;
      ctx.beginPath();
      let last = null;
      for (let i = 0; i < before.length; i++) {
        const p = before[i], q = points[i];
        const same = p && q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.5 * px;
        if (!p || same) { last = null; continue; }
        // Lift the pen across jumps such as a respawn.
        if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < width / 6) ctx.lineTo(p[0], p[1]);
        else ctx.moveTo(p[0], p[1]);
        last = p;
      }
      ctx.lineCap = 'butt';
      ctx.setLineDash([5 * px, 4 * px]);
      strokePx(white(0.55), 2.75);
      strokePx(dark(0.5), 1.25);
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
    }

    // -------------------------------------------------------------- finding shapes

    const sameHit = (a, b) => a === b || (!!a && !!b && a.handle === b.handle && sameShape(a.cmd, b.cmd) &&
      (a.cmd.site != null || a.index === b.index));
    const sameShape = (a, b) => a.fn === b.fn && a.site === b.site && a.inst === b.inst;

    // The same shape in the list on show now, which may be a re-render of the one it came from.
    function relocate(hit) {
      if (!hit) return null;
      const n = shown();
      let i = hit.index;
      if (!(i < n && sameShape(list[i], hit.cmd))) {
        i = hit.cmd.site == null ? -1 : list.findIndex((c) => sameShape(c, hit.cmd));
      }
      return i >= 0 && i < n ? { index: i, cmd: list[i], handle: hit.handle } : null;
    }

    // Scenery: a filled shape over most of the page would otherwise be under the pointer
    // everywhere, and be dragged by accident.
    function isScenery(cmd) {
      if (shapes.fillOf(cmd) == null) return false;
      const b = shapes.bounds(cmd);
      const w = Math.min(b[2], width) - Math.max(b[0], 0);
      const h = Math.min(b[3], height) - Math.max(b[1], 0);
      const round = cmd.fn === 'circle' || cmd.fn === 'ellipse' ? Math.PI / 4 : 1;
      return w > 0 && h > 0 && w * h * round > 0.6 * width * height;
    }

    // Half the size of a shape at its thinnest: what there is to aim at.
    function halfThickness(cmd) {
      if (shapes.fillOf(cmd) == null) return (cmd.lineWidth || 1) / 2;
      const b = shapes.bounds(cmd);
      return Math.min(b[2] - b[0], b[3] - b[1]) / 2;
    }

    // Topmost shape at (x, y). Thin and tiny shapes get a margin that makes them up to
    // `reach` in radius; big ones need none. The margin is modest at first, so a shape right
    // under the pointer beats one that is merely close, and only then stretched to the full.
    function bodyAt(x, y, reach) {
      for (const share of [0.4, 1]) {
        for (let i = shown() - 1; i >= 0; i--) {
          const cmd = list[i];
          if (cmd.fn === 'background') break; // hides whatever came before
          const b = shapes.bounds(cmd);
          if (x < b[0] - reach || x > b[2] + reach || y < b[1] - reach || y > b[3] + reach) continue;
          const margin = Math.min(reach * share, Math.max(0, reach - halfThickness(cmd)));
          if (shapes.hit(cmd, x, y, margin) && !isScenery(cmd)) return { index: i, cmd, handle: 'move' };
        }
      }
      return null;
    }

    // Handles win over bodies, except that the middle of a shape smaller than its handle
    // still moves it.
    function handleAt(cmd, x, y, reach) {
      let best = null, bestDistance = reach;
      const all = shapes.handles(cmd);
      for (const h of all) {
        const d = Math.hypot(x - h.x, y - h.y);
        if (d <= bestDistance) { best = h; bestDistance = d; }
      }
      if (!best) return null;
      const b = shapes.bounds(cmd);
      const toMiddle = Math.hypot(x - (b[0] + b[2]) / 2, y - (b[1] + b[3]) / 2);
      return bestDistance <= toMiddle ? best.name : null;
    }

    // An ellipse's handle sits off its edge, at the corner of its box, and an arc's may be
    // where the arc isn't. Stay on the shape while the pointer crosses that gap, or the
    // handle would vanish on approach.
    function onTheWayToHandle(cmd, x, y, reach) {
      const [cx, cy, r, ry] = cmd.args;
      if (cmd.fn === 'ellipse') {
        const u = (x - cx) * Math.sign(r), v = (y - cy) * Math.sign(ry);
        return u > 0 && v > 0 && u < Math.abs(r) + reach && v < Math.abs(ry) + reach;
      }
      if (cmd.fn === 'arc') return Math.abs(Math.hypot(x - cx, y - cy) - Math.abs(r)) < reach;
      return false;
    }

    function pick(x, y, reach) {
      if (!list || !opts.grabbable) return null;
      const held = relocate(hover);
      if (held) {
        const handle = handleAt(held.cmd, x, y, reach);
        if (handle) return { index: held.index, cmd: held.cmd, handle };
      }
      const hit = bodyAt(x, y, reach);
      if (hit) hit.handle = handleAt(hit.cmd, x, y, reach) || 'move';
      if (held && !(hit && hit.index > held.index) && onTheWayToHandle(held.cmd, x, y, reach)) {
        held.handle = 'move';
        return held;
      }
      return hit;
    }

    // -------------------------------------------------------------- hovering

    function setCursor(value) {
      if (value !== cursor) canvas.style.cursor = cursor = value;
    }

    function updateCursor() {
      if (!hover) setCursor('');
      else if (hover.handle === 'size') setCursor('nwse-resize');
      else setCursor(drag ? 'grabbing' : 'grab');
    }

    function setHover(next) {
      const changed = !sameHit(next, hover);
      hover = next;
      updateCursor();
      if (!changed) return;
      const before = paints;
      if (onHover) onHover(hover);
      if (paints === before) draw(); // unless onHover has called show() already
    }

    // -------------------------------------------------------------- gestures

    const reachOf = (e) => (REACH[e.pointerType] || 9) * view.px;

    canvas.addEventListener('pointerdown', (e) => {
      if (drag || !e.isPrimary || e.button !== 0) return;
      const p = toLogical(e.clientX, e.clientY);
      pointer = e.pointerType === 'touch' ? null : { x: p.x, y: p.y, reach: reachOf(e) };
      setHover(pick(p.x, p.y, reachOf(e)));
      if (!hover) return;
      if (!onGrab || !onGrab(hover, p)) { setCursor('not-allowed'); return; }
      drag = { id: e.pointerId, hit: hover, x: p.x, y: p.y, moved: false, slop: (SLOP[e.pointerType] || 2) * view.px };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
      updateCursor();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (drag && e.pointerId !== drag.id) return;
      if (drag && !e.buttons) release(e);   // the button was let go where we couldn't see it
      if (drag) {
        const p = toLogical(e.clientX, e.clientY);
        if (pointer) { pointer.x = p.x; pointer.y = p.y; }
        const dx = p.x - drag.x, dy = p.y - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < drag.slop) return;
        drag.moved = true;
        if (onDrag) onDrag(dx, dy);
        return;
      }
      if (e.pointerType === 'touch' || e.buttons) return; // a scroll, or a drag from elsewhere
      const p = toLogical(e.clientX, e.clientY);
      pointer = { x: p.x, y: p.y, reach: reachOf(e) };
      setHover(pick(p.x, p.y, pointer.reach));
    });

    function release(e) {
      if (!drag) { updateCursor(); return; }
      if (e.pointerId !== drag.id) return;
      drag = null;
      if (onDrop) onDrop();
      // A mouse hovers whatever it is now over. A touched shape stays selected, which leaves
      // its handles on screen for the next touch.
      if (pointer) setHover(pick(pointer.x, pointer.y, pointer.reach));
      updateCursor();
    }
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('lostpointercapture', release);

    canvas.addEventListener('pointerleave', (e) => {
      if (drag || e.pointerType === 'touch') return;
      pointer = null;
      setHover(null);
    });

    // Touch scrolling can't be decided by CSS here: a finger on a shape must drag it, a finger
    // beside it must scroll the page. pointerdown comes before touchstart, so by now it is
    // known which this is, and cancelling touchstart keeps the browser from scrolling.
    const claimTouch = (e) => { if (drag && e.cancelable) e.preventDefault(); };
    canvas.addEventListener('touchstart', claimTouch, { passive: false });
    canvas.addEventListener('touchmove', claimTouch, { passive: false });
    canvas.addEventListener('contextmenu', (e) => { if (drag) e.preventDefault(); });
    canvas.style.touchAction = 'manipulation'; // scroll and pinch, but no double-tap zoom
    canvas.style.userSelect = canvas.style.webkitUserSelect = 'none';

    // -------------------------------------------------------------- public

    function show(nextList, nextOpts) {
      list = nextList;
      opts = nextOpts || {};
      // The picture may have changed under a resting pointer.
      const was = hover;
      if (drag) hover = relocate(drag.hit); // may vanish for a moment and come back
      else if (!opts.grabbable) hover = null;
      else hover = pointer ? pick(pointer.x, pointer.y, pointer.reach) : relocate(hover);
      const changed = !drag && !sameHit(was, hover);
      if (changed) updateCursor();
      draw();
      if (changed && onHover) onHover(hover);
    }

    resize();
    return { show, resize, toLogical };
  };
})();
