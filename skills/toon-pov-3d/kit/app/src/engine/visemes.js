// Phoneme-ish viseme track from Whisper word timings (ui-words.js): spelling -> mouth shapes,
// laid out across each word (vowels hold longer), with coarticulation blends between shapes.
// Closures (M/B/P, F/V) shut the lips even while the voice envelope is loud — that is what sells lip-sync.
import { VISEMES } from './chars.js';

const DIG = [
  ['th', 'L', 1], ['sh', 'U', 1], ['ch', 'U', 1], ['ph', 'F', 1], ['oo', 'U', 2], ['ee', 'I', 2],
  ['ea', 'I', 2], ['ou', 'O', 2], ['ow', 'O', 2], ['ai', 'E', 2], ['ay', 'E', 2], ['oa', 'O', 2],
  ['wh', 'U', 1], ['ck', 'S', 1], ['ng', 'L', 1], ['qu', 'U', 1], ['ll', 'L', 1], ['ss', 'S', 1],
];
const ONE = {
  a: ['A', 2], e: ['E', 2], i: ['I', 2], o: ['O', 2], u: ['U', 2], y: ['I', 1.5], w: ['U', 1],
  m: ['M', 1], b: ['M', 1], p: ['M', 1], f: ['F', 1], v: ['F', 1], l: ['L', 1], t: ['L', 0.8],
  d: ['L', 0.8], n: ['L', 0.8], r: ['U', 0.9], s: ['S', 1], z: ['S', 1], c: ['S', 0.8],
  x: ['S', 1], j: ['U', 1], g: ['S', 0.7], k: ['S', 0.7], q: ['S', 0.7],
};
const WORDFIX = {
  one: [['U', 1], ['A', 2], ['L', 1]], "who's": [['U', 1], ['U', 2], ['S', 1]],
  you: [['I', 0.6], ['U', 2]], your: [['I', 0.6], ['O', 2], ['U', 0.8]],
  "won't": [['U', 1], ['O', 2], ['L', 1]], "isn't": [['I', 2], ['S', 1], ['L', 1]],
  "don't": [['L', 0.8], ['O', 2], ['L', 1]], are: [['A', 2], ['U', 0.8]],
  the: [['L', 1], ['E', 1.5]], up: [['A', 2], ['M', 1]], come: [['S', 0.8], ['A', 2], ['M', 1]],
  my: [['M', 1], ['A', 2], ['I', 1]], easy: [['I', 2], ['S', 1], ['I', 1.5]],
};

function g2v(word) {
  const key = word.toLowerCase().replace(/[^a-z']/g, '');
  if (WORDFIX[key]) return WORDFIX[key];
  const w = key.replace(/'/g, ''), out = [];
  for (let i = 0; i < w.length;) {
    const d = DIG.find((x) => w.startsWith(x[0], i));
    if (d) { out.push([d[1], d[2]]); i += 2; continue; }
    const ch = w[i];
    if (ch === 'e' && i === w.length - 1 && w.length > 2) { i++; continue; }
    if (ch === 'h') { i++; continue; }
    if (ONE[ch]) out.push(ONE[ch]);
    i++;
  }
  const res = [];
  for (const p of out) {
    const last = res[res.length - 1];
    if (last && last[0] === p[0]) last[1] += p[1] * 0.6;
    else res.push([...p]);
  }
  return res.length ? res : [['A', 1]];
}

export class VisemeTrack {
  constructor(lines, words = {}) {
    this.byLine = {};
    for (const l of lines || []) {
      const W = words[l.id];
      if (!W || !W.w) continue;
      const dur = l.end - l.start, segs = [];
      for (const [tok, f0, f1] of W.w) {
        const ph = g2v(tok), tot = ph.reduce((a, p) => a + p[1], 0);
        const t0 = l.start + f0 * dur;
        const t1 = Math.min(l.start + f1 * dur, t0 + tot * 0.085 + 0.06);
        let acc = t0;
        for (const [v, wt] of ph) {
          const len = Math.max(0.015, (t1 - t0) * wt / tot);
          segs.push({ t0: acc, t1: acc + len, v });
          acc += len;
        }
      }
      this.byLine[l.id] = segs;
    }
  }

  at(lineId, t) {
    const segs = this.byLine[lineId];
    if (!segs || !segs.length) return null;
    t += 0.02; // shapes lead sound by ~20ms
    const i = segs.findIndex((s) => t < s.t1);
    if (i < 0 || t < segs[0].t0 - 0.05) return null;
    const s = segs[i];
    if (t < s.t0) return null;
    const prev = i > 0 && segs[i - 1].t1 > s.t0 - 0.06 ? segs[i - 1].v : 'rest';
    const bl = Math.min(0.07, (s.t1 - s.t0) * 0.45);
    const u = Math.min(1, (t - s.t0) / bl);
    const e = u * u * (3 - 2 * u);
    const a = VISEMES[prev], b = VISEMES[s.v], shape = {};
    for (const k of ['w', 'up', 'dn', 'smile', 'round', 'teeth', 'tongue', 'puff']) {
      shape[k] = (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * e;
    }
    return { shape, v: s.v, closure: (s.v === 'M' || s.v === 'F') ? e : 0 };
  }
}
