// Animation & POV cinematography toolkit: closed-form damped-spring channels (pure function of t,
// deterministic & seekable), blinks, micro-saccades, articulated hands, 2-bone leg IK, unwrapped
// pinned-angle camera gaze (no 3000 deg/s half-turn pops), character gaze/arm/face drivers, and POV camera rig.
import * as THREE from 'three';
import { vnoise3, rng } from './util.js';
import { EXN } from './chars.js';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const FALLBACK_VIS = ['A', 'E', 'O', 'I', 'U', 'L'];

// Named spring presets [frequency Hz, damping ratio z]
export const SP = {
  whip: [2.6, 0.56],
  snap: [4.0, 0.55],
  look: [2.1, 0.70],
  slow: [1.0, 0.85],
  drift: [0.5, 0.95],
  hand: [2.8, 0.62],
  grip: [4.5, 0.75],
  soft: [1.6, 0.80],
};

// closed-form unit step response of a damped spring (f in Hz, z damping ratio)
export function springR(tau, f = 2.5, z = 0.75) {
  if (tau <= 0) return 0;
  const w = TAU * f;
  if (z >= 0.999) { const x = w * tau; return 1 - Math.exp(-x) * (1 + x); }
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * tau) * (Math.cos(wd * tau) + (z * w / wd) * Math.sin(wd * tau));
}
const settled = (tau, f, z) => tau * TAU * f * Math.min(z, 1) > 9;

// key constructor: K(t, value, fOrPreset, z)
export function K(t, v, f = 2.5, z = 0.75) {
  if (typeof f === 'string') { const p = SP[f] || SP.look; return { t, v, f: p[0], z: p[1] }; }
  if (Array.isArray(f)) return { t, v, f: f[0], z: f[1] };
  return { t, v, f, z };
}

// Generic blend. keys sorted by t; ev(v) -> number[]; returns number[]
export function blend(t, keys, ev, lag = 0) {
  t -= lag;
  let n = 0;
  for (let i = 1; i < keys.length; i++) { if (keys[i].t <= t) n = i; else break; }
  let m = 0;
  for (let i = 1; i <= n; i++) { const k = keys[i]; if (settled(t - k.t, k.f, k.z)) m = i; else break; }
  const base = ev(keys[m].v).slice();
  let prev = base.slice();
  for (let i = m + 1; i <= n; i++) {
    const k = keys[i], p = ev(k.v), r = springR(t - k.t, k.f, k.z);
    for (let j = 0; j < base.length; j++) base[j] += r * (p[j] - prev[j]);
    prev = p;
  }
  return base;
}
const asArr = (v) => (typeof v === 'number' ? [v] : Array.isArray(v) ? v : [v.x, v.y, v.z]);
export const num = (t, keys, lag = 0) => blend(t, keys, (v) => [typeof v === 'function' ? v() : v], lag)[0];
export const arr = (t, keys, lag = 0) => blend(t, keys, (v) => asArr(typeof v === 'function' ? v() : v), lag);
export const vec = (t, keys, lag = 0) => { const a = blend(t, keys, (v) => asArr(typeof v === 'function' ? v() : v), lag); return V(a[0], a[1], a[2]); };
export function quat(t, keys, lag = 0) {
  let ref = null;
  const a = blend(t, keys, (v) => {
    const q = typeof v === 'function' ? v() : v;
    let c = [q.x, q.y, q.z, q.w];
    if (ref && ref[0] * c[0] + ref[1] * c[1] + ref[2] * c[2] + ref[3] * c[3] < 0) c = c.map((x) => -x);
    ref = c; return c;
  }, lag);
  return new THREE.Quaternion(a[0], a[1], a[2], a[3]).normalize();
}

// ---- noise & envelopes
export const n1 = (t, seed = 0) => vnoise3(t, seed * 17.13 + 0.5, seed * 5.71 + 0.25) * 2 - 1;
export function fbm(t, seed = 0, oct = 3) { let s = 0, a = 1, f = 1, n = 0; for (let i = 0; i < oct; i++) { s += a * n1(t * f, seed + i * 3.7); n += a; a *= 0.5; f *= 2.13; } return s / n; }
export const kick = (t, t0, amp, f = 3, decay = 5) => (t < t0 ? 0 : amp * Math.exp(-(t - t0) * decay) * Math.sin((t - t0) * f * TAU));
export const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const win = (t, a, b, fi = 0.3, fo = 0.3) => sstep(a, a + fi, t) * (1 - sstep(b, b + fo, t));

// ---- blinks & micro-saccades
export class Blinks {
  constructor(seed, cues = [], { mean = 3.4, spread = 2.0, t0 = 0, t1 = 120, mute = [] } = {}) {
    const R = rng(seed); const ts = [];
    for (let t = t0 + R() * mean; t < t1; t += mean - spread / 2 + R() * spread) { ts.push(t); if (R() < 0.12) ts.push(t + 0.26); }
    cues.forEach((c) => ts.push(c));
    ts.sort((a, b) => a - b);
    this.ts = ts.filter((t, i) => !mute.some(([a, b]) => t > a && t < b) && (i === 0 || t - ts[i - 1] > 0.2 || cues.includes(t)));
  }
  at(t) {
    let b = 0;
    for (const tb of this.ts) {
      const d = t - tb; if (d < 0) break; if (d > 0.3) continue;
      const v = d < 0.055 ? (d / 0.055) ** 1.5 : d < 0.09 ? 1 : 1 - Math.min(1, (d - 0.09) / 0.17) ** 0.7;
      b = Math.max(b, v);
    }
    return b;
  }
}

export class Saccades {
  constructor(seed, amp = 0.035, gap = [0.25, 0.9], t1 = 120) {
    const R = rng(seed); this.keys = [K(0, [0, 0], 14, 0.9)];
    for (let t = R() * 0.5; t < t1; t += gap[0] + R() * (gap[1] - gap[0])) {
      this.keys.push(K(t, [(R() * 2 - 1) * amp, (R() * 2 - 1) * amp * 0.6], 14, 0.85));
    }
  }
  at(t, lag = 0) { return blend(t, this.keys, (v) => v, lag); }
}

// ---- hands & legs
export function handQ(finger, palm) {
  const y = finger.clone().normalize().negate();
  const z = palm.clone().sub(y.clone().multiplyScalar(palm.dot(y))).normalize();
  const x = y.clone().cross(z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}
export function setFingers(hand, curls, thumb = 0.3, spread = 0.08, splay = 0) {
  const ud = hand.userData; if (!ud || !ud.fingers) return;
  const { fingers, thumb: th, side } = ud;
  fingers.forEach((f, i) => {
    const c = curls[i];
    f.base.rotation.set(-c * 1.35, 0, (i - 1.5) * (spread + splay * 0.12) * side);
    f.mid.rotation.set(-Math.min(1.25, c * 1.3 + Math.max(0, c - 0.6) * 0.2), 0, 0);
  });
  if (th) { th.tb.rotation.set(-0.2 - thumb * 0.9, 0, side * (0.75 - thumb * 0.45)); th.tm.rotation.set(-thumb * 0.7, 0, 0); }
}
export function cascade(t, keys, tremble = 0, seed = 0) {
  return [0.075, 0.05, 0.025, 0].map((lag, i) => Math.max(-0.15, num(t, keys, lag) + tremble * fbm(t * 7 + i * 1.3, seed + i)));
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
export function legIK(leg, footW, flatQW = null, toe = 0) {
  if (!leg || !leg.knee || !leg.ankle) return;
  const hip = leg.hip, par = hip.parent;
  par.updateMatrixWorld(true);
  const d = footW.clone().applyMatrix4(_m.copy(par.matrixWorld).invert()).sub(hip.position);
  const a = Math.abs(leg.knee.position.y), b = Math.abs(leg.ankle.position.y);
  hip.rotation.order = 'ZXY';
  const tz = THREE.MathUtils.clamp(Math.atan2(d.x, -d.y), -0.7, 0.7);
  const dy = -d.x * Math.sin(tz) + d.y * Math.cos(tz), dz = d.z;
  let L = Math.hypot(dy, dz); L = THREE.MathUtils.clamp(L, Math.abs(a - b) + 1e-3, (a + b) * 0.999);
  const phi = Math.atan2(dz, -dy);
  const alpha = Math.acos(THREE.MathUtils.clamp((a * a + L * L - b * b) / (2 * a * L), -1, 1));
  const beta = Math.acos(THREE.MathUtils.clamp((a * a + b * b - L * L) / (2 * a * b), -1, 1));
  hip.rotation.set(-(phi + alpha), 0, tz);
  leg.knee.rotation.set(Math.PI - beta, 0, 0);
  if (flatQW) {
    leg.knee.updateMatrixWorld(true);
    leg.knee.getWorldQuaternion(_q);
    leg.ankle.quaternion.copy(_q.invert().multiply(_q2.copy(flatQW))).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(toe, 0, 0)));
  } else leg.ankle.rotation.set(toe, 0, 0);
}

// ---- lip sync envelope & angle helpers
export function mouthEnv(lips, t, lead = 0.035) {
  if (!lips || !lips.env) return 0;
  const fps = lips.fps || 30, e = lips.env, x = (t + lead) * fps;
  let s = 0, w = 0;
  for (let k = -3; k <= 3; k++) {
    const i = Math.floor(x) + k, wt = Math.exp(-(((i - x) / 1.25) ** 2));
    s += (e[i] || 0) * wt; w += wt;
  }
  return Math.min(1, s / w);
}
export function yawPitch(localDir) { return [Math.atan2(localDir.x, localDir.z), -Math.atan2(localDir.y, Math.hypot(localDir.x, localDir.z))]; }
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---- reusable character drivers (extracted from production director)
export function armSeq(keys) {
  const split = (f) => keys.map((key) => ({ ...key, v: f(key.v) }));
  const qs = keys.map((key) => key.v.q || null);
  for (let i = 0; i < qs.length; i++) {
    if (!qs[i]) {
      let j = i - 1; while (j >= 0 && !keys[j].v.q) j--;
      if (j < 0) { j = i + 1; while (j < qs.length && !keys[j].v.q) j++; }
      qs[i] = j >= 0 && j < qs.length ? keys[j].v.q : null;
    }
  }
  let qi = 0;
  return {
    p: split((v) => v.p),
    q: split(() => qs[qi++]),
    c: split((v) => v.c ?? 0.4),
    th: split((v) => v.th ?? 0.4),
    sp: split((v) => v.sp ?? 0.08),
    pt: split((v) => v.pt ?? 0),
  };
}

export function driveArm(ch, sideIdx, seq, t, pole, { tremble = 0, seed = 0, lag = 0 } = {}) {
  const arm = ch.arms[sideIdx];
  const p = vec(t, seq.p, lag);
  if (tremble > 0) p.add(V(fbm(t * 6.5, seed), fbm(t * 6.5, seed + 2), fbm(t * 6.5, seed + 4)).multiplyScalar(tremble));
  const hasQ = seq.q.some((key) => key.v);
  const q = hasQ ? quat(t, seq.q, lag + 0.02) : null;
  arm.solve(p, typeof pole === 'function' ? pole() : pole, q);
  const curl = cascade(t, seq.c, tremble * 3, seed);
  const th = num(t, seq.th, lag + 0.03), spr = num(t, seq.sp, lag), pt = num(t, seq.pt, lag);
  const cs = curl.map((cv, j) => (j === 3 ? cv * (1 - pt) - 0.05 * pt : Math.max(cv, 0.9 * pt)));
  setFingers(arm.hand, cs, Math.max(th, 0.6 * pt), spr);
}

export function driveGaze(ch, t, keys, { headAmt = 0.75, spineAmt = 0.22, extra = null, sac = null, eyeAmt = 1, headMax = 1.2 } = {}) {
  if (!ch._gk) {
    ch._gk = {
      eye: keys.map((key) => K(key.t - 0.05, key.v, key.f * 2.4, 0.9)),
      spine: keys.map((key) => K(key.t + 0.1, key.v, key.f * 0.55, 0.85)),
    };
  }
  const tgtH = vec(t, keys), tgtE = vec(t, ch._gk.eye), tgtS = vec(t, ch._gk.spine);
  const ex = extra ? extra(t) : { sx: 0, sy: 0, sz: 0, hx: 0, hy: 0, hz: 0 };
  ch.spine.rotation.order = 'YXZ'; ch.head.rotation.order = 'YXZ';
  ch.root.updateMatrixWorld(true);
  const sp = ch.spine.parent.worldToLocal(tgtS.clone()).sub(ch.spine.position);
  const [sy] = yawPitch(sp);
  ch.spine.rotation.set(ex.sx, THREE.MathUtils.clamp(sy, -1.2, 1.2) * spineAmt + ex.sy, ex.sz);
  ch.spine.updateMatrixWorld(true);
  const hp = ch.head.parent.worldToLocal(tgtH.clone()).sub(ch.head.position.clone().add(V(0, 0.16, 0)));
  const [hy, hpit] = yawPitch(hp);
  ch.head.rotation.set(
    THREE.MathUtils.clamp(hpit * 0.8, -0.7, 0.75) + ex.hx,
    THREE.MathUtils.clamp(hy * headAmt / (1 - spineAmt * 0.6), -headMax, headMax) + ex.hy,
    ex.hz
  );
  ch.head.updateMatrixWorld(true);
  const eT = tgtE.clone();
  if (sac) {
    const s = sac.at(t);
    const dist = eT.distanceTo(ch.head.getWorldPosition(V()));
    eT.add(V(s[0] * dist, s[1] * dist, 0));
  }
  ch.lookEyes(eT, eyeAmt);
}

export function breathe(ch, t, rate = 0.28, amp = 0.015, seed = 0) {
  const b = Math.sin(t * rate * TAU + seed) * 0.5 + 0.5;
  if (!ch._sh) ch._sh = ch.arms.map((a) => a.root.position.clone());
  ch.arms.forEach((a, i) => { a.root.position.copy(ch._sh[i]).add(V(0, b * amp * 0.5, 0)); });
  ch.chest.rotation.x = -b * amp * 0.6;
  return b;
}

export function exKeys(list) {
  return list.map((key) => ({ ...key, v: EXN.map((n) => key.v[n] || 0) }));
}

export function driveFace(ch, t, { who, timeline, lips, visemes, exprKeys, gasp = 0, brow = 0, lids = 0, pupil = null } = {}) {
  const ln = timeline?.lines?.find((l) => l.who === who && t >= (l.pre_start ?? l.start) - 0.08 && t <= l.end + 0.1);
  const m = ln ? mouthEnv(lips, t) : 0;
  if (ch.setExpression && exprKeys) {
    const w = arr(t, exprKeys);
    const acc = { bUpL: 0, bUpR: 0, bTilt: 0, bKnit: 0, lid: 0, lidTilt: 0, lower: 0, smile: 0, cheek: 0, pupil: 1 };
    EXN.forEach((n, i) => {
      const a = w[i]; if (Math.abs(a) < 1e-3) return;
      ch.setExpression(n, a);
      for (const kk in acc) acc[kk] += kk === 'pupil' ? ch.st.expr.pupil - 1 : ch.st.expr[kk];
    });
    ch.st.expr = acc;
  }
  if (ch.setBrows) ch.setBrows({ up: brow + m * 0.22 * (0.6 + 0.4 * n1(t * 3, (who || '').length)), tilt: 0, knit: 0 });
  if (ch.setLids) ch.setLids(lids, 0);
  if (ch.setPupil) ch.setPupil(pupil);
  let clos = 0;
  if (ch.setMouthShape) {
    const vs = ln && visemes ? visemes.at(ln.id, t) : null;
    if (vs && (m > 0.02 || vs.closure > 0)) {
      const amt = vs.closure > 0 ? 1 : Math.min(1, (vs.v === 'L' || vs.v === 'S' ? 0.6 : 0.42) + m * 1.1);
      ch.setMouthShape(vs.shape, amt);
      clos = vs.closure;
    } else if (m > 0.03) {
      const h = Math.abs(Math.sin(Math.floor(t * 7) * 12.9898 + (who || '').length * 78.233) * 43758.5453) % 1;
      ch.setMouthShape(FALLBACK_VIS[Math.floor(h * FALLBACK_VIS.length)], Math.min(1, 0.25 + m * 1.1));
    } else if (gasp > 0.04) ch.setMouthShape('O', Math.min(1, gasp * 1.6));
    else ch.setMouthShape(null);
  }
  ch.setMouth(Math.min(1, m * (0.82 + 0.18 * n1(t * 9, (who || '').length))) * (1 - 0.85 * clos));
}

// ---- POV camera rig: unwrapped pinned-angle gaze, integrated fear breathing, tremor, saccades, jolts, turn-roll
export function camLookDir(eyePos, gazeKeys, t, lag = 0) {
  let ref = null;
  const ev = (v) => {
    const d = (typeof v === 'function' ? v() : v).clone().sub(eyePos).normalize();
    let yaw = Math.atan2(d.x, d.z);
    const pit = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
    if (ref !== null) {
      let dl = wrap(yaw - ref);
      if (v.turn && Math.abs(dl) > 2.0 && Math.sign(dl) !== v.turn) dl += TAU * v.turn;
      yaw = ref + dl;
    }
    ref = yaw;
    return [yaw, pit];
  };
  const [yaw, pit] = blend(t, gazeKeys, ev, lag);
  return V(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit));
}

export function createPovCamera({ pos, gaze, fov = [K(0, 96)], roll = [K(0, 0)], fear = [K(0, 0.15)], jolts = [], duration = 60, seed = 7 }) {
  const sac = new Saccades(seed, 0.016, [0.35, 1.1], duration + 5);
  // pre-integrate breath phase at 60 Hz so frequency changes smoothly with fear
  const steps = Math.ceil((duration + 4) * 60);
  const breath = new Float32Array(steps);
  let ph = 0;
  for (let i = 0; i < steps; i++) {
    breath[i] = ph;
    ph += (0.24 + 0.42 * num(i / 60, fear)) / 60;
  }
  return {
    eyeAt: (t) => vec(t, pos),
    lookAt: (t, lag = 0) => camLookDir(vec(t, pos), gaze, t, lag),
    apply(camera, t, { inheritQ = null, inheritAmt = 0, extraY = 0 } = {}) {
      const eyeP = vec(t, pos);
      const f = num(t, fear);
      const dir = camLookDir(eyeP, gaze, t, 0);
      const dirPrev = camLookDir(eyeP, gaze, t, 1 / 30);
      let yaw = Math.atan2(-dir.x, -dir.z), pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
      const yawRate = wrap(yaw - Math.atan2(-dirPrev.x, -dirPrev.z)) * 30;
      const bi = t * 60, idx = Math.min(steps - 2, Math.max(0, Math.floor(bi)));
      const bph = (breath[idx] + (breath[idx + 1] - breath[idx]) * (bi - idx)) * TAU;
      const bVal = Math.sin(bph), bAmp = 0.004 + 0.009 * f;
      let jp = 0, jr = 0, jy = 0, jd = 0;
      for (const [t0, p, r, yw, dy, freq, dc] of jolts) {
        if (t < t0 || t > t0 + 2.5) continue;
        const kk = kick(t, t0, 1, freq ?? 3, dc ?? 5);
        jp += p * kk; jr += r * kk; jy += yw * kk; jd += dy * kk;
      }
      const pOut = eyeP.clone().add(V(0, bVal * bAmp + jd + extraY, 0));
      const curFov = num(t, fov), drift = 1 / Math.sqrt(96 / curFov);
      pOut.add(V(fbm(t * 0.35, 1), fbm(t * 0.35, 2), fbm(t * 0.35, 3)).multiplyScalar(0.012));
      const s = sac.at(t), tr = (0.0012 + 0.004 * f * f) * drift;
      yaw += fbm(t * 0.3, 4) * 0.018 * drift + fbm(t * 9, 5) * tr + s[0] * (0.5 + f) * drift + jy;
      pitch += fbm(t * 0.3, 6) * 0.014 * drift + fbm(t * 9, 7) * tr + s[1] * (0.5 + f) * drift + jp + bVal * 0.004 * f;
      const rOut = num(t, roll) + THREE.MathUtils.clamp(-yawRate * 0.025, -0.12, 0.12) + fbm(t * 0.25, 8) * 0.02 + jr + fbm(t * 8, 9) * tr * 0.5;
      camera.position.copy(pOut);
      camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, rOut, 'YXZ'));
      if (inheritQ && inheritAmt > 0) camera.quaternion.premultiply(new THREE.Quaternion().slerp(inheritQ, inheritAmt));
      camera.fov = curFov;
      camera.updateProjectionMatrix();
      return { eyeP, dir, yawRate, pitch, yaw };
    },
  };
}
