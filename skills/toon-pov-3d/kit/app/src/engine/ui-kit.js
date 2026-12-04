// Reusable 2D overlay & 3D-phone UI kit (pure functions of t, seekable in any order).
// Safe zone (1080x1920): top >= 136px, bottom <= 1575px (18% clear), right rail x <= 930px.
// IMPORTANT: Never animate opacity on an ancestor of backdrop-filter — move with transforms only!
import * as THREE from 'three';
import { roundedBox } from './util.js';
import { toon } from './toon.js';

export const SAFE = { top: 136, bottom: 1575, right: 930, width: 1080, height: 1920 };

export function uiSpring(t, f = 2.2, z = 0.68) {
  if (t <= 0) return 0;
  const w = 2 * Math.PI * f;
  if (z >= 0.999) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
}

/** Word-timed, speaker-colored pop subtitles inside safe zone. */
export class Subtitles {
  constructor(root, { timeline, words = {}, colors = {}, styles = {} } = {}) {
    this.tl = timeline || { lines: [] };
    this.words = words;
    this.colors = colors;
    this.styles = styles;
    this.el = document.createElement('div');
    this.el.className = 'sb';
    root.appendChild(this.el);
    this._curId = null;
    this._spans = [];
    this._timings = [];
  }

  _buildLine(ln) {
    this._curId = ln.id;
    this.el.innerHTML = '';
    this.el.style.color = this.colors[ln.who] || '#ffffff';
    const W = this.words[ln.id];
    const dur = Math.max(0.05, ln.end - ln.start);
    const toks = W?.w ? W.w : (() => {
      const ps = ln.text.split(/\s+/);
      const tot = ps.reduce((a, b) => a + Math.max(2, b.length), 0);
      let acc = 0;
      return ps.map((tk) => { const d = Math.max(2, tk.length) / tot; const r = [tk, acc, acc + d]; acc += d; return r; });
    })();
    this._spans = [];
    this._timings = [];
    for (const [tk, f0, f1] of toks) {
      const sp = document.createElement('span');
      sp.className = 'w';
      if (/^[A-Z]{3,}!?$/.test(tk.replace(/[^A-Za-z!]/g, ''))) sp.classList.add('em');
      if (this.styles[ln.who]) sp.classList.add(this.styles[ln.who]);
      sp.textContent = tk;
      this.el.appendChild(sp);
      this._spans.push(sp);
      this._timings.push([ln.start + f0 * dur, ln.start + f1 * dur]);
    }
  }

  update(t, { hide = false } = {}) {
    if (hide) { this.el.style.display = 'none'; return null; }
    const ln = this.tl.lines.find((l) => t >= l.start - 0.04 && t <= l.end + 0.14);
    if (!ln) { this.el.style.display = 'none'; return null; }
    if (this._curId !== ln.id) this._buildLine(ln);
    this.el.style.display = 'block';
    for (let i = 0; i < this._spans.length; i++) {
      const [t0] = this._timings[i];
      const dt = t - t0;
      const sp = this._spans[i];
      if (dt < -0.02) {
        sp.style.opacity = '0';
        sp.style.transform = 'translateY(14px) scale(0.84)';
      } else {
        const s = uiSpring(Math.max(0.001, dt + 0.02), 4.6, 0.58);
        sp.style.opacity = String(Math.min(1, (dt + 0.02) / 0.06));
        sp.style.transform = `translateY(${((1 - s) * 14).toFixed(1)}px) scale(${(0.84 + 0.16 * s).toFixed(3)})`;
      }
    }
    return ln;
  }
}

/** Optional 3D handheld phone prop with safe canvas-state isolation (prevents letterSpacing/font leaks). */
export function makePhoneProp(drawFn, { w = 512, h = 1024 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const group = new THREE.Group();
  const body = new THREE.Mesh(roundedBox(0.076, 0.156, 0.011, 0.011, 3), toon(0x1a1b1f, { gloss: 0.4, grime: 0 }));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.146), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  screen.position.z = 0.0062;
  group.add(body, screen);

  const redraw = (t, state = {}) => {
    ctx.save();
    ctx.letterSpacing = '0px'; // explicit reset guards against Chromium canvas text-spacing state leaks
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.globalAlpha = 1;
    drawFn(ctx, w, h, t, state);
    ctx.restore();
    tex.needsUpdate = true;
  };
  return { group, screen, tex, canvas, redraw };
}
