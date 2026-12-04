// Story cast definitions. Customise appearance, fabrics, hair, and hats per story.
import {
  Character, clothMat, facePainter, noseButton, hairPuffs, turtleneck, makeSneaker,
} from './engine/chars.js';
import * as TX from './engine/charTex.js';

export function buildCast(scene) {
  // First-person POV body: head hidden, neck sealed with a collar dome so looking down never shows a hole
  const pov = Character.pov({
    skin: 0xe7b08a,
    shirtColor: '#2f62c4',
    cuffColor: '#2552ab',
    pantsColor: '#3b3f47',
  });
  scene.add(pov.root);

  // Example companion character (chunky expressive proportions, painted skin + cable-knit sweater)
  const skin = 0x8d5a3b;
  const friend = new Character({
    skin,
    headScale: 1.14,
    headShape: { RX: 0.106, RZF: 0.099, jaw: 0.24, nMax: 2.25 },
    facePaint: facePainter({ skin, blush: 0xc4554a, blushAmt: 0.28 }),
    eyeR: 0.041, eyeX: 0.047, iris: 0x4a2a18, irisAng: 0.66, lash: 0.085, flicks: true,
    browColor: 0x140c09, browT: 0.0088, browLen: 0.054, browArch: 0.009, browY: -0.0065,
    mouthW: 0.025, earring: true,
    hair: hairPuffs(0x1a110d, 0x7a5238),
    nose: (ch, S) => noseButton(ch, S, { k: 1.0 }),
    shirtMap: TX.cableKnit('#d9a23a', [4, 2]), shirt: 0xffffff,
    sleeveMap: TX.cableKnit('#d9a23a', [2, 3]), hem: 1,
    cuffMat: clothMat(0xffffff, TX.ribKnit('#c4902c', [10, 1])), cuffLen: 0.05, cuffR: 0.82,
    collar: turtleneck(0xffffff, TX.ribKnit('#d4a03a', [14, 2])),
    pantsMat: clothMat(0xffffff, TX.denim('#4a6fa8')), rolledHem: true,
    shoe: makeSneaker, shoeOpts: { color: 0xf3f0e8, accent: 0xe2675a },
    armR: 0.074, legR: 0.10, chestK: 1.1, width: 1.1,
  });
  scene.add(friend.root);

  return { pov, friend };
}
