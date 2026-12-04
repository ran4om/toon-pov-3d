import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { newInkId } from './post.js';
export { mergeGeometries };

// deterministic RNG
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function hash3(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
export function vnoise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t;
  const h = (a, b, c) => hash3(ix + a, iy + b, iz + c);
  return L(L(L(h(0, 0, 0), h(1, 0, 0), u), L(h(0, 1, 0), h(1, 1, 0), u), v), L(L(h(0, 0, 1), h(1, 0, 1), u), L(h(0, 1, 1), h(1, 1, 1), u), v), w);
}

// Prepare a geometry part for merging: non-indexed-safe, vertex colour + per-part inkId attribute.
export function part(geo, color, inkId, matrix) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (matrix) g.applyMatrix4(matrix);
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  const n = g.attributes.position.count, c = new THREE.Color(color), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('inkId', new THREE.Float32BufferAttribute(new Float32Array(n).fill(inkId), 1));
  return g;
}
export function merged(parts) {
  const g = mergeGeometries(parts, false);
  g.userData.inkFixed = true;
  return g;
}

export function mat4(pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) {
  const m = new THREE.Matrix4();
  m.compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...(Array.isArray(scl) ? scl : [scl, scl, scl])));
  return m;
}

// lumpy blob: icosphere displaced by value noise (tree canopies, curly hair, clouds)
export function blob(radius, detail, amp, freq, seed = 0) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    const d = vnoise3(n.x * freq + seed, n.y * freq + seed * 1.3, n.z * freq - seed) - 0.5;
    v.copy(n.multiplyScalar(radius * (1 + amp * d)));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const m = mergeVertices(g);
  m.computeVertexNormals();
  return m;
}

// capsule along +Y from 0..len (pivot at top end when flip)
export function limb(r0, r1, len, seg = 10) {
  const pts = [];
  const n = 8;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(a) * r1, Math.sin(a) * r1)); }
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(a) * r0, len + Math.sin(a) * r0)); }
  const g = new THREE.LatheGeometry(pts, seg);
  return g;
}

export function roundedBox(w, h, d, r = 0.02, s = 3) {
  // simple rounded box via box + vertex push (keeps flat faces, rounded edges)
  const g = new THREE.BoxGeometry(w, h, d, s * 2 + 2, s * 2 + 2, s * 2 + 2);
  const p = g.attributes.position, v = new THREE.Vector3();
  const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const c = new THREE.Vector3(THREE.MathUtils.clamp(v.x, -hx, hx), THREE.MathUtils.clamp(v.y, -hy, hy), THREE.MathUtils.clamp(v.z, -hz, hz));
    const d2 = v.clone().sub(c);
    if (d2.lengthSq() > 1e-12) { d2.setLength(r); v.copy(c.add(d2)); }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (opts.repeat) t.repeat.set(...opts.repeat);
  t.anisotropy = 8;
  t.userData.canvas = c; t.userData.ctx = ctx;
  return t;
}

export const ease = {
  io: (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  o: (t) => 1 - Math.pow(1 - t, 3),
  i: (t) => t * t * t,
  sine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
};
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const lerp = (a, b, t) => a + (b - a) * t;

// Per-triangle centroid painting (stripes, checkerboards, painted roofs) + batched Kit builder
export function paint(geo, fn, inkId, matrix) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    c.set(fn(cx, cy, cz));
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  if (matrix) g.applyMatrix4(matrix);
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('inkId', new THREE.Float32BufferAttribute(new Float32Array(n).fill(inkId), 1));
  return g;
}
export const angStripe = (a, b, n) => (x, y, z) => (Math.floor(((Math.atan2(z, x) / (Math.PI * 2)) + 1) * n) % 2 ? b : a);
export const xStripe = (a, b, w) => (x) => (Math.floor(x / w + 1000) % 2 ? b : a);

export class Kit {
  constructor() { this.parts = []; }
  add(geo, color, m, id) { this.parts.push(part(geo, color, id ?? newInkId(), m)); return this; }
  paint(geo, fn, m, id) { this.parts.push(paint(geo, fn, id ?? newInkId(), m)); return this; }
  build(mat) { const mesh = new THREE.Mesh(merged(this.parts), mat); mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }
}

export function beam(a, b, r, segs = 6) {
  const d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, segs, 1);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}
