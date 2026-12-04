// Story choreography & UI director. Pure deterministic function of t (seekable in any order).
import * as THREE from 'three';
import {
  V, K, num, vec, handQ, Blinks, Saccades,
  armSeq, driveArm, driveGaze, breathe, exKeys, driveFace, createPovCamera,
} from './engine/anim.js';
import { VisemeTrack } from './engine/visemes.js';
import { Subtitles } from './engine/ui-kit.js';
import { WORDS } from './ui-words.js';
import { buildCast } from './cast.js';

export class Director {
  constructor({ scene, camera, beats, timeline, lips, uiRoot }) {
    this.scene = scene;
    this.camera = camera;
    this.beats = beats;
    this.B = beats.beats || {};
    this.tl = timeline;
    this.lips = lips;
    this.duration = beats.duration || timeline.duration || 6.0;
    this.visemes = new VisemeTrack(timeline.lines, WORDS);
    this.cast = buildCast(scene);

    // Speaker-colored word-timed subtitles
    this.subs = new Subtitles(uiRoot, {
      timeline,
      words: WORDS,
      colors: { FRIEND: '#ffd966', POV: '#9ad0ff' },
    });

    this._buildAnim();
  }

  _buildAnim() {
    const B = this.B;
    const friendHead = () => this.cast.friend.head.getWorldPosition(V()).add(V(0, 0.15, 0));
    const sideGlance = () => V(2.4, 1.5, -1.6);

    // Continuous POV camera (unbroken take, unwrapped gaze, fear-driven breath + micro-saccades)
    this.povCam = createPovCamera({
      duration: this.duration,
      pos: [
        K(0, V(0, 1.56, 1.15)),
        K(B.turn ?? 1.6, V(0.06, 1.54, 1.08), 'slow'),
        K(B.react ?? 3.4, V(-0.04, 1.52, 1.18), 'look'),
      ],
      gaze: [
        K(0, friendHead),
        K(B.turn ?? 1.6, sideGlance, 'look'),
        K(B.react ?? 3.4, friendHead, 'snap'),
      ],
      fov: [K(0, 92), K(B.react ?? 3.4, 86, 'look')],
      fear: [K(0, 0.15), K(B.react ?? 3.4, 0.55, 'slow')],
      jolts: [[B.react ?? 3.4, -0.025, 0.02, 0.015, -0.012, 3.2, 5.5]],
    });

    // Companion animations
    this.friendBlink = new Blinks(11, [B.turn ?? 1.6, B.react ?? 3.4], { t1: this.duration + 2 });
    this.friendSac = new Saccades(17, 0.03, [0.3, 0.9], this.duration + 2);
    this.friendGaze = [
      K(0, () => this.eyeP),
      K((B.turn ?? 1.6) - 0.15, sideGlance, 'snap'),
      K(B.react ?? 3.4, () => this.eyeP, 'look'),
    ];
    this.friendEx = exKeys([
      K(0, { neutral: 0.4, worried: 0.4 }),
      K(B.turn ?? 1.6, { surprised: 0.5, worried: 0.5 }, 'snap'),
      K(B.react ?? 3.4, { scared: 0.65, worried: 0.35 }, 'look'),
    ]);
    const fl = (x, y, z) => () => this.cast.friend.root.localToWorld(V(x, y, z));
    this.friendR = armSeq([
      K(0, { p: fl(-0.24, 0.16, 0.14), c: 0.35 }),
      K(B.turn ?? 1.6, { p: fl(-0.34, 0.38, 0.32), c: 0.15, pt: 1 }, 'hand'),
      K(B.react ?? 3.4, { p: fl(-0.22, 0.36, 0.28), c: 0.25, sp: 0.18 }, 'snap'),
    ]);
    this.friendL = armSeq([
      K(0, { p: fl(0.24, 0.14, 0.12), c: 0.4 }),
      K(B.react ?? 3.4, { p: fl(0.26, 0.30, 0.24), c: 0.2, sp: 0.14 }, 'hand'),
    ]);

    // POV hands (always keep shoulders behind/below lens when looking down)
    const pl = (x, y, z) => () => this.cast.pov.root.localToWorld(V(x, y, z));
    const pq = (f, p) => () => handQ(
      V(...f).applyQuaternion(this.cast.pov.root.quaternion),
      V(...p).applyQuaternion(this.cast.pov.root.quaternion)
    );
    this.povR = armSeq([
      K(0, { p: pl(-0.22, 0.28, 0.36), q: pq([0.1, 0.7, 0.6], [-0.4, 0.3, -0.7]), c: 0.35 }),
      K(B.react ?? 3.4, { p: pl(-0.18, 0.46, 0.48), q: pq([0.05, 1, 0.1], [0, 0, -1]), c: 0.05, sp: 0.2 }, 'snap'),
    ]);
    this.povL = armSeq([
      K(0, { p: pl(0.24, 0.22, 0.32), q: pq([-0.1, 0.6, 0.7], [0.4, 0.3, -0.7]), c: 0.45 }),
    ]);
  }

  update(t) {
    this.t = t;
    this.eyeP = this.povCam.eyeAt(t);
    const { friend, pov } = this.cast;

    // Companion standing across from POV
    friend.root.position.set(0.08, 1.0, -0.55);
    friend.root.rotation.set(0, 0.05, 0);
    friend.setLegsStand(0.06);
    friend.root.updateMatrixWorld(true);
    breathe(friend, t, 0.32, 0.016, 1);
    driveGaze(friend, t, this.friendGaze, { headAmt: 0.78, spineAmt: 0.18, sac: this.friendSac });
    driveArm(friend, 0, this.friendR, t, V(-0.6, -1, -0.3));
    driveArm(friend, 1, this.friendL, t, V(0.6, -1, -0.3));
    friend.setBlink(this.friendBlink.at(t));
    driveFace(friend, t, { who: 'FRIEND', timeline: this.tl, lips: this.lips, visemes: this.visemes, exprKeys: this.friendEx });

    // POV body placed cleanly behind/below camera so shoulders/neck never clip into lens
    const look = this.povCam.lookAt(t);
    const fwd = look.clone().setY(0).normalize();
    const down = Math.max(0, -look.y);
    pov.root.position.copy(this.eyeP).add(V(0, -0.72 - down * 0.08, 0)).addScaledVector(fwd, -0.14 - down * 0.40);
    pov.root.rotation.set(0, Math.atan2(fwd.x, fwd.z), 0);
    pov.setLegsStand(0.05);
    pov.root.updateMatrixWorld(true);
    driveArm(pov, 0, this.povR, t, () => V(0.5, -1, -0.3).applyQuaternion(pov.root.quaternion), { tremble: 0.0015, seed: 21 });
    driveArm(pov, 1, this.povL, t, () => V(-0.5, -1, -0.3).applyQuaternion(pov.root.quaternion), { tremble: 0.0015, seed: 31 });

    this.scene.updateMatrixWorld(true);
    this._camState = this.povCam.apply(this.camera, t);
    this.camera.updateMatrixWorld(true);

    this.subs.update(t);
  }

  /** Diagnostic probe used by tools/lint_scene.py (fast pre-render QA). */
  probe(t) {
    this.update(t);
    const { dir, yawRate, pitch } = this._camState;
    const ln = this.tl.lines.find((l) => t >= l.start && t <= l.end) || null;
    const textWin = (this.beats.textWindows || []).find((w) => t >= w.start && t <= w.end) || null;
    return {
      t,
      pos: this.camera.position.toArray(),
      dir: dir.toArray(),
      pitchDeg: +(THREE.MathUtils.radToDeg(pitch)).toFixed(1),
      yawRateDeg: +(Math.abs(THREE.MathUtils.radToDeg(yawRate))).toFixed(1),
      speaking: ln ? ln.who : null,
      textWindow: textWin ? textWin.id : null,
    };
  }
}
