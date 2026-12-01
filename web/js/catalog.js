// Element catalog. All dimensions are in meters.
//
// Every element is described once, as a list of 3D primitives in its local
// frame (x = width, y = up, z = depth / flight direction). The top view and
// the 3D view are both generated from this single description.
//
// Primitive kinds:
//   box  : s:[w,h,d], p:[x,y,z] (center), r:[rx,ry,rz] (optional, radians)
//   cyl  : rad, h, p (center), r (optional)          – axis along y
//   cone : rad, h, p (center), r (optional)          – axis along y
//   ring : R, tube, arc (radians, default 2π), p, r  – lies in the XY plane
// Material keys (m): main (element color), pole, foot, light.
//
// snaps: [x,z] magnet points in the local frame (used by the magnet tool).
//
// To tweak sizes (e.g. to match your exact RaceGOW kit), edit the numbers below.

export const FT = 0.3048;

// Rectangular frame made of flat banner panels, with `cols` x `rows` openings.
// lift > 0 raises the frame on legs and adds a bottom bar.
function frame({ ow, oh, bw, bd, cols = 1, rows = 1, lift = 0, bottom = lift > 0, feet = 0.7 }) {
  const parts = [];
  const totalW = cols * ow + (cols + 1) * bw;
  const base = bottom ? lift - bw : lift;
  const totalH = rows * (oh + bw) + (bottom ? bw : 0);
  for (let i = 0; i <= cols; i++) {
    const x = -totalW / 2 + bw / 2 + i * (ow + bw);
    parts.push({ k: 'box', s: [bw, totalH, bd], p: [x, base + totalH / 2, 0], m: 'main' });
    if (base > 0.01) parts.push({ k: 'cyl', rad: Math.min(0.03, bw / 3), h: base, p: [x, base / 2, 0], m: 'pole' });
    if (feet) parts.push({ k: 'box', s: [Math.max(0.03, bw * 0.35), Math.max(0.01, bw * 0.2), feet], p: [x, bw * 0.1, 0], m: 'foot' });
  }
  for (let c = 0; c < cols; c++) {
    const x = -totalW / 2 + bw + c * (ow + bw) + ow / 2;
    for (let r = 0; r < rows; r++) {
      const y = lift + (r + 1) * oh + r * bw + bw / 2;
      parts.push({ k: 'box', s: [ow, bw, bd], p: [x, y, 0], m: 'main' });
    }
    if (bottom) parts.push({ k: 'box', s: [ow, bw, bd], p: [x, lift - bw / 2, 0], m: 'main' });
  }
  const hw = totalW / 2;
  return { parts, snaps: [[-hw, 0], [hw, 0], [0, 0]], width: totalW, height: base + totalH };
}

// Horizontal frame (dive gate) at height H, tilted by `tilt` radians around x.
function diveFrame({ w, d, bw, bd, H, tilt = 0, legRad = 0.03 }) {
  const parts = [];
  const rot = (p) => [p[0], H + p[1] * Math.cos(tilt) - p[2] * Math.sin(tilt), p[1] * Math.sin(tilt) + p[2] * Math.cos(tilt)];
  const r = [tilt, 0, 0];
  // bars along x (front/back)
  for (const sz of [-1, 1]) {
    parts.push({ k: 'box', s: [w + 2 * bw, bd, bw], p: rot([0, 0, sz * (d / 2 + bw / 2)]), r, m: 'main' });
  }
  // bars along z (sides)
  for (const sx of [-1, 1]) {
    parts.push({ k: 'box', s: [bw, bd, d], p: rot([sx * (w / 2 + bw / 2), 0, 0]), r, m: 'main' });
  }
  // legs at the four corners
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const c = rot([sx * (w / 2 + bw), 0, sz * (d / 2 + bw)]);
    const h = c[1];
    parts.push({ k: 'cyl', rad: legRad, h, p: [c[0], h / 2, c[2]], m: 'pole' });
    parts.push({ k: 'box', s: [legRad * 6, 0.02, legRad * 6], p: [c[0], 0.01, c[2]], m: 'foot' });
  }
  const hw = w / 2 + bw, hd = (d / 2 + bw) * Math.cos(tilt);
  return { parts, snaps: [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd], [0, 0]] };
}

function flag({ poleH, fabW, fabH, poleRad = 0.02, base = 0.4 }) {
  return {
    parts: [
      { k: 'cyl', rad: poleRad, h: poleH, p: [0, poleH / 2, 0], m: 'pole' },
      { k: 'box', s: [fabW, fabH, 0.01], p: [poleRad + fabW / 2, poleH - fabH / 2, 0], m: 'main' },
      { k: 'box', s: [base, 0.02, poleRad * 3], p: [0, 0.01, 0], m: 'foot' },
      { k: 'box', s: [poleRad * 3, 0.02, base], p: [0, 0.01, 0], m: 'foot' },
    ],
    snaps: [[0, 0]],
  };
}

function cone(rad, h) {
  return { parts: [{ k: 'cone', rad, h, p: [0, h / 2, 0], m: 'main' }], snaps: [[0, 0]] };
}

function pad(size, thick = 0.02) {
  const s = size / 2;
  return {
    parts: [{ k: 'box', s: [size, thick, size], p: [0, thick / 2, 0], m: 'main' }],
    snaps: [[-s, -s], [s, -s], [-s, s], [s, s], [-s, 0], [s, 0], [0, -s], [0, s], [0, 0]],
  };
}

function ringGate({ R, tube, standH, base }) {
  const cy = standH + R;
  return {
    parts: [
      { k: 'ring', R, tube, p: [0, cy, 0], m: 'main' },
      { k: 'cyl', rad: tube * 0.8, h: standH, p: [0, standH / 2, 0], m: 'pole' },
      { k: 'box', s: [tube * 2, 0.015, base], p: [0, 0.0075, 0], m: 'foot' },
      { k: 'box', s: [base, 0.015, tube * 2], p: [0, 0.0075, 0], m: 'foot' },
    ],
    snaps: [[-R - tube, 0], [R + tube, 0], [0, 0]],
  };
}

function arch({ R, tube, count = 1, spacing = 0 }) {
  const parts = [];
  const len = (count - 1) * spacing;
  for (let i = 0; i < count; i++) {
    parts.push({ k: 'ring', R, tube, arc: Math.PI, p: [0, 0, -len / 2 + i * spacing], m: 'main' });
  }
  const hw = R + tube, hd = len / 2;
  return { parts, snaps: [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd], [0, 0]] };
}

// Open cube frame(s): `cols` cubes side by side along x, `rows` cubes stacked,
// sharing their common edges.
function cubeGate(size, bar, { cols = 1, rows = 1 } = {}) {
  const parts = [];
  const W = cols * size, H = rows * size, h = size / 2;
  const xs = Array.from({ length: cols + 1 }, (_, i) => -W / 2 + i * size);
  const ys = Array.from({ length: rows + 1 }, (_, j) => j * size);
  for (const z of [-h, h]) {
    for (const y of ys) parts.push({ k: 'box', s: [W + bar, bar, bar], p: [0, y, z], m: 'main' }); // along x
    for (const x of xs) parts.push({ k: 'box', s: [bar, H + bar, bar], p: [x, H / 2, z], m: 'main' }); // along y
  }
  for (const x of xs) for (const y of ys) {
    parts.push({ k: 'box', s: [bar, bar, size + bar], p: [x, y, 0], m: 'main' }); // along z
  }
  const snaps = [[0, 0]];
  for (const x of xs) for (const z of [-h, 0, h]) snaps.push([x, z]);
  return { parts, snaps };
}

// Race-order arrows. They point toward local -z (the direction of the rotation
// handle), lie flat, and are placed at a floor level by the editor.
//   kind 'straight' : centered on its middle
//   kind 'turn'     : starts at the origin heading -z and turns 90° right (+x)
//   kind 'dive'     : straight arrow pitched down by 45°
function arrow(kind, len, k = 1) {
  const sw = 0.15 * k, hw = 0.45 * k, hl = 0.4 * k, t = 0.03 * k;
  const parts = [];
  if (kind === 'turn') {
    const R = len / 2;
    parts.push({ k: 'ring', R, tube: sw / 2, arc: Math.PI / 2, p: [R, 0, 0], r: [Math.PI / 2, 0, Math.PI], m: 'main' });
    parts.push({ k: 'poly', pts: [[R, -R - hw / 2], [R + hl, -R], [R, -R + hw / 2]], t, p: [0, 0, 0], m: 'main' });
    return { parts, snaps: [[0, 0]], annotation: true, flippable: true };
  }
  const pitch = kind === 'dive' ? -Math.PI / 4 : 0;
  const rot = (p) => [p[0], p[1] * Math.cos(pitch) - p[2] * Math.sin(pitch), p[1] * Math.sin(pitch) + p[2] * Math.cos(pitch)];
  const shaft = len - hl;
  parts.push({ k: 'box', s: [sw, t, shaft], p: rot([0, 0, len / 2 - shaft / 2]), r: [pitch, 0, 0], m: 'main' });
  parts.push({ k: 'poly', pts: [[-hw / 2, -len / 2 + hl], [0, -len / 2], [hw / 2, -len / 2 + hl]], t, p: [0, 0, 0], r: [pitch, 0, 0], m: 'main' });
  return { parts, snaps: [[0, 0]], annotation: true };
}

// Hedge: a thin billboard-style panel between two posts with feet, lying along x.
function hedge(len, height, { thick = 0.03, gap = 0.1, poleRad = 0.025, feet = 0.5 } = {}) {
  const hl = len / 2, panelH = height - gap;
  const parts = [{ k: 'box', s: [len, panelH, thick], p: [0, gap + panelH / 2, 0], m: 'main' }];
  for (const sx of [-1, 1]) {
    const x = sx * (hl + poleRad);
    parts.push({ k: 'cyl', rad: poleRad, h: height, p: [x, height / 2, 0], m: 'pole' });
    parts.push({ k: 'box', s: [poleRad * 2, Math.max(0.01, poleRad), feet], p: [x, poleRad / 2, 0], m: 'foot' });
  }
  const end = hl + poleRad * 2;
  return { parts, snaps: [[-end, 0], [end, 0], [0, 0]] };
}

function withExtra(base, extra) {
  return { ...base, parts: [...base.parts, ...extra] };
}

// ---------------------------------------------------------------- MultiGP ---
const G5 = 5 * FT; // 1.524 m standard opening
const G7 = 7 * FT; // 2.134 m large opening
const MGP = { ow: G5, oh: G5, bw: 0.25, bd: 0.04 };
const MGP_CUBE = G5 + 0.1; // edge center-to-center, so each face opens 5'×5'
const mgpGate = frame(MGP);

// Floor heights (m) for arrows: ground, then the center of each ladder opening.
const MGP_LEVELS = [0.03, G5 / 2, G5 + 0.25 + G5 / 2, 2 * (G5 + 0.25) + G5 / 2];
const TINY_LEVELS = [0.01, 0.04 + 0.21, 0.04 + 0.46 + 0.21, 0.04 + 0.92 + 0.21];

function arrowTypes(set, prefix, len, k, levels) {
  const color = '#00b8d4';
  return [
    { id: `${prefix}-arrow`, set, name: 'Arrow', color, desc: 'Race order: fly this way', levels, ...arrow('straight', len, k) },
    { id: `${prefix}-arrow-turn`, set, name: 'Turn arrow', color, desc: 'Race order: 90° turn, can be flipped', levels, ...arrow('turn', len, k) },
    { id: `${prefix}-arrow-dive`, set, name: 'Dive arrow', color, desc: 'Race order: dive down through', levels, ...arrow('dive', len, k) },
  ];
}

export const SETS = [
  { id: 'multigp', name: 'MultiGP', field: { w: 40, h: 25 }, grid: 0.5 },
  { id: 'racegow', name: 'RaceGOW / Tiny', field: { w: 8, h: 5 }, grid: 0.1 },
];

export const TYPES = [
  {
    id: 'mgp-gate', set: 'multigp', name: 'Gate 5\'×5\'', color: '#e53935',
    desc: 'Standard MultiGP gate, 1.52 × 1.52 m opening',
    ...mgpGate,
  },
  {
    id: 'mgp-gate7', set: 'multigp', name: 'Gate 7\'×7\'', color: '#c62828',
    desc: 'Large gate, 2.13 × 2.13 m opening',
    ...frame({ ...MGP, ow: G7, oh: G7 }),
  },
  {
    id: 'mgp-double', set: 'multigp', name: 'Double gate, side by side', color: '#1e88e5',
    desc: 'Two 5\'×5\' openings side by side',
    ...frame({ ...MGP, cols: 2 }),
  },
  {
    id: 'mgp-double-v', set: 'multigp', name: 'Double gate, stacked', color: '#3949ab',
    desc: 'Two 5\'×5\' openings stacked',
    ...frame({ ...MGP, rows: 2 }),
  },
  {
    id: 'mgp-triple', set: 'multigp', name: 'Triple gate, side by side', color: '#0288d1',
    desc: 'Three 5\'×5\' openings side by side',
    ...frame({ ...MGP, cols: 3 }),
  },
  {
    id: 'mgp-ladder', set: 'multigp', name: 'Ladder (3 high)', color: '#fb8c00',
    desc: 'Three standard gates stacked',
    ...frame({ ...MGP, rows: 3 }),
  },
  {
    id: 'mgp-tower', set: 'multigp', name: 'Tower', color: '#8e24aa',
    desc: 'Standard gate raised 5\' (1.52 m) off the ground',
    ...frame({ ...MGP, lift: G5 }),
  },
  {
    id: 'mgp-hurdle', set: 'multigp', name: 'Hurdle 5\'×10\'', color: '#43a047',
    desc: '10\' wide × 5\' tall, fly over or under',
    ...frame({ ...MGP, ow: 10 * FT }),
  },
  {
    id: 'mgp-dive', set: 'multigp', name: 'Dive gate', color: '#fdd835',
    desc: '7\'×6\' opening raised 15\' with a slight tilt',
    ...diveFrame({ w: 7 * FT, d: 6 * FT, bw: 0.25, bd: 0.04, H: 15 * FT, tilt: 0.26, legRad: 0.04 }),
  },
  {
    id: 'mgp-gateflag', set: 'multigp', name: 'Gate + flag', color: '#00897b',
    desc: '5\'×5\' gate with an extra panel on top (5\' pole)',
    ...withExtra(mgpGate, [
      { k: 'cyl', rad: 0.025, h: G5, p: [0, G5 + 0.25 + G5 / 2, 0], m: 'pole' },
      { k: 'box', s: [0.25, G5 - 0.1, 0.04], p: [0.15, G5 + 0.25 + G5 / 2 + 0.05, 0], m: 'main' },
    ]),
  },
  {
    id: 'mgp-flag', set: 'multigp', name: 'Flag', color: '#f4511e',
    desc: 'Flag, 5\'×1\' fabric, top at 8.5\' (2.6 m)',
    ...flag({ poleH: 2.6, fabW: 1 * FT, fabH: 5 * FT, poleRad: 0.025, base: 0.6 }),
  },
  {
    id: 'mgp-cube', set: 'multigp', name: 'Cube', color: '#fdd835',
    desc: '5\'×5\' openings on every face',
    ...cubeGate(MGP_CUBE, 0.1),
  },
  {
    id: 'mgp-doublecube', set: 'multigp', name: 'Double cube', color: '#ec407a',
    desc: 'Two 5\' cubes stacked, ≈ 3.3 m tall',
    ...cubeGate(MGP_CUBE, 0.1, { rows: 2 }),
  },
  {
    id: 'mgp-triplecube', set: 'multigp', name: 'Triple cube', color: '#7cb342',
    desc: 'Three 5\' cubes stacked, ≈ 4.9 m tall',
    ...cubeGate(MGP_CUBE, 0.1, { rows: 3 }),
  },

  {
    id: 'mgp-hedge', set: 'multigp', name: 'Hedge', color: '#2e7d32',
    desc: 'Billboard panel, 2 m long, 1 m tall',
    ...hedge(2, 1),
  },
  {
    id: 'mgp-pad', set: 'multigp', name: 'Launch pad', color: '#546e7a',
    desc: '60 × 60 cm start pad',
    ...pad(0.6),
  },
  {
    id: 'mgp-cone', set: 'multigp', name: 'Cone', color: '#ff6d00',
    desc: 'Marker cone, 45 cm',
    ...cone(0.15, 0.45),
  },
  // ------------------------------------------------------- RaceGOW / Tiny ---
  // Approximate tiny-whoop sizes – adjust to match your own kit.
  {
    id: 'tw-gate', set: 'racegow', name: 'Tiny gate', color: '#e53935',
    desc: '≈ 42 × 42 cm opening',
    ...frame({ ow: 0.42, oh: 0.42, bw: 0.04, bd: 0.02, lift: 0.04, feet: 0.2 }),
  },
  {
    id: 'tw-double', set: 'racegow', name: 'Tiny double gate', color: '#1e88e5',
    desc: 'Two tiny gates side by side',
    ...frame({ ow: 0.42, oh: 0.42, bw: 0.04, bd: 0.02, cols: 2, lift: 0.04, feet: 0.2 }),
  },
  {
    id: 'tw-ladder', set: 'racegow', name: 'Tiny ladder', color: '#fb8c00',
    desc: 'Two tiny gates stacked',
    ...frame({ ow: 0.42, oh: 0.42, bw: 0.04, bd: 0.02, rows: 2, lift: 0.04, feet: 0.25 }),
  },
  {
    id: 'tw-hurdle', set: 'racegow', name: 'Tiny hurdle', color: '#43a047',
    desc: '≈ 80 cm wide, 35 cm high bar',
    ...frame({ ow: 0.8, oh: 0.35, bw: 0.04, bd: 0.02, feet: 0.2 }),
  },
  {
    id: 'tw-ring', set: 'racegow', name: 'Ring gate', color: '#8e24aa',
    desc: '≈ 50 cm ring on a stand',
    ...ringGate({ R: 0.25, tube: 0.015, standH: 0.08, base: 0.25 }),
  },
  {
    id: 'tw-arch', set: 'racegow', name: 'Arch', color: '#00897b',
    desc: '≈ 60 cm wide half-ring arch',
    ...arch({ R: 0.3, tube: 0.015 }),
  },
  {
    id: 'tw-tunnel', set: 'racegow', name: 'Tunnel', color: '#3949ab',
    desc: '4 arches, ≈ 60 cm long',
    ...arch({ R: 0.3, tube: 0.015, count: 4, spacing: 0.2 }),
  },
  {
    id: 'tw-cube', set: 'racegow', name: 'Cube gate', color: '#fdd835',
    desc: '≈ 50 cm cube, fly through any face',
    ...cubeGate(0.5, 0.02),
  },
  {
    id: 'tw-doublecube', set: 'racegow', name: 'Double cube', color: '#ec407a',
    desc: 'Two ≈ 50 cm cubes stacked, 1 m tall',
    ...cubeGate(0.5, 0.02, { rows: 2 }),
  },
  {
    id: 'tw-dive', set: 'racegow', name: 'Tiny dive gate', color: '#6d4c41',
    desc: '42 cm opening raised 60 cm',
    ...diveFrame({ w: 0.42, d: 0.42, bw: 0.04, bd: 0.02, H: 0.6, legRad: 0.008 }),
  },
  {
    id: 'tw-flag', set: 'racegow', name: 'Tiny flag', color: '#f4511e',
    desc: '≈ 70 cm flag',
    ...flag({ poleH: 0.7, fabW: 0.12, fabH: 0.35, poleRad: 0.006, base: 0.15 }),
  },
  {
    id: 'tw-hedge', set: 'racegow', name: 'Tiny hedge', color: '#2e7d32',
    desc: 'Billboard panel, 50 cm long, 20 cm tall',
    ...hedge(0.5, 0.2, { thick: 0.005, gap: 0.02, poleRad: 0.006, feet: 0.12 }),
  },
  {
    id: 'tw-pad', set: 'racegow', name: 'Tiny launch pad', color: '#546e7a',
    desc: '15 × 15 cm start pad',
    ...pad(0.15, 0.005),
  },
  {
    id: 'tw-cone', set: 'racegow', name: 'Mini cone', color: '#ff6d00',
    desc: 'Marker cone, 10 cm',
    ...cone(0.04, 0.1),
  },

  // ------------------------------------------------------ Race-order arrows ---
  // levels: arrow height for Ground / floor 1 / 2 / 3, i.e. the centers of the
  // openings of a 3-high ladder of that set.
  ...arrowTypes('multigp', 'mgp', 1.4, 1, MGP_LEVELS),
  ...arrowTypes('racegow', 'tw', 0.42, 0.3, TINY_LEVELS),
];

export const TYPE_BY_ID = Object.fromEntries(TYPES.map((t) => [t.id, t]));

// Types that were removed or renamed, mapped to what replaces them when a track is loaded.
export const TYPE_ALIASES = { 'mgp-startfinish': 'mgp-gate' };

export const PALETTE = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#00897b', '#1e88e5', '#3949ab', '#8e24aa', '#ec407a', '#212121', '#f5f5f5', '#546e7a'];

export const MATERIAL_COLORS = { pole: '#b0b6bf', foot: '#4a4f57', light: '#ffffff' };
