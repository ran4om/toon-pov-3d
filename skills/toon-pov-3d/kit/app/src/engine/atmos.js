// Shared atmosphere / lighting clock + procedural painted toon sky dome (gradient, drifting 2-layer clouds, haloed sun).
// Configure duration, sun azimuth/elevation arc, and mood preset ('golden-hour' | 'overcast' | 'dusk' | 'daylight').
import * as THREE from 'three';
import { shared } from './toon.js';

const lin = (hex) => new THREE.Color(hex);

export const MOODS = {
  'golden-hour': {
    az: 70, el0: 14.5, el1: 9.0, glow0: 0.35, glow1: 1.0,
    sun: [0xffd9a8, 0xffb877],
    skyFill: [0xb8c6dc, 0xa9b3d0], groundFill: [0xb59a7c, 0xa98466],
    zenith: [0x3f78c4, 0x3a62ad], mid: [0x84aedb, 0x8aa2cf],
    horizon: [0xe9dcc8, 0xeccdb0], horizonSun: [0xffd59a, 0xffb070],
    haze: [0xd9d3c6, 0xd8c7b4], hazeSun: [0xffd8a0, 0xffbb7c],
  },
  overcast: {
    az: 55, el0: 32, el1: 28, glow0: 0.2, glow1: 0.35,
    sun: [0xe6e0d4, 0xd8d2c8],
    skyFill: [0xaeb6c2, 0xa2abb8], groundFill: [0x8c877c, 0x827d72],
    zenith: [0x768599, 0x6c7b8f], mid: [0xa6b0bc, 0x9ca6b3],
    horizon: [0xcfd2d4, 0xc7cacd], horizonSun: [0xdedbd2, 0xd5d1c6],
    haze: [0xc6c8ca, 0xbec1c4], hazeSun: [0xd4d2ca, 0xcbc8bf],
  },
  dusk: {
    az: 75, el0: 8.0, el1: 2.5, glow0: 0.7, glow1: 1.35,
    sun: [0xffa968, 0xe86c48],
    skyFill: [0x6d7aa8, 0x454f7a], groundFill: [0x70584e, 0x4a3936],
    zenith: [0x22366e, 0x121d42], mid: [0x5d6699, 0x3b4070],
    horizon: [0xd99b7c, 0xb56658], horizonSun: [0xff9e62, 0xe36244],
    haze: [0x9e8482, 0x6f5866], hazeSun: [0xeb986c, 0xc26750],
  },
  daylight: {
    az: 60, el0: 42, el1: 38, glow0: 0.05, glow1: 0.1,
    sun: [0xfff2dc, 0xffebd0],
    skyFill: [0xbad2ee, 0xb4cce8], groundFill: [0xa89b84, 0xa4967e],
    zenith: [0x3878cc, 0x3673c4], mid: [0x82b4e6, 0x80b0e2],
    horizon: [0xe0e8ec, 0xe2e4e4], horizonSun: [0xfff0d2, 0xffe8c2],
    haze: [0xd2dce2, 0xd4d9dc], hazeSun: [0xf7e7ca, 0xf2dfc0],
  },
};

export function createAtmos({ duration = 60, mood = 'golden-hour', overrides = {} } = {}) {
  const base = { ...(MOODS[mood] || MOODS['golden-hour']), ...overrides };
  const P = {};
  for (const k of ['sun', 'skyFill', 'groundFill', 'zenith', 'mid', 'horizon', 'horizonSun', 'haze', 'hazeSun']) {
    P[k] = [lin(base[k][0]), lin(base[k][1])];
  }
  const az = THREE.MathUtils.degToRad(base.az);
  const ATMOS = {
    t: 0, k: 0, duration,
    sunDir: new THREE.Vector3(),
    sunCol: new THREE.Color(),
    skyFill: new THREE.Color(), groundFill: new THREE.Color(),
    zenith: new THREE.Color(), mid: new THREE.Color(), horizon: new THREE.Color(), horizonSun: new THREE.Color(),
    haze: new THREE.Color(), hazeSun: new THREE.Color(),
    glow: base.glow0,
    setTime(t) {
      const k = THREE.MathUtils.clamp(t / Math.max(0.001, duration), 0, 1);
      ATMOS.t = t; ATMOS.k = k;
      const el = THREE.MathUtils.degToRad(base.el0 + (base.el1 - base.el0) * k);
      ATMOS.sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
      for (const key of Object.keys(P)) {
        const tgt = key === 'sun' ? ATMOS.sunCol : ATMOS[key];
        tgt.copy(P[key][0]).lerp(P[key][1], k);
      }
      ATMOS.glow = THREE.MathUtils.lerp(base.glow0, base.glow1, THREE.MathUtils.smoothstep(k, 0.05, 0.95));
      return ATMOS;
    },
  };
  ATMOS.setTime(0);
  return ATMOS;
}

export function makeSky(atmos) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: {
      uSun: { value: atmos.sunDir }, uTime: shared.uTime,
      uZen: { value: atmos.zenith }, uMid: { value: atmos.mid },
      uHor: { value: atmos.horizon }, uHorSun: { value: atmos.horizonSun },
      uSunCol: { value: atmos.sunCol }, uHaze: { value: atmos.haze },
    },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`varying vec3 vD; uniform vec3 uSun, uZen, uMid, uHor, uHorSun, uSunCol, uHaze; uniform float uTime;
      float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
      float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*n2(p); p=p*2.03+vec2(1.3,7.1); a*=0.5; } return s; }
      void main(){
        vec3 d = normalize(vD);
        float h = d.y;
        vec3 sunH = normalize(vec3(uSun.x, 0.0, uSun.z));
        float az = max(dot(normalize(vec3(d.x,0.0,d.z)+1e-5), sunH), 0.0);
        float s = dot(d, uSun);
        vec3 hor = mix(uHor, uHorSun, pow(az, 2.5) * 0.85);
        vec3 c = mix(hor, uMid, smoothstep(0.0, 0.22, h));
        c = mix(c, uZen, smoothstep(0.18, 0.85, h));
        c = mix(c, uHorSun, pow(max(s,0.0), 18.0) * 0.55);
        c = mix(c, uHaze, 1.0 - smoothstep(-0.02, 0.06, h));
        if (h > 0.0) {
          float k = 1.0 / (h + 0.09);
          vec2 p = d.xz * k;
          vec2 wind = vec2(uTime * 0.010, uTime * 0.004);
          vec2 sun2 = normalize(uSun.xz * (1.0/(uSun.y+0.09)) - p + 1e-4);
          vec2 cp = p * 0.55 + wind;
          float base = fbm(cp) - 0.08 * fbm(cp * 4.0);
          float cov = smoothstep(0.50, 0.56, base) * smoothstep(0.0, 0.12, h);
          float toward = fbm(cp + sun2 * 0.06);
          float lit = smoothstep(-0.01, 0.03, base - toward);
          float thick = smoothstep(0.56, 0.72, base);
          vec3 shade = mix(vec3(0.62, 0.58, 0.68), uHor, 0.25);
          vec3 litC = mix(vec3(1.0, 0.95, 0.88), uSunCol * 1.15, 0.5);
          vec3 cc = mix(shade, mix(vec3(0.86,0.80,0.80), litC, 0.6), 1.0 - thick*0.75);
          cc = mix(cc, litC * 1.12, lit * 0.85);
          float rim = smoothstep(0.50, 0.515, base) * (1.0 - smoothstep(0.515, 0.54, base));
          cc *= 1.0 - rim * 0.12;
          float far = smoothstep(0.03, 0.25, h);
          cc = mix(mix(hor, uHaze, 0.4), cc, far * 0.85 + 0.15);
          c = mix(c, cc, cov);
          vec2 wp = vec2(p.x * 0.35 + p.y * 0.12, p.y * 1.6) * 0.9 + wind * 1.6 + 7.0;
          float ci = smoothstep(0.55, 0.78, fbm(wp)) * smoothstep(0.04, 0.3, h) * (1.0 - cov);
          c = mix(c, mix(vec3(0.97,0.92,0.88), uHorSun * 1.1, 0.35 + 0.5*az), ci * 0.45);
        }
        float ang = acos(clamp(s,-1.0,1.0));
        float disc = 1.0 - smoothstep(0.030, 0.034, ang);
        float halo1 = (1.0 - smoothstep(0.034, 0.075, ang)) * 0.55;
        float halo2 = (1.0 - smoothstep(0.075, 0.19, ang)) * 0.22;
        c = mix(c, mix(c, uHorSun * 1.3, 0.7), halo2);
        c = mix(c, vec3(1.25, 1.12, 0.92), halo1);
        c = mix(c, vec3(3.2, 2.7, 2.0), disc);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(6000, 48, 24), mat);
  m.userData.inkId = -1;
  m.userData.noND = true;
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}
