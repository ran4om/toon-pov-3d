// Character surfacing: hand-painted canvas textures for the cast (fabric, hair, eyes, gear).
// Everything is seeded (util.rng) so frames are deterministic. Loft UVs: u wraps around the body with the
// FRONT at u = 0.5, v runs bottom (0) -> top (1). Canvas y = 0 is the TOP of the texture (flipY).
import * as THREE from 'three';
import { canvasTex, rng } from './util.js';

const hex = (c) => '#' + new THREE.Color(c).getHexString();
function shade(c, k) { const x = new THREE.Color(c); x.multiplyScalar(k); return '#' + x.getHexString(); }
function mixc(a, b, t) { const x = new THREE.Color(a).lerp(new THREE.Color(b), t); return '#' + x.getHexString(); }
const CACHE = new Map();
const memo = (key, f) => { if (!CACHE.has(key)) CACHE.set(key, f()); return CACHE.get(key); };

function speckle(c, w, h, n, col, a, r, s = 1) {
  const R = rng(s); c.fillStyle = col;
  for (let i = 0; i < n; i++) { c.globalAlpha = R() * a; c.fillRect(R() * w, R() * h, r, r); }
  c.globalAlpha = 1;
}

// ---- chunky cable knit (Maya's sweater). One tile = 2 cable columns + moss stitch between.
export function cableKnit(base, repeat = [3, 3]) {
  return memo('cable' + base + repeat, () => canvasTex(512, 512, (c, w, h) => {
    const dk = shade(base, 0.62), lt = mixc(base, '#fff6dc', 0.32), mid = shade(base, 0.82);
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    // background stockinette Vs
    const cw = 16, rh = 14;
    for (let y = -rh; y < h + rh; y += rh) for (let x = 0; x < w; x += cw) {
      c.strokeStyle = dk; c.lineWidth = 3; c.globalAlpha = 0.45;
      c.beginPath(); c.moveTo(x + 1, y); c.quadraticCurveTo(x + cw * 0.25, y + rh * 0.9, x + cw / 2, y + rh); c.quadraticCurveTo(x + cw * 0.75, y + rh * 0.9, x + cw - 1, y); c.stroke();
      c.strokeStyle = lt; c.lineWidth = 2; c.globalAlpha = 0.35;
      c.beginPath(); c.moveTo(x + 3, y + 2); c.quadraticCurveTo(x + cw * 0.3, y + rh * 0.7, x + cw / 2 - 1, y + rh - 2); c.stroke();
    }
    c.globalAlpha = 1;
    // two rope cables per tile
    for (const cx of [128, 384]) {
      const W = 92;
      c.fillStyle = dk; c.globalAlpha = 0.55; c.fillRect(cx - W / 2 - 10, 0, 8, h); c.fillRect(cx + W / 2 + 2, 0, 8, h); c.globalAlpha = 1;
      c.fillStyle = mid; c.fillRect(cx - W / 2, 0, W, h);
      const P = 128; // twist period: strands cross one way, then the other, every half period
      const strand = (y0, k) => {
        c.save(); c.beginPath(); c.rect(cx - W / 2, y0, W, P / 2); c.clip();
        const g = c.createLinearGradient(cx - k, y0, cx + k, y0 + P / 2);
        g.addColorStop(0, shade(base, 0.72)); g.addColorStop(0.45, lt); g.addColorStop(1, shade(base, 0.78));
        c.fillStyle = g; c.strokeStyle = dk; c.lineWidth = 4;
        c.beginPath(); c.moveTo(cx - k, y0 - 4); c.bezierCurveTo(cx - k, y0 + P * 0.25, cx + k, y0 + P * 0.25, cx + k, y0 + P / 2 + 4);
        c.lineTo(cx + k * 0.2, y0 + P / 2 + 4); c.bezierCurveTo(cx + k * 0.2, y0 + P * 0.3, cx - k * 0.2, y0 + P * 0.2, cx - k * 0.2, y0 - 4); c.closePath();
        c.fill(); c.stroke();
        c.strokeStyle = shade(base, 0.68); c.lineWidth = 2; c.globalAlpha = 0.5;
        for (let s = 0; s < 6; s++) { const yy = y0 + s * P / 12; const xx = cx + (-k + 2 * k * (s / 6)) * 0.7; c.beginPath(); c.moveTo(xx - 7, yy); c.lineTo(xx, yy + 5); c.lineTo(xx + 7, yy); c.stroke(); }
        c.globalAlpha = 1; c.restore();
      };
      for (let y0 = -P; y0 < h + P; y0 += P) { strand(y0, W * 0.5); strand(y0 + P / 2, -W * 0.5); }
    }
    speckle(c, w, h, 2500, shade(base, 0.5), 0.18, 2, 7);
    speckle(c, w, h, 1200, '#fff3d0', 0.12, 2, 8);
  }, { repeat }));
}

// ---- rib knit (cuffs, collars, hems): vertical ribs
export function ribKnit(base, repeat = [8, 1]) {
  return memo('rib' + base + repeat, () => canvasTex(128, 64, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      const g = c.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, shade(base, 0.62)); g.addColorStop(0.35, mixc(base, '#ffffff', 0.18)); g.addColorStop(0.7, base); g.addColorStop(1, shade(base, 0.62));
      c.fillStyle = g; c.fillRect(x, 0, 16, h);
    }
    for (let y = 0; y < h; y += 8) { c.strokeStyle = shade(base, 0.7); c.globalAlpha = 0.3; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    c.globalAlpha = 1;
  }, { repeat }));
}

// ---- brushed fleece (Sam's hoodie): soft mottling + faint pills
export function fleece(base, repeat = [2, 2]) {
  return memo('fleece' + base + repeat, () => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    const R = rng(3);
    for (let i = 0; i < 60; i++) { const g = c.createRadialGradient(0, 0, 0, 0, 0, 40); const x = R() * w, y = R() * h; c.save(); c.translate(x, y); g.addColorStop(0, R() > 0.5 ? shade(base, 0.86) : mixc(base, '#ffffff', 0.08)); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.globalAlpha = 0.35; c.fillRect(-40, -40, 80, 80); c.restore(); }
    c.globalAlpha = 1;
    speckle(c, w, h, 3000, shade(base, 0.6), 0.2, 1.5, 4);
    speckle(c, w, h, 900, '#ffffff', 0.12, 2, 5);
  }, { repeat }));
}

// ---- twill (work jacket, work pants)
export function twill(base, repeat = [3, 3], strength = 1) {
  return memo('twill' + base + repeat + strength, () => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    c.strokeStyle = shade(base, 0.7); c.lineWidth = 1.6; c.globalAlpha = 0.35 * strength;
    for (let i = -h; i < w; i += 5) { c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke(); }
    c.strokeStyle = mixc(base, '#ffffff', 0.2); c.globalAlpha = 0.2 * strength;
    for (let i = -h + 2; i < w; i += 5) { c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke(); }
    c.globalAlpha = 1;
    speckle(c, w, h, 1500, shade(base, 0.55), 0.18 * strength, 2, 9);
  }, { repeat }));
}

// ---- denim: blue twill with white weft flecks and fading on the thigh fronts (u = 0.5)
export function denim(base, repeat = [1, 1]) {
  return memo('denim' + base + repeat, () => canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    const fade = c.createLinearGradient(0, 0, w, 0);
    fade.addColorStop(0.25, 'rgba(255,255,255,0)'); fade.addColorStop(0.5, 'rgba(210,225,245,0.28)'); fade.addColorStop(0.75, 'rgba(255,255,255,0)');
    c.fillStyle = fade; c.fillRect(0, 0, w, h);
    c.strokeStyle = shade(base, 0.62); c.lineWidth = 1.5; c.globalAlpha = 0.45;
    for (let i = -h; i < w; i += 4) { c.beginPath(); c.moveTo(i, h); c.lineTo(i + h * 0.6, 0); c.stroke(); }
    c.globalAlpha = 1;
    speckle(c, w, h, 5000, '#e8eef8', 0.22, 1.5, 11);
    // outer side seam (u = 0.25/0.75) with orange topstitch
    for (const u of [0.0, 1.0]) { c.fillStyle = shade(base, 0.6); c.fillRect(u * w - 5, 0, 10, h); }
    c.strokeStyle = '#d08a3a'; c.setLineDash([7, 5]); c.lineWidth = 2;
    for (const x of [8, w - 8]) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    c.setLineDash([]);
  }, { repeat }));
}

// ---- curly hair: packed coils with warm highlights (Maya)
export function curlHair(base, hi, repeat = [4, 3]) {
  return memo('curl' + base + hi + repeat, () => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    const R = rng(21);
    for (let i = 0; i < 520; i++) {
      const x = R() * w, y = R() * h, r = 5 + R() * 7, a0 = R() * 6.28;
      for (const [dx, dy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
        c.strokeStyle = shade(base, 0.45); c.lineWidth = 3.2; c.globalAlpha = 0.7;
        c.beginPath(); c.arc(x + dx, y + dy, r, a0, a0 + 4.2); c.stroke();
        c.strokeStyle = R() > 0.55 ? hi : mixc(base, hi, 0.45); c.lineWidth = 1.6; c.globalAlpha = 0.55;
        c.beginPath(); c.arc(x + dx - 0.8, y + dy - 0.8, r * 0.8, a0 + 3.6, a0 + 5.1); c.stroke();
      }
    }
    c.globalAlpha = 1;
  }, { repeat }));
}
// ---- short crop / buzz (helper, operator): directional fine strokes
export function cropHair(base, hi, repeat = [6, 3]) {
  return memo('crop' + base + hi + repeat, () => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    const R = rng(33);
    for (let i = 0; i < 2600; i++) {
      const x = R() * w, y = R() * h, l = 4 + R() * 6;
      c.strokeStyle = R() > 0.7 ? hi : shade(base, 0.55); c.globalAlpha = 0.5; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 2, y + l); c.stroke();
    }
    c.globalAlpha = 1;
  }, { repeat }));
}

// ---- iris disc: radial fibres, dark limbal ring, pupil, twin catchlights baked in as backup
export function irisTex(color, opts = {}) {
  return memo('iris' + color + JSON.stringify(opts), () => canvasTex(256, 256, (c, w, h) => {
    const cx = w / 2, cy = h / 2, R0 = w / 2;
    const g = c.createRadialGradient(cx, cy - 10, 10, cx, cy, R0);
    g.addColorStop(0, mixc(color, '#ffd9a0', 0.35)); g.addColorStop(0.55, hex(color)); g.addColorStop(0.9, shade(color, 0.55)); g.addColorStop(1, '#100806');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    const Rr = rng(5);
    for (let i = 0; i < 140; i++) { const a = Rr() * 6.283, r0 = R0 * 0.4, r1 = R0 * (0.75 + Rr() * 0.2); c.strokeStyle = Rr() > 0.5 ? mixc(color, '#ffe2b0', 0.45) : shade(color, 0.6); c.globalAlpha = 0.45; c.lineWidth = 2; c.beginPath(); c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); c.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); c.stroke(); }
    c.globalAlpha = 1;
    c.strokeStyle = '#120a07'; c.lineWidth = 12; c.beginPath(); c.arc(cx, cy, R0 - 6, 0, 6.283); c.stroke();
  }));
}

// ---- hi-vis vest (helper). Non-repeating loft UV: front u=0.5, back u=0/1, v bottom->top.
export function vestTex() {
  return memo('vest', () => canvasTex(1024, 512, (c, w, h) => {
    const org = '#f26a12';
    c.fillStyle = org; c.fillRect(0, 0, w, h);
    // mesh weave
    c.fillStyle = 'rgba(120,40,0,0.18)';
    for (let y = 0; y < h; y += 6) for (let x = (y / 6) % 2 * 3; x < w; x += 6) c.fillRect(x, y, 2, 2);
    const strip = (y0, hh) => {      // reflective tape: silver with micro-bead sheen + stitched edges
      const g = c.createLinearGradient(0, y0, 0, y0 + hh); g.addColorStop(0, '#c9d0d6'); g.addColorStop(0.45, '#f4f7f9'); g.addColorStop(1, '#aeb6bd');
      c.fillStyle = g; c.fillRect(0, y0, w, hh);
      c.strokeStyle = '#7d858c'; c.setLineDash([6, 4]); c.lineWidth = 2;
      c.beginPath(); c.moveTo(0, y0 + 4); c.lineTo(w, y0 + 4); c.moveTo(0, y0 + hh - 4); c.lineTo(w, y0 + hh - 4); c.stroke(); c.setLineDash([]);
    };
    const vstrip = (x0, ww) => {
      const g = c.createLinearGradient(x0, 0, x0 + ww, 0); g.addColorStop(0, '#c9d0d6'); g.addColorStop(0.45, '#f4f7f9'); g.addColorStop(1, '#aeb6bd');
      c.fillStyle = g; c.fillRect(x0, 0, ww, h * 0.62);
      c.strokeStyle = '#7d858c'; c.setLineDash([6, 4]); c.lineWidth = 2;
      c.beginPath(); c.moveTo(x0 + 4, 0); c.lineTo(x0 + 4, h * 0.62); c.moveTo(x0 + ww - 4, 0); c.lineTo(x0 + ww - 4, h * 0.62); c.stroke(); c.setLineDash([]);
    };
    // vertical braces over the shoulders (front + back), then the two hoops
    for (const u of [0.41, 0.59, 0.09, 0.91]) vstrip(u * w - 18, 36);
    strip(h * 0.62, 38); strip(h * 0.78, 38);
    // front zip + placket
    c.fillStyle = '#c6520c'; c.fillRect(w * 0.5 - 9, 0, 18, h);
    c.fillStyle = '#3a3c40'; for (let y = 0; y < h; y += 6) c.fillRect(w * 0.5 - 3, y, 6, 3);
    // chest pocket with pen + ID badge clip
    c.fillStyle = '#d9590e'; c.fillRect(w * 0.37, h * 0.18, 70, 60); c.strokeStyle = '#a3420a'; c.lineWidth = 3; c.strokeRect(w * 0.37, h * 0.18, 70, 60);
    c.fillStyle = '#20232a'; c.fillRect(w * 0.37 + 14, h * 0.1, 6, 40);
    // grime toward the hem
    const gg = c.createLinearGradient(0, h, 0, h * 0.6); gg.addColorStop(0, 'rgba(70,40,15,0.35)'); gg.addColorStop(1, 'rgba(70,40,15,0)'); c.fillStyle = gg; c.fillRect(0, h * 0.6, w, h * 0.4);
    speckle(c, w, h, 2500, '#4a2508', 0.25, 2.5, 41);
  }));
}

// ---- work jacket torso: twill + zip + chest pockets + yoke seam + optional name patch
export function jacketTex(base, opts = {}) {
  const badge = opts.badge ?? '';
  return memo('jacket' + base + badge, () => canvasTex(1024, 512, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    c.strokeStyle = shade(base, 0.72); c.lineWidth = 1.5; c.globalAlpha = 0.3;
    for (let i = -h; i < w; i += 5) { c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke(); }
    c.globalAlpha = 1;
    // yoke (darker band across the shoulders)
    c.fillStyle = shade(base, 0.82); c.fillRect(0, 0, w, h * 0.16);
    c.strokeStyle = '#f0d9b0'; c.setLineDash([5, 4]); c.lineWidth = 2; c.beginPath(); c.moveTo(0, h * 0.16 + 4); c.lineTo(w, h * 0.16 + 4); c.stroke();
    // zip
    c.setLineDash([]); c.fillStyle = shade(base, 0.6); c.fillRect(w * 0.5 - 6, 0, 12, h);
    c.fillStyle = '#c9c4b8'; for (let y = 0; y < h; y += 6) c.fillRect(w * 0.5 - 2, y, 4, 3);
    // chest pockets with flaps + pen
    for (const u of [0.41, 0.59]) {
      const x = u * w - 40, y = h * 0.22;
      c.fillStyle = shade(base, 0.9); c.fillRect(x, y, 80, 70); c.strokeStyle = '#f0d9b0'; c.setLineDash([5, 4]); c.strokeRect(x + 4, y + 4, 72, 62);
      c.setLineDash([]); c.fillStyle = shade(base, 0.75); c.fillRect(x - 2, y - 4, 84, 22);
    }
    c.fillStyle = '#202020'; c.fillRect(0.41 * w - 20, h * 0.15, 6, 34);
    if (badge) {
      c.fillStyle = '#f2ede2'; c.beginPath(); c.ellipse(0.59 * w, h * 0.3, 30, 14, 0, 0, 6.283); c.fill();
      c.fillStyle = shade(base, 0.7); c.font = 'bold 18px sans-serif'; c.textAlign = 'center'; c.fillText(badge, 0.59 * w, h * 0.3 + 6);
    }
    speckle(c, w, h, 2500, '#2a0c08', 0.2, 2, 13);
  }));
}

// ---- operator cap crown: 6 panel seams, topstitch, front patch (u=0.5 front)
export function capTex(base) {
  return memo('cap' + base, () => canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    c.strokeStyle = shade(base, 0.7); c.lineWidth = 1.4; c.globalAlpha = 0.25;
    for (let i = -h; i < w; i += 5) { c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke(); }
    c.globalAlpha = 1;
    for (let k = 0; k < 6; k++) {
      const x = ((k + 0.5) / 6) * w;
      c.fillStyle = shade(base, 0.55); c.fillRect(x - 2, 0, 4, h);
      c.strokeStyle = '#f3e0c2'; c.setLineDash([4, 4]); c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(x - 7, 0); c.lineTo(x - 7, h); c.moveTo(x + 7, 0); c.lineTo(x + 7, h); c.stroke(); c.setLineDash([]);
    }
    // sweat stain + fade at the crown
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,240,220,0.18)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(60,10,5,0.35)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    // front patch: white oval, red little wheel
    const px = w * 0.5, py = h * 0.62;
    c.fillStyle = '#f4efe4'; c.beginPath(); c.ellipse(px, py, 34, 26, 0, 0, 6.283); c.fill();
    c.strokeStyle = '#7a1a14'; c.lineWidth = 3; c.stroke();
    c.strokeStyle = hex(base); c.lineWidth = 3; c.beginPath(); c.arc(px, py - 2, 15, 0, 6.283); c.stroke();
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; c.beginPath(); c.moveTo(px, py - 2); c.lineTo(px + Math.cos(a) * 15, py - 2 + Math.sin(a) * 15); c.stroke(); }
    speckle(c, w, h, 900, '#2a0805', 0.2, 2, 17);
  }));
}

// ---- hard hat shell: scuffs, optional safety sticker & initials
export function hardHatTex(base, opts = {}) {
  const initials = opts.initials ?? '';
  return memo('hh' + base + initials, () => canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    const R = rng(55);
    for (let i = 0; i < 90; i++) { c.strokeStyle = R() > 0.5 ? 'rgba(90,60,10,0.35)' : 'rgba(255,255,230,0.4)'; c.lineWidth = 1 + R(); const x = R() * w, y = R() * h; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 30, y + (R() - 0.5) * 8); c.stroke(); }
    for (let i = 0; i < 25; i++) { c.fillStyle = 'rgba(80,55,20,0.18)'; c.beginPath(); c.ellipse(R() * w, h * (0.5 + R() * 0.5), 10 + R() * 25, 5 + R() * 8, R(), 0, 6.283); c.fill(); }
    const sx = w * 0.42, sy = h * 0.62;
    c.fillStyle = '#f5f3ea'; c.fillRect(sx - 16, sy - 16, 32, 32); c.fillStyle = '#2f9b4a'; c.fillRect(sx - 4, sy - 12, 8, 24); c.fillRect(sx - 12, sy - 4, 24, 8);
    if (initials) {
      c.fillStyle = 'rgba(30,30,30,0.75)'; c.font = 'bold 22px sans-serif'; c.textAlign = 'center';
      c.fillText(initials, w * 0.02 + 20, h * 0.7); c.fillText(initials, w * 0.98 - 20, h * 0.7);
    }
  }));
}

// ---- palm (hand loft UV: front u=0.5 = palm side +Z): creases + warm centre
export function palmTex(skin) {
  return memo('palm' + skin, () => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = hex(skin); c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(w * 0.5, h * 0.55, 4, w * 0.5, h * 0.55, w * 0.2);
    g.addColorStop(0, mixc(skin, '#e2706a', 0.22)); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = shade(skin, 0.62); c.lineCap = 'round'; c.lineWidth = 2.6; c.globalAlpha = 0.75;
    // heart / head / life lines (palm spans u 0.3..0.7, fingers end v~0.08, wrist v~0.92)
    c.beginPath(); c.moveTo(w * 0.3, h * 0.3); c.quadraticCurveTo(w * 0.5, h * 0.36, w * 0.64, h * 0.26); c.stroke();
    c.beginPath(); c.moveTo(w * 0.3, h * 0.45); c.quadraticCurveTo(w * 0.48, h * 0.43, w * 0.64, h * 0.38); c.stroke();
    c.beginPath(); c.moveTo(w * 0.62, h * 0.36); c.quadraticCurveTo(w * 0.52, h * 0.6, w * 0.58, h * 0.86); c.stroke();
    // knuckle wrinkles on the back (u ~ 0 / 1)
    c.lineWidth = 1.6; c.globalAlpha = 0.45;
    for (const x of [0.06, 0.94]) for (let k = 0; k < 3; k++) { c.beginPath(); c.moveTo(w * x - 8, h * (0.08 + k * 0.025)); c.quadraticCurveTo(w * x, h * (0.06 + k * 0.025), w * x + 8, h * (0.08 + k * 0.025)); c.stroke(); }
    c.globalAlpha = 1;
  }));
}

// ---- sneaker upper: canvas texture with lace panel at the top (loft built heel->toe, top = rzB side)
export function sneakerTex(base, accent) {
  return memo('snk' + base + accent, () => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = hex(base); c.fillRect(0, 0, w, h);
    speckle(c, w, h, 1200, shade(base, 0.7), 0.25, 2, 61);
    // side swoosh-free stripe (accent) around u=0.25/0.75
    c.fillStyle = hex(accent); for (const u of [0.25, 0.75]) { c.beginPath(); c.ellipse(u * w, h * 0.45, 26, 70, 0, 0, 6.283); c.fill(); }
    // laces on top (u ~ 0 / 1 = top after rotation), from v 0.35..0.75
    c.fillStyle = shade(base, 0.85); c.fillRect(0, h * 0.25, 22, h * 0.45); c.fillRect(w - 22, h * 0.25, 22, h * 0.45);
    c.strokeStyle = '#f7f5ef'; c.lineWidth = 5;
    for (let k = 0; k < 5; k++) { const y = h * (0.3 + k * 0.08); c.beginPath(); c.moveTo(0, y); c.lineTo(20, y + 10); c.stroke(); c.beginPath(); c.moveTo(w, y); c.lineTo(w - 20, y + 10); c.stroke(); }
  }));
}

// ---- face painter: paints a head texture by evaluating masks in 3D. posOf(u, v) -> {x,y,z,front}
export function paintFace(posOf, size, paint) {
  return canvasTex(size[0], size[1], (c, w, h) => {
    const img = c.createImageData(w, h), d = img.data;
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const p = posOf((px + 0.5) / w, 1 - (py + 0.5) / h);
      const col = paint(p, px, py);
      const k = (py * w + px) * 4; d[k] = col[0]; d[k + 1] = col[1]; d[k + 2] = col[2]; d[k + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  });
}
