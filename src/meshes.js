// Les rares formes du jeu, toutes générées par le code.
import { mulberry32 } from './world.js';

// Cube sans fond : x et z de -0,5 à 0,5, y de 0 à 1. Positions puis normales.
export function boxMesh() {
  const faces = [
    { n: [0, 0, 1], v: [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]] },
    { n: [0, 0, -1], v: [[0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5]] },
    { n: [1, 0, 0], v: [[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5]] },
    { n: [-1, 0, 0], v: [[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5]] },
    { n: [0, 1, 0], v: [[-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5]] },
  ];
  const v = [], idx = [];
  faces.forEach((f, i) => {
    for (const p of f.v) v.push(...p, ...f.n);
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}

// Cube de -1 à 1 pour la boîte englobante des voitures.
export function cubeMesh() {
  const v = [];
  for (let i = 0; i < 8; i++) v.push(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1);
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}

// Palmier : tronc (kind 0) et palmes (kind 1 vertes, 2 sèches). Position, normale, uv, kind.
export function palmMesh() {
  const v = [], idx = [];
  const push = (p, n, u, w, kind) => { v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, w, kind); return v.length / 9 - 1; };
  const NS = 7, NR = 9;
  for (let r = 0; r <= NR; r++) for (let a = 0; a <= NS; a++) {
    const ang = a / NS * Math.PI * 2;
    push([Math.cos(ang), r / NR, Math.sin(ang)], [Math.cos(ang), 0, Math.sin(ang)], a / NS, r / NR, 0);
  }
  for (let r = 0; r < NR; r++) for (let a = 0; a < NS; a++) {
    const i0 = r * (NS + 1) + a, i1 = i0 + 1, i2 = i0 + NS + 1, i3 = i2 + 1;
    idx.push(i0, i2, i1, i1, i2, i3);
  }
  const NF = 32, SEG = 6, HW = 0.56;
  const rng = mulberry32(77);
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let i = 0; i < NF; i++) {
    const t = i / (NF - 1);
    const phi = i * 2.39996 + rng() * 0.5;
    const elev = 1.15 - 1.75 * Math.pow(t, 0.85) + (rng() - 0.5) * 0.2;
    const L = 3.0 + 1.35 * Math.sin(Math.PI * Math.min(1, t * 1.1)) + rng() * 0.4;
    const droop = 0.35 + 0.6 * t + rng() * 0.15;
    const kind = t > 0.80 ? 2 : 1;
    const hx = Math.cos(phi), hz = Math.sin(phi);
    const pts = [];
    for (let j = 0; j <= SEG; j++) {
      const u = j / SEG;
      const rr = L * u * Math.cos(elev) * (1 - 0.12 * u * droop) + 0.12;
      const yy = L * u * Math.sin(elev) - droop * L * u * u * 0.75;
      pts.push([hx * rr, yy, hz * rr]);
    }
    const base = v.length / 9;
    for (let j = 0; j <= SEG; j++) {
      const a = pts[Math.max(0, j - 1)], b = pts[Math.min(SEG, j + 1)];
      const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const S = norm([T[2], 0, -T[0]]);
      const N = norm(cross(S, T));
      const up = N[1] < 0 ? [-N[0], -N[1], -N[2]] : N;
      const u = j / SEG, p = pts[j];
      for (const sg of [-1, 1]) {
        const e = [p[0] + S[0] * HW * sg - up[0] * HW * 0.42, p[1] + S[1] * HW * sg - up[1] * HW * 0.42, p[2] + S[2] * HW * sg - up[2] * HW * 0.42];
        const n = norm([up[0] + S[0] * 0.42 * sg, up[1] + S[1] * 0.42 * sg, up[2] + S[2] * 0.42 * sg]);
        if (sg < 0) { push(e, n, -1, u, kind); push(p, n, 0, u, kind); } else { push(p, n, 0, u, kind); push(e, n, 1, u, kind); }
      }
    }
    for (let j = 0; j < SEG; j++) for (const h of [0, 2]) {
      const i0 = base + j * 4 + h, i1 = i0 + 1, i2 = i0 + 4, i3 = i2 + 1;
      idx.push(i0, i2, i1, i1, i2, i3);
    }
  }
  return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}
