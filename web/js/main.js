import { SETS, TYPES, TYPE_BY_ID, TYPE_ALIASES, PALETTE } from './catalog.js';
import { drawThumbnail, normAngle } from './geom.js';
import { TopView, renderScene } from './topview.js';
import { View3D } from './view3d.js';
import { icon, hydrateIcons } from './icons.js';

hydrateIcons();

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'fpv-track-builder:current';
const UI_KEY = 'fpv-track-builder:ui';

function emptyTrack(setId = 'multigp') {
  const set = SETS.find((s) => s.id === setId) ?? SETS[0];
  return { version: 1, name: '', field: { ...set.field }, grid: set.grid, elements: [] };
}

function loadJSON(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function saveJSON(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ }
}

function sanitizeTrack(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.elements)) throw new Error('not a track file');
  const out = emptyTrack();
  out.name = String(t.name ?? '');
  out.field = { w: +t.field?.w || out.field.w, h: +t.field?.h || out.field.h };
  out.grid = +t.grid || out.grid;
  let id = 1;
  out.elements = t.elements
    .map((e) => (TYPE_ALIASES[e.type] ? { ...e, type: TYPE_ALIASES[e.type] } : e))
    .filter((e) => TYPE_BY_ID[e.type])
    .map((e) => ({
      id: id++, type: e.type, x: +e.x || 0, y: +e.y || 0, rot: normAngle(+e.rot || 0),
      color: /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : TYPE_BY_ID[e.type].color,
      label: String(e.label ?? ''),
      ...(TYPE_BY_ID[e.type].levels ? { level: [0, 1, 2, 3].includes(e.level) ? e.level : 1 } : {}),
      ...(TYPE_BY_ID[e.type].flippable ? { flip: !!e.flip } : {}),
    }));
  return out;
}

const ui = { set: 'multigp', view: 'split', snapGrid: true, magnet: true, rotStep: 15, ...loadJSON(UI_KEY) };

const app = {
  track: (() => { try { return sanitizeTrack(loadJSON(STORAGE_KEY)); } catch { return emptyTrack(); } })(),
  selection: new Set(),
  dragType: null, // palette type currently being dragged onto the map
  settings: ui,
  history: [],
  future: [],

  nextId() { return this.track.elements.reduce((m, e) => Math.max(m, e.id), 0) + 1; },
  selectedElements() { return this.track.elements.filter((e) => this.selection.has(e.id)); },

  checkpoint() {
    this.history.push(JSON.stringify(this.track));
    if (this.history.length > 200) this.history.shift();
    this.future = [];
  },
  undo() {
    if (!this.history.length) return;
    this.future.push(JSON.stringify(this.track));
    this.track = JSON.parse(this.history.pop());
    this.afterRestore();
  },
  redo() {
    if (!this.future.length) return;
    this.history.push(JSON.stringify(this.track));
    this.track = JSON.parse(this.future.pop());
    this.afterRestore();
  },
  afterRestore() {
    const ids = new Set(this.track.elements.map((e) => e.id));
    this.selection = new Set([...this.selection].filter((id) => ids.has(id)));
    syncFieldInputs();
    this.changed({ final: true });
  },

  changed() {
    topView.draw();
    view3d.sync();
    renderInspector();
    renderBOM();
    $('btnUndo').disabled = !this.history.length;
    $('btnRedo').disabled = !this.future.length;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => saveJSON(STORAGE_KEY, this.track), 300);
  },

  select(ids) {
    this.selection = new Set(ids);
    this.changed();
  },
  toggleSelect(id) {
    if (this.selection.has(id)) this.selection.delete(id); else this.selection.add(id);
    this.changed();
  },

  addElement(typeId, x, y, rot = 0, snap = true) {
    const t = TYPE_BY_ID[typeId];
    this.checkpoint();
    if (snap && this.settings.snapGrid) {
      const g = this.track.grid;
      x = Math.round(x / g) * g;
      y = Math.round(y / g) * g;
    }
    const el = { id: this.nextId(), type: typeId, x: round3(x), y: round3(y), rot: normAngle(rot), color: t.color, label: '' };
    if (t.annotation) {
      // race-order arrow: numbered right after the selected arrow (or last), on the same floor
      const prev = this.selectedElements().filter(isArrow).sort(byOrder).at(-1)
        ?? this.track.elements.filter(isArrow).at(-1);
      el.label = String(this.makeRoomForArrows(1));
      el.level = prev?.level ?? 1;
      if (t.flippable) el.flip = false;
    }
    this.track.elements.push(el);
    this.selection = new Set([el.id]);
    this.changed();
    topView.canvas.focus();
  },

  deleteSelected() {
    if (!this.selection.size) return;
    this.checkpoint();
    const removed = this.selectedElements().filter(isArrow).map(orderOf);
    this.track.elements = this.track.elements.filter((e) => !this.selection.has(e.id));
    // close the gaps in the race order, except for numbers another arrow still uses
    const arrows = this.track.elements.filter(isArrow);
    const used = new Set(arrows.map(orderOf));
    const freed = [...new Set(removed)].filter((n) => n > 0 && !used.has(n));
    let renumbered = false;
    for (const e of arrows) {
      const n = orderOf(e);
      const shift = freed.filter((f) => f < n).length;
      if (shift) { e.label = String(n - shift); renumbered = true; }
    }
    if (renumbered) flash('Following arrows renumbered');
    this.selection = new Set();
    this.changed();
  },

  nextOrder() {
    return this.track.elements.filter(isArrow).reduce((m, e) => Math.max(m, orderOf(e)), 0) + 1;
  },

  // Returns the first number for `count` new arrows: right after the selected
  // arrow, pushing the following ones back if needed, or at the end of the track
  // when no arrow is selected.
  makeRoomForArrows(count) {
    const selected = this.selectedElements().filter(isArrow);
    if (!selected.length) return this.nextOrder();
    const first = Math.max(...selected.map(orderOf)) + 1;
    const following = this.track.elements.filter((e) => isArrow(e) && orderOf(e) >= first);
    const shift = first + count - Math.min(...following.map(orderOf));
    if (shift > 0) {
      for (const e of following) e.label = String(orderOf(e) + shift);
      flash(`Arrows after ${first - 1} renumbered`);
    }
    return first;
  },

  setLevel(level) {
    const arrows = this.selectedElements().filter(isArrow);
    if (!arrows.length) return;
    this.checkpoint();
    for (const e of arrows) e.level = level;
    this.changed();
  },

  cycleLevel() {
    const arrows = this.selectedElements().filter(isArrow);
    if (arrows.length) this.setLevel(((arrows[0].level ?? 1) + 1) % 4);
  },

  flipSelected() {
    const els = this.selectedElements().filter((e) => TYPE_BY_ID[e.type].flippable);
    if (!els.length) return;
    this.checkpoint();
    for (const e of els) e.flip = !e.flip;
    this.changed();
  },

  duplicateSelected() {
    const els = this.selectedElements();
    if (!els.length) return;
    this.checkpoint();
    const off = Math.max(this.track.grid * 2, Math.min(this.track.field.w, this.track.field.h) / 20);
    let id = this.nextId();
    // copies keep the race order of the originals, whatever order they were placed in
    const arrows = els.filter(isArrow).sort(byOrder);
    const order = arrows.length ? this.makeRoomForArrows(arrows.length) : 0;
    const copies = els.map((e) => ({
      ...e, id: id++, x: round3(e.x + off), y: round3(e.y + off),
      ...(isArrow(e) ? { label: String(order + arrows.indexOf(e)) } : {}),
    }));
    this.track.elements.push(...copies);
    this.selection = new Set(copies.map((c) => c.id));
    this.changed();
  },

  rotateSelected(delta) {
    const els = this.selectedElements();
    if (!els.length) return;
    this.checkpoint();
    for (const e of els) e.rot = normAngle(e.rot + delta);
    this.changed();
  },

  nudgeSelected(dx, dy) {
    const els = this.selectedElements();
    if (!els.length) return;
    this.checkpoint();
    for (const e of els) { e.x = round3(e.x + dx); e.y = round3(e.y + dy); }
    this.changed();
  },

  setCursor(p) {
    $('stCursor').textContent = `x ${p[0].toFixed(2).padStart(6)} m  y ${p[1].toFixed(2).padStart(6)} m`;
  },
};

function round3(v) { return Math.round(v * 1000) / 1000; }
function isArrow(e) { return !!TYPE_BY_ID[e.type]?.annotation; }
function orderOf(e) { return parseInt(e.label, 10) || 0; }
function byOrder(a, b) { return orderOf(a) - orderOf(b); }

let msgTimer;
function flash(text, isError = false) {
  const el = $('stMsg');
  el.textContent = text;
  el.className = isError ? 'err' : 'ok';
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => (el.textContent = ''), 4000);
}

function saveUI() { saveJSON(UI_KEY, ui); }

// ------------------------------------------------------------------ views ---
const topView = new TopView($('topCanvas'), app);
const view3d = new View3D($('pane3d'), app);

function setView(v) {
  ui.view = v;
  saveUI();
  $('views').className = 'views view-' + v;
  for (const b of $('viewSeg').querySelectorAll('button')) b.classList.toggle('on', b.dataset.view === v);
  view3d.requestRender();
}
for (const b of $('viewSeg').querySelectorAll('button')) b.onclick = () => setView(b.dataset.view);
$('btnFitTop').onclick = () => topView.fit();
$('btnReset3d').onclick = () => view3d.resetCamera();

// ---------------------------------------------------------------- palette ---
function renderTabs() {
  const tabs = $('setTabs');
  tabs.innerHTML = '';
  for (const s of SETS) {
    const b = document.createElement('button');
    b.textContent = s.name;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(s.id === ui.set));
    b.onclick = () => { ui.set = s.id; saveUI(); renderTabs(); renderPalette(); };
    tabs.appendChild(b);
  }
}

const EMPTY_DRAG_IMAGE = new Image();
EMPTY_DRAG_IMAGE.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function thumb(typeId, color, w, h) {
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = w * dpr; c.height = h * dpr;
  drawThumbnail(c, typeId, color);
  return c;
}

function renderPalette() {
  const box = $('paletteItems');
  box.innerHTML = '';
  let inArrows = false;
  for (const t of TYPES.filter((t) => t.set === ui.set)) {
    if (t.annotation && !inArrows) {
      inArrows = true;
      const h = document.createElement('div');
      h.className = 'items-head';
      h.innerHTML = 'Race order<small>Select an arrow to insert the next one after it</small>';
      box.appendChild(h);
    }
    const d = document.createElement('div');
    d.className = 'item';
    d.draggable = true;
    d.title = t.desc;
    d.appendChild(thumb(t.id, t.color, 64, 48));
    d.appendChild(document.createTextNode(t.name));
    d.ondragstart = (e) => {
      app.dragType = t.id;
      e.dataTransfer.setData('text/x-fpv-type', t.id);
      e.dataTransfer.effectAllowed = 'copy';
      // hide the browser's drag image: the map shows the real element instead
      e.dataTransfer.setDragImage(EMPTY_DRAG_IMAGE, 0, 0);
    };
    d.ondragend = () => {
      app.dragType = null;
      topView.clearGhost();
    };
    d.onclick = () => {
      const [x, y] = ui.view === '3d' ? [app.track.field.w / 2, app.track.field.h / 2] : topView.visibleCenter;
      app.addElement(t.id, x, y);
    };
    box.appendChild(d);
  }
}

// -------------------------------------------------------------- inspector ---
let inspectorKey = '';
function renderInspector() {
  const box = $('inspector');
  const els = app.selectedElements();
  const key = els.map((e) => e.id).join(',');
  if (key !== inspectorKey) {
    inspectorKey = key;
    box.innerHTML = '';
    if (!els.length) {
      box.innerHTML = '<div class="panel-head"><h3>Nothing selected</h3></div><p class="empty">Click an element on the map, or add one from the palette</p>';
      return;
    }
    const head = document.createElement('div');
    head.className = 'panel-head';
    head.innerHTML = '<h3></h3>';
    box.appendChild(head);
    if (els.length === 1) {
      const form = document.createElement('div');
      form.className = 'form';
      form.innerHTML = `
        <label>X (m) <input type="number" data-f="x" step="${app.track.grid}"></label>
        <label>Y (m) <input type="number" data-f="y" step="${app.track.grid}"></label>
        <label>Rotation (°) <input type="number" data-f="rot" step="${ui.rotStep}"></label>
        ${isArrow(els[0])
          ? '<label>Order <input type="number" data-f="label" min="1" step="1"></label>'
          : '<label>Label <input type="text" data-f="label" maxlength="12" placeholder="e.g. G1"></label>'}`;
      box.appendChild(form);
      for (const inp of form.querySelectorAll('input')) {
        inp.onchange = () => {
          const el = app.selectedElements()[0];
          if (!el) return;
          app.checkpoint();
          const f = inp.dataset.f;
          if (f === 'label') el.label = isArrow(el) ? String(Math.max(1, parseInt(inp.value, 10) || 1)) : inp.value.trim();
          else if (f === 'rot') el.rot = normAngle(+inp.value || 0);
          else el[f] = round3(+inp.value || 0);
          app.changed();
        };
      }
    }
    // floor level (and mirroring) for race-order arrows
    const arrowTypes = els.filter(isArrow).map((e) => TYPE_BY_ID[e.type]);
    if (arrowTypes.length) {
      const levels = arrowTypes[0].levels;
      const lv = document.createElement('div');
      lv.className = 'field-row';
      lv.innerHTML = `<span class="field-label">Floor <kbd>L</kbd></span>
        <div class="seg levels">${['Ground', '1', '2', '3'].map((n, i) =>
          `<button data-level="${i}" title="${levels[i].toFixed(2)} m high">${n}</button>`).join('')}</div>`;
      lv.onclick = (e) => {
        const b = e.target.closest('button[data-level]');
        if (b) app.setLevel(+b.dataset.level);
      };
      box.appendChild(lv);
      if (arrowTypes.some((t) => t.flippable)) {
        const fl = document.createElement('div');
        fl.className = 'field-row';
        fl.innerHTML = `<span class="field-label">Turn</span>
          <div class="seg levels"><button data-flip="0">Right</button><button data-flip="1">Left</button></div>`;
        fl.onclick = (e) => {
          const b = e.target.closest('button[data-flip]');
          const el = app.selectedElements().find((x) => TYPE_BY_ID[x.type].flippable);
          if (b && el && !!el.flip !== (b.dataset.flip === '1')) app.flipSelected();
        };
        box.appendChild(fl);
      }
    }

    const sw = document.createElement('div');
    sw.className = 'swatches';
    for (const c of PALETTE) {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.background = c;
      b.dataset.c = c;
      b.title = c;
      b.onclick = () => setColor(c);
      sw.appendChild(b);
    }
    const custom = document.createElement('input');
    custom.type = 'color';
    custom.title = 'Custom color';
    custom.onchange = () => setColor(custom.value);
    sw.appendChild(custom);
    box.appendChild(sw);

    const row = document.createElement('div');
    row.className = 'actions-row';
    row.innerHTML = `
      <button data-a="rl" title="Rotate ${ui.rotStep}° counter-clockwise (Shift+R)" aria-label="Rotate left">${icon('rotate-ccw')}</button>
      <button data-a="rr" title="Rotate ${ui.rotStep}° clockwise (R)" aria-label="Rotate right">${icon('rotate-cw')}</button>
      <button data-a="dup" title="Duplicate (Ctrl+D)" aria-label="Duplicate">${icon('copy')}</button>
      <button data-a="del" class="danger" title="Delete (Del)" aria-label="Delete">${icon('trash-2')}</button>`;
    row.onclick = (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'rl') app.rotateSelected(-ui.rotStep);
      if (a === 'rr') app.rotateSelected(ui.rotStep);
      if (a === 'dup') app.duplicateSelected();
      if (a === 'del') app.deleteSelected();
    };
    box.appendChild(row);
  }
  if (!els.length) return;
  // update values in place (don't clobber a field being edited)
  const h = box.querySelector('h3');
  if (els.length === 1) {
    const t = TYPE_BY_ID[els[0].type];
    h.innerHTML = `${t.name} <span class="muted">${SETS.find((s) => s.id === t.set).name}</span>`;
    for (const inp of box.querySelectorAll('input[data-f]')) {
      if (document.activeElement === inp) continue;
      const v = els[0][inp.dataset.f];
      inp.value = typeof v === 'number' ? +v.toFixed(3) : v;
    }
  } else {
    h.textContent = `${els.length} elements selected`;
  }
  const firstArrow = els.find(isArrow);
  for (const b of box.querySelectorAll('button[data-level]')) {
    b.classList.toggle('on', !!firstArrow && els.filter(isArrow).every((e) => (e.level ?? 1) === +b.dataset.level));
  }
  const firstFlip = els.find((e) => TYPE_BY_ID[e.type].flippable);
  for (const b of box.querySelectorAll('button[data-flip]')) {
    b.classList.toggle('on', !!firstFlip && !!firstFlip.flip === (b.dataset.flip === '1'));
  }
  const colors = new Set(els.map((e) => e.color));
  for (const b of box.querySelectorAll('.swatch')) b.classList.toggle('on', colors.size === 1 && colors.has(b.dataset.c));
  const custom = box.querySelector('input[type=color]');
  if (custom && colors.size === 1) custom.value = els[0].color;
}

function setColor(c) {
  const els = app.selectedElements();
  if (!els.length) return;
  app.checkpoint();
  for (const e of els) e.color = c;
  app.changed();
}

// -------------------------------------------------------------- BOM list ---
function bomData() {
  const rows = [];
  for (const t of TYPES.filter((t) => !t.annotation)) {
    const els = app.track.elements.filter((e) => e.type === t.id);
    if (!els.length) continue;
    const colors = new Map();
    for (const e of els) colors.set(e.color, (colors.get(e.color) || 0) + 1);
    rows.push({ type: t, count: els.length, colors: [...colors].sort((a, b) => b[1] - a[1]) });
  }
  return rows;
}

let bomKey = '';
function renderBOM() {
  const rows = bomData();
  const key = JSON.stringify(rows.map((r) => [r.type.id, r.count, r.colors]));
  if (key === bomKey) return;
  bomKey = key;
  const box = $('bom');
  box.innerHTML = '';
  const total = rows.reduce((s, r) => s + r.count, 0);
  $('bomTotal').textContent = total ? `${total} total` : '';
  if (!rows.length) {
    box.innerHTML = '<p class="empty">No elements yet.</p>';
    return;
  }
  let lastSet = '';
  for (const r of rows) {
    if (r.type.set !== lastSet) {
      lastSet = r.type.set;
      const h = document.createElement('div');
      h.className = 'bom-set';
      h.textContent = SETS.find((s) => s.id === lastSet).name;
      box.appendChild(h);
    }
    const d = document.createElement('div');
    d.className = 'bom-row';
    d.title = 'Click to select all of these';
    d.appendChild(thumb(r.type.id, r.colors[0][0], 40, 32));
    const mid = document.createElement('div');
    mid.innerHTML = `<div>${r.type.name}</div><div class="chips">${r.colors.map(([c, n]) => `<span class="chip"><i style="background:${c}"></i>${n}</span>`).join('')}</div>`;
    d.appendChild(mid);
    const cnt = document.createElement('div');
    cnt.className = 'count';
    cnt.textContent = String(r.count);
    d.appendChild(cnt);
    d.onclick = () => app.select(app.track.elements.filter((e) => e.type === r.type.id).map((e) => e.id));
    box.appendChild(d);
  }
}

// ---------------------------------------------------------- field inputs ---
function syncFieldInputs() {
  $('fieldW').value = app.track.field.w;
  $('fieldH').value = app.track.field.h;
  $('trackName').value = app.track.name;
  const gs = $('gridSize');
  if (![...gs.options].some((o) => +o.value === app.track.grid)) {
    gs.add(new Option(String(app.track.grid), String(app.track.grid)));
  }
  gs.value = String(app.track.grid);
}

$('fieldW').onchange = $('fieldH').onchange = () => {
  const w = Math.max(1, Math.min(500, +$('fieldW').value || app.track.field.w));
  const h = Math.max(1, Math.min(500, +$('fieldH').value || app.track.field.h));
  app.checkpoint();
  app.track.field = { w, h };
  syncFieldInputs();
  app.changed();
  topView.fit();
};
$('gridSize').onchange = () => {
  app.checkpoint();
  app.track.grid = +$('gridSize').value;
  inspectorKey = '';
  app.changed();
};
$('rotStep').value = String(ui.rotStep);
$('rotStep').onchange = () => { ui.rotStep = +$('rotStep').value; saveUI(); inspectorKey = ''; renderInspector(); };
$('trackName').onchange = () => { app.track.name = $('trackName').value.trim(); app.changed(); };

for (const [id, key] of [['optGrid', 'snapGrid'], ['optMagnet', 'magnet']]) {
  const b = $(id);
  b.setAttribute('aria-pressed', String(ui[key]));
  b.onclick = () => {
    ui[key] = !ui[key];
    b.setAttribute('aria-pressed', String(ui[key]));
    saveUI();
  };
}

// export menu
const exportMenu = $('exportMenu');
function setMenu(open) {
  $('btnExport').setAttribute('aria-expanded', String(open));
  if (open) {
    exportMenu.hidden = false;
    requestAnimationFrame(() => exportMenu.classList.add('open'));
  } else {
    exportMenu.classList.remove('open');
    exportMenu.hidden = true;
  }
}
$('btnExport').onclick = (e) => { e.stopPropagation(); setMenu(exportMenu.hidden); };
document.addEventListener('click', (e) => { if (!exportMenu.hidden && !exportMenu.contains(e.target)) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !exportMenu.hidden) setMenu(false); });
exportMenu.onclick = (e) => {
  const kind = e.target.closest('button')?.dataset.export;
  if (!kind) return;
  setMenu(false);
  ({ top: exportTopPNG, '3d': export3DPNG, csv: exportCSV, json: exportJSON })[kind]();
};

$('btnUndo').onclick = () => app.undo();
$('btnRedo').onclick = () => app.redo();

// ------------------------------------------------------------- new / open ---
function replaceTrack(t) {
  app.checkpoint();
  app.track = t;
  app.selection = new Set();
  syncFieldInputs();
  app.changed();
  topView.fit();
  view3d.resetCamera();
}

$('btnNew').onclick = () => {
  const box = $('newChoices');
  box.innerHTML = '';
  for (const s of SETS) {
    const b = document.createElement('button');
    b.value = s.id;
    b.innerHTML = `<span>${s.name}</span><span class="num">${s.field.w} × ${s.field.h} m, grid ${s.grid} m</span>`;
    box.appendChild(b);
  }
  const dlg = $('dlgNew');
  dlg.onclose = () => {
    const set = SETS.find((s) => s.id === dlg.returnValue);
    if (!set) return;
    ui.set = set.id; saveUI(); renderTabs(); renderPalette();
    replaceTrack(emptyTrack(set.id));
    flash('New track created (Undo restores the previous one)');
  };
  dlg.showModal();
};

// Saved tracks live only in this browser (localStorage), keyed by name.
const LIBRARY_KEY = 'fpv-track-builder:library';
function readLibrary() {
  const lib = loadJSON(LIBRARY_KEY);
  return lib && typeof lib === 'object' ? lib : {};
}
function writeLibrary(lib) {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(lib));
    return true;
  } catch {
    return false;
  }
}

function saveTrack() {
  const name = $('trackName').value.trim();
  if (!name) {
    $('trackName').focus();
    flash('Give the track a name first', true);
    return;
  }
  app.track.name = name;
  const lib = readLibrary();
  lib[name] = { modified: new Date().toISOString(), track: JSON.parse(JSON.stringify(app.track)) };
  if (writeLibrary(lib)) flash(`Saved "${name}" in this browser`);
  else flash('Save failed: browser storage is full or disabled', true);
}
$('btnSave').onclick = saveTrack;

function renderTrackList() {
  const list = $('trackList');
  const dlg = $('dlgOpen');
  const lib = readLibrary();
  const names = Object.keys(lib).sort((a, b) => String(lib[b].modified).localeCompare(String(lib[a].modified)));
  list.innerHTML = '';
  if (!names.length) {
    list.innerHTML = '<li class="muted">No saved tracks in this browser yet. Use Save, or import a JSON file</li>';
    return;
  }
  for (const name of names) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="t"></span><span class="when"></span>`;
    li.querySelector('.t').textContent = name;
    li.querySelector('.when').textContent = new Date(lib[name].modified).toLocaleString();
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Open';
    open.onclick = () => {
      try {
        replaceTrack(sanitizeTrack({ ...lib[name].track, name }));
        dlg.close();
        flash(`Opened "${name}"`);
      } catch (err) { flash('Open failed: ' + err.message, true); }
    };
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger';
    del.textContent = 'Delete';
    del.onclick = () => {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Confirm'; return; }
      const cur = readLibrary();
      delete cur[name];
      writeLibrary(cur);
      renderTrackList();
    };
    li.append(open, del);
    list.appendChild(li);
  }
}

$('btnOpen').onclick = () => {
  renderTrackList();
  $('dlgOpen').showModal();
};

// ----------------------------------------------------------------- export ---
function fileBase() {
  app.track.name = $('trackName').value.trim();
  return (app.track.name || 'track').replace(/[^\w.-]+/g, '_');
}

function download(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function exportTopPNG() {
  app.track.name = $('trackName').value.trim();
  await Promise.all(['400 16px Inter', '500 16px Inter', '400 16px "JetBrains Mono"', '500 16px "JetBrains Mono"'].map((f) => document.fonts.load(f)));
  const { field } = app.track;
  const k = Math.min(2400 / field.w, 1700 / field.h);
  const margin = 70;
  const mapW = Math.round(field.w * k + margin * 2), mapH = Math.round(field.h * k + margin * 2);
  const rows = bomData();
  const legendW = 380, titleH = 64, rowH = 56;
  const legendH = 70 + rows.length * rowH + 40 + (app.track.elements.some(isArrow) ? 80 : 0);
  const W = mapW + legendW, H = titleH + Math.max(mapH, legendH);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // title
  ctx.fillStyle = '#171717';
  ctx.font = '500 28px Inter, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(app.track.name || 'Untitled track', 24, titleH / 2);
  ctx.font = '400 14px "JetBrains Mono", monospace';
  ctx.fillStyle = '#737373';
  ctx.textAlign = 'right';
  ctx.fillText(`Field ${field.w} × ${field.h} m · grid ${app.track.grid} m · ${new Date().toLocaleDateString()}`, W - 24, titleH / 2);
  ctx.textAlign = 'left';

  // map
  ctx.save();
  ctx.translate(0, titleH);
  renderScene(ctx, { x: field.w / 2, y: field.h / 2, s: k }, mapW, mapH, app.track, { handles: false, background: false, ink: '#737373', fontScale: 1.6 });
  // scale bar
  const target = field.w / 5;
  const nice = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
  ctx.fillStyle = '#171717';
  ctx.fillRect(margin, mapH - 22, nice * k, 5);
  ctx.font = '400 13px "JetBrains Mono", monospace';
  ctx.fillText(`${nice} m`, margin + nice * k + 8, mapH - 19);
  ctx.restore();

  // legend
  const lx = mapW + 10;
  let y = titleH + 30;
  ctx.fillStyle = '#171717';
  ctx.font = '500 18px Inter, sans-serif';
  ctx.fillText('Element list', lx, y);
  y += 32;
  for (const r of rows) {
    const tc = document.createElement('canvas');
    tc.width = 64; tc.height = 48;
    drawThumbnail(tc, r.type.id, r.colors[0][0]);
    ctx.drawImage(tc, lx, y - 22);
    ctx.fillStyle = '#171717';
    ctx.font = '400 15px Inter, sans-serif';
    ctx.fillText(r.type.name, lx + 74, y - 6);
    let cx = lx + 74;
    ctx.font = '400 12px "JetBrains Mono", monospace';
    for (const [col, n] of r.colors) {
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(cx + 5, y + 14, 5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#999'; ctx.lineWidth = 0.5; ctx.stroke();
      ctx.fillStyle = '#555';
      ctx.fillText(String(n), cx + 13, y + 15);
      cx += 34;
    }
    ctx.fillStyle = '#171717';
    ctx.font = '500 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(String(r.count), W - 24, y);
    ctx.textAlign = 'left';
    y += rowH;
  }
  ctx.strokeStyle = '#ccc';
  ctx.beginPath(); ctx.moveTo(lx, y - 20); ctx.lineTo(W - 24, y - 20); ctx.stroke();
  ctx.font = '500 16px Inter, sans-serif';
  ctx.fillStyle = '#171717';
  ctx.fillText('Total', lx, y + 4);
  ctx.textAlign = 'right';
  ctx.fillText(String(rows.reduce((s, r) => s + r.count, 0)), W - 24, y + 4);
  ctx.textAlign = 'left';
  const arrows = app.track.elements.filter(isArrow).length;
  if (arrows) {
    ctx.font = '400 13px Inter, sans-serif';
    ctx.fillStyle = '#737373';
    ctx.fillText(`${arrows} numbered arrows show the race order`, lx, y + 40);
    ctx.fillText('F2, F3: through that floor of a ladder · G: on the ground', lx, y + 60);
  }

  download(c.toDataURL('image/png'), fileBase() + '-top.png');
}

function export3DPNG() {
  if (ui.view === 'top') { setView('split'); }
  const sel = app.selection;
  app.selection = new Set();
  view3d.sync();
  const url = view3d.snapshot();
  app.selection = sel;
  view3d.sync();
  download(url, fileBase() + '-3d.png');
}

function exportCSV() {
  const lines = [['Set', 'Element', 'Color', 'Count']];
  for (const r of bomData()) {
    const set = SETS.find((s) => s.id === r.type.set).name;
    for (const [c, n] of r.colors) lines.push([set, r.type.name, c, n]);
  }
  lines.push(['', 'Total', '', bomData().reduce((s, r) => s + r.count, 0)]);
  const csv = lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  download(URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), fileBase() + '-elements.csv');
}

function exportJSON() {
  app.track.name = $('trackName').value.trim();
  const blob = new Blob([JSON.stringify(app.track, null, 2)], { type: 'application/json' });
  download(URL.createObjectURL(blob), fileBase() + '.json');
}
$('btnImportJson').onclick = () => $('fileImport').click();
$('fileImport').onchange = async () => {
  const f = $('fileImport').files[0];
  $('fileImport').value = '';
  if (!f) return;
  try {
    const t = sanitizeTrack(JSON.parse(await f.text()));
    if (!t.name) t.name = f.name.replace(/\.json$/i, '');
    replaceTrack(t);
    $('dlgOpen').close();
    flash(`Imported "${f.name}"`);
  } catch (err) {
    flash('Import failed: ' + err.message, true);
  }
};

// --------------------------------------------------------------- keyboard ---
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  const g = app.track.grid * (e.shiftKey ? 10 : 1);
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? app.redo() : app.undo(); }
  else if (mod && k === 'y') { e.preventDefault(); app.redo(); }
  else if (mod && k === 'd') { e.preventDefault(); app.duplicateSelected(); }
  else if (mod && k === 's') { e.preventDefault(); saveTrack(); }
  else if (mod && k === 'a') { e.preventDefault(); app.select(app.track.elements.map((el) => el.id)); }
  else if (mod) return;
  else if (k === 'delete' || k === 'backspace') { e.preventDefault(); app.deleteSelected(); }
  else if (k === 'r' || k === 'e') app.rotateSelected(e.shiftKey ? -ui.rotStep : ui.rotStep);
  else if (k === 'q') app.rotateSelected(-ui.rotStep);
  else if (k === 'l') app.cycleLevel();
  else if (k === 'escape') app.select([]);
  else if (k === 'f') topView.fit();
  else if (k === '1') setView('top');
  else if (k === '2') setView('split');
  else if (k === '3') setView('3d');
  else if (k === 'arrowleft') { e.preventDefault(); app.nudgeSelected(-g, 0); }
  else if (k === 'arrowright') { e.preventDefault(); app.nudgeSelected(g, 0); }
  else if (k === 'arrowup') { e.preventDefault(); app.nudgeSelected(0, -g); }
  else if (k === 'arrowdown') { e.preventDefault(); app.nudgeSelected(0, g); }
});

// ------------------------------------------------------------------- init ---
renderTabs();
renderPalette();
syncFieldInputs();
setView(ui.view);
app.changed();

// Handy for debugging from the browser console.
window.app = app;
window.view3d = view3d;
