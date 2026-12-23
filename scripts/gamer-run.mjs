// Gera a corrida em pixel do rodapé do Gamer. São três mundos, cada um com um
// corredor do DevFlow e a fase dele: Pisca (robozinho, placa de circuito), Musgo
// (broto, jardim à noite) e Cometa (foguinha, lua). A fase se repete a cada L células.
//   public/themes/gamer-run.png       um mundo por linha, um quadro por passo da volta
//   public/themes/gamer-run-level.png linhas 0-2: as fases com os itens; 3-5: sem eles
//                                     (é a parte que o corredor já passou)
// Mundo novo: entra em WORLDS, e a conta de linhas em gamer.css (gm-cast) muda junto.
// Uso: node scripts/gamer-run.mjs
import { writeFileSync } from 'node:fs';
import { png } from './png.mjs';

const TAU = Math.PI * 2;
const L = 320, H = 28, GY = 22, STEP = 2, N = L / STEP; // GY: topo do chão
const FW = 36, CX = 20; // quadro do corredor e a coluna do centro dele
const RISE = 6;         // altura da plataforma

// Cores por papel: w v d corpo (claro, médio, escuro), k rosto, s S rastro, y Y item,
// c linha do chão, g G t chão, p b enfeites, P lado do bloco suspenso, e E obstáculo.
const WORLDS = [
  {
    name: 'Pisca',
    pal: { w: '#f1ecff', v: '#b9a8f0', d: '#7a62c4', k: '#1a1233', x: '#2de2ff', s: '#ff8a2b', S: '#d95a10', y: '#ffd92d', Y: '#fff6b8', c: '#2de2ff', p: '#ff2bd6', P: '#9c1690', g: '#241a44', G: '#171030', t: '#4b36a0', b: '#2d6bff', e: '#5c9bff', E: '#2440c8' },
    head: ['.wwwwww.', 'wwwwwwww', 'vwkkkkkk', 'vwkxkkxk', 'vwkkkkkk', '.vwwwww.'], blink: 'kkkkk', tail: 7,
    // Antena com a luz piscando; deita no deslize.
    top: (c, x, y, f, p) => { c.put(p.slide ? x : x + 3, y - 1, 'v'); c.put(p.slide ? x - 1 : x + (p.air ? 3 : 2), y - (p.slide ? 1 : 2), f % 10 < 5 ? 'y' : 's'); },
    pits: [[130, 148]], foes: [48, 302], hang: [190, 210], shelf: [238, 274],
    items: [[84, 6], [94, 6], [104, 6], [130, 14], [139, 17], [148, 14], [166, 6], [176, 6], [248, 12], [256, 12], [264, 12]],
    foe: ['p.......', '.p.eee..', 'ppeEeEe.', 'pYeEeEee', '.p.p.p.p'],
    item: ['..yy', '.yy.', 'yYYy', '.yy.', 'yy..'],
    block: (x, y, w) => y === 5 ? 'p' : y === 11 ? (x % 3 === 1 ? 'v' : null) : x === 0 || x === w - 1 ? 'P' : 'g',
    sign: ['p.p.ppp', '.p..p.p', 'p.p.ppp'],
  },
  {
    name: 'Musgo',
    pal: { w: '#b4ec74', v: '#7fc850', d: '#3f8a3a', k: '#17301c', x: '#ff9ec7', s: '#ff9ec7', S: '#d95a95', y: '#7fe3ff', Y: '#f2fdff', c: '#5fe08a', p: '#ffb84d', P: '#5a3a22', g: '#1e3a26', G: '#132618', t: '#3d6b3a', b: '#c98bff', e: '#c98bff', E: '#6d3aa8' },
    head: ['.wwwwww.', 'wwwwwwww', 'vwwkwwkw', 'vwwkwwkw', 'vwxwwwwx', '.vwwwww.'], blink: 'wwwww', tail: 5,
    // Duas folhinhas que abanam com o passo.
    top: (c, x, y, f, p) => { c.put(x + 3, y - 1, 'd'); if (p.slide) c.art(x - 1, y - 1, ['vvv']); else c.art(x, y - 3 + (f >> 2) % 2, ['vv..ww', '.vvww.']); },
    pits: [[160, 180]], foes: [40, 214, 304], hang: [250, 274], shelf: [76, 116],
    items: [[60, 6], [86, 12], [96, 12], [106, 12], [140, 6], [161, 14], [170, 17], [179, 14], [232, 6], [257, 3], [267, 3]],
    foe: ['e..e..e.', '.eE.eEe.', 'eEeEeEe.', '.EeEeE..', '..tEt...'],
    item: ['..y.', '.yy.', 'yYyy', 'yyyy', '.yy.'],
    // Tronco com cipós.
    block: (x, y, w) => y === 11 ? (x % 5 === 2 ? 'c' : null) : (x === 0 || x === w - 1) && (y === 5 || y === 10) ? null : y === 5 ? 'c' : y === 6 && x % 4 < 2 ? 'v' : y === 8 && x % 7 < 4 ? 'p' : 'P',
  },
  {
    name: 'Cometa',
    pal: { w: '#ffd36b', v: '#ff9f43', d: '#c25a2a', k: '#3a1420', x: '#ff6b3d', s: '#ff6b3d', S: '#ff3d7f', y: '#ffc9f3', Y: '#ffffff', c: '#cbbcff', p: '#8f84c9', P: '#4a4280', g: '#39345e', G: '#252142', t: '#5a5288', b: '#8f84c9', e: '#7ff3ff', E: '#2a8fc0' },
    head: ['w.www...', '.wwwwww.', 'vwwwwwww', 'vwwkwwkw', 'vwwkwwkw', '.vwwwww.'], blink: 'wwwww', tail: 10,
    // A chama da cabeça tremula pra trás.
    top: (c, x, y, f, p) => { const k = (f >> 1) % 3; c.put(x - 1, y + 1, 'x'); c.put(x - (k ? 1 : 2), y, 'v'); if (!p.slide) { c.put(x + 1 + (k === 1), y - 1, 'x'); c.put(x + (k === 2), y - 2, 'S'); } },
    pits: [[36, 52], [140, 160], [296, 310]], foes: [262], hang: [86, 106], shelf: [196, 226],
    items: [[12, 6], [20, 6], [44, 17], [70, 6], [122, 6], [141, 14], [150, 17], [160, 14], [206, 12], [216, 12], [262, 17]],
    foe: ['...e....', '..ee..e.', 'e.eE.eE.', 'eEeE.eE.', 'eEeEeEE.'],
    item: ['..y..', '..y..', 'yyYyy', '..y..', '..y..'],
    // Asteroide de contorno irregular.
    block: (x, y, w) => { const cut = [4, 2, 1, 0, 1, 3, 6][y - 5]; return x < cut || x >= w - cut - (y % 2) ? null : y < 7 ? 'p' : (x * 7 + y * 5) % 11 < 2 ? 'G' : y > 9 ? 'P' : 't'; },
  },
];

const canvas = (w, h, pal) => {
  const px = new Uint8Array(w * h * 4);
  const rgb = Object.fromEntries(Object.entries({ o: '#120d1f', ...pal }).map(([k, v]) => [k, [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16))]));
  const put = (x, y, c, a = 1) => { if (x >= 0 && y >= 0 && x < w && y < h) px.set([...rgb[c], Math.round(a * 255)], (y * w + x) * 4); };
  return { px, w, h, put, on: (x, y) => x >= 0 && y >= 0 && x < w && y < h && px[(y * w + x) * 4 + 3] > 0,
    art: (x, y, rows) => rows.forEach((r, j) => [...r].forEach((c, i) => c !== '.' && put(x + i, y + j, c))) };
};
const paste = (to, from, x, y) => { for (let j = 0; j < from.h; j++) to.px.set(from.px.subarray(j * from.w * 4, (j + 1) * from.w * 4), ((y + j) * to.w + x) * 4); };

/* ── Fase ── */
const drawLevel = (W, items) => {
  const c = canvas(L, H, W.pal), pit = x => W.pits.some(([a, b]) => x >= a && x < b);
  for (let x = 0; x < L; x++) {
    if (pit(x)) continue;
    const edge = pit(x - 1) || pit(x + 1), k = x % 20;
    c.put(x, GY, 'c');
    for (let j = 1; j < 4; j++) c.put(x, GY + j, edge ? 't' : j === 1 ? 'g' : 'G');
    if (!edge && k >= 3 && k <= 13) c.put(x, GY + 2, k === 3 ? 'p' : k === 13 ? 'b' : 't');
  }
  for (const x of W.foes) c.art(x - 4, GY - W.foe.length, W.foe);
  const [a, b] = W.hang;
  for (let x = a; x < b; x++) for (let y = 5; y < 12; y++) { const m = W.block(x - a, y, b - a); if (m) c.put(x, y, m); }
  if (W.sign) c.art(a + 6, 7, W.sign);
  for (let x = W.shelf[0]; x < W.shelf[1]; x++) {
    c.put(x, GY - RISE, 'p'); c.put(x, GY - RISE + 1, 'g'); c.put(x, GY - RISE + 2, x % 4 ? 'G' : 't');
  }
  if (items) for (const [x, y] of W.items) c.art(x - 2, GY - y - 2, W.item);
  return c;
};

/* ── Corredor ── */
const LEGS = [['..dd.vv.', '.dd...vv'], ['..dd.vv.', '..d..v..'], ['...dvv..', '...dv...'], ['..dvv...', '.dd.v...']];
const drawRunner = (W, sheet, row) => {
  // Saltos: [de, até, altura, chão na saída, chão na chegada].
  const jumps = [
    ...W.foes.map(x => [x - 14, x + 14, 11, 0, 0]), ...W.pits.map(([a, b]) => [a - 8, b + 10, 11, 0, 0]),
    [W.shelf[0] - 18, W.shelf[0] + 6, 5, 0, RISE], [W.shelf[1] - 2, W.shelf[1] + 12, 1, RISE, 0],
  ];
  const pose = x => {
    const j = jumps.find(([a, b]) => x >= a && x < b);
    if (j) { const t = (x - j[0]) / (j[1] - j[0]); return { y: j[3] + (j[4] - j[3]) * t + 4 * j[2] * t * (1 - t), air: t < 0.5 ? 1 : -1 }; }
    return { y: x >= W.shelf[0] && x < W.shelf[1] ? RISE : 0, slide: x >= W.hang[0] - 10 && x < W.hang[1] + 8 };
  };
  const hits = (x, y) => (y >= GY && y < GY + 4 && W.pits.some(([a, b]) => x >= a && x < b))
    || W.foes.some(e => (W.foe[y - GY + W.foe.length]?.[x - e + 4] ?? '.') !== '.')
    || (x >= W.hang[0] && x < W.hang[1] && y >= 5 && y < 12);

  const tail = Array.from({ length: W.tail }, () => GY - 5);
  for (let f = -N; f < N; f++) { // a primeira volta só acomoda o rastro
    const wx = (f + N) % N * STEP, p = pose(wx), c = canvas(FW, H, W.pal), foot = GY - Math.round(p.y);
    const step = (f + N) % 8 >> 1, bob = p.air || p.slide ? 0 : step % 2, x = CX - 4;
    const head = foot - (p.slide ? 7 : 10) - bob, neck = head + 6;
    tail.unshift(neck); tail.pop();
    if (f < 0) continue;
    if (p.slide) {
      c.art(x + 1, foot - 2, ['dvvvvvvv.', '.ddddddvv']);
    } else {
      c.art(x, neck, ['..vvvv..', '..dvvd..']);
      c.art(x, foot - 2, p.air === 1 ? ['.dd.vvv.', 'dd......'] : p.air ? ['..dd.vv.', '..d...v.'] : LEGS[step]);
      c.put(x + (p.air ? 7 : [6, 5, 2, 4][step]), neck + (p.air ? 0 : 1), 'w');
    }
    // O rastro (cachecol, pétalas, chama) guarda por onde o pescoço passou.
    tail.forEach((y, i) => { if (!i) return; const w = Math.round(Math.sin(f * TAU / 8 + i) * (i > 3 ? 0.8 : 0.3)); c.put(x + 2 - i, y + w, 's'); if (i < W.tail - 2) c.put(x + 2 - i, y + w + 1, 'S'); });
    for (let i = 1; i < 7; i++) c.put(x + i, neck, 's');
    c.art(x, head, W.head);
    if (f % 40 < 2) c.art(x + 3, head + 3, [W.blink]);
    W.top(c, x, head, f, p);

    for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < FW; cx++)
      if (c.on(cx, cy) && hits((wx + cx - CX + L) % L, cy)) throw new Error(`${W.name} bate na fase no quadro ${f}`);

    const solid = c.px.slice(), was = (cx, cy) => cx >= 0 && cy >= 0 && cx < FW && cy < H && solid[(cy * FW + cx) * 4 + 3] > 0;
    for (let cy = 0; cy < foot; cy++) for (let cx = 0; cx < FW; cx++)
      if (!was(cx, cy) && (was(cx - 1, cy) || was(cx + 1, cy) || was(cx, cy - 1) || was(cx, cy + 1))) c.put(cx, cy, 'o');
    // Poeira do deslize e brilho do item que ele pegou.
    if (p.slide && f % 2) [[6, 1], [9, 2], [12, 1]].forEach(([dx, dy]) => c.put(CX - dx - f % 3, GY - dy, 'v', 0.7));
    for (const [bx, by] of W.items) {
      const age = (wx - bx) / STEP;
      if (age >= 0 && age < 5) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c.put(CX + dx * (3 + age), GY - by + dy * (3 + age), age < 3 ? 'Y' : 'y', 1 - age * 0.16);
    }
    paste(sheet, c, f * FW, row * H);
  }
};

const run = canvas(FW * N, H * WORLDS.length), level = canvas(L, H * WORLDS.length * 2);
WORLDS.forEach((W, i) => {
  paste(level, drawLevel(W, true), 0, i * H);
  paste(level, drawLevel(W, false), 0, (i + WORLDS.length) * H);
  drawRunner(W, run, i);
});
for (const [name, c] of [['gamer-run', run], ['gamer-run-level', level]]) {
  const file = png(c.w, c.h, c.px);
  writeFileSync(new URL(`../public/themes/${name}.png`, import.meta.url), file);
  console.log(`${name}: ${c.w}x${c.h}, ${(file.length / 1024).toFixed(1)} KB`);
}
