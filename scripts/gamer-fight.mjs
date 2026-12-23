// Gera public/themes/gamer-fight.png, a luta em pixel do Gamer: Kaito e Raposa,
// personagens do DevFlow. Cada linha é um golpe de N quadros; a ordem das linhas
// é a de MOVES em src/components/skins/GamerFight.tsx.
// Uso: node scripts/gamer-fight.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const W = 150, H = 88, N = 30, GROUND = 83, HOME = 40;
const TAU = Math.PI * 2;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
// Cada material: claro, médio, escuro.
const M = Object.fromEntries(Object.entries({
  skin: ['#ffcfa3', '#e6a273', '#b06f4d'],
  brown: ['#c98a5c', '#a0653f', '#6f4128'],
  teal: ['#2fd0c4', '#14908f', '#0b5a63'],
  navy: ['#4a5c94', '#33426f', '#222c4d'],
  wrap: ['#ffffff', '#dfe6f2', '#9aa6c2'],
  gold: ['#ffe27a', '#f2b632', '#b57a17'],
  hair: ['#7f9be0', '#4c62a6', '#30406f'],
  plum: ['#c07bff', '#8a3fe0', '#571f9c'],
  sand: ['#fff0cf', '#e3c08a', '#a8804f'],
  fox: ['#ffa24d', '#f26d1f', '#b0430f'],
  white: ['#ffffff', '#f3ece4', '#c9bdb5'],
  ink: ['#4b4060', '#30283f', '#1f1a2b'],
}).map(([k, v]) => [k, v.map(rgb)]));
const LINE = rgb('#120d1f');

const sheet = { px: null };
const put = (x, y, [r, g, b], a = 1) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4, p = sheet.px, under = p[i + 3] / 255, out = a + under * (1 - a);
  [r, g, b].forEach((c, k) => { p[i + k] = Math.round((c * a + p[i + k] * under * (1 - a)) / out); });
  p[i + 3] = Math.round(out * 255);
};

/* ── Desenho do corpo ── */
const capsule = (a, b, ra, rb, mat) => {
  const [ax, ay] = a, dx = b[0] - ax, dy = b[1] - ay, len = dx * dx + dy * dy || 1, big = Math.max(ra, rb) + 1;
  for (const outline of [true, false])
    for (let y = Math.floor(Math.min(ay, b[1]) - big); y <= Math.max(ay, b[1]) + big; y++)
      for (let x = Math.floor(Math.min(ax, b[0]) - big); x <= Math.max(ax, b[0]) + big; x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
        const ox = x - ax - dx * t, oy = y - ay - dy * t, r = ra + (rb - ra) * t, d = Math.hypot(ox, oy);
        if (outline) { if (d <= r + 0.9) put(x, y, LINE); continue; }
        if (d > r) continue;
        const lit = (-0.5 * ox - 0.85 * oy) / r;
        put(x, y, mat[lit > 0.35 ? 0 : lit < -0.3 ? 2 : 1]);
      }
};
const ik = (a, b, l, side) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.min(Math.hypot(dx, dy) || 0.01, l * 2 - 0.05), k = d / (Math.hypot(dx, dy) || 0.01);
  const h = Math.sqrt(l * l - d * d / 4) * side, ux = dx * k / d, uy = dy * k / d;
  return [[a[0] + ux * d / 2 - uy * h, a[1] + uy * d / 2 + ux * h], [a[0] + ux * d, a[1] + uy * d]];
};
// Rosto em coordenadas próprias: u pra frente, v pra cima.
const FACES = {
  kaito: (u, v) => {
    if ((u / 4.7) ** 2 + (v / 5.2) ** 2 > 1 && !(u > 2 && u < 5.6 && v > 2 && v < 4.4)) return null;
    if (v > 1.9 || (u < -0.9 && v > -3) || (u > 2.6 && v > 1)) return M.hair[v > 3.2 ? 0 : u < -2 ? 2 : 1];
    if (u > 1.2 && u < 3.4 && v > -0.7 && v < 0.6) return LINE;
    return M.skin[v < -2.8 || u < 0 ? 2 : u > 2.4 ? 0 : 1];
  },
  raposa: (u, v) => {
    const ear = (c, w) => v > 2.5 && v < 9.5 && Math.abs(u - c + (v - 3) * 0.18) < w * (9.8 - v) / 7;
    if (ear(1.6, 2.5)) return v > 7.6 ? M.ink[1] : M.fox[Math.abs(u - 1.2) < 0.8 && v < 7 ? 2 : 0];
    if (ear(-3, 2.2)) return v > 7.6 ? M.ink[1] : M.fox[1];
    const snout = u > 3 && u < 8.2 && v < 0.4 - (u - 3) * 0.12 && v > -3.4 + (u - 3) * 0.28;
    if (snout) return u > 7.2 ? LINE : M.white[v > -1.2 ? 0 : 2];
    if ((u / 4.8) ** 2 + (v / 5) ** 2 > 1) return null;
    if (u < -2.4) return M.ink[1];
    if (u > 0.8 && u < 3.8 && v > 0.1 + (u - 1) * 0.25 && v < 1.6 + (u - 1) * 0.25) return M.gold[0];
    if (u > -0.6 && u < 2.2 && v < -0.8 && v > -1.9) return M.plum[1];
    return v > -0.4 ? M.fox[v > 2.6 ? 0 : 1] : M.white[v < -3 ? 2 : 1];
  },
};
const head = ([cx, cy], face, rot, s) => {
  const c = Math.cos(rot), n = Math.sin(rot), R = 11, hits = [];
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
    const fx = x * s, up = -y, col = face(fx * c + up * n, -fx * n + up * c);
    if (col) hits.push([Math.round(cx) + x, Math.round(cy) + y, col]);
  }
  hits.forEach(([x, y]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([a, b]) => put(x + a, y + b, LINE)));
  hits.forEach(([x, y, col]) => put(x, y, col));
};

// Poses: x pra frente, y pra cima, chão em 0. hip, chest, head, mãos e pés (F = da frente).
const pose = (hip, chest, hd, hF, hB, fF, fB) => ({ hip, chest, hd, hF, hB, fF, fB });
const P = {
  idle: pose([0, 17], [2, 29], [4, 37], [12, 29], [8, 25], [8, 1], [-7, 1]),
  walk: pose([1, 18], [3, 30], [5, 38], [12, 28], [6, 25], [1, 1], [-1, 3]),
  crouch: pose([-1, 9], [4, 20], [7, 27], [11, 17], [5, 14], [8, 1], [-7, 1]),
  charge: pose([-2, 14], [-1, 26], [2, 33], [-6, 20], [-9, 17], [9, 1], [-10, 1]),
  thrust: pose([4, 13], [8, 25], [11, 32], [23, 27], [22, 23], [14, 1], [-11, 1]),
  guard: pose([-2, 15], [-1, 27], [0, 34], [8, 36], [7, 30], [7, 1], [-9, 1]),
  punch: pose([3, 15], [6, 28], [7, 36], [21, 31], [4, 25], [10, 1], [-9, 1]),
  cross: pose([4, 15], [7, 28], [9, 35], [7, 30], [22, 30], [10, 1], [-9, 1]),
  kick: pose([1, 18], [-5, 29], [-6, 37], [3, 28], [-12, 26], [20, 26], [-1, 1]),
  sweep: pose([-3, 8], [-4, 20], [-1, 27], [6, 20], [-12, 5], [16, 2], [-6, 1]),
  hit: pose([-2, 16], [-7, 27], [-11, 34], [2, 24], [-6, 18], [6, 1], [-8, 1]),
  air: pose([0, 17], [3, 28], [6, 35], [11, 26], [-6, 31], [7, 8], [-3, 5]),
  hook: pose([2, 20], [4, 32], [3, 40], [9, 46], [-3, 25], [7, 11], [-3, 2]),
  flat: pose([0, 17], [0, 29], [0, 37], [8, 22], [-7, 24], [3, 0], [-2, 1]),
  win: pose([0, 18], [0, 30], [1, 38], [7, 45], [-7, 21], [5, 1], [-5, 1]),
  proud: pose([0, 18], [-1, 30], [1, 38], [6, 26], [7, 29], [5, 1], [-5, 1]),
};
const mix = (a, b, t) => a + (b - a) * t;
const at = (keys, f) => {
  let i = keys.length - 1;
  while (i > 0 && keys[i][0] > f) i--;
  const full = k => keys.slice(0, k + 1).reduce((o, [, , e]) => ({ ...o, ...e }), { x: HOME, y: 0, rot: 0, turn: 0 });
  const a = keys[i], b = keys[i + 1] ?? a, A = full(i), B = keys[i + 1] ? full(i + 1) : A;
  const raw = b === a ? 0 : (f - a[0]) / (b[0] - a[0]), t = raw * raw * (3 - 2 * raw);
  const p = Object.fromEntries(Object.keys(P.idle).map(j => [j, P[a[1]][j].map((v, k) => mix(v, P[b[1]][j][k], t))]));
  if (a[1] === b[1] && ['idle', 'win', 'proud', 'guard'].includes(a[1])) {
    const breath = Math.sin(f / N * TAU * 3) * 0.9;
    ['hip', 'chest', 'hd', 'hF', 'hB'].forEach((j, k) => { p[j][1] += breath * (k ? 1 : 0.6); });
  }
  const e = Object.fromEntries(Object.keys(A).map(k => [k, mix(A[k], B[k], k === 'y' || k === 'x' || k === 'rot' || k === 'turn' ? raw : t)]));
  return { p, ...e };
};

// Trança e cauda: corda simples presa num ponto, que arrasta atrás do movimento.
const rope = (n, seg) => ({ n, seg, pts: null });
const swing = (r, [ax, ay], pull) => {
  r.pts ??= Array.from({ length: r.n }, (_, i) => ({ x: ax + pull * i * r.seg * 0.6, y: ay + i * r.seg * 0.7, px: ax, py: ay }));
  r.pts.forEach((p, i) => {
    if (!i) { p.x = ax; p.y = ay; return; }
    const vx = (p.x - p.px) * 0.72, vy = (p.y - p.py) * 0.72;
    p.px = p.x; p.py = p.y; p.x += vx + pull * 0.5; p.y += vy + 1.1;
  });
  for (let k = 0; k < 6; k++) for (let i = 1; i < r.n; i++) {
    const a = r.pts[i - 1], b = r.pts[i], d = Math.hypot(b.x - a.x, b.y - a.y) || 0.01, q = (d - r.seg) / d;
    b.x -= (b.x - a.x) * q; b.y -= (b.y - a.y) * q;
    if (b.y > GROUND - 2) b.y = GROUND - 2;
  }
};

const fighter = (who, st, side, tail, draw) => {
  const { p } = st, c = Math.cos(st.rot * TAU), n = Math.sin(st.rot * TAU);
  let s = Math.cos(st.turn * TAU); if (Math.abs(s) < 0.3) s = s < 0 ? -0.3 : 0.3;
  const place = ([x, y]) => {
    const dx = x - p.hip[0], dy = y - p.hip[1];
    const lx = st.x + p.hip[0] + (dx * c - dy * n) * s, ly = st.y + p.hip[1] + dx * n + dy * c;
    return [side > 0 ? lx : W - 1 - lx, GROUND - 1 - ly];
  };
  const face = side * Math.sign(s), up = [p.chest[0] - p.hip[0], p.chest[1] - p.hip[1]], ul = Math.hypot(...up);
  const shoulder = [p.chest[0] - up[0] / ul, p.chest[1] - up[1] / ul];
  const kaito = who === 'kaito', back = kaito ? [p.hd[0] - 4, p.hd[1] + 1.5] : [p.hip[0] - 3, p.hip[1] + 1];
  swing(tail, place(back), -face);
  if (!draw) return;
  const arm = (hand, front) => {
    const [el, end] = ik(shoulder, hand, 8.2, -1);
    capsule(place(shoulder), place(el), 2.4, 2, kaito ? M.skin : M.brown);
    capsule(place(el), place(end), 2, 1.7, kaito ? M.wrap : M.brown);
    capsule(place(end), place(end), 2.1, 2.1, kaito ? M.skin : M.ink);
    if (front && kaito) capsule(place(shoulder), place(shoulder), 2.8, 2.8, M.teal);
  };
  const leg = foot => {
    const [kn, end] = ik(p.hip, foot, 9.6, 1), a = end[0] - kn[0], b = end[1] - kn[1], l = Math.hypot(a, b) || 1;
    const toe = end[1] < 3 && Math.abs(st.rot % 1) < 0.05 ? [end[0] + 3.2, end[1]] : [end[0] - b / l * 3.2, end[1] + a / l * 3.2];
    capsule(place(p.hip), place(kn), kaito ? 3.1 : 3.6, kaito ? 2.6 : 3.6, kaito ? M.navy : M.sand);
    capsule(place(kn), place([mix(kn[0], end[0], 0.8), mix(kn[1], end[1], 0.8)]), kaito ? 2.5 : 3.4, kaito ? 1.9 : 3.8, kaito ? M.navy : M.sand);
    capsule(place(end), place(toe), 1.8, 1.5, kaito ? M.wrap : M.plum);
  };
  const tailDraw = () => tail.pts.slice(1).forEach((b, i) => {
    const a = tail.pts[i], t = i / (tail.n - 2), last = i === tail.n - 2;
    if (kaito) capsule([a.x, a.y], [b.x, b.y], 1.9 - t * 0.6, 1.8 - t * 0.7, last ? M.gold : M.hair);
    else capsule([a.x, a.y], [b.x, b.y], 1.4 + Math.sin(t * 2.6) * 2.4, last ? 0.8 : 1.6 + Math.sin(t * 2.6 + 0.4) * 2.3, last ? M.white : M.fox);
  });
  arm(p.hB, false); leg(p.fB); tailDraw();
  const mid = [mix(p.hip[0], p.chest[0], 0.45), mix(p.hip[1], p.chest[1], 0.45)];
  leg(p.fF);
  if (kaito) capsule(place(p.hip), place([mix(p.hip[0], p.fF[0], 0.3) - 0.5, p.hip[1] - 7]), 3.4, 2.8, M.teal);
  capsule(place(p.hip), place(mid), 3.3, 3.4, kaito ? M.teal : M.brown);
  capsule(place(mid), place(shoulder), 3.6, 4.3, kaito ? M.teal : M.plum);
  capsule(place([p.hip[0] - 1.6, p.hip[1] + 1.5]), place([p.hip[0] + 1.8, p.hip[1] + 1.5]), 1.5, 1.5, M.gold);
  head(place(p.hd), FACES[who], st.rot * TAU, face);
  arm(p.hF, true);
};

/* ── Efeitos ── */
const CY = rgb('#2de2ff'), VI = rgb('#a24bff'), PK = rgb('#ff2bd6'), YE = rgb('#ffd92d'), WH = [255, 255, 255];
const disc = (cx, cy, r, col, a) => { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 1) put(Math.round(cx + x), Math.round(cy + y), col, a); };
const orb = (x, y, r, dir, f) => {
  for (let i = 1; i < 6; i++) disc(x - dir * i * r * 0.6, y + Math.sin(f * 2 + i) * 1.4, Math.max(1, Math.round(r - i)), i % 2 ? CY : VI, 0.34 - i * 0.04);
  disc(x, y, r + 3, VI, 0.22); disc(x, y, r + 1, CY, 0.5); disc(x, y, r - 1, CY, 1); disc(x, y, Math.max(1, r - 3), WH, 1);
};
const burst = (x, y, k, big = 1) => {
  if (k < 0 || k > 4) return;
  if (k < 2.5) disc(x, y, Math.round((3 + k * 1.2) * big), k < 1.2 ? WH : YE, 0.85 - k * 0.2);
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU + 0.3, d = (4 + k * 3.2) * big * (i % 2 ? 1 : 0.7);
    for (let l = 0; l < 3 - k * 0.5; l++) put(Math.round(x + Math.cos(a) * (d + l)), Math.round(y + Math.sin(a) * (d + l)), [YE, PK, CY][i % 3], 1);
  }
};
const dust = (x, k) => { if (k >= 0 && k < 5) [-1, 1].forEach(d => { disc(x + d * (3 + k * 2.2), GROUND - 2 - k * 0.6, Math.max(1, 2 - (k >> 1)), M.wrap[1], 0.5 - k * 0.09); }); };
const FONT = { A: [2, 5, 7, 5, 5], C: [7, 4, 4, 4, 7], G: [7, 4, 5, 5, 7], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7], K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7], O: [7, 5, 5, 5, 7], P: [7, 5, 7, 4, 4], R: [6, 5, 6, 5, 5], S: [7, 4, 7, 1, 7], T: [7, 2, 2, 2, 2], 3: [7, 1, 3, 1, 7], '.': [0, 0, 0, 0, 2], ' ': [0, 0, 0, 0, 0] };
const text = (str, x, y, k, col, edge) => {
  const cells = [];
  [...str].forEach((ch, i) => FONT[ch].forEach((row, r) => { for (let b = 0; b < 3; b++) if (row & (4 >> b)) for (let q = 0; q < k * k; q++) cells.push([x + (i * 4 + b) * k + q % k, y + r * k + (q / k | 0)]); }));
  if (edge) cells.forEach(([a, b]) => { for (let q = 0; q < 9; q++) put(a + q % 3 - 1, b + (q / 3 | 0) - 1, edge); });
  cells.forEach(([a, b]) => put(a, b, col));
};

/* ── Golpes ── k = Kaito, r = Raposa (x conta do lado dela), fx = por cima. */
const L = x => W - 1 - x;
const fall = (from, x, y) => [[from, 'hit'], [from + 4, 'flat', { x: x - 8, y, rot: 0.14 }], [from + 8, 'flat', { x: x - 15, y: -12, rot: 0.25 }]];
const rise = from => [[from, 'flat', { rot: 0.25, y: -12 }], [from + 4, 'crouch', { rot: 0, y: 0 }], [from + 7, 'idle', { x: HOME }], [N, 'idle']];
const MOVES = {
  orbJump: {
    k: [[0, 'idle'], [3, 'charge'], [7, 'charge'], [9, 'thrust'], [15, 'thrust'], [19, 'idle'], [N, 'idle']],
    r: [[0, 'idle'], [7, 'idle'], [9, 'crouch'], [11, 'air', { y: 9 }], [14, 'air', { y: 24, rot: 0.4 }], [17, 'air', { y: 18, rot: 0.85 }], [20, 'crouch', { y: 0, rot: 1 }], [24, 'idle'], [N, 'idle', { rot: 1 }]],
    fx: f => { if (f >= 3 && f < 9) orb(HOME - 9, GROUND - 19, 2 + (f - 3) * 0.6 | 0, 1, f); if (f >= 9) orb(HOME + 25 + (f - 9) * 8, GROUND - 25, 5, 1, f); dust(L(HOME), f - 20); },
  },
  orbHit: {
    k: [[0, 'idle'], [3, 'charge'], [7, 'charge'], [9, 'thrust'], [15, 'thrust'], [19, 'idle'], [N, 'idle']],
    r: [[0, 'idle'], [12, 'idle'], ...fall(13, HOME, 9), ...rise(22)],
    fx: f => { if (f >= 3 && f < 9) orb(HOME - 9, GROUND - 19, 2 + (f - 3) * 0.6 | 0, 1, f); if (f >= 9 && f < 13) orb(HOME + 25 + (f - 9) * 9, GROUND - 25, 5, 1, f); burst(L(HOME) - 5, GROUND - 26, f - 13, 1.3); dust(L(HOME - 15), f - 21); },
  },
  palm: {
    k: [[0, 'idle'], [5, 'guard'], [10, 'guard'], [12, 'charge'], [14, 'thrust', { x: 50 }], [18, 'thrust'], [24, 'idle', { x: HOME }], [N, 'idle']],
    r: [[0, 'idle'], [3, 'walk', { x: 58 }], [5, 'idle', { x: 74 }], [7, 'punch'], [9, 'cross'], [11, 'punch'], [14, 'hit'], [18, 'hit', { x: 48 }], [22, 'walk', { x: 44 }], [26, 'idle', { x: HOME }], [N, 'idle']],
    fx: f => { [7, 9, 11].forEach(k => burst(HOME + 12, GROUND - 32, (f - k) * 2, 0.6)); burst(HOME + 34, GROUND - 25, f - 14, 1.3); if (f >= 13 && f < 17) disc(HOME + 33, GROUND - 25, 7, CY, 0.35); },
  },
  combo: {
    k: [[0, 'idle'], [3, 'walk', { x: 52 }], [5, 'idle', { x: 60 }], [7, 'punch'], [9, 'cross'], [11, 'idle'], [13, 'kick'], [15, 'kick'], [18, 'idle'], [20, 'hit'], [22, 'hit', { x: 52 }], [27, 'idle', { x: HOME }], [N, 'idle']],
    r: [[0, 'idle'], [3, 'walk', { x: 50 }], [5, 'idle', { x: 63 }], [7, 'hit'], [8, 'idle'], [9, 'hit'], [11, 'idle'], [13, 'hit'], [16, 'crouch', { x: 60 }], [19, 'cross', { x: 66 }], [22, 'cross'], [27, 'idle', { x: HOME }], [N, 'idle']],
    fx: f => { [[7, 80, 31], [9, 81, 30], [13, 80, 27]].forEach(([k, x, y]) => burst(x, GROUND - y, f - k, 0.8)); burst(63, GROUND - 31, f - 19, 0.8); if (f >= 13 && f < 21) text('3 HITS', 12, 22, 1, YE, LINE); },
  },
  spin: {
    k: [[0, 'idle'], [5, 'guard'], [17, 'guard', { x: 33 }], [22, 'idle', { x: HOME }], [N, 'idle']],
    r: [[0, 'idle'], [3, 'crouch'], [6, 'kick', { x: 52, y: 7 }], [16, 'kick', { x: 80, y: 8, turn: 2 }], [18, 'crouch', { y: 0 }], [20, 'walk', { x: 72 }], [23, 'walk', { x: 55 }], [27, 'idle', { x: HOME }], [N, 'idle', { turn: 2 }]],
    fx: f => { [10, 12, 15].forEach((k, i) => burst(47 - i * 2, GROUND - 32, (f - k) * 1.3, 0.8)); dust(L(78), f - 18); },
  },
  sweep: {
    k: [[0, 'idle'], [8, 'idle'], [10, 'flat', { x: 38, y: 4, rot: 0.1 }], [13, 'flat', { x: 34, y: -12, rot: 0.25 }], ...rise(20)],
    r: [[0, 'idle'], [3, 'walk', { x: 58 }], [6, 'crouch', { x: 80 }], [8, 'sweep', { x: 86 }], [11, 'sweep'], [14, 'crouch'], [17, 'idle'], [20, 'walk', { x: 68 }], [23, 'walk', { x: 52 }], [26, 'idle', { x: HOME }], [N, 'idle']],
    fx: f => { burst(47, GROUND - 5, f - 8, 0.8); dust(34, f - 13); if (f >= 7 && f < 11) for (let i = 0; i < 16; i++) put(46 + i, GROUND - 3 - (i >> 3), PK, 0.7 - i * 0.03); },
  },
  hook: {
    k: [[0, 'idle'], [7, 'guard'], [8, 'hit'], [12, 'flat', { x: 32, y: 14, rot: 0.12 }], [17, 'flat', { x: 27, y: -12, rot: 0.25 }], ...rise(21)],
    r: [[0, 'idle'], [3, 'walk', { x: 60 }], [6, 'crouch', { x: 86 }], [8, 'hook', { y: 3 }], [11, 'hook', { y: 20, turn: 1 }], [14, 'air', { y: 8 }], [16, 'crouch', { y: 0 }], [19, 'walk', { x: 72 }], [22, 'walk', { x: 55 }], [26, 'idle', { x: HOME }], [N, 'idle', { turn: 1 }]],
    fx: f => { burst(50, GROUND - 36, f - 8, 1.2); dust(L(84), f - 16); dust(27, f - 17); if (f >= 8 && f < 13) for (let i = 0; i < 24; i++) put(58 + Math.round(Math.sin(i / 7) * 3), GROUND - 12 - i - (f - 8) * 3, i % 2 ? PK : YE, 0.75 - i * 0.02); },
  },
  koKaito: {
    k: [[0, 'idle'], [3, 'charge'], [8, 'charge'], [10, 'thrust'], [16, 'thrust'], [20, 'win'], [N, 'win']],
    r: [[0, 'idle'], [12, 'guard'], ...fall(13, HOME, 16), [N, 'flat']],
    fx: f => { if (f >= 3 && f < 10) orb(HOME - 9, GROUND - 19, 2 + (f - 3) | 0, 1, f); if (f >= 10 && f < 13) orb(HOME + 27 + (f - 10) * 13, GROUND - 25, 8, 1, f); burst(L(HOME) - 4, GROUND - 26, (f - 13) * 0.7, 2); dust(L(HOME - 15), f - 21); if (f >= 16) text('K.O.', 60, 24, 2, YE, PK); },
  },
  koRaposa: {
    k: [[0, 'idle'], [8, 'idle'], ...fall(9, HOME, 16), [N, 'flat']],
    r: [[0, 'idle'], [3, 'crouch', { x: 55 }], [5, 'air', { x: 68, y: 12 }], [8, 'kick', { x: 88, y: 9, turn: 1 }], [11, 'kick'], [14, 'crouch', { y: 0 }], [18, 'proud'], [N, 'proud', { turn: 1 }]],
    fx: f => { burst(44, GROUND - 33, (f - 9) * 0.7, 2); dust(L(88), f - 14); dust(25, f - 17); if (f >= 14) text('K.O.', 60, 24, 2, YE, PK); },
  },
};

/* ── Montagem ── */
const rows = Object.values(MOVES), sw = W * N, sh = H * rows.length, out = Buffer.alloc(sw * sh * 4);
rows.forEach((m, row) => {
  const braid = rope(7, 3), tail = rope(6, 3.4);
  for (let f = -20; f < N; f++) {
    const g = Math.max(0, f);
    sheet.px = new Uint8Array(W * H * 4);
    for (let x = 4; x < W - 4; x++) {
      const edge = Math.min(1, (Math.min(x, W - 1 - x) - 3) / 22), col = x < W / 2 ? VI : CY;
      put(x, GROUND, col, edge); put(x, GROUND + 1, col, edge * 0.4); put(x, GROUND + 2, col, edge * 0.15);
    }
    // Moldura das barras; o preenchimento é do GamerFight.
    [[4, VI], [W - 64, PK]].forEach(([x, col]) => { for (let i = 0; i < 60; i++) for (let j = 0; j < 5; j++) put(x + i, 2 + j, i % 59 && j % 4 ? LINE : col, i % 59 && j % 4 ? 0.8 : 1); });
    text('KAITO', 5, 9, 1, WH, LINE); text('RAPOSA', W - 28, 9, 1, WH, LINE);
    const a = at(m.k, g), b = at(m.r, g), draw = f >= 0;
    fighter('kaito', a, 1, braid, draw);
    fighter('raposa', b, -1, tail, draw);
    if (!draw) continue;
    m.fx(f);
    for (let y = 0; y < H; y++) out.set(sheet.px.subarray(y * W * 4, (y + 1) * W * 4), ((row * H + y) * sw + f * W) * 4);
  }
});
const raw = Buffer.alloc((sw * 4 + 1) * sh);
for (let y = 0; y < sh; y++) out.copy(raw, y * (sw * 4 + 1) + 1, y * sw * 4, (y + 1) * sw * 4);
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), b = Buffer.alloc(body.length + 8);
  b.writeUInt32BE(data.length, 0); body.copy(b, 4); b.writeUInt32BE(crc32(body), body.length + 4);
  return b;
};
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(sw, 0); ihdr.writeUInt32BE(sh, 4); ihdr.set([8, 6, 0, 0, 0], 8);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
writeFileSync(new URL('../public/themes/gamer-fight.png', import.meta.url), png);
console.log(`${sw}x${sh}, ${rows.length} golpes, ${(png.length / 1024).toFixed(0)} KB`);
