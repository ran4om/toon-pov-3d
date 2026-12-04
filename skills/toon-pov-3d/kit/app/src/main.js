import * as THREE from 'three';
import { Post, assignInk } from './engine/post.js';
import { shared, updateAnchors } from './engine/toon.js';
import { createAtmos, makeSky } from './engine/atmos.js';
import { buildWorld } from './world.js';
import { Director } from './director.js';

const q = new URLSearchParams(location.search);
const [W, H] = (q.get('size') || '1080x1920').split('x').map(Number);

// Scale 1080x1920 stage uniformly when rendering at half-res (e.g. 540x960 animatics) so UI never crops
const stage = document.getElementById('stage');
stage.style.transform = `scale(${W / 1080}, ${H / 1920})`;

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
canvas.style.width = '1080px';
canvas.style.height = '1920px';
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;

await Promise.all([
  '900 40px Nunito', '800 40px Nunito', '800 40px "Nunito Sans"', '900 40px "Big Shoulders Display"',
].map((f) => document.fonts.load(f).catch(() => null)));

const [beats, timeline, lips] = await Promise.all([
  fetch('data/beats.json').then((r) => r.json()),
  fetch('data/timeline.json').then((r) => r.json()),
  fetch('data/lips.json').then((r) => r.json()),
]);

const atmos = createAtmos({ duration: beats.duration || timeline.duration || 60, mood: beats.mood || 'golden-hour' });
const scene = new THREE.Scene();
scene.add(makeSky(atmos));

const hemi = new THREE.HemisphereLight(atmos.skyFill, atmos.groundFill, 1.15 * Math.PI);
scene.add(hemi);

const sun = new THREE.DirectionalLight(atmos.sunCol, 0.85 * Math.PI);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -6; sc.right = 6; sc.top = 6; sc.bottom = -6; sc.near = 1; sc.far = 80;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
sun.shadow.radius = 4;
scene.add(sun);
scene.add(sun.target);

buildWorld(scene, atmos);

const camera = new THREE.PerspectiveCamera(92, W / H, 0.03, 9000);
scene.add(camera);

const post = new Post(renderer, W, H, {
  supersample: Number(q.get('ss') || 1.5),
  lens: Number(q.get('lens') || 0.36),
});

const director = new Director({
  scene, camera, beats, timeline, lips, atmos, post, sun, uiRoot: document.getElementById('ui'), W, H,
});
assignInk(scene);

const _cp = new THREE.Vector3(), _fw = new THREE.Vector3(), _hit = new THREE.Vector3(), _ctr = new THREE.Vector3();
const sstep = (x, a, b) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };

function frame(t, fi = 0) {
  atmos.setTime(t);
  shared.uTime.value = t;
  shared.uGlow.value = atmos.glow;
  hemi.color.copy(atmos.skyFill);
  hemi.groundColor.copy(atmos.groundFill);
  sun.color.copy(atmos.sunCol);

  director.update(t);

  // Adaptive shadow frustum: crisp close-up shadows near camera, widening when looking far down
  camera.updateMatrixWorld(true);
  camera.getWorldPosition(_cp);
  _fw.set(0, 0, -1).transformDirection(camera.matrixWorld);
  const down = sstep(-_fw.y, 0.3, 0.8);
  _hit.copy(_cp).addScaledVector(_fw, Math.min(90, Math.max(0, _cp.y) / Math.max(0.2, -_fw.y)));
  _ctr.copy(_cp).lerp(_hit, 0.5 * down);
  const size = Math.max(5.5 + 34.5 * down, _ctr.distanceTo(_cp) * (down > 0.01 ? 1 : 0) + 4);
  const dist = 30 + 90 * down;
  sun.target.position.copy(_ctr);
  sun.position.copy(_ctr).addScaledVector(atmos.sunDir, dist);
  if (sc.right !== size) {
    sc.left = -size; sc.right = size; sc.top = size; sc.bottom = -size; sc.far = dist + 70;
    sc.updateProjectionMatrix();
  }
  sun.shadow.normalBias = 0.02 * size / 5.5;
  sun.target.updateMatrixWorld();

  scene.updateMatrixWorld(true);
  updateAnchors();
  shared.uSunView.value.copy(atmos.sunDir).transformDirection(camera.matrixWorldInverse);

  const P = post.params;
  P.sunDir = atmos.sunDir;
  P.haze = atmos.haze;
  P.hazeSun = atmos.hazeSun;
  P.rayColor = atmos.sunCol;
  post.render(scene, camera, fi);
}

window.__ready = (async () => {
  await document.fonts.ready;
  director.rebuildTextures?.();
  return true;
})();
window.__seek = (t, fi) => { frame(t, fi ?? Math.round(t * (beats.fps || 30))); return true; };
window.__duration = () => director.duration;
window.__probe = (t) => director.probe(t);
window.__director = director;

if (!q.has('capture')) {
  const t0 = performance.now();
  const start = Number(q.get('t') || 0);
  const loop = () => {
    frame(start + (performance.now() - t0) / 1000);
    if (!q.has('still')) requestAnimationFrame(loop);
  };
  window.__ready.then(loop);
}
