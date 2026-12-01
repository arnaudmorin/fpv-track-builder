// 3D view built with three.js (vendored, works offline).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { TYPE_BY_ID } from './catalog.js';
import { materialColor, rad, elementElevation, typeTop, typeShapes, localToWorld2D, displayLabel } from './geom.js';

const geoCache = new Map();
function partGeometry(typeId, i, pr) {
  const key = typeId + '#' + i;
  let g = geoCache.get(key);
  if (g) return g;
  switch (pr.k) {
    case 'box': g = new THREE.BoxGeometry(...pr.s); break;
    case 'cyl': g = new THREE.CylinderGeometry(pr.rad, pr.rad, pr.h, 16); break;
    case 'cone': g = new THREE.ConeGeometry(pr.rad, pr.h, 24); break;
    case 'ring': g = new THREE.TorusGeometry(pr.R, pr.tube, 10, 48, pr.arc ?? Math.PI * 2); break;
    case 'poly': {
      // flat polygon in XZ: shape drawn as (x, -z), extruded along +z, then laid flat
      const shape = new THREE.Shape(pr.pts.map(([x, z]) => new THREE.Vector2(x, -z)));
      g = new THREE.ExtrudeGeometry(shape, { depth: pr.t, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      g.translate(0, -pr.t / 2, 0);
      break;
    }
    default: g = new THREE.BoxGeometry(0.01, 0.01, 0.01);
  }
  geoCache.set(key, g);
  return g;
}

const matCache = new Map();
function material(color, selected) {
  const key = color + (selected ? '*' : '');
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, roughness: 0.65, metalness: 0.05,
      emissive: selected ? new THREE.Color('#2563eb') : new THREE.Color(0),
      emissiveIntensity: selected ? 0.55 : 0,
    });
    matCache.set(key, m);
  }
  return m;
}

export class View3D {
  constructor(container, app) {
    this.container = container;
    this.app = app;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#a9cbe6');
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.02, 3000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.addEventListener('change', () => this.requestRender());

    this.scene.add(new THREE.HemisphereLight('#eef6ff', '#6b7d5a', 1.7));
    this.sun = new THREE.DirectionalLight('#ffffff', 1.8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(this.sun, this.sun.target);

    this.fieldGroup = new THREE.Group();
    this.elGroup = new THREE.Group();
    this.labelGroup = new THREE.Group();
    this.scene.add(this.fieldGroup, this.elGroup, this.labelGroup);
    this.objects = new Map(); // id -> {group, key}
    this.labels = new Map(); // id -> {sprite, key}
    this.fieldKey = '';

    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || e.button !== 0) return;
      this.pick(e);
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.loop();
  }

  get visible() { return this.container.offsetParent !== null && this.container.clientWidth > 0; }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender() { this.dirty = true; }

  loop() {
    requestAnimationFrame(() => this.loop());
    if (!this.visible) return;
    const moving = this.controls.update();
    if (this.dirty || moving) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    }
  }

  buildField() {
    const { field, grid } = this.app.track;
    const key = `${field.w}x${field.h}x${grid}`;
    if (key === this.fieldKey) return;
    const first = !this.fieldKey;
    this.fieldKey = key;
    for (const c of [...this.fieldGroup.children]) {
      this.fieldGroup.remove(c);
      c.geometry?.dispose();
      c.material?.dispose();
    }
    const size = Math.max(field.w, field.h);
    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(size * 6, size * 6),
      new THREE.MeshStandardMaterial({ color: '#5f7a4a', roughness: 1 }),
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(field.w / 2, -0.002, field.h / 2);
    outer.receiveShadow = true;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(field.w, field.h),
      new THREE.MeshStandardMaterial({ color: '#8fae73', roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(field.w / 2, 0, field.h / 2);
    ground.receiveShadow = true;

    // grid lines (thinned out if there would be too many)
    let step = grid;
    while ((field.w + field.h) / step > 300) step *= 2;
    const pts = [];
    for (let x = 0; x <= field.w + 1e-6; x += step) pts.push(x, 0.003, 0, x, 0.003, field.h);
    for (let z = 0; z <= field.h + 1e-6; z += step) pts.push(0, 0.003, z, field.w, 0.003, z);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.25 }));
    this.fieldGroup.add(outer, ground, lines);

    // light + shadow frustum sized to the field
    this.sun.position.set(field.w * 0.2, size * 1.2, -field.h * 0.4);
    this.sun.target.position.set(field.w / 2, 0, field.h / 2);
    const sc = this.sun.shadow.camera;
    sc.left = -size; sc.right = size; sc.top = size; sc.bottom = -size;
    sc.near = 0.1; sc.far = size * 4;
    sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = size / 1500;
    this.scene.fog = new THREE.Fog(this.scene.background, size * 2, size * 5);
    this.camera.near = Math.max(0.01, size / 2000);
    this.camera.far = size * 20;
    this.camera.updateProjectionMatrix();
    if (first) this.resetCamera();
  }

  resetCamera() {
    const { field } = this.app.track;
    const size = Math.max(field.w, field.h);
    this.controls.target.set(field.w / 2, 0, field.h / 2);
    this.camera.position.set(field.w / 2 - size * 0.15, size * 0.55, field.h / 2 + size * 0.85);
    this.controls.update();
    this.requestRender();
  }

  sync() {
    this.buildField();
    const { elements } = this.app.track;
    const sel = this.app.selection;
    const seen = new Set();
    for (const el of elements) {
      seen.add(el.id);
      const selected = sel.has(el.id);
      const key = `${el.type}|${el.color}|${selected}`;
      let o = this.objects.get(el.id);
      if (!o || o.key !== key) {
        if (o) this.elGroup.remove(o.group);
        o = { group: this.buildElement(el, selected), key };
        this.objects.set(el.id, o);
        this.elGroup.add(o.group);
      }
      const elev = elementElevation(el);
      o.group.position.set(el.x, elev, el.y);
      o.group.rotation.y = -rad(el.rot);
      o.group.scale.x = el.flip ? -1 : 1;
      this.syncLabel(el, elev);
    }
    for (const [id, o] of this.objects) {
      if (!seen.has(id)) { this.elGroup.remove(o.group); this.objects.delete(id); }
    }
    for (const [id, l] of this.labels) {
      if (!seen.has(id)) { this.labelGroup.remove(l.sprite); l.sprite.material.map.dispose(); l.sprite.material.dispose(); this.labels.delete(id); }
    }
    this.requestRender();
  }

  // Floating text (order number or label) above an element, always readable.
  syncLabel(el, elev) {
    let l = this.labels.get(el.id);
    const text = displayLabel(el); // same text as the top view, e.g. "3 · F2" or "6 · G"
    const key = text + '|' + el.color;
    if (!text) {
      if (l) { this.labelGroup.remove(l.sprite); l.sprite.material.map.dispose(); l.sprite.material.dispose(); this.labels.delete(el.id); }
      return;
    }
    if (!l || l.key !== key) {
      if (l) { this.labelGroup.remove(l.sprite); l.sprite.material.map.dispose(); l.sprite.material.dispose(); }
      const isArrow = !!TYPE_BY_ID[el.type]?.annotation;
      // pill sized to the text, drawn at 2× for sharpness
      const H = 64, font = '500 40px "JetBrains Mono", monospace';
      const c = document.createElement('canvas');
      let ctx = c.getContext('2d');
      ctx.font = font;
      const W = Math.max(H, Math.ceil(ctx.measureText(text).width) + 32);
      c.width = W; c.height = H;
      ctx = c.getContext('2d');
      ctx.fillStyle = isArrow ? el.color : 'rgba(20,20,21,0.9)';
      ctx.beginPath(); ctx.roundRect(3, 3, W - 6, H - 6, (H - 6) / 2); ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = font;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, W / 2, H / 2 + 2);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      // constant on-screen size (like the top view), so every badge reads the same
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
      sprite.renderOrder = 10;
      const h = 0.024; // fraction of the view height
      sprite.scale.set(h * (W / H), h, 1);
      // lift above the element, in meters, scaled to the set (tiny parts are ~0.3×)
      const k = TYPE_BY_ID[el.type]?.set === 'racegow' ? 0.3 : 1;
      sprite.userData.lift = (isArrow ? 0 : typeTop(el.type)) + 0.35 * k;
      // arrows: badge at the tail, so it does not hide the arrow (they point toward local -z)
      let tail = 0;
      if (isArrow) for (const sh of typeShapes(el.type)) for (const p of sh.pts) tail = Math.max(tail, p[2]);
      sprite.userData.tail = tail;
      l = { sprite, key };
      this.labels.set(el.id, l);
      this.labelGroup.add(sprite);
    }
    const [px, pz] = localToWorld2D(el, 0, l.sprite.userData.tail);
    l.sprite.position.set(px, elev + l.sprite.userData.lift, pz);
  }

  buildElement(el, selected) {
    const t = TYPE_BY_ID[el.type];
    const g = new THREE.Group();
    g.userData.elId = el.id;
    (t?.parts ?? []).forEach((pr, i) => {
      const mesh = new THREE.Mesh(partGeometry(el.type, i, pr), material(materialColor(pr.m, el.color), selected));
      mesh.position.set(...pr.p);
      if (pr.r) mesh.rotation.set(...pr.r);
      mesh.castShadow = !t.annotation;
      mesh.receiveShadow = !t.annotation;
      g.add(mesh);
    });
    return g;
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObjects(this.elGroup.children, true)[0];
    let obj = hit?.object;
    while (obj && obj.userData.elId == null) obj = obj.parent;
    const id = obj?.userData.elId;
    if (id == null) this.app.select([]);
    else if (e.shiftKey || e.ctrlKey || e.metaKey) this.app.toggleSelect(id);
    else this.app.select([id]);
  }

  snapshot() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}
