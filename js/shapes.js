/*
 * shapes.js - what each drawing command looks like, and where it is.
 *
 * Works on Cmd objects ({fn, args, fill, stroke, lineWidth, alpha, ...}) produced by the
 * engine. No DOM access except the 2D context handed to paint(). All coordinates are
 * logical units (800 x 600); all angles in args are degrees.
 *
 * paint() never relies on, and never leaves behind, anything that could change how the
 * next command looks: every call sets each piece of context state it uses.
 */
(function () {
  'use strict';

  const IOP = (globalThis.IOP = globalThis.IOP || {});
  const RAD = Math.PI / 180;
  const TAU = Math.PI * 2;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const INK = '#222'; // stands in for a colour the browser can't parse

  // ---------------------------------------------------------------- style

  // Line, quad and arc are strokes by nature: they borrow the fill colour when there is no
  // stroke, so they are never accidentally invisible. An arc with a fill and no stroke is a
  // filled segment (cut off by its chord).
  function strokeOf(cmd) {
    if (cmd.stroke != null) return cmd.lineWidth > 0 ? cmd.stroke : null;
    return cmd.fn === 'line' || cmd.fn === 'quad' ? cmd.fill : null;
  }

  function fillOf(cmd) {
    switch (cmd.fn) {
      case 'line': case 'quad': return null;
      case 'arc': return cmd.stroke != null ? null : cmd.fill;
      case 'text': return cmd.fill != null ? cmd.fill : cmd.stroke;
      default: return cmd.fill;
    }
  }

  const widthOf = (cmd) => (cmd.lineWidth > 0 ? cmd.lineWidth : 1);
  const halfStroke = (cmd) => (strokeOf(cmd) != null ? widthOf(cmd) / 2 : 0);

  function alphaOf(cmd) {
    const a = cmd.alpha;
    return a >= 0 ? Math.min(a, 1) : a < 0 ? 0 : 1; // undefined/NaN -> opaque
  }

  // A canvas silently ignores colours it can't parse, which would leave the *previous*
  // shape's colour in place (a common sight halfway through typing 'tomato'). So check each
  // colour once and swap bad ones for plain ink.
  const colours = new Map();
  function colour(ctx, value) {
    let c = colours.get(value);
    if (c === undefined) {
      const probe = '#010203';
      ctx.fillStyle = probe;
      ctx.fillStyle = value;
      c = ctx.fillStyle === probe && value !== probe ? INK : String(value);
      if (colours.size > 20000) colours.clear();
      colours.set(value, c);
    }
    return c;
  }

  // ---------------------------------------------------------------- geometry helpers

  // Points along a curve as a flat [x,y,x,y...] array. A negative sweep simply runs the
  // other way round, so scrubbing an arc's end angle through its start is continuous.
  function arcPoints(x, y, r, start, end) {
    const sweep = Math.max(-360, Math.min(360, end - start));
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / 6));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (start + (sweep * i) / n) * RAD;
      pts.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    return pts;
  }

  function quadPoints(x1, y1, cx, cy, x2, y2) {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      pts.push(a * x1 + b * cx + c * x2, a * y1 + b * cy + c * y2);
    }
    return pts;
  }

  function curvePoints(cmd) {
    const a = cmd.args;
    if (cmd.fn === 'line') return a;
    if (cmd.fn === 'quad') return quadPoints(a[0], a[1], a[2], a[3], a[4], a[5]);
    return arcPoints(a[0], a[1], Math.abs(a[2]), a[3], a[4]);
  }

  function segmentDistance(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
    return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
  }

  function nearPath(pts, x, y, reach, closed) {
    const n = pts.length & ~1;
    for (let i = 2; i < n; i += 2) {
      if (segmentDistance(x, y, pts[i - 2], pts[i - 1], pts[i], pts[i + 1]) <= reach) return true;
    }
    return closed && n > 4 && segmentDistance(x, y, pts[n - 2], pts[n - 1], pts[0], pts[1]) <= reach;
  }

  // Non-zero winding, the rule canvas fills with.
  function insidePath(pts, x, y) {
    const n = pts.length & ~1;
    let winding = 0;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const x1 = pts[j], y1 = pts[j + 1], x2 = pts[i], y2 = pts[i + 1];
      if (y1 <= y !== y2 <= y) {
        const crossX = x1 + ((y - y1) / (y2 - y1)) * (x2 - x1);
        if (crossX > x) winding += y2 > y1 ? 1 : -1;
      }
    }
    return winding !== 0;
  }

  // rect() accepts negative sizes; everything here wants the tidy version.
  function box(args) {
    const w = Math.abs(args[2]), h = Math.abs(args[3]);
    return {
      x: Math.min(args[0], args[0] + args[2]),
      y: Math.min(args[1], args[1] + args[3]),
      w, h,
      r: Math.max(0, Math.min(args[4] || 0, w / 2, h / 2)),
    };
  }

  function roundedRect(ctx, x, y, w, h, r) {
    if (r <= 0) { ctx.rect(x, y, w, h); return; }
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------------------------------------------------------------- text

  const fontOf = (size) => size + 'px ' + FONT;

  // Text width needs a context. bounds() has none, so it borrows the last one that painted
  // text; until then an average glyph width has to do.
  let ruler = null;
  const widths = new Map();
  function textWidth(str, size) {
    if (!(size > 0)) return 0;
    if (!ruler) return str.length * size * 0.52;
    const key = size + '|' + str;
    let w = widths.get(key);
    if (w === undefined) {
      const font = ruler.font;
      ruler.font = fontOf(size);
      w = ruler.measureText(str).width;
      ruler.font = font;
      if (widths.size > 2000) widths.clear();
      widths.set(key, w);
    }
    return w;
  }

  // ---------------------------------------------------------------- paint

  // Paint whatever path is current, in this command's colours.
  function ink(ctx, cmd, join) {
    const fill = fillOf(cmd), stroke = strokeOf(cmd);
    if (fill != null) {
      ctx.fillStyle = colour(ctx, fill);
      ctx.fill();
    }
    if (stroke != null) {
      ctx.strokeStyle = colour(ctx, stroke);
      ctx.lineWidth = widthOf(cmd);
      ctx.lineCap = 'round';
      ctx.lineJoin = join;
      ctx.stroke();
    }
  }

  // The background ignores the current transform: it covers the whole canvas element, bleeding
  // past the logical 800 x 600 page so there are never letterbox bars.
  function paintBackground(ctx, top, bottom) {
    if (top == null) return;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    let style = colour(ctx, top);
    if (bottom != null) {
      const from = style;
      style = ctx.createLinearGradient(0, 0, 0, h);
      style.addColorStop(0, from);
      style.addColorStop(1, colour(ctx, bottom));
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = style;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  function paint(ctx, cmd) {
    const a = cmd.args;
    ctx.globalAlpha = alphaOf(cmd);
    switch (cmd.fn) {
      case 'background':
        paintBackground(ctx, a[0], a[1]);
        break;

      case 'shader':
        IOP.shader.paint(ctx, cmd);
        break;

      case 'circle':
        ctx.beginPath();
        ctx.arc(a[0], a[1], Math.abs(a[2]), 0, TAU); // a negative radius would throw
        ctx.closePath();
        ink(ctx, cmd, 'round');
        break;

      case 'ellipse':
        ctx.beginPath();
        ctx.ellipse(a[0], a[1], Math.abs(a[2]), Math.abs(a[3]), (a[4] || 0) * RAD, 0, TAU);
        ctx.closePath();
        ink(ctx, cmd, 'round');
        break;

      case 'rect': {
        const b = box(a);
        ctx.beginPath();
        roundedRect(ctx, b.x, b.y, b.w, b.h, b.r);
        ink(ctx, cmd, b.r > 0 ? 'round' : 'miter');
        break;
      }

      case 'line':
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(a[2], a[3]);
        ink(ctx, cmd, 'round');
        break;

      case 'quad':
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.quadraticCurveTo(a[2], a[3], a[4], a[5]);
        ink(ctx, cmd, 'round');
        break;

      case 'arc':
        ctx.beginPath();
        ctx.arc(a[0], a[1], Math.abs(a[2]), a[3] * RAD, a[4] * RAD, a[4] < a[3]);
        ink(ctx, cmd, 'round');
        break;

      case 'poly': {
        const p = a[0], n = p.length & ~1;
        if (n < 4) break;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        for (let i = 2; i < n; i += 2) ctx.lineTo(p[i], p[i + 1]);
        ctx.closePath();
        ink(ctx, cmd, 'round');
        break;
      }

      case 'text': {
        const fill = fillOf(cmd);
        ruler = ctx;
        if (fill == null || !(a[3] > 0)) break;
        ctx.font = fontOf(a[3]);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = colour(ctx, fill);
        ctx.fillText(String(a[0]), a[1], a[2]);
        break;
      }
    }
  }

  /** Covers everything that was drawn before it, and can't be taken hold of. */
  const isBackdrop = (cmd) => cmd.fn === 'background' || cmd.fn === 'shader';

  // ---------------------------------------------------------------- bounds

  function pathBounds(pts, pad) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      if (pts[i] < x0) x0 = pts[i];
      if (pts[i] > x1) x1 = pts[i];
      if (pts[i + 1] < y0) y0 = pts[i + 1];
      if (pts[i + 1] > y1) y1 = pts[i + 1];
    }
    return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  }

  // The inked area, i.e. including the width of the stroke.
  function bounds(cmd) {
    const a = cmd.args, pad = halfStroke(cmd);
    switch (cmd.fn) {
      case 'circle': {
        const r = Math.abs(a[2]) + pad;
        return [a[0] - r, a[1] - r, a[0] + r, a[1] + r];
      }
      case 'ellipse': {
        const c = Math.cos((a[4] || 0) * RAD), s = Math.sin((a[4] || 0) * RAD);
        const hw = Math.hypot(a[2] * c, a[3] * s) + pad;
        const hh = Math.hypot(a[2] * s, a[3] * c) + pad;
        return [a[0] - hw, a[1] - hh, a[0] + hw, a[1] + hh];
      }
      case 'rect': {
        const b = box(a);
        return [b.x - pad, b.y - pad, b.x + b.w + pad, b.y + b.h + pad];
      }
      case 'line': case 'quad': case 'arc':
        return pathBounds(curvePoints(cmd), pad);
      case 'poly':
        return pathBounds(a[0], pad);
      case 'text':
        return [a[1], a[2] - a[3] * 0.8, a[1] + textWidth(String(a[0]), a[3]), a[2] + a[3] * 0.22];
      default: // a backdrop
        return [-Infinity, -Infinity, Infinity, Infinity];
    }
  }

  // ---------------------------------------------------------------- hit

  // Is (x, y) on the visible ink of this shape, give or take tol? Unfilled shapes are only
  // hit on their outline, so what is inside them stays reachable.
  function hit(cmd, x, y, tol) {
    const filled = fillOf(cmd) != null;
    if ((!filled && strokeOf(cmd) == null) || alphaOf(cmd) === 0) return false;
    if (isBackdrop(cmd)) return true;

    const b = bounds(cmd);
    if (!(x >= b[0] - tol && x <= b[2] + tol && y >= b[1] - tol && y <= b[3] + tol)) return false;

    const a = cmd.args, reach = halfStroke(cmd) + tol;
    switch (cmd.fn) {
      case 'circle': {
        const d = Math.hypot(x - a[0], y - a[1]) - Math.abs(a[2]);
        return (filled ? d : Math.abs(d)) <= reach;
      }
      case 'ellipse': {
        const c = Math.cos((a[4] || 0) * RAD), s = Math.sin((a[4] || 0) * RAD);
        const dx = x - a[0], dy = y - a[1];
        const u = dx * c + dy * s, v = dy * c - dx * s;
        const rx = Math.abs(a[2]), ry = Math.abs(a[3]);
        const within = (p, q) => p > 0 && q > 0 && (u * u) / (p * p) + (v * v) / (q * q) <= 1;
        return within(rx + reach, ry + reach) && (filled || !within(rx - reach, ry - reach));
      }
      case 'rect': { // signed distance to a rounded box
        const r = box(a);
        const qx = Math.abs(x - r.x - r.w / 2) - r.w / 2 + r.r;
        const qy = Math.abs(y - r.y - r.h / 2) - r.h / 2 + r.r;
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r.r;
        return (filled ? d : Math.abs(d)) <= reach;
      }
      case 'line': case 'quad':
        return nearPath(curvePoints(cmd), x, y, reach, false);
      case 'arc': {
        const pts = curvePoints(cmd);
        return nearPath(pts, x, y, reach, filled) || (filled && insidePath(pts, x, y));
      }
      case 'poly':
        return nearPath(a[0], x, y, reach, true) || (filled && insidePath(a[0], x, y));
      case 'text':
        return true; // its box, checked above
    }
    return false;
  }

  // ---------------------------------------------------------------- handles

  function handles(cmd) {
    const a = cmd.args;
    switch (cmd.fn) {
      case 'circle': case 'arc':
        return [{ name: 'size', x: a[0] + a[2], y: a[1] }];
      case 'ellipse': case 'rect':
        return [{ name: 'size', x: a[0] + a[2], y: a[1] + a[3] }];
      case 'text':
        return [{ name: 'size', x: a[1] + textWidth(String(a[0]), a[3]), y: a[2] - a[3] * 0.35 }];
      case 'line':
        return [{ name: 'start', x: a[0], y: a[1] }, { name: 'end', x: a[2], y: a[3] }];
      case 'quad':
        return [{ name: 'start', x: a[0], y: a[1] }, { name: 'end', x: a[4], y: a[5] }];
      default:
        return [];
    }
  }

  // ---------------------------------------------------------------- outline

  // The outline of a thick curve: down one side, round the tip, back up the other.
  function ribbon(ctx, pts, half) {
    const n = pts.length >> 1;
    const angles = [];
    for (let i = 0; i < n; i++) {
      const j = Math.max(0, i - 1) * 2, k = Math.min(n - 1, i + 1) * 2;
      angles.push(Math.atan2(pts[k + 1] - pts[j + 1], pts[k] - pts[j]) - Math.PI / 2);
    }
    const x = (i) => pts[i * 2], y = (i) => pts[i * 2 + 1];
    ctx.moveTo(x(0) + Math.cos(angles[0]) * half, y(0) + Math.sin(angles[0]) * half);
    for (let i = 1; i < n; i++) ctx.lineTo(x(i) + Math.cos(angles[i]) * half, y(i) + Math.sin(angles[i]) * half);
    ctx.arc(x(n - 1), y(n - 1), half, angles[n - 1], angles[n - 1] + Math.PI);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(x(i) - Math.cos(angles[i]) * half, y(i) - Math.sin(angles[i]) * half);
    ctx.arc(x(0), y(0), half, angles[0] + Math.PI, angles[0] + TAU);
    ctx.closePath();
  }

  // Append to the current path the silhouette of the inked shape, `gap` units outside it.
  // (Extra to paint/bounds/hit/handles: this is what the stage draws highlights with.)
  function outline(ctx, cmd, gap) {
    const a = cmd.args, g = halfStroke(cmd) + gap;
    switch (cmd.fn) {
      case 'circle': {
        const r = Math.abs(a[2]) + g;
        ctx.moveTo(a[0] + r, a[1]);
        ctx.arc(a[0], a[1], r, 0, TAU);
        ctx.closePath();
        break;
      }
      case 'ellipse': {
        const rot = (a[4] || 0) * RAD, rx = Math.abs(a[2]) + g;
        ctx.moveTo(a[0] + Math.cos(rot) * rx, a[1] + Math.sin(rot) * rx);
        ctx.ellipse(a[0], a[1], rx, Math.abs(a[3]) + g, rot, 0, TAU);
        ctx.closePath();
        break;
      }
      case 'rect': {
        const b = box(a);
        roundedRect(ctx, b.x - g, b.y - g, b.w + 2 * g, b.h + 2 * g, b.r > 0 ? b.r + g : gap);
        break;
      }
      case 'text': {
        const b = bounds(cmd), p = gap * 2;
        roundedRect(ctx, b[0] - p, b[1] - gap, b[2] - b[0] + 2 * p, b[3] - b[1] + 2 * gap, gap);
        break;
      }
      case 'arc':
        if (fillOf(cmd) == null && Math.abs(a[4] - a[3]) >= 360) { // a ring has no tips
          const r = Math.abs(a[2]);
          ctx.moveTo(a[0] + r + g, a[1]);
          ctx.arc(a[0], a[1], r + g, 0, TAU);
          if (r > g) { ctx.moveTo(a[0] + r - g, a[1]); ctx.arc(a[0], a[1], r - g, 0, TAU); }
          break;
        }
        if (fillOf(cmd) != null) { tracePolygon(ctx, curvePoints(cmd)); break; }
        ribbon(ctx, curvePoints(cmd), g);
        break;
      case 'line': case 'quad':
        ribbon(ctx, curvePoints(cmd), g);
        break;
      case 'poly':
        tracePolygon(ctx, a[0]);
        break;
    }
  }

  function tracePolygon(ctx, pts) {
    if (pts.length < 4) return;
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
  }

  IOP.shapes = { paint, bounds, hit, handles, outline, isBackdrop, fillOf, strokeOf };
})();
