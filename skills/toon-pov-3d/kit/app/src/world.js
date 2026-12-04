// Story environment builder. Replace with your own setting!
// Uses engine/toon.js (grime, streaks, floorDirt, wear, rust, glow) and engine/util.js (Kit batcher, blob, mat4).
import * as THREE from 'three';
import { toon, glow } from './engine/toon.js';
import { Kit, mat4, blob, rng } from './engine/util.js';

export function buildWorld(scene) {
  const root = new THREE.Group();
  const R = rng(42);

  // Ground plane with painted grime + dirt pooling
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(140, 48).rotateX(-Math.PI / 2),
    toon(0x5f7d47, { grime: 0.22, grimeScale: 0.35, streak: 0, rim: 0.35 })
  );
  ground.receiveShadow = true;
  ground.userData.inkId = 1;
  root.add(ground);

  // Sample batched midground environment: low wooden deck + railing + stylised autumn lollipop trees
  const kit = new Kit();
  kit.add(new THREE.BoxGeometry(5.5, 0.16, 4.2), 0x8a6d52, mat4([0, 0.08, 0]));
  for (const x of [-2.5, 0, 2.5]) {
    kit.add(new THREE.BoxGeometry(0.14, 1.05, 0.14), 0x6b513c, mat4([x, 0.6, -2.0]));
  }
  kit.add(new THREE.BoxGeometry(5.2, 0.10, 0.12), 0x7c5f47, mat4([0, 1.08, -2.0]));

  // Distant lollipop trees & rolling hills so horizon never reads empty
  const treeColors = [0xc96c2e, 0xd99b2a, 0x9c4828, 0x5c7f3b];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + R() * 0.2;
    const dist = 14 + R() * 28;
    const tx = Math.cos(a) * dist, tz = Math.sin(a) * dist;
    const h = 3.2 + R() * 3.0;
    kit.add(new THREE.CylinderGeometry(0.22, 0.32, h, 7), 0x5d4332, mat4([tx, h / 2, tz]));
    kit.add(blob(1.4 + R() * 1.1, 2, 0.32, 2.5, i * 3.1), treeColors[i % treeColors.length], mat4([tx, h + 1.1, tz]));
  }

  const staticMesh = kit.build(toon(0xffffff, {
    vertexColors: true, grime: 0.18, grimeScale: 1.8, floorY: 0, floorH: 0.8, floorDirt: 0.28, wear: 0.12,
  }));
  root.add(staticMesh);

  // Subtle warm emissive string bulbs (HDR > 1 feeds post bloom as dusk falls)
  const bulbGeo = new THREE.SphereGeometry(0.06, 8, 6);
  const bulbMat = glow(0xffd27d, 2.4);
  for (let i = 0; i < 7; i++) {
    const x = -2.4 + i * 0.8;
    const sag = Math.sin((i / 6) * Math.PI) * 0.18;
    const b = new THREE.Mesh(bulbGeo, bulbMat);
    b.position.set(x, 2.35 - sag, -1.95);
    b.userData.inkId = -1;
    root.add(b);
  }

  scene.add(root);
  return root;
}
