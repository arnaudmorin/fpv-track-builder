// Geometry helpers shared by the top view, hit-testing, magnets and thumbnails.
import { TYPE_BY_ID, MATERIAL_COLORS } from './catalog.js';

export const rad = (deg) => (deg * Math.PI) / 180;

// Euler XYZ rotation (same convention as three.js: v' = Rx * Ry * Rz * v).
function rotateEuler(v, r) {
  if (!r) return v;
  let [x, y, z] = v;
  const [rx, ry, rz] = r;
  if (rz) { const c = Math.cos(rz), s = Math.sin(rz); [x, y] = [x * c - y * s, x * s + y * c]; }
  if (ry) { const c = Math.cos(ry), s = Math.sin(ry); [x, z] = [x * c + z * s, -x * s + z * c]; }
  if (rx) { const c = Math.cos(rx), s = Math.sin(rx); [y, z] = [y * c - z * s, y * s + z * c]; }
  return [x, y, z];
}

// Returns arrays of local sample points; each array becomes one convex shape.
function primPointSets(pr) {
  const local = [];
  if (pr.k === 'box') {
    const [w, h, d] = pr.s.map((v) => v / 2);
    const pts = [];
    for (const a of [-w, w]) for (const b of [-h, h]) for (const c of [-d, d]) pts.push([a, b, c]);
    local.push(pts);
  } else if (pr.k === 'cyl' || pr.k === 'cone') {
    const pts = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const x = Math.cos(a) * pr.rad, z = Math.sin(a) * pr.rad;
      pts.push([x, -pr.h / 2, z]);
      if (pr.k === 'cyl') pts.push([x, pr.h / 2, z]);
    }
    if (pr.k === 'cone') pts.push([0, pr.h / 2, 0]);
    local.push(pts);
  } else if (pr.k === 'poly') {
    // flat polygon in the XZ plane, `t` thick
    const pts = [];
    for (const [x, z] of pr.pts) pts.push([x, -pr.t / 2, z], [x, pr.t / 2, z]);
    local.push(pts);
  } else if (pr.k === 'ring') {
    const arc = pr.arc ?? Math.PI * 2;
    const n = Math.max(6, Math.round((arc / (Math.PI * 2)) * 24));
    for (let i = 0; i < n; i++) {
      const pts = [];
      for (const t of [i / n, (i + 1) / n]) {
        const a = t * arc;
        const cx = Math.cos(a) * pr.R, cy = Math.sin(a) * pr.R;
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          pts.push([cx + dx * pr.tube, cy + dy * pr.tube, dz * pr.tube]);
        }
      }
      local.push(pts);
    }
  }
  return local.map((pts) => pts.map((p) => {
    const q = rotateEuler(p, pr.r);
    return [q[0] + pr.p[0], q[1] + pr.p[1], q[2] + pr.p[2]];
  }));
}

// Per-type cache: list of {m, pts:[[x,y,z]...]} in element-local coordinates.
const typeCache = new Map();
export function typeShapes(typeId) {
  let shapes = typeCache.get(typeId);
  if (!shapes) {
    const t = TYPE_BY_ID[typeId];
    shapes = [];
    for (const pr of t?.parts ?? []) {
      for (const pts of primPointSets(pr)) shapes.push({ m: pr.m, pts });
    }
    typeCache.set(typeId, shapes);
  }
  return shapes;
}

// Height at which an element floats (race-order arrows sit on a floor level).
export function elementElevation(el) {
  const levels = TYPE_BY_ID[el.type]?.levels;
  return levels ? levels[el.level ?? 1] ?? 0 : 0;
}

// Top of an element's geometry, in local coordinates.
export function typeTop(typeId) {
  let top = 0;
  for (const sh of typeShapes(typeId)) for (const p of sh.pts) top = Math.max(top, p[1]);
  return top;
}

// Short text drawn next to an element: its label, plus the floor for arrows.
export function displayLabel(el) {
  if (!el.label) return '';
  if (!TYPE_BY_ID[el.type]?.levels) return el.label;
  const lv = el.level ?? 1;
  return lv === 1 ? el.label : `${el.label} · ${lv === 0 ? 'G' : 'F' + lv}`;
}

// Yaw convention: rot in degrees, clockwise when seen from above (top view, y down).
// Matches three.js group.rotation.y = -rad(rot).
// el.flip mirrors the element left/right (local x), e.g. a left-hand turn arrow.
export function localToWorld2D(el, lx, lz, rot = el.rot) {
  if (el.flip) lx = -lx;
  const phi = -rad(rot);
  const c = Math.cos(phi), s = Math.sin(phi);
  return [el.x + lx * c + lz * s, el.y - lx * s + lz * c];
}

export function hull(points) {
  if (points.length < 3) return points.slice();
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

export function materialColor(m, color) {
  return m === 'main' ? color : MATERIAL_COLORS[m] ?? '#888';
}

// Top-view polygons of an element in world coordinates, sorted bottom to top.
export function elementPolygons(el) {
  const out = [];
  for (const sh of typeShapes(el.type)) {
    const pts2 = sh.pts.map((p) => localToWorld2D(el, p[0], p[2]));
    let top = -Infinity;
    for (const p of sh.pts) top = Math.max(top, p[1]);
    out.push({ poly: hull(pts2), m: sh.m, top });
  }
  out.sort((a, b) => a.top - b.top);
  return out;
}

export function elementHull(el) {
  const pts = [];
  for (const sh of typeShapes(el.type)) for (const p of sh.pts) pts.push(localToWorld2D(el, p[0], p[2]));
  return hull(pts);
}

export function snapPoints(el, rot = el.rot) {
  const t = TYPE_BY_ID[el.type];
  return (t?.snaps ?? [[0, 0]]).map(([x, z]) => localToWorld2D(el, x, z, rot));
}

export function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distToPoly(pt, poly) {
  if (pointInPoly(pt, poly)) return 0;
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, distToSegment(pt, poly[j], poly[i]));
  return d;
}

// Smallest equivalent angle difference in degrees, in (-180, 180].
export function angleDiff(a, b) {
  let d = (((a - b) % 360) + 540) % 360 - 180;
  return d === -180 ? 180 : d;
}

export function normAngle(a) {
  return ((Math.round(a * 100) / 100) % 360 + 360) % 360;
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

// Small isometric thumbnail of a type, drawn on a canvas.
export function drawThumbnail(canvas, typeId, color) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const yaw = rad(-35), pitch = rad(22);
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj = ([x, y, z]) => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    return [x1, -y2, z2];
  };
  const shapes = typeShapes(typeId).map((sh) => {
    const pts = sh.pts.map(proj);
    const depth = pts.reduce((s, p) => s + p[2], 0) / pts.length;
    return { m: sh.m, poly: hull(pts.map((p) => [p[0], p[1]])), depth };
  });
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of shapes) for (const [x, y] of s.poly) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const pad = 6;
  const k = Math.min((W - 2 * pad) / (maxX - minX || 1), (H - 2 * pad) / (maxY - minY || 1));
  const ox = (W - (maxX - minX) * k) / 2 - minX * k, oy = (H - (maxY - minY) * k) / 2 - minY * k;
  shapes.sort((a, b) => a.depth - b.depth); // far (small z) first
  for (const s of shapes) {
    ctx.beginPath();
    s.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x * k + ox, y * k + oy) : ctx.moveTo(x * k + ox, y * k + oy)));
    ctx.closePath();
    const fill = materialColor(s.m, color);
    ctx.fillStyle = fill;
    ctx.fill();
    // dark parts get a light edge so they stay readable on dark panels
    ctx.strokeStyle = luminance(fill) < 0.2 ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 0.75;
    ctx.stroke();
  }
}
