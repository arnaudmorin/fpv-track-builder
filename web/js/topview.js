// 2D top view: rendering + interaction (select, move, rotate, magnets, pan/zoom).
import { TYPE_BY_ID } from './catalog.js';
import {
  elementPolygons, elementHull, snapPoints, distToPoly, materialColor,
  angleDiff, normAngle, typeShapes, displayLabel, localToWorld2D,
} from './geom.js';

const ACCENT = '#2563eb';
const radiusCache = new Map();
function typeRadius(typeId) {
  let r = radiusCache.get(typeId);
  if (r == null) {
    r = 0;
    for (const sh of typeShapes(typeId)) for (const p of sh.pts) r = Math.max(r, Math.hypot(p[0], p[2]));
    radiusCache.set(typeId, r);
  }
  return r;
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

// Smallest of base × {1,2,5} × 10^n that is at least `minPx` pixels on screen.
function gridStep(base, scale, minPx = 7) {
  for (let e = 0; e < 9; e++) {
    for (const m of [1, 2, 5]) {
      const st = base * m * 10 ** e;
      if (st * scale >= minPx) return st;
    }
  }
  return base * 1e9;
}

// Draws the whole scene. Used for the live view and for PNG export.
export function renderScene(ctx, cam, W, H, track, opts = {}) {
  const { selection = new Set(), magnet = null, marquee = null, labels = true, background = true, ink = '#85858b', fontScale = 1 } = opts;
  const s = cam.s;
  const X = (x) => (x - cam.x) * s + W / 2;
  const Y = (y) => (y - cam.y) * s + H / 2;
  const fw = track.field.w, fh = track.field.h;

  if (background) {
    ctx.fillStyle = '#141415';
    ctx.fillRect(0, 0, W, H);
  }
  // field
  ctx.fillStyle = '#e9efe4';
  ctx.fillRect(X(0), Y(0), fw * s, fh * s);

  // grid
  const minor = gridStep(track.grid, s);
  const major = gridStep(track.grid * 10, s);
  ctx.save();
  ctx.beginPath();
  ctx.rect(X(0), Y(0), fw * s, fh * s);
  ctx.clip();
  for (const [step, color, lw] of [[minor, 'rgba(60,80,60,0.13)', 1], [major, 'rgba(60,80,60,0.35)', 1]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    const x0 = Math.max(0, Math.floor((cam.x - W / 2 / s) / step) * step);
    for (let x = x0; x <= Math.min(fw, cam.x + W / 2 / s); x += step) {
      const px = Math.round(X(x)) + 0.5;
      ctx.moveTo(px, Y(0)); ctx.lineTo(px, Y(fh));
    }
    const y0 = Math.max(0, Math.floor((cam.y - H / 2 / s) / step) * step);
    for (let y = y0; y <= Math.min(fh, cam.y + H / 2 / s); y += step) {
      const py = Math.round(Y(y)) + 0.5;
      ctx.moveTo(X(0), py); ctx.lineTo(X(fw), py);
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#6b7d63';
  ctx.lineWidth = 2;
  ctx.strokeRect(X(0), Y(0), fw * s, fh * s);

  // rulers
  ctx.fillStyle = ink;
  ctx.font = `400 ${11 * fontScale}px "JetBrains Mono", monospace`;
  const rStep = gridStep(track.grid * 10, s, 50 * fontScale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let x = 0; x <= fw + 1e-6; x += rStep) ctx.fillText(fmtM(x), X(x), Y(0) - 4 * fontScale);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let y = rStep; y <= fh + 1e-6; y += rStep) ctx.fillText(fmtM(y), X(0) - 5 * fontScale, Y(y));

  const drawShapes = (el) => {
    for (const { poly, m } of elementPolygons(el)) {
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      ctx.closePath();
      const c = materialColor(m, el.color);
      ctx.fillStyle = c;
      ctx.fill();
      // stroke with the fill color so thin panels stay visible (and colored) when zoomed out
      ctx.strokeStyle = m === 'main' ? shade(c, 0.85) : c;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  };
  const drawOutline = (el) => {
    const h = elementHull(el);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    h.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  // elements, with race-order arrows on top of the gates they go through
  const isArrow = (el) => !!TYPE_BY_ID[el.type]?.annotation;
  const ordered = [...track.elements.filter((e) => !isArrow(e)), ...track.elements.filter(isArrow)];
  for (const el of ordered) {
    drawShapes(el);
    if (selection.has(el.id)) drawOutline(el);
  }

  // element being dragged in from the palette, at its real size
  if (opts.ghost) {
    ctx.save();
    ctx.globalAlpha = 0.75;
    drawShapes(opts.ghost);
    ctx.restore();
    drawOutline(opts.ghost);
  }
  if (labels) {
    ctx.font = `500 ${12 * fontScale}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const el of ordered) {
      const text = displayLabel(el);
      if (!text) continue;
      let [wx, wy] = [el.x, el.y];
      if (isArrow(el)) {
        // badge just behind the arrow's tail (arrows point toward local -z)
        let zmax = 0;
        for (const sh of typeShapes(el.type)) for (const p of sh.pts) zmax = Math.max(zmax, p[2]);
        const a = localToWorld2D(el, 0, zmax), b = localToWorld2D(el, 0, zmax + 1);
        const off = 14 * fontScale / s;
        [wx, wy] = [a[0] + (b[0] - a[0]) * off, a[1] + (b[1] - a[1]) * off];
      }
      const x = X(wx), y = Y(wy);
      const w = Math.max(18 * fontScale, ctx.measureText(text).width + 8 * fontScale);
      ctx.fillStyle = isArrow(el) ? el.color : 'rgba(20,20,21,0.85)';
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - 9 * fontScale, w, 18 * fontScale, 9 * fontScale);
      ctx.fill();
      if (isArrow(el)) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.fillStyle = '#fff';
      ctx.fillText(text, x, y + 0.5);
    }
  }

  // rotation handle (single selection)
  if (selection.size === 1 && opts.handles !== false) {
    const el = track.elements.find((e) => selection.has(e.id));
    if (el) {
      const [hx, hy] = rotationHandle(el, s);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(X(el.x), Y(el.y));
      ctx.lineTo(X(hx), Y(hy));
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(X(hx), Y(hy), 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  if (magnet) {
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(X(magnet[0]), Y(magnet[1]), 8, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (marquee) {
    const [a, b] = marquee;
    ctx.fillStyle = 'rgba(47,129,247,0.12)';
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    const x = X(Math.min(a[0], b[0])), y = Y(Math.min(a[1], b[1]));
    const w = Math.abs(a[0] - b[0]) * s, h = Math.abs(a[1] - b[1]) * s;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
  }
}

function fmtM(v) {
  return (Math.round(v * 100) / 100) + 'm';
}

function rotationHandle(el, scale) {
  const r = typeRadius(el.type) + 22 / scale;
  const a = (el.rot * Math.PI) / 180;
  return [el.x + Math.sin(a) * r, el.y - Math.cos(a) * r];
}

export class TopView {
  constructor(canvas, app) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.app = app;
    this.cam = { x: 0, y: 0, s: 20 };
    this.drag = null;
    this.magnet = null;
    this.marquee = null;
    this.cursorWorld = null;

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onUp(e));
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dragover', (e) => {
      const typeId = this.app.dragType;
      if (!TYPE_BY_ID[typeId]) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      this.placeGhost(typeId, this.toWorld(e), e.altKey);
    });
    canvas.addEventListener('dragleave', () => this.clearGhost());
    canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      const typeId = this.app.dragType;
      if (!TYPE_BY_ID[typeId]) return;
      this.placeGhost(typeId, this.toWorld(e), e.altKey);
      const g = this.ghost;
      this.clearGhost();
      this.app.addElement(typeId, g.x, g.y, g.rot, false);
    });
  }

  // Preview of a palette element under the cursor, snapped like a moved element.
  placeGhost(typeId, p, noSnap) {
    const app = this.app;
    let [x, y] = p;
    let rot = 0;
    this.magnet = null;
    let snapped = false;
    if (app.settings.magnet && !noSnap) {
      const m = this.findMagnet({ type: typeId }, x, y, rot, true);
      if (m) { x += m.dx; y += m.dy; rot = m.rot; this.magnet = m.pt; snapped = true; }
    }
    if (!snapped && app.settings.snapGrid && !noSnap) {
      const g = app.track.grid;
      x = Math.round(x / g) * g;
      y = Math.round(y / g) * g;
    }
    const prev = this.ghost;
    if (prev && prev.type === typeId && prev.x === x && prev.y === y && prev.rot === rot) return;
    this.ghost = { id: -1, type: typeId, x: round3(x), y: round3(y), rot, color: TYPE_BY_ID[typeId].color, label: '' };
    this.draw();
  }

  clearGhost() {
    if (!this.ghost && !this.magnet) return;
    this.ghost = null;
    this.magnet = null;
    this.draw();
  }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const dpr = window.devicePixelRatio || 1;
    this.W = r.width; this.H = r.height; this.dpr = dpr;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.canvas.style.width = r.width + 'px';
    this.canvas.style.height = r.height + 'px';
    if (!this.fitted) { this.fit(); this.fitted = true; }
    this.draw();
  }

  fit() {
    const f = this.app.track.field;
    if (!this.W) return;
    this.cam.x = f.w / 2;
    this.cam.y = f.h / 2;
    this.cam.s = Math.min((this.W - 60) / f.w, (this.H - 60) / f.h);
    this.draw();
  }

  get visibleCenter() { return [this.cam.x, this.cam.y]; }

  draw() {
    if (!this.W) return;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    renderScene(ctx, this.cam, this.W, this.H, this.app.track, {
      selection: this.app.selection, magnet: this.magnet, marquee: this.marquee, ghost: this.ghost,
    });
  }

  toWorld(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left - this.W / 2) / this.cam.s + this.cam.x, (e.clientY - r.top - this.H / 2) / this.cam.s + this.cam.y];
  }

  hitTest(p) {
    const tol = 5 / this.cam.s;
    const els = this.app.track.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      if (Math.hypot(p[0] - el.x, p[1] - el.y) > typeRadius(el.type) + tol) continue;
      if (distToPoly(p, elementHull(el)) <= tol) return el;
    }
    return null;
  }

  onDown(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus();
    const p = this.toWorld(e);
    const app = this.app;
    if (e.button === 1 || e.button === 2) {
      this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y };
      return;
    }
    // rotation handle
    if (app.selection.size === 1) {
      const el = app.selectedElements()[0];
      const h = rotationHandle(el, this.cam.s);
      if (Math.hypot(p[0] - h[0], p[1] - h[1]) * this.cam.s < 10) {
        this.drag = { mode: 'rotate', el, rot0: el.rot, changed: false };
        return;
      }
    }
    const hit = this.hitTest(p);
    if (hit) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        app.toggleSelect(hit.id);
        if (!app.selection.has(hit.id)) return;
      } else if (!app.selection.has(hit.id)) {
        app.select([hit.id]);
      }
      const els = app.selectedElements();
      this.drag = {
        mode: 'move', primary: hit, start: p, changed: false,
        orig: new Map(els.map((el) => [el.id, { x: el.x, y: el.y, rot: el.rot }])),
      };
      return;
    }
    if (e.shiftKey) {
      this.drag = { mode: 'marquee', start: p };
      this.marquee = [p, p];
      return;
    }
    this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y, click: true };
  }

  onMove(e) {
    const p = this.toWorld(e);
    this.cursorWorld = p;
    this.app.setCursor(p);
    const d = this.drag;
    if (!d) {
      this.canvas.style.cursor = this.hitTest(p) ? 'move' : 'grab';
      return;
    }
    if (d.mode === 'pan') {
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.click = false;
      this.cam.x = d.cx - dx / this.cam.s;
      this.cam.y = d.cy - dy / this.cam.s;
      this.canvas.style.cursor = 'grabbing';
      this.draw();
    } else if (d.mode === 'marquee') {
      this.marquee = [d.start, p];
      this.draw();
    } else if (d.mode === 'rotate') {
      const el = d.el;
      let rot = (Math.atan2(p[0] - el.x, -(p[1] - el.y)) * 180) / Math.PI;
      const step = e.shiftKey ? 1 : this.app.settings.rotStep;
      rot = normAngle(Math.round(rot / step) * step);
      if (rot !== el.rot) {
        if (!d.changed) { this.app.checkpoint(); d.changed = true; }
        el.rot = rot;
        this.app.changed();
      }
    } else if (d.mode === 'move') {
      this.doMove(d, p, e.altKey);
    }
  }

  doMove(d, p, noSnap) {
    const app = this.app;
    const o = d.orig.get(d.primary.id);
    let nx = o.x + p[0] - d.start[0];
    let ny = o.y + p[1] - d.start[1];
    let rot = o.rot;
    this.magnet = null;
    let snapped = false;
    if (app.settings.magnet && !noSnap) {
      const m = this.findMagnet(d.primary, nx, ny, o.rot, d.orig.size === 1);
      if (m) { nx += m.dx; ny += m.dy; rot = m.rot; this.magnet = m.pt; snapped = true; }
    }
    if (!snapped && app.settings.snapGrid && !noSnap) {
      const g = app.track.grid;
      nx = Math.round(nx / g) * g;
      ny = Math.round(ny / g) * g;
    }
    const dx = nx - o.x, dy = ny - o.y;
    if (!d.changed && Math.abs(dx) + Math.abs(dy) + Math.abs(rot - d.primary.rot) < 1e-9) return;
    if (!d.changed) { app.checkpoint(); d.changed = true; }
    for (const el of app.selectedElements()) {
      const so = d.orig.get(el.id);
      if (!so) continue;
      el.x = round3(so.x + dx);
      el.y = round3(so.y + dy);
    }
    d.primary.rot = rot;
    app.changed();
  }

  // Look for the closest pair of snap points between the dragged element and the others.
  findMagnet(el, x, y, rot0, allowRotate) {
    const thr = 14 / this.cam.s;
    const r0 = typeRadius(el.type);
    let best = null;
    for (const o of this.app.track.elements) {
      if (this.app.selection.has(o.id)) continue;
      if (Math.hypot(o.x - x, o.y - y) > r0 + typeRadius(o.type) + thr) continue;
      const targets = snapPoints(o);
      const rots = [rot0];
      if (allowRotate) {
        const d = angleDiff(rot0, o.rot);
        if (Math.abs(d) < 20) rots.push(o.rot);
        else if (Math.abs(Math.abs(d) - 180) < 20) rots.push(normAngle(o.rot + 180));
      }
      for (const rot of rots) {
        const mine = snapPoints({ ...el, x, y }, rot);
        const bonus = rot === rot0 ? 1 : 0.5; // prefer aligning rotation
        for (const a of mine) for (const b of targets) {
          const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (dist > thr) continue;
          const score = dist * bonus;
          if (!best || score < best.score) best = { score, dx: b[0] - a[0], dy: b[1] - a[1], rot, pt: b };
        }
      }
    }
    return best;
  }

  onUp(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'pan' && d.click && e.button === 0) this.app.select([]);
    if (d.mode === 'marquee') {
      const [a, b] = this.marquee;
      const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
      const y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      const ids = this.app.track.elements.filter((el) => el.x >= x0 && el.x <= x1 && el.y >= y0 && el.y <= y1).map((el) => el.id);
      this.marquee = null;
      this.app.select([...this.app.selection, ...ids]);
    }
    if (this.magnet) { this.magnet = null; }
    this.draw();
    if (d.changed) this.app.changed({ final: true });
  }

  onWheel(e) {
    e.preventDefault();
    const before = this.toWorld(e);
    const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
    this.cam.s = Math.max(1, Math.min(3000, this.cam.s * f));
    const after = this.toWorld(e);
    this.cam.x += before[0] - after[0];
    this.cam.y += before[1] - after[1];
    this.draw();
  }
}

function round3(v) { return Math.round(v * 1000) / 1000; }
