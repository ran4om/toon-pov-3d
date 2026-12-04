// =====================================================================================================
// CAST (chars.js) — chunky toon people: soft lofted bodies, skinned sleeves/trousers that bend like cloth,
// deformable heads (cheeks squash, jaw drops), glossy bulgy eyes with lids + lash lines, brows, a real
// mouth-shape set, and knuckled hands with nails. Surfacing lives in charTex.js.
//
// RIG CONTRACT (unchanged):
//   ch.root, ch.hips, ch.spine, ch.chest, ch.neck, ch.head
//   ch.arms[0|1]  Arm  .solve(targetW, poleW, handQW|null)  .hand  .wrist  .up  .fo   (0 = right(-X), 1 = left(+X))
//   ch.legs[i].hip / .knee / .ankle      ch.setLegsSit(spread)  ch.setLegsStand(stride)
//   ch.lookEyes(worldP, amt)  ch.setBlink(0..1)  ch.setMouth(0..1)
//   makeHand(skin, side, scale)  setCurl(hand, curl, thumb, spread)
//   hand: fingers along -Y, palm +Z, thumb +X*side; hand.userData.fingers[i] = {base, mid, tip}, [3] = index
//   (tip joints follow mid automatically: tip.rotation.x = 0.75 * mid.rotation.x)
//   Arm.solve: forearm is parallel-transported from the upper arm (no sleeve twist). With handQW = null the
//   hand roll can differ a few degrees from v3; pass handQW wherever the roll matters.
//
// NEW API (all optional, all idempotent — call every frame in any order):
//   ch.setMouthShape(v, amt=1)   viseme: 'rest'|'A'|'E'|'I'|'O'|'U'|'M'|'F'|'L'|'S'|'smile'|'grimace' or a
//                                {w,up,dn,smile,round,teeth,tongue} object. Overrides setMouth until
//                                setMouthShape(null). amt blends from rest.
//   ch.setMouth(m)               lip-sync envelope 0..1 -> rest/E/A blend (kept for timeline lips).
//   ch.setExpression(name, amt=1) 'neutral'|'happy'|'worried'|'scared'|'surprised'|'suspicious'|'angry'|
//                                'calm'|'smug'|'sad'  (brows + lids + mouth corners + pupils + cheeks)
//   ch.setBrows({up, tilt, knit}) or ch.setBrows(l, r) with per-side objects. up: -1..1, tilt: +1 = worried
//                                (inner ends up), -1 = angry; knit 0..1 pulls them together. Adds to expression.
//   ch.setLids(open, lower)      open: -1 squint .. 0 normal .. +1 wide; lower 0..1 raises lower lids.
//   ch.setPupil(s)               0.6 (pinpoint / scared) .. 1 .. 1.4 (dilated)
//   ch.setCheeks(smile, puff)    direct cheek squash (-1..1, 0..1); also driven by visemes/expressions.
//   Character.maya() / .sam() / .operator() / .helper()   presets used by Director.buildCast().
// =====================================================================================================
import * as THREE from 'three';
import { toon } from './toon.js';
import { canvasTex, rng, vnoise3 } from './util.js';
import { newInkId } from './post.js';
import * as TX from './charTex.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- materials
const SKIN_SSS = { tint: [1.12, 0.80, 0.74], amt: 0.55, band: 0.22 };
const CLOTH_SSS = { tint: [1.0, 0.92, 0.95], amt: 0.25, band: 0.05 };
/** toon + subsurface warmth on the shadow side + a warm terminator band. */
export function cmat(color, o = {}) {
  const m = toon(color, { grime: 0, rim: o.rim ?? 1.2, gloss: o.gloss ?? 0, map: o.map || null, side: o.side });
  const s = o.sss; if (!s) return m;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.uSSS = { value: new THREE.Vector3(...s.tint) }; sh.uniforms.uSSSAmt = { value: s.amt }; sh.uniforms.uSSSBand = { value: s.band };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSSS; uniform float uSSSAmt, uSSSBand;')
      .replace('#include <opaque_fragment>', `{
          float ndlS = dot(normalize(normal), uSunView);
          float shS = 1.0 - smoothstep(-0.04, 0.14, ndlS);
          float bandS = smoothstep(-0.28, 0.03, ndlS) * (1.0 - smoothstep(0.03, 0.24, ndlS));
          outgoingLight *= mix(vec3(1.0), uSSS, shS * uSSSAmt);
          outgoingLight += diffuseColor.rgb * vec3(1.0, 0.55, 0.42) * uSSSBand * bandS;
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => prevKey.call(m) + '-sss';
  return m;
}
export const skinMat = (c, map) => cmat(map ? 0xffffff : c, { sss: SKIN_SSS, map });
export const clothMat = (c, map, o = {}) => cmat(map ? 0xffffff : c, { sss: CLOTH_SSS, map, ...o });

// ---------------------------------------------------------------- loft: superellipse rings along Y
// rings: [{y, rx, rzF, rzB, n=2, cx=0, cz=0}] ; u wraps (front +Z at u=.5), v = ring index / (R-1)
export function loft(rings, seg = 32, o = {}) {
  const R = rings.length, C = seg + 1, pos = [], uv = [], idx = [];
  for (let i = 0; i < R; i++) {
    const r = rings[i], v = o.vOf ? o.vOf(i, r) : i / (R - 1), e = 2 / (r.n ?? 2);
    for (let j = 0; j <= seg; j++) {
      const u = j / seg, th = (u - 0.5) * Math.PI * 2, s = Math.sin(th), c = Math.cos(th);
      let x = (r.cx ?? 0) + r.rx * Math.sign(s) * Math.pow(Math.abs(s), e);
      let z = (r.cz ?? 0) + (c >= 0 ? r.rzF : r.rzB) * Math.sign(c) * Math.pow(Math.abs(c), e);
      let y = r.y;
      if (o.disp) { const d = o.disp(u, v, x, y, z, i, j, th); x += d[0]; y += d[1]; z += d[2]; }
      pos.push(x, y, z); uv.push(u, v);
    }
  }
  const flip = o.flip ?? (rings[R - 1].y < rings[0].y);
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * C + j, b = a + 1, c = a + C, d = c + 1;
    if (o.keep && !o.keep(i, j)) continue;
    if (!flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.userData.loft = { R, C, seg };
  smoothNormals(g);
  return g;
}
// vertex normals + weld the u-seam and degenerate pole rings so the ink pass sees no false creases
function smoothNormals(g) {
  g.computeVertexNormals();
  const { R, C } = g.userData.loft, n = g.attributes.normal, p = g.attributes.position;
  const a = V(), b = V();
  for (let i = 0; i < R; i++) {
    const i0 = i * C, i1 = i * C + C - 1;
    a.fromBufferAttribute(n, i0).add(b.fromBufferAttribute(n, i1)).normalize();
    n.setXYZ(i0, a.x, a.y, a.z); n.setXYZ(i1, a.x, a.y, a.z);
    // pole ring: all points coincide -> average
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i0 + Math.floor(C / 2));
    if (a.distanceToSquared(b) < 1e-10) {
      const s = V(); for (let j = 0; j < C; j++) s.add(b.fromBufferAttribute(n, i0 + j));
      s.normalize(); for (let j = 0; j < C; j++) n.setXYZ(i0 + j, s.x, s.y, s.z);
    }
  }
  n.needsUpdate = true;
}
// lathe-style capsule segment pointing down -Y from 0 to -len (r0 at pivot, r1 at end, slight waist)
function segGeo(r0, r1, len, seg = 12, waist = 0.985) {
  const rings = [];
  const N = 5;
  for (let k = 0; k <= N; k++) { const a = (k / N) * Math.PI / 2; rings.push({ y: r0 * Math.cos(a), rx: r0 * Math.sin(a) + 1e-6, rzF: r0 * Math.sin(a) + 1e-6, rzB: r0 * Math.sin(a) + 1e-6 }); }
  const mid = (r0 + r1) / 2 * waist;
  rings.push({ y: -len * 0.5, rx: mid, rzF: mid, rzB: mid });
  for (let k = 0; k <= N; k++) { const a = (k / N) * Math.PI / 2; rings.push({ y: -len - r1 * Math.sin(a), rx: r1 * Math.cos(a) + 1e-6, rzF: r1 * Math.cos(a) + 1e-6, rzB: r1 * Math.cos(a) + 1e-6 }); }
  return loft(rings, seg);
}
// swept tube through points with per-point radius (brows, mustache, lash lines)
function sweep(pts, radii, seg = 8, zScale = 0.6, up = V(0, 0, 1)) {
  const pos = [], idx = [], N = pts.length;
  for (let i = 0; i < N; i++) {
    const t = pts[Math.min(N - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
    const nz = up.clone().sub(t.clone().multiplyScalar(up.dot(t))).normalize();
    const ny = t.clone().cross(nz).normalize();
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const p = pts[i].clone().addScaledVector(ny, Math.cos(a) * radii[i]).addScaledVector(nz, Math.sin(a) * radii[i] * zScale);
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
    idx.push(a, c, b, b, c, d);
  }
  // end caps
  const cap = (i, rev) => { const ci = pos.length / 3; pos.push(pts[i].x, pts[i].y, pts[i].z); for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg; if (rev) idx.push(ci, b, a); else idx.push(ci, a, b); } };
  cap(0, false); cap(N - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function mesh(geo, mat, id, parent, shadow = true) {
  const m = new THREE.Mesh(geo, mat); if (id !== undefined) m.userData.inkId = id; m.castShadow = shadow; if (parent) parent.add(m); return m;
}

// ---------------------------------------------------------------- skinning helper
// bones: Object3D list (any, uses matrixWorld); bindRel: each bone's matrix relative to the mesh parent in bind pose
function skinnedMesh(geo, mat, parent, bones, bindRel, weightFn) {
  const p = geo.attributes.position, n = p.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const w = weightFn(p.getX(i), p.getY(i), p.getZ(i), i);
    let tot = 0; w.forEach(([, x]) => (tot += x));
    w.slice(0, 4).forEach(([b, x], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = x / (tot || 1); });
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const m = new THREE.SkinnedMesh(geo, mat);
  parent.add(m);
  m.bind(new THREE.Skeleton(bones, bindRel.map((M) => M.clone().invert())), new THREE.Matrix4());
  m.frustumCulled = false; m.castShadow = true;
  return m;
}

// ---------------------------------------------------------------- legacy fabric helpers (kept for imports)
export function knitTex(base) { return TX.cableKnit(base); }
export function fabricTex(base, speck) { return TX.twill(base, [2, 2], 0.6); }
export function plaidTex(base, a, b) {
  return canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    c.globalAlpha = 0.45; c.fillStyle = a;
    for (let i = 0; i < 4; i++) { c.fillRect(i * 64 + 10, 0, 22, h); c.fillRect(0, i * 64 + 10, w, 22); }
    c.globalAlpha = 0.35; c.fillStyle = b;
    for (let i = 0; i < 4; i++) { c.fillRect(i * 64 + 44, 0, 5, h); c.fillRect(0, i * 64 + 44, w, 5); }
    c.globalAlpha = 1;
  }, { repeat: [2, 2] });
}

// =====================================================================================================
// HANDS
// =====================================================================================================
const FINGERS = [ // pinky .. index (index = [3], next to the thumb)
  { x: -0.031, y: -0.083, r: 0.0098, L: [0.024, 0.017, 0.015] },
  { x: -0.0105, y: -0.0905, r: 0.0108, L: [0.029, 0.020, 0.017] },
  { x: 0.0105, y: -0.0925, r: 0.0111, L: [0.031, 0.021, 0.018] },
  { x: 0.031, y: -0.0885, r: 0.0108, L: [0.028, 0.019, 0.017] },
];
export function makeHand(skin, side = 1, scale = 1, o = {}) {
  // pivot at wrist; fingers along -Y; palm faces +Z; thumb toward +X*side
  const g = new THREE.Group(); g.scale.setScalar(scale);
  const id = newInkId();
  let ptex = TX.palmTex(skin);
  if (side < 0) { ptex = ptex.clone(); ptex.repeat.set(-1, 1); ptex.offset.set(1, 0); ptex.needsUpdate = true; }
  const palmM = skinMat(skin, ptex), m = skinMat(skin);
  const nailM = cmat(new THREE.Color(skin).lerp(new THREE.Color(0xffd8d0), 0.32), { gloss: 0.45, sss: SKIN_SSS });
  const k = o.chunk ?? 1;
  // palm: boxy-round loft, wider at the knuckles, meaty on the palm side
  const palm = loft([
    { y: 0.012, rx: 0.001, rzF: 0.001, rzB: 0.001 },
    { y: 0.006, rx: 0.022 * k, rzF: 0.014, rzB: 0.013, n: 2.2 },
    { y: -0.004, rx: 0.028 * k, rzF: 0.018, rzB: 0.016, n: 2.4 },
    { y: -0.025, rx: 0.035 * k, rzF: 0.0195, rzB: 0.0155, n: 2.6 },
    { y: -0.05, rx: 0.041 * k, rzF: 0.0195, rzB: 0.015, n: 2.8 },
    { y: -0.072, rx: 0.044 * k, rzF: 0.0175, rzB: 0.0158, n: 2.8 },
    { y: -0.085, rx: 0.0425 * k, rzF: 0.0135, rzB: 0.0145, n: 2.6 },
    { y: -0.092, rx: 0.032 * k, rzF: 0.0085, rzB: 0.009, n: 2.2 },
    { y: -0.0945, rx: 0.001, rzF: 0.001, rzB: 0.001 },
  ], 28);
  mesh(palm, palmM, id, g);
  // thenar mound (thumb muscle) + knuckle bumps on the back
  const th = mesh(new THREE.SphereGeometry(0.019, 16, 12), m, id, g); th.position.set(0.022 * side * k, -0.038, 0.007); th.scale.set(0.95, 1.4, 0.95);
  const fingers = [];
  FINGERS.forEach((f, i) => {
    const r = f.r * k;
    const kn = mesh(new THREE.SphereGeometry(r * 0.92, 12, 8), m, id, g); kn.position.set(f.x * side * k, f.y + 0.008, -0.0085); kn.scale.set(1, 0.8, 0.8);
    const base = new THREE.Group(); base.position.set(f.x * side * k, f.y + 0.004, -0.001); g.add(base);
    mesh(segGeo(r, r * 0.95, f.L[0]), m, id, base);
    const mid = new THREE.Group(); mid.position.y = -f.L[0]; base.add(mid);
    mesh(segGeo(r * 0.95, r * 0.9, f.L[1]), m, id, mid);
    const tip = new THREE.Group(); tip.position.y = -f.L[1]; mid.add(tip);
    mesh(segGeo(r * 0.9, r * 0.86, f.L[2], 12, 0.97), m, id, tip);
    const nail = mesh(new THREE.SphereGeometry(r * 0.62, 12, 8), nailM, o.nailInk ? newInkId() : id, tip, false);
    nail.position.set(0, -f.L[2] * 0.55, -r * 0.6); nail.scale.set(1, 1.25, 0.4);
    mid.updateMatrix = function () { tip.rotation.x = this.rotation.x * 0.75; THREE.Object3D.prototype.updateMatrix.call(this); };
    fingers.push({ base, mid, tip });
  });
  // thumb: fat metacarpal + proximal + distal(auto) with nail
  const tb = new THREE.Group(); tb.position.set(0.03 * side * k, -0.022, 0.008); g.add(tb);
  mesh(segGeo(0.0135 * k, 0.0128 * k, 0.026), m, id, tb);
  const tm = new THREE.Group(); tm.position.y = -0.026; tb.add(tm);
  mesh(segGeo(0.0128 * k, 0.012 * k, 0.02), m, id, tm);
  const tt = new THREE.Group(); tt.position.y = -0.02; tm.add(tt);
  mesh(segGeo(0.012 * k, 0.0112 * k, 0.017, 12, 0.97), m, id, tt);
  const tn = mesh(new THREE.SphereGeometry(0.0085 * k, 12, 8), nailM, o.nailInk ? newInkId() : id, tt, false);
  tn.position.set(0, -0.011, -0.0075); tn.scale.set(1, 1.3, 0.42);
  tm.updateMatrix = function () { tt.rotation.x = this.rotation.x * 0.8; THREE.Object3D.prototype.updateMatrix.call(this); };
  g.userData = { fingers, thumb: { tb, tm, tt }, side };
  setCurl(g, 0.15, 0.2);
  return g;
}
export function setCurl(hand, curl = 0, thumb = 0.2, spread = 0.08) {
  const { fingers, thumb: th, side } = hand.userData;
  fingers.forEach((f, i) => {
    // pinky curls a touch more than the index (natural cascade)
    const c = curl * (1 + (1.5 - i) * 0.06);
    f.base.rotation.set(-c * 1.35, 0, (i - 1.5) * spread * side);
    f.mid.rotation.set(-c * 1.3, 0, 0);
  });
  th.tb.rotation.set(-0.2 - thumb * 0.9, 0, side * (0.75 - thumb * 0.45));
  th.tm.rotation.set(-thumb * 0.7, 0, 0);
}

// =====================================================================================================
// ARMS: one skinned sleeve per arm (bones: shoulder root / upper / fore) -> no floating shoulder balls,
// the sleeve cap blends into the torso, folds bunch at the inner elbow and above the cuff.
// =====================================================================================================
export class Arm {
  constructor(parent, shoulderLocal, opts) {
    this.parent = parent;
    this.root = new THREE.Group(); this.root.position.copy(shoulderLocal); parent.add(this.root);
    this.a = opts.upper; this.b = opts.fore; this.side = opts.side;
    const a = this.a, b = this.b, R = opts.radius ?? 0.05, L = a + b, cuffL = opts.cuffLen ?? 0.045;
    this.up = new THREE.Group(); this.root.add(this.up);
    this.fo = new THREE.Group(); this.fo.position.y = -a; this.root.add(this.fo);
    // sleeve profile (bind pose: hanging straight down -Y)
    const prof = [];
    const capTop = R * 0.8;
    for (let k = 0; k <= 6; k++) { const t = k / 6, ang = t * Math.PI / 2; prof.push([capTop * Math.cos(ang) * 0.9 + 0.006, k === 0 ? 1e-6 : R * Math.sin(ang) * (opts.capW ?? 1.04)]); }
    const P = (y, r) => prof.push([y, r]);
    P(-0.04, R * 1.06); P(-0.09, R * 1.03); P(-0.15, R * 0.98);
    for (let y = -0.19; y > -a - 0.07; y -= 0.012) { const t = (y + a); P(y, R * (lerp(0.97, 0.86, sm(-0.15, -a, y)) + 0.06 * sm(0.0, -0.05, t) - 0.03 * Math.exp(-(t * t) / 0.0008))); }
    for (let y = -a - 0.07; y > -L + cuffL + 0.004; y -= 0.014) { const t = (y + a + 0.07) / (-(b - cuffL - 0.07)); P(y, R * lerp(0.92, opts.wristR ?? 0.78, Math.pow(clamp(t, 0, 1), 1.3))); }
    const cuffR = R * (opts.cuffR ?? 0.8);
    P(-L + cuffL, cuffR * 0.97); P(-L + cuffL - 0.004, cuffR); P(-L + 0.006, cuffR); P(-L + 0.001, cuffR * 0.96); P(-L - 0.001, cuffR * 0.8); P(-L - 0.0015, cuffR * 0.55); P(-L - 0.0016, 0.001);
    const cuffStart = prof.findIndex(([y]) => y <= -L + cuffL + 0.0001);
    const rings = prof.map(([y, r]) => ({ y, rx: r, rzF: r, rzB: r }));
    const fold = opts.folds ?? 1;
    const geo = loft(rings, 28, {
      disp: (u, v, x, y, z, i, j, th) => {
        const rr = Math.hypot(x, z); if (rr < 1e-4) return [0, 0, 0];
        const nx = x / rr, nz = z / rr;
        let d = 0;
        const front = 0.5 + 0.5 * Math.cos(th);          // inner elbow = +Z in bind pose
        const t = y + a;
        // crescent folds at the inner elbow
        d += fold * R * 0.09 * Math.sin(t * 150 + Math.sin(th * 2) * 1.4) * Math.exp(-(t * t) / 0.0025) * (0.25 + front);
        // diagonal drape folds on the upper arm
        d += fold * R * 0.035 * Math.sin((y * 38 + th * 1.0) * 2.0) * sm(-0.05, -0.12, y) * sm(-a + 0.02, -a + 0.09, y);
        // bunching above the cuff
        const tc = y + L - cuffL;
        d += fold * R * 0.07 * Math.sin(tc * 210 + th * 0.7) * sm(0.075, 0.0, tc) * sm(-0.002, 0.012, tc);
        // cuff ribs + slight organic wobble
        if (i >= cuffStart && i < prof.length - 3) d += R * 0.018 * Math.cos(th * 26);
        d += R * 0.025 * (vnoise3(x * 30, y * 30, z * 30) - 0.5);
        d *= sm(0, R * 0.6, rr);                        // calm at the shoulder pole (no star facets)
        return [nx * d, 0, nz * d];
      },
    });
    // material groups: sleeve vs cuff
    geo.clearGroups();
    const C = geo.userData.loft.C, triPerRing = 28 * 6;
    const cuffTri = (cuffStart) * triPerRing;
    geo.addGroup(0, cuffTri, 0); geo.addGroup(cuffTri, geo.index.count - cuffTri, opts.cuff ? 1 : 0);
    const sid = newInkId();
    const mats = opts.cuff ? [opts.sleeve, opts.cuff] : [opts.sleeve, opts.sleeve];
    this.sleeve = skinnedMesh(geo, mats, this.root, [this.root, this.up, this.fo],
      [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(0, -a, 0)],
      (x, y) => {
        const w0 = 0.12 * sm(0.0, capTop * 0.9, y);   // cap mostly rides the upper arm: a ball joint, no blend-collapse star when raised
        const wf = sm(-a + 0.035, -a - 0.035, y);
        return [[0, w0], [1, (1 - wf) * (1 - w0)], [2, wf * (1 - w0)]];
      });
    this.sleeve.userData.inkId = sid;
    this.wrist = new THREE.Group(); this.wrist.position.y = -b; this.fo.add(this.wrist);
    const skin = opts.skin;
    const wr = mesh(new THREE.CylinderGeometry(R * 0.52, R * 0.56, 0.05, 14), skinMat(skin)); wr.position.y = 0.004; this.wrist.add(wr);
    this.hand = makeHand(skin, opts.side, opts.handScale ?? 1, opts.handOpts || {}); this.hand.position.y = -0.02; this.wrist.add(this.hand);
  }
  // target: world position of wrist; pole: world direction elbow should bend toward; handQ: world quaternion for hand (optional)
  solve(targetW, poleW, handQW) {
    this.root.parent.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.parent.matrixWorld).invert();
    const S = this.root.position.clone();
    const T = targetW.clone().applyMatrix4(inv);
    const P = poleW.clone().transformDirection(inv);
    const a = this.a, b = this.b;
    const d = T.clone().sub(S); let L = d.length();
    L = Math.min(L, (a + b) * 0.999); L = Math.max(L, Math.abs(a - b) + 1e-3);
    const dir = d.normalize();
    const cosA = (a * a + L * L - b * b) / (2 * a * L);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const pp = P.clone().sub(dir.clone().multiplyScalar(P.dot(dir))).normalize();
    const E = S.clone().add(dir.clone().multiplyScalar(cosA * a)).add(pp.multiplyScalar(sinA * a));
    const Tc = S.clone().add(dir.clone().multiplyScalar(L));
    const vu = E.clone().sub(S).normalize(), vf = Tc.clone().sub(E).normalize();
    this.up.position.set(0, 0, 0);
    this.up.quaternion.setFromUnitVectors(V(0, -1, 0), vu);
    this.fo.position.copy(E.clone().sub(S));
    // hinge-like: carry the upper bone's frame onto the forearm (no twist between bones -> clean skinning)
    this.fo.quaternion.setFromUnitVectors(vu, vf).multiply(this.up.quaternion);
    if (handQW) {
      this.fo.updateMatrixWorld(true);
      const pq = new THREE.Quaternion(); this.wrist.parent.getWorldQuaternion(pq);
      this.wrist.quaternion.copy(pq.invert().multiply(handQW));
    } else {
      // relaxed: hand continues the forearm, palm facing the body
      this.wrist.quaternion.identity();
    }
  }
}

// =====================================================================================================
// HEAD: deformable superellipse egg. Cheeks squash (smile/puff), lower face drops with the jaw.
// =====================================================================================================
function headSpec(o = {}) {
  return Object.assign({ RX: 0.104, RZF: 0.097, RZB: 0.108, CY: 0.145, RY: 0.148, jaw: 0.2, nMax: 2.4, eyeY: 0.168, noseY: 0.118, mouthY: 0.068, earY: 0.135 }, o);
}
function headRing(S, y) {
  const c = clamp((y - S.CY) / S.RY, -1, 1), s = Math.sqrt(Math.max(0, 1 - c * c)), k = Math.max(0, -c);
  return { y, rx: S.RX * Math.pow(s, 0.82) * (1 - S.jaw * k * k) + 1e-5, rzF: S.RZF * Math.pow(s, 0.9) * (1 - 0.12 * k * k) + 1e-5, rzB: S.RZB * Math.pow(s, 0.8) + 1e-5, n: 2 + (S.nMax - 2) * s };
}
function surfZ(S, x, y) {
  const r = headRing(S, y); const q = Math.min(0.999, Math.abs(x) / r.rx);
  return r.rzF * Math.pow(1 - Math.pow(q, r.n), 1 / r.n);
}
function headPos(S, u, v) { // same param as the loft below
  const ang = (1 - v) * Math.PI, y = S.CY + S.RY * Math.cos(ang), r = headRing(S, y);
  const th = (u - 0.5) * Math.PI * 2, s = Math.sin(th), c = Math.cos(th), e = 2 / r.n;
  const x = r.rx * Math.sign(s) * Math.pow(Math.abs(s), e), z = (c >= 0 ? r.rzF : r.rzB) * Math.sign(c) * Math.pow(Math.abs(c), e);
  return { x, y, z, front: z / S.RZF, u, v };
}
function headGeo(S, seg = 48, rings = 40) {
  const R = [];
  for (let i = 0; i <= rings; i++) { const ang = (i / rings) * Math.PI; R.push(headRing(S, S.CY + S.RY * Math.cos(ang))); }
  return loft(R, seg, { vOf: (i) => 1 - i / rings, flip: true });
}
// hair shells: the head loft pushed out by `off` where mask(x,y,z) > 0 (signed metres past the hairline) and
// sunk under the skin elsewhere -> the hairline is a smooth intersection curve, not stair-stepped triangles.
function shellGeo(S, off, mask, seg = 72, rings = 64, soft = 0.005) {
  const g = headGeo(S, seg, rings);
  const p = g.attributes.position, n = g.attributes.normal, k = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const m = sm(-soft, soft, mask(x, y, z)); k[i] = m;
    const o = lerp(-0.006, off, m);
    p.setXYZ(i, x + n.getX(i) * o, y + n.getY(i) * o, z + n.getZ(i) * o);
  }
  const ix = g.index.array, keep = [];
  for (let t = 0; t < ix.length; t += 3) if (k[ix[t]] + k[ix[t + 1]] + k[ix[t + 2]] > 0.001) keep.push(ix[t], ix[t + 1], ix[t + 2]);
  g.setIndex(keep); g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- eyes
function capGeo(R, ang, seg = 28) {
  const g = new THREE.SphereGeometry(R, seg, 10, 0, Math.PI * 2, 0, ang);
  g.rotateX(Math.PI / 2);                     // cap now faces +Z
  const p = g.attributes.position, uv = g.attributes.uv, k = 1 / (2 * R * Math.sin(ang));
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) * k, 0.5 + p.getY(i) * k);
  return g;
}
function makeEye(r, o) {
  const g = new THREE.Group();
  const white = mesh(new THREE.SphereGeometry(r, 28, 20), cmat(o.sclera ?? 0xfbf7ef, { gloss: 0.55, rim: 0.4 }), newInkId(), g, false);
  const look = new THREE.Group(); g.add(look);
  const irisId = white.userData.inkId;
  const ia = o.irisAng ?? 0.62;
  mesh(capGeo(r * 1.006, ia), cmat(0xffffff, { map: TX.irisTex(o.iris), gloss: 0.8, rim: 0 }), irisId, look, false);
  const pupils = [0.6, 0.8, 1.0, 1.2, 1.4].map((s) => { const pm = mesh(capGeo(r * 1.011, ia * 0.48 * s, 20), cmat(0x0b0706, { gloss: 0.9, rim: 0 }), irisId, look, false); pm.visible = s === 1.0; return pm; });
  // catchlights: fixed to the eye (not the gaze), tangent discs = no ink
  const cl = (dir, rad) => {
    const d = dir.clone().normalize();
    const m = new THREE.Mesh(new THREE.CircleGeometry(rad, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    m.position.copy(d.multiplyScalar(r * 1.016)); m.lookAt(m.position.clone().multiplyScalar(2)); m.userData.inkId = irisId; g.add(m);
  };
  cl(V(0.32, 0.36, 0.88), r * 0.2); cl(V(-0.2, -0.26, 0.94), r * 0.08);
  // lids: skin hemispheres outside the ball; the rim edge draws the lash line (ink id edge) + a dark lash tube
  const lidM = o.lidMat;
  const up = new THREE.Group(); g.add(up);
  const ul = mesh(new THREE.SphereGeometry(r * 1.028, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2), lidM, newInkId(), up, false);
  const lashPts = [], lashR = [];
  for (let k = 0; k <= 16; k++) { const a = Math.PI * (0.06 + 0.88 * k / 16); lashPts.push(V(Math.cos(a) * r * 1.03, 0, Math.sin(a) * r * 1.03)); lashR.push(r * (o.lash ?? 0.07) * (0.55 + 0.6 * Math.sin(a) ** 0.5)); }
  mesh(sweep(lashPts, lashR, 6, 1.0, V(0, 1, 0)), cmat(0x150d0a), ul.userData.inkId, up, false);
  if (o.flicks) { // outer-corner lash flicks
    const side = o.side;
    for (let k = 0; k < 2; k++) {
      const a = side > 0 ? 0.12 + k * 0.16 : Math.PI - 0.12 - k * 0.16;
      const p0 = V(Math.cos(a) * r * 1.03, 0, Math.sin(a) * r * 1.03), p1 = p0.clone().add(V(Math.cos(a) * r * 0.28, r * 0.2, Math.sin(a) * r * 0.12));
      mesh(sweep([p0, p0.clone().lerp(p1, 0.5), p1], [r * 0.05, r * 0.035, r * 0.01], 6, 1.0), cmat(0x150d0a), ul.userData.inkId, up, false);
    }
  }
  const lo = new THREE.Group(); g.add(lo);
  mesh(new THREE.SphereGeometry(r * 1.018, 32, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), lidM, ul.userData.inkId, lo, false);
  g.userData = { white, look, up, lo, pupils, r };
  return g;
}

// ---------------------------------------------------------------- mouth (dynamic strips: cavity / teeth / tongue)
export const VISEMES = {
  rest: { w: 1.0, up: 0.0, dn: 0.0, smile: 0.0, round: 0, teeth: 0, tongue: 0 },
  A: { w: 1.05, up: 0.006, dn: 0.021, smile: 0.05, round: 0.1, teeth: 0.7, tongue: 0.7 },
  E: { w: 1.18, up: 0.004, dn: 0.009, smile: 0.25, round: 0, teeth: 1, tongue: 0.2 },
  I: { w: 1.12, up: 0.003, dn: 0.006, smile: 0.4, round: 0, teeth: 1, tongue: 0 },
  O: { w: 0.7, up: 0.008, dn: 0.015, smile: 0, round: 1, teeth: 0.2, tongue: 0.4 },
  U: { w: 0.5, up: 0.004, dn: 0.006, smile: 0, round: 1, teeth: 0, tongue: 0.2 },
  M: { w: 0.96, up: 0.0, dn: 0.0, smile: -0.05, round: 0, teeth: 0, tongue: 0, puff: 0.35 },
  F: { w: 1.0, up: 0.004, dn: 0.0025, smile: 0.05, round: 0, teeth: 1, tongue: 0 },
  L: { w: 1.0, up: 0.005, dn: 0.013, smile: 0.05, round: 0.2, teeth: 0.6, tongue: 1.6 },
  S: { w: 1.12, up: 0.002, dn: 0.0035, smile: 0.2, round: 0, teeth: 1, tongue: 0 },
  smile: { w: 1.2, up: 0.002, dn: 0.006, smile: 1.0, round: 0, teeth: 1, tongue: 0 },
  grimace: { w: 1.25, up: 0.004, dn: 0.006, smile: -0.5, round: 0, teeth: 1, tongue: 0 },
};
const MKEYS = ['w', 'up', 'dn', 'smile', 'round', 'teeth', 'tongue', 'puff'];
function mixShape(a, b, t) { const o = {}; for (const k of MKEYS) o[k] = lerp(a[k] ?? 0, b[k] ?? 0, t); return o; }

class Mouth {
  constructor(head, S, hw, mat) {
    this.S = S; this.hw = hw; this.N = 18;
    const cav = mat.cavity, tee = mat.teeth, ton = mat.tongue;
    const id = newInkId();
    this.parts = [cav, tee, ton].map((m, k) => {
      const g = new THREE.BufferGeometry(), n = (this.N + 1) * 2;
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      const idx = []; for (let i = 0; i < this.N; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, b, c, d); }
      g.setIndex(idx);
      const me = mesh(g, m, id, head, false); me.frustumCulled = false; me.renderOrder = k;
      return me;
    });
    this.key = '';
    this.set(VISEMES.rest);
  }
  set(sh) {
    const key = MKEYS.map((k) => (sh[k] ?? 0).toFixed(4)).join(',');
    if (key === this.key) return; this.key = key;
    const S = this.S, N = this.N, w = this.hw * sh.w * (1 - 0.35 * sh.round), my = S.mouthY;
    const corner = (xn) => sh.smile * 0.0115 * Math.pow(Math.abs(xn), 1.6) - 0.002 * Math.max(0, -sh.smile) * Math.abs(xn);
    const upper = (xn) => my + corner(xn) + 0.0009 + 1.4 * sh.up * Math.pow(Math.max(0, 1 - xn * xn), 0.55 + 0.5 * sh.round);
    const lower = (xn) => my + corner(xn) - 0.0011 - 1.5 * sh.dn * Math.pow(Math.max(0, 1 - xn * xn), 0.5 + 0.6 * sh.round) - 0.0012 * (1 - xn * xn);
    const tH = 0.0085, teethW = 0.82;
    const rows = [
      (xn) => [lower(xn), upper(xn)],                                                         // cavity
      (xn) => { const u = upper(xn) - 0.0004, f = sm(teethW, teethW - 0.15, Math.abs(xn)) * sh.teeth; return [Math.max(u - tH * f, lower(xn) + 0.0002), u]; },
      (xn) => { const l = lower(xn) + 0.0003, f = sm(0.78, 0.4, Math.abs(xn)) * Math.min(1, sh.tongue); const top = l + (0.008 + 0.006 * Math.max(0, sh.tongue - 1)) * f * Math.sqrt(Math.max(0, 1 - xn * xn)); return [l, Math.min(top, upper(xn) - 0.0008)]; },
    ];
    const zoff = [0.0016, 0.0024, 0.0021];
    this.parts.forEach((me, k) => {
      const p = me.geometry.attributes.position, nrm = me.geometry.attributes.normal;
      for (let i = 0; i <= N; i++) {
        const xn = -1 + (2 * i) / N, x = xn * w;
        const [y0, y1] = rows[k](xn);
        const yy0 = Math.min(y0, y1), yy1 = Math.max(y0, y1);
        const z0 = surfZ(S, x, yy0) + zoff[k], z1 = surfZ(S, x, yy1) + zoff[k];
        p.setXYZ(i * 2, x, yy0, z0); p.setXYZ(i * 2 + 1, x, yy1, z1);
        const dz = (surfZ(S, x + 0.002, my) - surfZ(S, x - 0.002, my)) / 0.004;
        const n = V(-dz, 0, 1).normalize();
        nrm.setXYZ(i * 2, n.x, n.y, n.z); nrm.setXYZ(i * 2 + 1, n.x, n.y, n.z);
      }
      p.needsUpdate = true; nrm.needsUpdate = true;
    });
    return sh;
  }
}

// ---------------------------------------------------------------- expressions
export const EXPR = {
  neutral: {},
  happy: { bUp: 0.35, bTilt: -0.1, lower: 0.7, smile: 0.85, cheek: 0.9, lid: -0.1 },
  worried: { bUp: 0.25, bTilt: 0.9, smile: -0.35, lid: 0.1, lidTilt: -0.4, pupil: 0.9 },
  scared: { bUp: 0.9, bTilt: 0.8, bKnit: 0.35, lid: 0.75, smile: -0.5, pupil: 0.6, lower: -0.15 },
  surprised: { bUp: 1.0, bTilt: 0.15, lid: 0.85, pupil: 0.75, lower: -0.2 },
  suspicious: { bUpL: 0.45, bUpR: -0.35, bKnit: 0.4, lid: -0.4, lower: 0.35, smile: -0.1 },
  angry: { bUp: -0.6, bTilt: -1.0, bKnit: 1.0, lid: -0.15, lidTilt: 0.6, lower: 0.25, smile: -0.5 },
  calm: { bUp: -0.15, lid: -0.35, smile: 0.3, cheek: 0.25 },
  smug: { bUpL: 0.3, bUpR: -0.1, lid: -0.45, lower: 0.2, smile: 0.55, cheek: 0.4 },
  sad: { bUp: 0.1, bTilt: 1.0, lid: -0.2, lidTilt: -0.7, smile: -0.6 },
};

// =====================================================================================================
// CHARACTER
// =====================================================================================================
export class Character {
  constructor(o) {
    this.o = o;
    const g = this.root = new THREE.Group();
    const skin = o.skin, w = o.width ?? 1, th = o.torsoH ?? 1;
    this.skinM = skinMat(skin);
    this.hips = new THREE.Group(); g.add(this.hips);
    // ---------- pelvis / trousers block
    const pantsM = o.pantsMat ?? clothMat(o.pants, o.pantsMap);
    const pel = loft([
      { y: -0.085, rx: 0.001, rzF: 0.001, rzB: 0.001 },
      { y: -0.075, rx: 0.07 * w, rzF: 0.06, rzB: 0.07 },
      { y: -0.035, rx: 0.135 * w, rzF: 0.095, rzB: 0.11, n: 2.4 },
      { y: 0.03, rx: 0.15 * w * (o.belly ?? 1), rzF: 0.105 * (o.belly ?? 1), rzB: 0.11, n: 2.6 },
      { y: 0.1, rx: 0.14 * w * (o.belly ?? 1), rzF: 0.1 * (o.belly ?? 1), rzB: 0.1, n: 2.4 },
      { y: 0.13, rx: 0.12 * w, rzF: 0.08, rzB: 0.08 },
      { y: 0.135, rx: 0.001, rzF: 0.001, rzB: 0.001 },
    ], 32);
    mesh(pel, pantsM, newInkId(), this.hips);
    if (o.belt) {
      const belt = mesh(loft([{ y: 0.085, rx: 0.143 * w * (o.belly ?? 1), rzF: 0.103 * (o.belly ?? 1), rzB: 0.103, n: 2.4 }, { y: 0.115, rx: 0.135 * w * (o.belly ?? 1), rzF: 0.097 * (o.belly ?? 1), rzB: 0.097, n: 2.4 }], 32, { flip: false }), clothMat(o.belt), newInkId(), this.hips);
      const buckle = mesh(new THREE.BoxGeometry(0.04, 0.03, 0.01), cmat(0xb9b3a4, { gloss: 0.7 }), belt.userData.inkId, this.hips); buckle.position.set(0, 0.1, 0.1 * (o.belly ?? 1) + 0.008);
    }
    // ---------- legs: skinned trousers (bones: hips / hip / knee)
    this.legs = [];
    const thigh = o.thigh ?? 0.42, shin = o.shin ?? 0.42, LR = o.legR ?? 0.072;
    for (const s of [-1, 1]) {
      const hip = new THREE.Group(); hip.position.set(0.085 * s * w, 0.03, 0.0); this.hips.add(hip);
      const knee = new THREE.Group(); knee.position.y = -thigh; hip.add(knee);
      const ankle = new THREE.Group(); ankle.position.y = -shin; knee.add(ankle);
      const prof = [[0.075, 0.001], [0.07, LR * 0.7], [0.05, LR * 1.02], [0.0, LR * 1.08]];
      for (let y = -0.05; y > -thigh - 0.06; y -= 0.02) { const t = y + thigh; prof.push([y, LR * (lerp(1.06, 0.84, clamp(-y / thigh, 0, 1)) - 0.03 * Math.exp(-(t * t) / 0.002))]); }
      for (let y = -thigh - 0.06; y > -thigh - shin + 0.03; y -= 0.025) { const t = (y + thigh) / -shin; prof.push([y, LR * lerp(0.86, o.hemR ?? 0.8, clamp(t, 0, 1))]); }
      const hemR = LR * (o.hemR ?? 0.8);
      if (o.rolledHem) { prof.push([-thigh - shin + 0.06, hemR * 1.0], [-thigh - shin + 0.055, hemR * 1.12], [-thigh - shin + 0.025, hemR * 1.14], [-thigh - shin + 0.02, hemR * 1.02]); }
      prof.push([-thigh - shin + 0.012, hemR * 1.02], [-thigh - shin + 0.0, hemR * 0.96], [-thigh - shin - 0.002, hemR * 0.6], [-thigh - shin - 0.003, 0.001]);
      const rings = prof.map(([y, r]) => ({ y, rx: r, rzF: r * 1.02, rzB: r }));
      const fold = o.legFolds ?? 1;
      const geo = loft(rings, 24, {
        disp: (u, v, x, y, z, i, j, thA) => {
          const rr = Math.hypot(x, z); if (rr < 1e-4) return [0, 0, 0];
          const t = y + thigh, back = 0.5 - 0.5 * Math.cos(thA);
          let d = fold * LR * 0.08 * Math.sin(t * 120 + Math.sin(thA * 2)) * Math.exp(-(t * t) / 0.003) * (0.3 + back);
          const tb = y + thigh + shin;     // break folds over the shoe
          d += fold * LR * 0.06 * Math.sin(tb * 160 + thA) * sm(0.12, 0.02, tb);
          d += LR * 0.03 * (vnoise3(x * 25, y * 25, z * 25) - 0.5);
          return [x / rr * d, 0, z / rr * d];
        },
      });
      const hp = hip.position;
      const legMesh = skinnedMesh(geo, pantsM, this.hips, [this.hips, hip, knee],
        [new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(hp.x, hp.y, hp.z), new THREE.Matrix4().makeTranslation(hp.x, hp.y - thigh, hp.z)],
        (x, y, z) => {
          // positions are in leg-local bind space -> shift into hips space happens via geometry translate below
          const yl = y;
          const w0 = 0.45 * sm(-0.02, 0.07, yl);
          const wk = sm(-thigh + 0.04, -thigh - 0.04, yl);
          return [[0, w0], [1, (1 - wk) * (1 - w0)], [2, wk * (1 - w0)]];
        });
      // skinnedMesh bound the geometry in hips space: translate verts to the hip socket
      legMesh.geometry.translate(hp.x, hp.y, hp.z);
      // shoe
      const shoe = (o.shoe ?? makeSneaker)(o.shoeOpts || {});
      ankle.add(shoe);
      this.legs.push({ hip, knee, ankle });
    }
    // ---------- spine / torso
    this.spine = new THREE.Group(); this.spine.position.y = 0.05; this.hips.add(this.spine);
    const shirtM = o.shirtMat ?? clothMat(o.shirt, o.shirtMap);
    const bel = o.belly ?? 1, ch = o.chestK ?? 1, sh = o.shoulderK ?? 1;
    const TR = [
      [-0.04, 0.001, 0.001, 0.001, 2],
      [-0.035, 0.12 * bel, 0.09 * bel, 0.095, 2.3],
      [0.0, 0.142 * bel, 0.108 * bel, 0.1, 2.5],
      [0.07, 0.146 * bel, 0.112 * bel, 0.098, 2.5],
      [0.16, 0.145 * (0.5 + 0.5 * bel), 0.106 * (0.4 + 0.6 * bel), 0.094, 2.5],
      [0.26, 0.152, 0.1 * ch, 0.094, 2.6],
      [0.34, 0.164 * sh, 0.1 * ch, 0.095, 2.8],
      [0.39, 0.172 * sh, 0.092, 0.09, 3.0],
      [0.43, 0.165 * sh, 0.08, 0.08, 2.8],
      [0.46, 0.13 * sh, 0.066, 0.066, 2.4],
      [0.48, 0.085, 0.055, 0.055, 2.1],
      [0.492, 0.055, 0.045, 0.045, 2],
      [0.497, 0.001, 0.001, 0.001, 2],
    ].map(([y, rx, rzF, rzB, n]) => ({ y: y * th, rx: rx * w, rzF, rzB, n }));
    this.TR = TR;
    const hem = o.hem ?? 0;
    const tgeo = loft(TR, 40, {
      disp: (u, v, x, y, z, i, j, thA) => {
        const rr = Math.hypot(x, z); if (rr < 1e-4) return [0, 0, 0];
        const front = 0.5 + 0.5 * Math.cos(thA);
        let d = 0;
        // soft horizontal fabric rolls at the waist (more when seated/bellied), hem band bulge
        d += 0.0035 * (o.torsoFolds ?? 1) * Math.sin(y * 95 + Math.sin(thA * 3) * 1.2) * sm(0.03, 0.08, y) * sm(0.22, 0.14, y) * (0.3 + front);
        if (hem) d += hem * 0.007 * sm(-0.035, -0.02, y) * sm(0.05, 0.035, y) + hem * 0.0015 * Math.cos(thA * 60) * sm(0.05, 0.035, y);
        d += 0.0025 * (vnoise3(x * 18, y * 18, z * 18) - 0.5);
        return [x / rr * d, 0, z / rr * d];
      },
    });
    this.torso = mesh(tgeo, shirtM, newInkId(), this.spine);
    this.chest = new THREE.Group(); this.chest.position.y = 0.43 * th; this.spine.add(this.chest);
    if (o.collar) o.collar(this, shirtM);
    // ---------- neck + head
    this.neck = new THREE.Group(); this.neck.position.y = 0.02; this.chest.add(this.neck);
    const nk = mesh(new THREE.CylinderGeometry(0.046 * (o.neckK ?? 1), 0.054 * (o.neckK ?? 1), 0.11, 16), this.skinM, undefined, this.neck); nk.position.y = 0.03;
    this.head = new THREE.Group(); this.head.position.y = 0.05; this.neck.add(this.head);
    const hs = o.headScale ?? 1; this.hs = hs;
    this.face = new THREE.Group(); this.face.scale.setScalar(hs); this.head.add(this.face);
    const S = this.S = headSpec(o.headShape);
    // painted face (blush, stubble shading, freckles...)
    const ftex = TX.paintFace((u, v) => headPos(S, u, v), [512, 256], o.facePaint ? o.facePaint(S) : simpleSkin(skin));
    ftex.anisotropy = 8;
    this.faceM = skinMat(skin, ftex);
    const hg = headGeo(S);
    this.skull = mesh(hg, this.faceM, newInkId(), this.face);
    this.headId = this.skull.userData.inkId;
    this._headBase = hg.attributes.position.array.slice();
    this._prepDeform();
    // eyes
    const er = (o.eyeR ?? 0.036), ex = o.eyeX ?? 0.046;
    this.eyes = [];
    for (const s of [-1, 1]) {
      const zs = surfZ(S, ex, S.eyeY);
      const e = makeEye(er, { iris: o.iris ?? 0x4a2c1c, irisAng: o.irisAng, lidMat: this.skinM, lash: o.lash, flicks: o.flicks, side: s });
      e.position.set(ex * s, S.eyeY, zs - er * (o.eyeSink ?? 0.42));
      e.rotation.y = s * 0.12;
      this.face.add(e); this.eyes.push(e);
    }
    // brows
    this.brows = [];
    for (const s of [-1, 1]) {
      const bg = new THREE.Group(); const by = S.eyeY + er * 1.45 + (o.browY ?? 0);
      bg.position.set(ex * s, by, 0); this.face.add(bg);
      const pts = [], rad = [], L = o.browLen ?? 0.05, T = o.browT ?? 0.006;
      for (let k = 0; k <= 10; k++) {
        const t = k / 10, xl = (t - 0.4) * L * s;            // inner end at t=0 (toward the nose)
        const arch = (o.browArch ?? 0.006) * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.9);
        const yl = arch - (o.browDrop ?? 0.003) * t * t;
        pts.push(V(xl, yl, surfZ(S, ex * s + xl, by + yl) + T * 0.45));
        rad.push(T * (1.05 - 0.55 * t) * (1 + 0.15 * Math.sin(t * 9)));
      }
      mesh(sweep(pts, rad, 8, 0.55), cmat(o.browColor ?? 0x1c1310, { map: o.browMap || null }), newInkId(), bg, false);
      this.brows.push(bg); bg.userData.base = bg.position.clone();
    }
    // nose
    (o.nose ?? noseButton)(this, S);
    // ears
    for (const s of [-1, 1]) {
      const r = headRing(S, S.earY), eg = new THREE.Group(); eg.position.set(s * (r.rx - 0.004), S.earY, -0.008); eg.rotation.y = s * 0.35; this.face.add(eg);
      const id = newInkId();
      const ear = mesh(new THREE.SphereGeometry(0.028 * (o.earK ?? 1), 16, 12), this.skinM, id, eg); ear.scale.set(0.42, 1, 0.72); ear.position.x = s * 0.006;
      const inner = mesh(new THREE.SphereGeometry(0.018 * (o.earK ?? 1), 12, 10), skinMat(new THREE.Color(skin).multiplyScalar(0.8).getHex()), id, eg, false);
      inner.scale.set(0.3, 1, 0.6); inner.position.set(s * 0.0105, 0.001, 0.003);
      if (o.earring) { const hoop = mesh(new THREE.TorusGeometry(0.011, 0.0022, 8, 22), cmat(0xe6b84a, { gloss: 0.8 }), newInkId(), eg, false); hoop.position.set(s * 0.006, -0.03, 0.002); hoop.rotation.y = Math.PI / 2; }
    }
    // mouth
    this.mouthR = new Mouth(this.face, S, (o.mouthW ?? 0.024) * 1.2, {
      cavity: cmat(0x3d1210, { rim: 0 }), teeth: cmat(0xf6f1e6, { rim: 0 }), tongue: cmat(0xc95a5e, { rim: 0 }),
    });
    if (o.hair) o.hair(this, S);
    if (o.hat) o.hat(this, S);
    if (o.extras) o.extras(this, S);
    // ---------- arms
    const sleeve = o.sleeveMat ?? clothMat(o.shirt, o.sleeveMap || o.shirtMap);
    const cuff = o.cuffMat ?? (o.cuff ? clothMat(o.cuff, o.cuffMap) : null);
    this.arms = [];
    for (const s of [-1, 1]) {
      const arm = new Arm(this.chest, V((o.shoulderX ?? 0.17) * s * w, -0.035, 0), {
        upper: o.upper ?? 0.27, fore: o.fore ?? 0.25, sleeve, cuff, skin, side: s, radius: o.armR ?? 0.054,
        cuffLen: o.cuffLen, cuffR: o.cuffR, wristR: o.wristR, folds: o.armFolds, handScale: o.handScale, handOpts: o.handOpts,
      });
      this.arms.push(arm);
    }
    // ---------- face state
    this.st = { blink: 0, lidLook: 0, mouthEnv: 0, viseme: null, visAmt: 1, expr: {}, brows: null, lidOpen: 0, lidLower: 0, pupil: null, cheek: null };
    this.setExpression(o.expression ?? 'neutral', o.exprAmt ?? 1);
  }

  // ---------------------------------------------------------------- legs
  setLegsSit(spread = 0.08) {
    this.legs.forEach((l, i) => { const s = i ? 1 : -1; l.hip.rotation.set(-Math.PI / 2 + 0.05, 0, -s * spread); l.knee.rotation.set(Math.PI / 2 - 0.05, 0, 0); l.ankle.rotation.set(0, 0, 0); });
  }
  setLegsStand(stride = 0) {
    this.legs.forEach((l, i) => { const s = i ? 1 : -1; l.hip.rotation.set(-stride * s, 0, -s * 0.03); l.knee.rotation.set(Math.max(0, stride * s) * 0.6, 0, 0); l.ankle.rotation.set(0, 0, 0); });
  }

  // ---------------------------------------------------------------- eyes
  lookEyes(worldP, amt = 1) {
    let pitchSum = 0;
    this.eyes.forEach((e) => {
      const look = e.userData.look;
      e.updateMatrixWorld(true);
      const local = e.worldToLocal(worldP.clone());
      const yaw = Math.atan2(local.x, local.z), pitch = Math.atan2(local.y, Math.hypot(local.x, local.z));
      const p = THREE.MathUtils.clamp(pitch, -0.5, 0.45) * amt;
      look.rotation.set(-p, THREE.MathUtils.clamp(yaw, -0.6, 0.6) * amt, 0);
      pitchSum += p;
    });
    this.st.lidLook = pitchSum / 2;     // lids follow the gaze
    this._applyFace();
  }
  setBlink(b) { this.st.blink = clamp(b, 0, 1); this._applyFace(); }
  setLids(open = 0, lower = 0) { this.st.lidOpen = open; this.st.lidLower = lower; this._applyFace(); }
  setPupil(s) { this.st.pupil = s; this._applyFace(); }
  setBrows(a, b) { this.st.brows = a == null ? null : [a, b ?? a]; this._applyFace(); }
  setCheeks(smile, puff = 0) { this.st.cheek = smile == null ? null : { smile, puff }; this._applyFace(); }
  setExpression(name, amt = 1) {
    const e = EXPR[name] || {};
    const k = (key, d = 0) => (e[key] ?? d) * amt;
    this.st.expr = {
      bUpL: k('bUpL', e.bUp ?? 0), bUpR: k('bUpR', e.bUp ?? 0), bTilt: k('bTilt'), bKnit: k('bKnit'),
      lid: k('lid'), lidTilt: k('lidTilt'), lower: k('lower'), smile: k('smile'), cheek: k('cheek'), pupil: 1 + ((e.pupil ?? 1) - 1) * amt,
    };
    this._applyFace();
  }
  // ---------------------------------------------------------------- mouth
  setMouth(m) { this.st.mouthEnv = clamp(m, 0, 1); this._applyFace(); }
  setMouthShape(v, amt = 1) { this.st.viseme = v == null ? null : (typeof v === 'string' ? VISEMES[v] || VISEMES.rest : Object.assign({}, VISEMES.rest, v)); this.st.visAmt = amt; this._applyFace(); }

  _mouthShape() {
    const st = this.st, ex = st.expr;
    let shp;
    if (st.viseme) shp = mixShape(VISEMES.rest, st.viseme, st.visAmt);
    else {
      const m = st.mouthEnv;
      shp = mixShape(VISEMES.rest, VISEMES.E, sm(0.0, 0.35, m));
      shp = mixShape(shp, VISEMES.A, sm(0.3, 0.9, m));
    }
    shp.smile = clamp(shp.smile + ex.smile + (this.o.baseSmile ?? 0), -1, 1.2);
    return shp;
  }
  _applyFace() {
    const st = this.st, ex = st.expr; if (!ex) return;
    // brows
    const bo = st.brows || [{}, {}];
    this.brows.forEach((bg, i) => {
      const s = i ? 1 : -1, ov = bo[i] || {};
      const up = (s < 0 ? ex.bUpR : ex.bUpL) + (ov.up ?? 0), tilt = ex.bTilt + (ov.tilt ?? 0), knit = clamp(ex.bKnit + (ov.knit ?? 0), 0, 1.5);
      const base = bg.userData.base;
      bg.position.set(base.x - s * knit * 0.006, base.y + up * 0.016 - knit * 0.003, base.z);
      bg.rotation.set(0, 0, s * -tilt * 0.36);
    });
    // lids
    const open = 0.86 + (this.o.lidOpen ?? 0) + ex.lid * 0.45 + st.lidOpen * 0.35 + st.lidLook * 0.6;
    const b = st.blink;
    const upE = lerp(Math.min(open, 1.5), -0.06, b), loE = lerp(-1.12 + ex.lower * 0.62 + st.lidLower * 0.35 + Math.min(0, st.lidLook) * 0.2 + (this.o.lowerLid ?? 0), -0.1, b * 0.55);
    this.eyes.forEach((e, i) => {
      const s = i ? 1 : -1, u = e.userData;
      u.up.rotation.set(-upE, 0, s * ex.lidTilt * 0.22 * (1 - b) + s * (this.o.lidTilt ?? 0));
      u.lo.rotation.set(-loE, 0, 0);
      const ps = clamp(st.pupil ?? ex.pupil ?? 1, 0.6, 1.4);
      const k = Math.round((ps - 0.6) / 0.2);
      u.pupils.forEach((pm, j) => (pm.visible = j === k));
    });
    // mouth + cheeks + jaw
    const shp = this.mouthR.set(this._mouthShape()) || this._mouthShape();
    const cheekSmile = st.cheek ? st.cheek.smile : clamp(shp.smile * 0.8 + ex.cheek, -1, 1.2);
    const puff = st.cheek ? st.cheek.puff : (shp.puff ?? 0);
    this._deform(clamp(shp.dn / 0.021, 0, 1.2), cheekSmile, puff);
  }
  _prepDeform() {
    const S = this.S, p = this._headBase, n = p.length / 3;
    this._wCheek = new Float32Array(n); this._wJaw = new Float32Array(n); this._sx = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const front = clamp(z / S.RZF, 0, 1);
      const ax = Math.abs(x);
      this._wCheek[i] = Math.exp(-((ax - 0.058) ** 2) / 0.0007 - ((y - (S.mouthY + 0.03)) ** 2) / 0.0006) * sm(0.2, 0.6, front);
      this._wJaw[i] = sm(S.mouthY + 0.004, S.mouthY - 0.04, y) * sm(0.0, 0.5, front + 0.3) * (1 - 0.5 * sm(0.04, 0.09, ax));
      this._sx[i] = Math.sign(x);
    }
    this._dk = '';
  }
  _deform(jaw, smile, puff) {
    const key = jaw.toFixed(3) + smile.toFixed(3) + puff.toFixed(3);
    if (key === this._dk) return; this._dk = key;
    const g = this.skull.geometry, P = g.attributes.position, b = this._headBase, n = P.count;
    for (let i = 0; i < n; i++) {
      const wc = this._wCheek[i], wj = this._wJaw[i], sx = this._sx[i];
      const dx = wc * (smile * 0.0025 + puff * 0.006) * sx;
      const dy = wc * (smile * 0.0055 - jaw * 0.002) - wj * jaw * 0.011;
      const dz = wc * (smile * 0.003 + puff * 0.005) - wj * jaw * 0.0015;
      P.setXYZ(i, b[i * 3] + dx, b[i * 3 + 1] + dy, b[i * 3 + 2] + dz);
    }
    P.needsUpdate = true;
    smoothNormals(g);
  }

  // ---------------------------------------------------------------- POV helper
  /** Hides the head and seals the top of the torso with a collar dome so looking straight down never shows a flat opening. */
  closePovNeck(color = 0x2f62c4, map = null) {
    this.head.visible = false;
    this.neck.visible = false;
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      clothMat(map ? 0xffffff : color, map)
    );
    cap.scale.set(1.05, 0.55, 0.85);
    cap.position.set(0, 0.44, 0.01);
    cap.userData.inkId = newInkId();
    this.spine.add(cap);
    return this;
  }

  /** Convenience factory for a first-person POV body (arms, hands, legs visible; head hidden & neck sealed). */
  static pov(opts = {}) {
    const ch = new Character({
      skin: opts.skin ?? 0xe7b08a,
      shirt: 0xffffff,
      shirtMap: opts.shirtMap ?? TX.fleece(opts.shirtColor ?? '#2f62c4', [3, 2]),
      sleeveMap: opts.sleeveMap ?? TX.fleece(opts.shirtColor ?? '#2f62c4', [2, 3]),
      cuffMat: opts.cuffMat ?? clothMat(0xffffff, TX.ribKnit(opts.cuffColor ?? '#2552ab', [10, 1])),
      cuffLen: 0.055, cuffR: 0.86, hem: 1,
      pantsMat: opts.pantsMat ?? clothMat(0xffffff, TX.twill(opts.pantsColor ?? '#3b3f47', [2, 3])),
      shoe: opts.shoe ?? makeSneaker,
      shoeOpts: opts.shoeOpts ?? { color: 0x2a2c31, accent: 0xd9d4c8 },
      armR: opts.armR ?? 0.058, wristR: 0.86, legR: 0.098, width: 1.08,
      handOpts: { chunk: 1.06 },
      ...opts,
    });
    ch.closePovNeck(opts.shirtColor ?? 0x2f62c4, opts.shirtMap ?? TX.fleece(opts.shirtColor ?? '#2f62c4', [3, 2]));
    return ch;
  }
}

export const EXN = Object.keys(EXPR);

// =====================================================================================================
// FACE PAINT, NOSES, HAIR, HATS, COLLARS, SHOES
// =====================================================================================================
const toRGB = (c) => { const x = new THREE.Color(c); return [x.r, x.g, x.b]; };   // linear -> we paint in sRGB below
const srgb = (c) => { const h = new THREE.Color(c).getHexString(); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hash2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function simpleSkin(skin) { const c = srgb(skin); return () => c; }
// skin painter: base + soft blush + optional stubble shading (a stipple field with soft edges, NOT lines)
export function facePainter(o) {
  return (S) => {
    const base = srgb(o.skin), blush = srgb(o.blush ?? 0xd9665a), stub = srgb(o.stubble ?? 0x3a3434);
    return (p, px, py) => {
      let c = base;
      const ax = Math.abs(p.x), fr = p.front;
      // forehead a touch lighter, under-chin warmer
      c = mix3(c, [255, 240, 225], 0.05 * sm(0.18, 0.26, p.y) * sm(0.3, 0.9, fr));
      // cheeks
      const bl = Math.exp(-((ax - 0.06) ** 2) / 0.0006 - ((p.y - (S.mouthY + 0.035)) ** 2) / 0.0005) * sm(0.2, 0.7, fr);
      c = mix3(c, blush, bl * (o.blushAmt ?? 0.22));
      // nose-tip / ear warmth handled by geometry; ruddy nose bridge for the operator
      if (o.ruddy) c = mix3(c, blush, o.ruddy * Math.exp(-(ax ** 2) / 0.0012 - ((p.y - S.noseY) ** 2) / 0.0012) * sm(0.6, 0.95, fr));
      if (o.stubbleAmt) {
        // region: lower face below the nose, jaw sides up to the sideburns, under the chin; lips kept clear
        const below = sm(S.noseY - 0.018, S.noseY - 0.032, p.y);
        const side = sm(0.06, 0.09, ax) * sm(S.earY + 0.01, S.earY - 0.02, p.y) * sm(-0.35, -0.1, fr);
        const jawM = Math.max(below * sm(-0.3, 0.1, fr), side) * sm(-0.02, 0.012, p.y);
        const lips = Math.exp(-(p.x ** 2) / 0.0008 - ((p.y - S.mouthY) ** 2) / 0.00004);
        const m = jawM * (1 - 0.85 * lips);
        const grain = hash2(px, py), grain2 = hash2(px * 0.5 + 3, py * 0.5 + 7);
        const k = m * o.stubbleAmt * (0.55 + 0.25 * grain + 0.2 * grain2);
        c = mix3(c, stub, clamp(k, 0, 0.75));
      }
      if (o.freckles) { const f = hash2(Math.floor(px / 3), Math.floor(py / 3)); if (f > 0.93) c = mix3(c, srgb(0x8a4a30), 0.4 * Math.exp(-((ax - 0.05) ** 2) / 0.0015 - ((p.y - S.noseY) ** 2) / 0.0006) * sm(0.6, 0.9, fr)); }
      return c;
    };
  };
}

export function noseButton(ch, S, o = {}) {
  const m = ch.skinM, id = ch.headId, k = o.k ?? 1;
  const z = surfZ(S, 0, S.noseY), g = new THREE.Group(); g.position.set(0, S.noseY, z - 0.006); ch.face.add(g);
  // a single lofted nose: bridge -> rounded tip -> soft wings, so it reads as one shape with nostrils
  const L = o.bridge ?? 0.012;
  const rings = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14, y = lerp(L + 0.006, -0.016 * k, t);
    const tip = Math.exp(-((t - 0.74) ** 2) / 0.045);
    const wing = Math.exp(-((t - 0.86) ** 2) / 0.012);
    const end = Math.sin(Math.min(1, (1 - t) * 6) * Math.PI / 2);
    const rx = (0.006 + 0.012 * tip * k + 0.012 * wing * k) * end + 1e-4;
    const rf = (0.006 + 0.003 * t + 0.012 * tip * k) * end + 1e-4;
    rings.push({ y, rx, rzF: rf, rzB: rf * 0.4 + 1e-4, cz: 0.004 + 0.008 * Math.sqrt(t) * k, n: 2.0 });
  }
  mesh(loft(rings, 24), m, id, g);
  for (const s of [-1, 1]) {
    const nos = mesh(new THREE.SphereGeometry(0.0042 * k, 10, 8), cmat(0x3a1a14), id, g, false); nos.position.set(s * 0.0072 * k, -0.0142 * k, 0.0125 * k); nos.scale.set(1.35, 0.5, 1.05);
  }
}

function hairlineMask(S, front = 0.238, nape = 0.05, earClear = 0.165, scallop = 0.0022) {
  return (x, y, z) => {
    const fz = z / S.RZF, ax = Math.abs(x), ang = Math.atan2(x, z);
    let hl = lerp(nape, front, sm(-0.25, 0.8, fz));
    hl -= 0.012 * sm(0.05, 0.085, ax) * sm(0.2, 0.7, fz);                        // temples
    hl = lerp(hl, Math.max(hl, earClear), sm(0.06, 0.075, ax) * sm(-0.55, -0.35, fz) * sm(0.6, 0.4, fz));  // ears free
    hl -= 0.006 * Math.exp(-(x * x) / 0.0004) * sm(0.6, 0.9, fz);                // widow's peak
    hl += scallop * Math.sin(ang * 17 + 0.4) + scallop * 0.5 * Math.sin(ang * 29 + 1.3); // soft, uneven edge
    return y - hl;
  };
}
export function hairPuffs(color = 0x1c1412, hi = 0x6b4a36) {
  return (ch, S) => {
    const tex = TX.curlHair(new THREE.Color(color).getStyle(), new THREE.Color(hi).getStyle(), [6, 4]);
    const m = cmat(0xffffff, { map: tex, gloss: 0.2, rim: 1.4 });
    const cap = mesh(shellGeo(S, 0.007, hairlineMask(S, 0.246, 0.045)), m, newInkId(), ch.face);
    // lumpy edge texture via a second, slightly larger, more ragged shell near the hairline
    const id = newInkId();
    for (const s of [-1, 1]) {
      const pg = new THREE.Group(); pg.position.set(0.082 * s, 0.288, -0.026); ch.face.add(pg);
      const pf = mesh(TX_blob(0.084, s * 7), m, id + (s > 0 ? 0 : 0), pg); pf.scale.set(1, 0.97, 0.95);
      const tie = mesh(new THREE.TorusGeometry(0.034, 0.0095, 8, 22), cmat(0xe2675a, { gloss: 0.3 }), newInkId(), pg); tie.position.set(-0.044 * s, -0.052, 0.004); tie.rotation.set(Math.PI / 2 - 0.15, 0, s * 0.75);
    }
    const back = mesh(TX_blob(0.095, 9), m, cap.userData.inkId, ch.face); back.position.set(0, 0.175, -0.05); back.scale.set(1.04, 1.0, 0.9);
  };
}
function TX_blob(r, seed) {
  // curly mass: icosphere with two octaves of noise -> lumpy, coil-y silhouette
  const g = new THREE.IcosahedronGeometry(r, 5);
  const p = g.attributes.position, v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const n = v.clone().normalize();
    const d = (vnoise3(n.x * 4 + seed, n.y * 4, n.z * 4 - seed) - 0.5) * 0.16 + (vnoise3(n.x * 13 + seed, n.y * 13, n.z * 13) - 0.5) * 0.12;
    v.copy(n.multiplyScalar(r * (1 + d))); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.deleteAttribute('normal');
  const m = mergeVerts(g); m.computeVertexNormals();
  return m;
}
function mergeVerts(g) {
  // weld by position (keeps uv of the first occurrence)
  const p = g.attributes.position, uv = g.attributes.uv, map = new Map(), np = [], nuv = [], idx = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(5)},${p.getY(i).toFixed(5)},${p.getZ(i).toFixed(5)}`;
    let k = map.get(key);
    if (k === undefined) { k = np.length / 3; map.set(key, k); np.push(p.getX(i), p.getY(i), p.getZ(i)); nuv.push(uv.getX(i), uv.getY(i)); }
    idx.push(k);
  }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(np, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(nuv, 2)); o.setIndex(idx);
  return o;
}
export function hairCrop(color, hi, under = 0.25) {
  return (ch, S) => {
    const m = cmat(0xffffff, { map: TX.cropHair(new THREE.Color(color).getStyle(), new THREE.Color(hi).getStyle()), rim: 1.3 });
    const mask = (x, y, z) => {
      const fz = z / S.RZF, ax = Math.abs(x);
      // back/sides: from the nape up to under the hat; sideburns: a narrow strip in front of the ear
      const bottom = lerp(0.07, S.earY + 0.02, sm(-0.6, -0.15, fz));
      // side patch: sideburn in front of the ear joining the back mass over the ear (reads as hair, not a sliver)
      const sb = Math.min(sm(0.065, 0.085, ax) * 0.02 - 0.01, y - (S.earY - 0.016) + 0.12 * Math.max(0, -fz) * 0.1, (0.22 + (y - S.earY) * 2.6 - fz) * 0.05);
      const back = Math.min(y - bottom, (0.1 - fz) * 0.05);
      return Math.min(Math.max(back, sb), under - y);
    };
    mesh(shellGeo(S, 0.0045, mask, 144, 112, 0.009), m, newInkId(), ch.face);   // dense + wide ramp = smooth hair edge
  };
}
export function hardHat(color = 0xf2c230) {
  return (ch, S) => {
    const m = cmat(0xffffff, { map: TX.hardHatTex(new THREE.Color(color).getStyle()), gloss: 0.55, rim: 1.4 });
    const by = 0.24, R = 0.121;
    const hat = new THREE.Group(); hat.position.set(0, by, -0.006); hat.rotation.x = -0.05; ch.face.add(hat); ch.hatG = hat;
    const id = newInkId();
    const rings = [];
    for (let k = 0; k <= 14; k++) {
      const a = (k / 14) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
      rings.push({ y: 0.115 * s, rx: R * Math.pow(c, 0.8) + 1e-4, rzF: R * 1.1 * Math.pow(c, 0.8) + 1e-4, rzB: R * 1.06 * Math.pow(c, 0.8) + 1e-4, n: 2.2 });
    }
    const dome = loft(rings, 48, {
      disp: (u, v, x, y, z) => {
        const ridge = (cx, w, h) => h * Math.exp(-((x - cx) ** 2) / (w * w));
        const k = sm(0.01, 0.05, y);
        return [0, (ridge(0, 0.009, 0.009) + ridge(0.038, 0.006, 0.004) + ridge(-0.038, 0.006, 0.004)) * k, 0];
      },
    });
    mesh(dome, m, id, hat);
    // brim: closed band, peak at the front, slight droop
    const br = (y, rx, rf, rb) => ({ y, rx, rzF: rf, rzB: rb, n: 2.2 });
    const brim = loft([br(-0.006, R * 0.9, R * 0.98, R * 0.94), br(-0.009, R + 0.024, R * 1.1 + 0.06, R + 0.03), br(0.001, R + 0.026, R * 1.1 + 0.062, R + 0.032), br(0.006, R * 0.9, R * 0.98, R * 0.94)], 48, {
      flip: false, disp: (u, v, x, y, z) => [0, -0.016 * Math.max(0, z - 0.1) / 0.09 - 0.004 * (x * x) / 0.02, 0],
    });
    mesh(brim, m, id, hat);
  };
}
export function cap(color = 0xc8362f) {
  return (ch, S) => {
    const m = cmat(0xffffff, { map: TX.capTex(new THREE.Color(color).getStyle()), rim: 1.3 });
    const by = 0.19, R = 0.108;
    const hat = new THREE.Group(); hat.position.set(0, by, -0.004); ch.face.add(hat); ch.hatG = hat;
    const id = newInkId();
    const rings = [];
    for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a); rings.push({ y: -0.004 + 0.112 * s, rx: R * Math.pow(c, 0.7) + 1e-4, rzF: R * 1.05 * Math.pow(c, 0.7) + 1e-4, rzB: R * 1.02 * Math.pow(c, 0.7) + 1e-4, n: 2.15 }); }
    mesh(loft(rings, 48), m, id, hat);
    const btn = mesh(new THREE.SphereGeometry(0.011, 12, 8), cmat(color), id, hat); btn.position.y = 0.108; btn.scale.y = 0.5;
    const bill = new THREE.CylinderGeometry(0.085, 0.085, 0.008, 28, 1, false, -Math.PI / 2, Math.PI);
    const bp = bill.attributes.position;
    for (let i = 0; i < bp.count; i++) { const x = bp.getX(i), z = bp.getZ(i); bp.setY(i, bp.getY(i) - 2.6 * x * x - 0.12 * z * z); bp.setZ(i, z * 1.12); }
    bill.computeVertexNormals();
    const b = mesh(bill, cmat(new THREE.Color(color).multiplyScalar(0.92).getHex()), id, hat); b.position.set(0, 0.008, R * 0.82); b.rotation.x = 0.12;
  };
}
export function mustache(color = 0x857565) {
  return (ch, S) => {
    const pts = [], rad = [];
    for (let k = 0; k <= 14; k++) {
      const t = k / 14, xn = t * 2 - 1, x = xn * 0.044;
      const y = S.mouthY + 0.017 - 0.013 * Math.pow(Math.abs(xn), 2.2);
      pts.push(V(x, y, surfZ(S, x, y) + 0.007));
      rad.push(0.0115 * (1 - 0.55 * Math.pow(Math.abs(xn), 1.8)) * (1 + 0.12 * Math.sin(t * 23)));
    }
    mesh(sweep(pts, rad, 10, 0.7), cmat(0xffffff, { map: TX.cropHair(new THREE.Color(color).getStyle(), '#c9c0b4', [3, 1]), rim: 1.3 }), newInkId(), ch.face, false);
  };
}
export function turtleneck(color, map) {
  return (ch) => {
    const m = clothMat(color, map);
    const rings = [[0.455, 0.072], [0.47, 0.075], [0.5, 0.071], [0.53, 0.066], [0.55, 0.07], [0.562, 0.074], [0.568, 0.068], [0.57, 0.056], [0.566, 0.05]].map(([y, r]) => ({ y: y * (ch.o.torsoH ?? 1), rx: r, rzF: r * 0.98, rzB: r }));
    const g = loft(rings, 36, { flip: false, disp: (u, v, x, y, z, i, j, th) => { const rr = Math.hypot(x, z); const d = 0.0012 * Math.cos(th * 40); return [x / rr * d, 0, z / rr * d]; } });
    mesh(g, m, newInkId(), ch.spine);
  };
}
export function crewCollar(color, map) {
  return (ch) => {
    const m = clothMat(color, map);
    const t = ch.o.torsoH ?? 1;
    const g = loft([{ y: 0.475 * t, rx: 0.075, rzF: 0.065, rzB: 0.064 }, { y: 0.49 * t, rx: 0.068, rzF: 0.062, rzB: 0.058 }, { y: 0.5 * t, rx: 0.058, rzF: 0.054, rzB: 0.05 }], 32, { flip: false });
    mesh(g, m, newInkId(), ch.spine);
  };
}
export function jacketCollar(color) {
  return (ch) => {
    const m = clothMat(color, TX.twill(new THREE.Color(color).getStyle(), [3, 1]));
    const t = ch.o.torsoH ?? 1;
    const g = loft([{ y: 0.46 * t, rx: 0.08, rzF: 0.07, rzB: 0.07, n: 2.2 }, { y: 0.49 * t, rx: 0.084, rzF: 0.073, rzB: 0.072, n: 2.2 }, { y: 0.515 * t, rx: 0.098, rzF: 0.088, rzB: 0.084, n: 2.2 }, { y: 0.52 * t, rx: 0.097, rzF: 0.086, rzB: 0.082, n: 2.2 }], 36, {
      flip: false, keep: (i, j) => Math.abs(j / 36 - 0.5) > 0.05,      // open at the zip
    });
    const me = mesh(g, m, newInkId(), ch.spine); me.material.side = THREE.DoubleSide;
  };
}
export function hiVis(ch) {
  // vest = the shirt torso's own profile pushed out 7 mm. Arm holes + V-neck are soft masks that sink the shell
  // under the shirt, so every cut edge is a smooth intersection curve (no stair-stepped dropped quads).
  const t = ch.o.torsoH ?? 1, TR = ch.TR, top = 0.475 * t;
  const at = (y) => {
    let k = 0; while (k < TR.length - 2 && TR[k + 1].y < y) k++;
    const A = TR[k], B = TR[k + 1], f = clamp((y - A.y) / (B.y - A.y), 0, 1);
    return { rx: lerp(A.rx, B.rx, f), rzF: lerp(A.rzF, B.rzF, f), rzB: lerp(A.rzB, B.rzB, f), n: lerp(A.n ?? 2, B.n ?? 2, f) };
  };
  const N = 96, rings = [];
  for (let k = 0; k <= N; k++) { const y = top * k / N; rings.push({ y, ...at(y) }); }
  // keep the texture's stripe layout (authored for the old 9-ring vest)
  const oldY = [0, 0.07, 0.16, 0.26, 0.34, 0.39, 0.43, 0.46, 0.475];
  const vOf = (i, r) => { const yn = r.y / t; let k = 0; while (k < 7 && oldY[k + 1] < yn) k++; return (k + clamp((yn - oldY[k]) / (oldY[k + 1] - oldY[k]), 0, 1)) / 8; };
  const g = loft(rings, 160, {
    flip: false, vOf,
    disp: (u, v, x, y, z, i, j, thA) => {
      const rr = Math.hypot(x, z); if (rr < 1e-4) return [0, 0, 0];
      const yn = y / t, at = Math.abs(thA);
      const a = Math.abs(at - Math.PI / 2);
      const eA = (a / 0.66) ** 2 + ((yn - 0.35) / 0.1) ** 2;                     // arm hole ellipse at each side
      const keepA = sm(0.8, 1.15, eA);
      const vw = 2 * Math.PI * Math.max(0, (yn - 0.3) * 0.62);                    // V-neck half width (radians)
      const keepV = at > Math.PI / 2 ? 1 : sm(-0.11, 0.11, at - vw);
      const m = keepA * (yn < 0.3 ? 1 : lerp(1, keepV, 0.0));   // closed front: no V cut, so no jagged sweater/vest intersection
      const front = 0.5 + 0.5 * Math.cos(thA);
      const d = lerp(-0.009, 0.0068 + 0.0025 * front * sm(0.25, 0.05, yn), m);
      const lift = 0.006 * m * sm(0.4 * t, 0.47 * t, y);
      return [x / rr * d, lift, z / rr * d];
    },
  });
  const m = cmat(0xffffff, { map: TX.vestTex(), side: THREE.DoubleSide, sss: CLOTH_SSS, rim: 1.4 });
  mesh(g, m, newInkId(), ch.spine);
}
export function makeSneaker(o = {}) {
  const g = new THREE.Group();
  const up = cmat(0xffffff, { map: TX.sneakerTex(o.color ?? 0xf1efe9, o.accent ?? 0xe2675a), rim: 1.2 });
  const L = o.len ?? 0.26, W = o.w ?? 0.052, H = o.h ?? 0.06;
  // upper: built heel -> toe along Y then rotated so +Y -> +Z (rzF = sole side, rzB = top)
  const R = [];
  for (let k = 0; k <= 12; k++) {
    const t = k / 12, y = -0.07 + t * L;
    const toe = sm(0.62, 1.0, t), heel = sm(0.15, 0.0, t);
    const r = Math.sin(Math.min(1, t * 1.05) * Math.PI * 0.5 + (t > 0.95 ? 0 : 0)) ** 0.25;
    R.push({ y, rx: W * (1 - 0.25 * heel) * (t > 0.96 ? 0.5 : 1) * (t < 0.02 ? 0.4 : 1), rzF: 0.012, rzB: (H * (1 - 0.55 * toe) - 0.0) * (t < 0.02 ? 0.4 : 1) * (t > 0.96 ? 0.55 : 1) + 0.001, n: 2.6 });
  }
  R.unshift({ y: -0.074, rx: 0.001, rzF: 0.001, rzB: 0.001 }); R.push({ y: -0.07 + L + 0.006, rx: 0.001, rzF: 0.001, rzB: 0.001 });
  const ug = loft(R, 32); ug.rotateX(Math.PI / 2); ug.translate(0, -0.055, 0);
  // after rotation: loft axis +Y -> +Z (toe forward), rzF -> sole side, rzB -> top
  const upper = mesh(ug, up, newInkId(), g);
  const sole = mesh(new THREE.BoxGeometry(1, 1, 1), cmat(o.sole ?? 0xe7e2d6, { rim: 0.6 }), newInkId(), g);
  sole.geometry = roundedSole(W * 2.15, 0.022, L + 0.016); sole.position.set(0, -0.062, -0.074);
  return g;
}
function roundedSole(w, h, l) {
  const sh = new THREE.Shape(); const r = w / 2;
  sh.moveTo(-r * 0.85, r * 0.3); sh.lineTo(-r, l * 0.55); sh.quadraticCurveTo(-r, l, 0, l); sh.quadraticCurveTo(r, l, r, l * 0.55); sh.lineTo(r * 0.85, r * 0.3); sh.quadraticCurveTo(0, -r * 0.5, -r * 0.85, r * 0.3);
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 10 });
  g.rotateX(Math.PI / 2); g.translate(0, h / 2, 0);
  return g;
}
export function makeBoot(o = {}) { return makeSneaker({ color: o.color ?? 0x6a4a30, accent: o.color ?? 0x5a3e28, sole: 0x2a221c, h: 0.075, w: 0.056, len: 0.27 }); }
