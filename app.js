'use strict';

/* =====================================================================
   Nail Salon — a no-words nail painting toy for little kids.
   Plain JavaScript + <canvas>. No libraries, works offline.
   ===================================================================== */

const $ = (s) => document.querySelector(s);
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const NW = 500, NH = 880;           // resolution of each nail's paint layer (room for long shapes)
const TAU = Math.PI * 2;

const COLORS = [
  '#FF3B5C', '#FF9A3D', '#FFE14D', '#5BD15B', '#3EDBB0', '#7FD8FF',
  '#3D8BFF', '#A259FF', '#FF5FA2', '#FFB3D1', '#FFFFFF', '#2E2A33',
];
const SKINS = ['#FFE3D0', '#F6CBA8', '#E2AE85', '#C68B5F', '#9C6441', '#6B4429'];
const SHAPES = ['square', 'round', 'oval', 'almond', 'stiletto'];
// where each shape's tip starts, as a fraction of the nail box (square is the shortest)
const SHAPE_TOP = { square: 0.2045, round: 0.16, oval: 0.1, almond: 0.02, stiletto: 0 };
const STICKERS = ['heart', 'star', 'flower', 'bow', 'butterfly', 'gem', 'emerald', 'roundgem', 'heartgem', 'pearl', 'rainbow'];
const GEMS = ['gem', 'emerald', 'roundgem', 'heartgem'];
const CHAR_FONT = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', DIGITS = '0123456789';   // these twinkle
// everything except the pearl and the rainbow takes the selected color

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const state = {
  skin: Math.min(+store.get('skin', 1) || 0, SKINS.length - 1),
  muted: store.get('muted', '0') === '1',
  color: COLORS[8],
  tool: 'brush',
  sticker: 'heart',
  shape: 'square',
  customColor: '#9B5DE5',
  recent: [],
  lower: false,
  rainbow: false,        // rainbow paint: color moves round the rainbow
  hue: 0,          // letters page shows lowercase
  lastChar: 'A',            // last few wheel picks, newest first
  wheelHS: [275, 0.6],   // hue and strength of the last wheel pick
  view: 'hand',      // hand | zoomIn | nail | zoomOut
  nail: 0,           // which nail is open
  anim: null,        // { start, dur, from, to, done }
  washing: null,     // start time of the wash animation
  washCleared: false,
  particles: [],
  bubbles: [],
};

/* Each nail keeps its own paint layer plus a list of twinkling sparkles. */
if (SHAPES.includes(store.get('shape', ''))) state.shape = store.get('shape', '');
if (/^#[0-9A-F]{6}$/.test(store.get('customColor', ''))) state.customColor = store.get('customColor', '');
state.lower = !!store.get('lower', '');
state.recent = store.get('recent', '').split(',').filter((c) => /^#[0-9A-F]{6}$/.test(c)).slice(0, 5);
{ const hs = store.get('wheelHS', '').split(',').map(Number); if (hs.length === 2 && hs.every(Number.isFinite)) state.wheelHS = hs; }

const nails = Array.from({ length: 5 }, () => {
  const canvas = document.createElement('canvas');
  canvas.width = NW; canvas.height = NH;
  return { canvas, ctx: canvas.getContext('2d'), twinkles: [] };
});

/* ---------------------------------------------------------------- color */
function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const c = A.map((v, i) => Math.round(v + (B[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
const shade = (c, t) => (t < 0 ? mix(c, '#000000', -t) : mix(c, '#FFFFFF', t));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

/* ---------------------------------------------------------------- sound */
let ac = null;
function audio() {
  if (!ac) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) ac = new AC();
  }
  if (ac && ac.state === 'suspended') ac.resume();
  return ac;
}
function tone({ f = 600, f2 = null, dur = 0.12, type = 'sine', vol = 0.15, delay = 0 } = {}) {
  if (state.muted) return;
  const a = audio(); if (!a) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t); o.stop(t + dur + 0.03);
}
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26];
const sfx = {
  pop: () => tone({ f: 520, f2: 950, dur: 0.1 }),
  note: (i) => tone({ f: 523 * Math.pow(2, SCALE[i % SCALE.length] / 12), dur: 0.22, type: 'triangle', vol: 0.12 }),
  fill: () => { tone({ f: 260, f2: 780, dur: 0.28, type: 'triangle', vol: 0.14 }); sfx.sparkle(0.25); },
  sticker: () => { tone({ f: 660, f2: 1320, dur: 0.08 }); tone({ f: 990, f2: 1760, dur: 0.1, delay: 0.07 }); },
  sparkle: (d = 0) => { for (let i = 0; i < 4; i++) tone({ f: rand(1600, 3000), dur: 0.09, vol: 0.05, delay: d + i * 0.05 }); },
  zoomIn: () => tone({ f: 300, f2: 1100, dur: 0.35, vol: 0.08 }),
  zoomOut: () => tone({ f: 1100, f2: 300, dur: 0.35, vol: 0.08 }),
  wash: () => { for (let i = 0; i < 10; i++) tone({ f: rand(250, 500), f2: rand(800, 1400), dur: 0.07, vol: 0.1, delay: i * 0.08 }); },
  tink: () => tone({ f: rand(2200, 3600), dur: 0.05, vol: 0.035 }),
  swish: () => tone({ f: rand(380, 520), f2: rand(560, 700), dur: 0.06, type: 'triangle', vol: 0.035 }),
};

/* ---------------------------------------------------------------- shapes */
/* Nail outline inside a w×h box: tip at the top, cuticle curve at the bottom.
   Every shape shares the same box, so painting carries over when the shape changes. */
function nailPath(ctx, x, y, w, h, shape = state.shape) {
  const t = y + h * SHAPE_TOP[shape], cx = x + w / 2;
  const bot = y + h * 0.873, rb = h * 0.127;
  ctx.beginPath();
  if (shape === 'square') {
    const r = w * 0.2;
    ctx.moveTo(x, t + r);
    ctx.quadraticCurveTo(x, t, x + r, t - h * 0.003);
    ctx.quadraticCurveTo(cx, t - h * 0.015, x + w - r, t - h * 0.003);
    ctx.quadraticCurveTo(x + w, t, x + w, t + r);
  } else if (shape === 'round' || shape === 'oval') {
    const ry = w * (shape === 'round' ? 0.42 : 0.75);
    ctx.moveTo(x, t + ry);
    ctx.ellipse(cx, t + ry, w / 2, ry, 0, Math.PI, 0);
  } else if (shape === 'almond') {
    ctx.moveTo(x, t + h * 0.42);
    ctx.bezierCurveTo(x, t + h * 0.16, cx - w * 0.2, t, cx, t);
    ctx.bezierCurveTo(cx + w * 0.2, t, x + w, t + h * 0.16, x + w, t + h * 0.42);
  } else {
    ctx.moveTo(x, t + h * 0.5);
    ctx.bezierCurveTo(x, t + h * 0.28, cx - w * 0.06, t + h * 0.06, cx, t);
    ctx.bezierCurveTo(cx + w * 0.06, t + h * 0.06, x + w, t + h * 0.28, x + w, t + h * 0.5);
  }
  ctx.lineTo(x + w, bot);
  ctx.ellipse(cx, bot, w / 2, rb, 0, 0, Math.PI);
  ctx.closePath();
}

function starPath(ctx, x, y, r, points = 5, inner = 0.45) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 ? r * inner : r;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function heartPath(ctx, x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.35);
  ctx.bezierCurveTo(x - s * 0.1, y + s * 0.25, x - s * 0.5, y + s * 0.05, x - s * 0.5, y - s * 0.2);
  ctx.bezierCurveTo(x - s * 0.5, y - s * 0.5, x - s * 0.1, y - s * 0.55, x, y - s * 0.25);
  ctx.bezierCurveTo(x + s * 0.1, y - s * 0.55, x + s * 0.5, y - s * 0.5, x + s * 0.5, y - s * 0.2);
  ctx.bezierCurveTo(x + s * 0.5, y + s * 0.05, x + s * 0.1, y + s * 0.25, x, y + s * 0.35);
  ctx.closePath();
}

/* A four-point twinkle. */
function sparklePath(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.closePath();
}

/* ---------------------------------------------------------------- stickers */
function drawSticker(ctx, type, x, y, s, color = state.color) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = s * 0.08;
  ctx.shadowOffsetY = s * 0.04;
  const outline = (w = s * 0.04) => { ctx.shadowColor = 'transparent'; ctx.lineWidth = w; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke(); };
  if (type.startsWith('char:')) {
    // a letter or number: chunky rounded glyph in the color, white outline
    const ch = type.slice(5);
    ctx.font = `900 ${s * 0.86}px ${CHAR_FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const m = ctx.measureText(ch);
    const cy = y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    ctx.lineWidth = s * 0.11; ctx.strokeStyle = '#fff';
    ctx.strokeText(ch, x, cy);
    ctx.shadowColor = 'transparent';
    const g = ctx.createLinearGradient(x, y - s * 0.4, x, y + s * 0.4);
    g.addColorStop(0, shade(color, 0.3)); g.addColorStop(1, shade(color, -0.15));
    ctx.fillStyle = g;
    ctx.fillText(ch, x, cy);
    ctx.lineWidth = s * 0.012; ctx.strokeStyle = shade(color, -0.4);
    ctx.strokeText(ch, x, cy);
  } else if (type === 'heart') {
    heartPath(ctx, x, y + s * 0.05, s);
    const g = ctx.createLinearGradient(x, y - s / 2, x, y + s / 2);
    g.addColorStop(0, shade(color, 0.35)); g.addColorStop(1, shade(color, -0.18));
    ctx.fillStyle = g; ctx.fill(); outline();
    ctx.beginPath(); ctx.ellipse(x - s * 0.24, y - s * 0.17, s * 0.09, s * 0.05, -0.7, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fill();
  } else if (type === 'star') {
    starPath(ctx, x, y + s * 0.03, s * 0.52, 5, 0.48);
    const g = ctx.createLinearGradient(x, y - s / 2, x, y + s / 2);
    g.addColorStop(0, shade(color, 0.4)); g.addColorStop(1, shade(color, -0.1));
    ctx.fillStyle = g; ctx.fill(); outline();
    const face = shade(color, -0.65);
    ctx.fillStyle = face;
    ctx.beginPath(); ctx.arc(x - s * 0.1, y + s * 0.02, s * 0.04, 0, TAU); ctx.arc(x + s * 0.1, y + s * 0.02, s * 0.04, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y + s * 0.08, s * 0.07, 0.2, Math.PI - 0.2); ctx.lineWidth = s * 0.025; ctx.strokeStyle = face; ctx.stroke();
  } else if (type === 'flower') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU - Math.PI / 2;
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * s * 0.25, y + Math.sin(a) * s * 0.25, s * 0.2, 0, TAU);
      ctx.fillStyle = i % 2 ? shade(color, 0.4) : shade(color, 0.1); ctx.fill();
    }
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(x, y, s * 0.15, 0, TAU); ctx.fillStyle = color === '#FFE14D' ? '#FF9A3D' : '#FFD93D'; ctx.fill();
    ctx.beginPath(); ctx.arc(x - s * 0.04, y - s * 0.04, s * 0.05, 0, TAU); ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fill();
  } else if (type === 'gem') {
    const r = s * 0.48;
    const top = y - r * 0.55, mid = y - r * 0.15, bot = y + r * 0.75;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.5, top); ctx.lineTo(x + r * 0.5, top); ctx.lineTo(x + r, mid);
    ctx.lineTo(x, bot); ctx.lineTo(x - r, mid); ctx.closePath();
    ctx.fillStyle = shade(color, -0.15); ctx.fill(); outline();
    ctx.shadowColor = 'transparent';
    const facet = (pts, c) => { ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.closePath(); ctx.fillStyle = c; ctx.fill(); };
    facet([[x - r * 0.5, top], [x + r * 0.5, top], [x + r * 0.3, mid], [x - r * 0.3, mid]], shade(color, 0.45));
    facet([[x - r, mid], [x - r * 0.3, mid], [x, bot]], shade(color, 0.15));
    facet([[x + r, mid], [x + r * 0.3, mid], [x, bot]], shade(color, -0.3));
    facet([[x - r * 0.5, top], [x - r * 0.3, mid], [x - r, mid]], shade(color, 0.25));
    sparklePath(ctx, x - r * 0.25, top + r * 0.2, r * 0.22); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (type === 'emerald') {
    // emerald cut: a tall octagon with stepped facets around a flat table
    const oct = (w, h, c) => {
      const L = x - w / 2, R = x + w / 2, T = y - h / 2, B = y + h / 2;
      return [[L + c, T], [R - c, T], [R, T + c], [R, B - c], [R - c, B], [L + c, B], [L, B - c], [L, T + c]];
    };
    const outer = oct(s * 0.62, s * 0.82, s * 0.14), inner = oct(s * 0.36, s * 0.54, s * 0.08);
    const poly = (pts, c) => { ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.closePath(); if (c) { ctx.fillStyle = c; ctx.fill(); } };
    poly(outer, shade(color, -0.3));
    outline();
    ctx.shadowColor = 'transparent';
    const shades = [0.35, 0.2, -0.05, -0.35, -0.45, -0.25, 0.1, 0.3].map((t) => shade(color, t));
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      poly([outer[i], outer[j], inner[j], inner[i]], shades[i]);
    }
    const tg = ctx.createLinearGradient(x - s * 0.2, y - s * 0.3, x + s * 0.2, y + s * 0.3);
    tg.addColorStop(0, shade(color, 0.5)); tg.addColorStop(0.5, shade(color, 0.05)); tg.addColorStop(1, shade(color, -0.25));
    poly(inner, tg);
    ctx.globalAlpha = 0.5;
    poly([[x - s * 0.15, y - s * 0.24], [x - s * 0.05, y - s * 0.24], [x - s * 0.15, y - s * 0.02]], '#FFFFFF');
    ctx.globalAlpha = 1;
    sparklePath(ctx, x - s * 0.12, y - s * 0.2, s * 0.1); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (type === 'roundgem') {
    // round brilliant: facets radiating from an octagonal table
    const r = s * 0.42, n = 8;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = shade(color, -0.2); ctx.fill(); outline();
    ctx.shadowColor = 'transparent';
    const P = (rr, i) => [x + Math.cos((i / n) * TAU - Math.PI / 2) * rr, y + Math.sin((i / n) * TAU - Math.PI / 2) * rr];
    for (let i = 0; i < n; i++) {
      const [ax, ay] = P(r * 0.98, i), [bx, by] = P(r * 0.98, i + 1), [cx2, cy2] = P(r * 0.5, i + 0.5);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(cx2, cy2); ctx.closePath();
      ctx.fillStyle = shade(color, [0.35, 0.15, -0.1, -0.35, -0.4, -0.15, 0.1, 0.3][i]); ctx.fill();
    }
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const [px, py] = P(r * 0.5, i + 0.5); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.closePath();
    const tg = ctx.createLinearGradient(x - r * 0.5, y - r * 0.5, x + r * 0.5, y + r * 0.5);
    tg.addColorStop(0, shade(color, 0.55)); tg.addColorStop(1, shade(color, 0));
    ctx.fillStyle = tg; ctx.fill();
    sparklePath(ctx, x - r * 0.3, y - r * 0.35, r * 0.28); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (type === 'heartgem') {
    heartPath(ctx, x, y + s * 0.05, s);
    ctx.fillStyle = shade(color, -0.25); ctx.fill(); outline();
    ctx.shadowColor = 'transparent';
    // lighter inner heart for the table, darker sides for the facets
    ctx.save();
    heartPath(ctx, x, y + s * 0.05, s); ctx.clip();
    ctx.fillStyle = shade(color, 0.2);
    ctx.beginPath(); ctx.moveTo(x - s * 0.6, y - s * 0.6); ctx.lineTo(x, y - s * 0.6); ctx.lineTo(x, y + s * 0.5); ctx.lineTo(x - s * 0.6, y + s * 0.5); ctx.fill();
    ctx.restore();
    heartPath(ctx, x, y + s * 0.02, s * 0.55);
    const tg = ctx.createLinearGradient(x - s * 0.2, y - s * 0.2, x + s * 0.2, y + s * 0.2);
    tg.addColorStop(0, shade(color, 0.6)); tg.addColorStop(1, shade(color, 0.1));
    ctx.fillStyle = tg; ctx.fill();
    sparklePath(ctx, x - s * 0.18, y - s * 0.14, s * 0.1); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (type === 'pearl') {
    const r = s * 0.36;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
    g.addColorStop(0, '#FFFFFF'); g.addColorStop(0.5, '#FBF1F6'); g.addColorStop(1, '#D8C3D6');
    ctx.fillStyle = g; ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.38, r * 0.18, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (type === 'bow') {
    const c1 = shade(color, 0.05), c2 = shade(color, -0.25);
    ctx.fillStyle = c1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x - s * 0.2, y - s * 0.45, x - s * 0.6, y - s * 0.3, x - s * 0.5, y + s * 0.05);
    ctx.bezierCurveTo(x - s * 0.45, y + s * 0.3, x - s * 0.2, y + s * 0.2, x, y); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x + s * 0.2, y - s * 0.45, x + s * 0.6, y - s * 0.3, x + s * 0.5, y + s * 0.05);
    ctx.bezierCurveTo(x + s * 0.45, y + s * 0.3, x + s * 0.2, y + s * 0.2, x, y); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(x, y, s * 0.12, 0, TAU); ctx.fillStyle = c2; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.3, y - s * 0.12, s * 0.08, s * 0.04, -0.5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + s * 0.3, y - s * 0.12, s * 0.08, s * 0.04, 0.5, 0, TAU); ctx.fill();
  } else if (type === 'butterfly') {
    const wing = (dx, dy, rx, ry, rot, c) => { ctx.beginPath(); ctx.ellipse(x + dx, y + dy, rx, ry, rot, 0, TAU); ctx.fillStyle = c; ctx.fill(); };
    wing(-s * 0.22, -s * 0.12, s * 0.22, s * 0.17, -0.5, shade(color, -0.05));
    wing(s * 0.22, -s * 0.12, s * 0.22, s * 0.17, 0.5, shade(color, -0.05));
    wing(-s * 0.17, s * 0.15, s * 0.14, s * 0.12, 0.5, shade(color, 0.4));
    wing(s * 0.17, s * 0.15, s * 0.14, s * 0.12, -0.5, shade(color, 0.4));
    ctx.shadowColor = 'transparent';
    wing(-s * 0.24, -s * 0.13, s * 0.07, s * 0.06, 0, shade(color, 0.7));
    wing(s * 0.24, -s * 0.13, s * 0.07, s * 0.06, 0, shade(color, 0.7));
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.05, s * 0.28, 0, 0, TAU); ctx.fillStyle = '#4A2E5C'; ctx.fill();
    ctx.lineWidth = s * 0.02; ctx.strokeStyle = '#4A2E5C';
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.25); ctx.quadraticCurveTo(x - s * 0.05, y - s * 0.4, x - s * 0.13, y - s * 0.42); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.25); ctx.quadraticCurveTo(x + s * 0.05, y - s * 0.4, x + s * 0.13, y - s * 0.42); ctx.stroke();
  } else if (type === 'rainbow') {
    const bands = ['#FF3B5C', '#FF9A3D', '#FFE14D', '#5BD15B', '#3D8BFF', '#A259FF'];
    const bw = s * 0.06;
    ctx.lineCap = 'butt';
    bands.forEach((c, i) => {
      ctx.beginPath(); ctx.arc(x, y + s * 0.18, s * 0.46 - i * bw, Math.PI, 0);
      ctx.lineWidth = bw + 0.5; ctx.strokeStyle = c; ctx.stroke();
      ctx.shadowColor = 'transparent';
    });
    const cloud = (cx) => {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx, y + s * 0.2, s * 0.1, 0, TAU); ctx.arc(cx - s * 0.09, y + s * 0.24, s * 0.07, 0, TAU); ctx.arc(cx + s * 0.09, y + s * 0.24, s * 0.07, 0, TAU); ctx.fill();
    };
    cloud(x - s * 0.36); cloud(x + s * 0.36);
  }
  ctx.restore();
}

/* ---------------------------------------------------------------- nails */
function drawNail(ctx, nail, x, y, w, h, now) {
  ctx.save();
  const m = ctx.getTransform(), px = Math.hypot(m.a, m.b);
  ctx.shadowColor = 'rgba(80,30,30,0.35)';
  ctx.shadowBlur = w * px * 0.08;
  ctx.shadowOffsetY = w * px * 0.02;
  nailPath(ctx, x, y, w, h);
  ctx.fillStyle = '#F2C8C8';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.clip();
  // natural nail: one soft, even pink
  ctx.fillStyle = '#F1CBC6';
  ctx.fillRect(x, y, w, h);
  // painted layer
  ctx.drawImage(nail.canvas, x, y, w, h);
  // twinkles
  const sx = w / NW, sy = h / NH;
  ctx.fillStyle = '#fff';
  for (const t of nail.twinkles) {
    const k = 0.5 + 0.5 * Math.sin(now * 0.004 + t.p);
    if (k < 0.15) continue;
    sparklePath(ctx, x + t.x * sx, y + t.y * sy, t.r * sx * k);
    ctx.globalAlpha = k;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // curvature: darker at the sides and toward the cuticle
  const eg = ctx.createLinearGradient(x, 0, x + w, 0);
  eg.addColorStop(0, 'rgba(60,20,30,0.12)'); eg.addColorStop(0.12, 'rgba(60,20,30,0)');
  eg.addColorStop(0.88, 'rgba(60,20,30,0)'); eg.addColorStop(1, 'rgba(60,20,30,0.14)');
  ctx.fillStyle = eg;
  ctx.fillRect(x, y, w, h);
  const cg = ctx.createLinearGradient(0, y + h * 0.82, 0, y + h);
  cg.addColorStop(0, 'rgba(60,20,30,0)'); cg.addColorStop(1, 'rgba(60,20,30,0.08)');
  ctx.fillStyle = cg;
  ctx.fillRect(x, y + h * 0.8, w, h * 0.2);
  ctx.restore();
  nailPath(ctx, x, y, w, h);
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeStyle = 'rgba(90,40,40,0.18)';
  ctx.stroke();
  ctx.restore();
}

/* ---------------------------------------------------------------- the hand */
// A right hand seen from the back, fingers spread, palm running off the bottom of the screen.
// Design space is about 760 × 600 (the visible area); the hand extends past it on purpose.
// Base = where the finger meets the palm. a = lean in degrees (0 = straight up).
// wb / wt = finger width at base / tip. Order: thumb, index, middle, ring, pinky.
const FINGERS = [
  { x: 585, y: 585, a: 50, len: 245, wb: 132, wt: 100 },
  { x: 425, y: 445, a: 7, len: 405, wb: 108, wt: 84 },
  { x: 322, y: 442, a: -6, len: 425, wb: 108, wt: 86 },
  { x: 232, y: 458, a: -18, len: 362, wb: 102, wt: 82 },
  { x: 178, y: 500, a: -42, len: 255, wb: 96, wt: 74 },
];
const rad = (d) => (d * Math.PI) / 180;

function nailBoxInFinger(f) {
  const w = f.wt * 0.8, h = w * 1.76;
  return { x: -w / 2, y: -f.len - f.wt * 0.02 - w * 0.36, w, h };
}
function nailCenterDesign(i) {
  const f = FINGERS[i], b = nailBoxInFinger(f), cy = b.y + b.h / 2, a = rad(f.a);
  return { x: f.x - cy * Math.sin(a), y: f.y + cy * Math.cos(a) };
}
function inFinger(ctx, f, fn) {
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(rad(f.a));
  fn();
  ctx.restore();
}
/* The hand and the close-up fingertip are 3D renders (see tools/render_hand.py), one per skin tone.
   HB is the area of design space the hand image covers; CLOSE is the close-up crop, in the
   middle finger's own frame. Both must match render_hand.py. */
const HB = { x: -160, y: -40, w: 1100, h: 960 };
const CLOSE = { finger: 2, halfW: 130, above: 24, below: 300 };
const handImgs = SKINS.map((_, i) => { const im = new Image(); im.src = `img/hand-${i}.webp`; return im; });
const fingerImgs = SKINS.map((_, i) => { const im = new Image(); im.src = `img/finger-${i}.webp`; return im; });
const ready = (im) => im.complete && im.naturalWidth > 0;

function drawHandDesign(ctx, now) {
  const im = handImgs[state.skin];
  if (ready(im)) ctx.drawImage(im, HB.x, HB.y, HB.w, HB.h);
  FINGERS.forEach((f, i) => inFinger(ctx, f, () => {
    const b = nailBoxInFinger(f);
    drawNail(ctx, nails[i], b.x, b.y, b.w, b.h, now);
  }));
}

/* Close-up: place the fingertip render so its nail spot lands exactly on the nail. */
function drawCloseFinger(ctx, L) {
  const im = fingerImgs[state.skin];
  if (!ready(im)) return;
  const f = FINGERS[CLOSE.finger], b = nailBoxInFinger(f);
  const k = L.w / b.w;                       // screen px per design unit
  const top = L.y + (-f.len - CLOSE.above - b.y) * k;
  ctx.save();
  ctx.shadowColor = 'rgba(110,60,80,0.3)';
  ctx.shadowBlur = 40 * DPR;
  ctx.shadowOffsetX = -8 * DPR;
  ctx.shadowOffsetY = 16 * DPR;
  ctx.drawImage(im, SW / 2 - CLOSE.halfW * k, top, CLOSE.halfW * 2 * k, (CLOSE.above + CLOSE.below) * k);
  ctx.restore();
}

/* ---------------------------------------------------------------- canvases */
const handCanvas = $('#handCanvas'), hctx = handCanvas.getContext('2d');
const nailCanvas = $('#nailCanvas'), nctx = nailCanvas.getContext('2d');
let HW = 0, HH = 0, SW = 0, SH = 0;

function resize() {
  HW = handCanvas.clientWidth; HH = handCanvas.clientHeight;
  handCanvas.width = HW * DPR; handCanvas.height = HH * DPR;
  SW = nailCanvas.clientWidth; SH = nailCanvas.clientHeight;
  nailCanvas.width = SW * DPR; nailCanvas.height = SH * DPR;
}

function handFit() {
  // keep every nail on screen; the palm runs off the bottom
  const s = Math.min(HW / 840, (HH - 10) / 610);
  const oy = HH - 600 * s;
  return { s, ox: HW / 2 - 385 * s, oy };
}

/* Where the nail sits on the close-up screen. */
function nailLayout() {
  // leave room above the nail for the rounded fingertip
  const h = Math.min(SH * 0.9, SW * 0.6 * 1.76);
  const w = h / 1.76;
  const y = (SH - h) / 2;
  return { x: (SW - w) / 2, y, w, h };
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function renderHand(now) {
  const ctx = hctx;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, HW, HH);
  const fit = handFit();
  let t = 0;
  if (state.anim) {
    const p = Math.min(1, (now - state.anim.start) / state.anim.dur);
    t = ease(state.view === 'zoomIn' ? p : 1 - p);
    if (p >= 1) { const done = state.anim.done; state.anim = null; done(); }
  }
  const n = nailCenterDesign(state.nail);
  const f = FINGERS[state.nail];
  const nb = nailBoxInFinger(f);
  // zoom target: nail roughly as large as on the close-up screen
  const target = nailLayout();
  const s1 = target.h / nb.h;
  const s = fit.s + (s1 - fit.s) * t;
  const cx0 = fit.ox + n.x * fit.s, cy0 = fit.oy + n.y * fit.s;
  const cx1 = HW / 2, cy1 = HH * 0.47;
  ctx.translate(cx0 + (cx1 - cx0) * t, cy0 + (cy1 - cy0) * t);
  ctx.rotate(-rad(f.a) * t);
  ctx.scale(s, s);
  ctx.translate(-n.x, -n.y);
  drawHandDesign(ctx, now);
}

function renderNailScreen(now) {
  const ctx = nctx;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, SW, SH);
  const L = nailLayout();
  // the finger behind the nail
  drawCloseFinger(ctx, L);

  drawNail(ctx, nails[state.nail], L.x, L.y, L.w, L.h, now);

  // bubbles from washing
  if (state.washing !== null) {
    const p = (now - state.washing) / 1300;
    if (p >= 0.45 && !state.washCleared) { clearNail(nails[state.nail]); state.washCleared = true; }
    if (p >= 1) { state.washing = null; state.bubbles = []; }
    for (const b of state.bubbles) {
      const by = L.y + L.h * 1.1 - (p - b.d) * L.h * 1.6 * b.v;
      if (p < b.d) continue;
      const bx = L.x + b.x * L.w + Math.sin(now * 0.006 + b.p) * 10;
      const r = b.r * L.w;
      ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU);
      ctx.fillStyle = 'rgba(210,240,255,0.55)'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(bx - r * 0.35, by - r * 0.35, r * 0.2, 0, TAU);
      ctx.fillStyle = '#fff'; ctx.fill();
    }
  }

  // sparkle particles
  state.particles = state.particles.filter((q) => now - q.born < q.life);
  for (const q of state.particles) {
    const k = (now - q.born) / q.life;
    const x = q.x + q.vx * k * 120, y = q.y + q.vy * k * 120 + k * k * 30;
    ctx.globalAlpha = 1 - k;
    ctx.fillStyle = q.c;
    starPath(ctx, x, y, q.r * (1 - k * 0.5), 5, 0.5);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawBrushCursor(ctx, now, L);
}

/* A nail-polish brush that follows her finger while she paints. */
const brushCur = { x: 0, y: 0, tilt: 0, down: false, upAt: 0 };
function drawBrushCursor(ctx, now, L) {
  const fade = brushCur.down ? 1 : 1 - (now - brushCur.upAt) / 220;
  if (fade <= 0) return;
  const S = Math.max(0.7, Math.min(1.3, L.w / 420));   // size follows the nail
  ctx.save();
  ctx.globalAlpha = fade;
  // Paint lands right under her finger, but the brush picture sits a little up and
  // to the left along its handle, so a fingertip doesn't hide it.
  const ang = -0.6 + brushCur.tilt, off = 46 * S;
  ctx.translate(brushCur.x + Math.sin(ang) * off, brushCur.y - Math.cos(ang) * off);
  ctx.rotate(ang);                         // handle leans up and to the left, clear of a right hand
  ctx.scale(S, S);
  ctx.shadowColor = 'rgba(60,20,40,0.3)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 6;
  // cap / handle (like a polish bottle lid)
  const hg = ctx.createLinearGradient(-17, 0, 17, 0);
  hg.addColorStop(0, '#2A2030'); hg.addColorStop(0.35, '#5A4A63'); hg.addColorStop(1, '#1C1522');
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.roundRect(-17, -250, 34, 150, 12); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.roundRect(-10, -240, 6, 128, 3); ctx.fill();
  // stem
  ctx.fillStyle = '#E9E4EC';
  ctx.fillRect(-4, -104, 8, 50);
  // flat polish brush: short bristles that fan out to a wide, rounded-square end
  const c = state.color;
  ctx.beginPath();
  ctx.moveTo(-10, -56);
  ctx.lineTo(10, -56);
  ctx.lineTo(15, -10);
  ctx.quadraticCurveTo(15, 2, 0, 2);
  ctx.quadraticCurveTo(-15, 2, -15, -10);
  ctx.closePath();
  const bg = ctx.createLinearGradient(-12, 0, 12, 0);
  bg.addColorStop(0, shade(c, 0.25)); bg.addColorStop(0.5, c); bg.addColorStop(1, shade(c, -0.25));
  ctx.fillStyle = bg; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = shade(c, -0.35); ctx.stroke();
  ctx.save(); ctx.clip();
  ctx.strokeStyle = 'rgba(40,20,40,0.22)'; ctx.lineWidth = 1.4;
  for (const bx of [-8, -3, 3, 8]) { ctx.beginPath(); ctx.moveTo(bx * 0.75, -54); ctx.lineTo(bx * 1.15, -2); ctx.stroke(); }
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath(); ctx.ellipse(-7, -32, 2.2, 15, -0.08, 0, TAU); ctx.fill();
  if (state.tool !== 'brush') {          // glitter or shimmer: sparkly tip
    for (let i = 0; i < 7; i++) {
      const t = (i * 0.37 + now * 0.0006) % 1;
      ctx.fillStyle = i % 2 ? '#fff' : '#FFE9A8';
      ctx.beginPath(); ctx.arc(Math.sin(i * 2.3) * 7 * (1 - t * 0.4), -52 + t * 46, 1.8, 0, TAU); ctx.fill();
    }
  }
  ctx.restore();
}

function burst(x, y, n = 14, colors) {
  const now = performance.now();
  const cs = colors || [state.color, '#FFFFFF', '#FFE14D', '#FF9FD0'];
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), v = rand(0.4, 1.2);
    state.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rand(6, 13), c: pick(cs), born: now, life: rand(500, 900) });
  }
}

function frame(now) {
  if (state.view !== 'nail') renderHand(now);
  if (state.view !== 'hand') renderNailScreen(now);
  requestAnimationFrame(frame);
}

/* ---------------------------------------------------------------- painting */
function clipped(nail, fn) {
  const ctx = nail.ctx;
  ctx.save();
  nailPath(ctx, 0, 0, NW, NH);
  ctx.clip();
  fn(ctx);
  ctx.restore();
}
function clearNail(nail) {
  nail.ctx.clearRect(0, 0, NW, NH);
  nail.twinkles = [];
}
function addTwinkle(nail, x, y, r) {
  if (nail.twinkles.length > 140) nail.twinkles.shift();
  nail.twinkles.push({ x, y, r, p: rand(0, TAU) });
}

const BRUSH = 34;
let stroke = null; // { id, x, y, dist, lastSound }

const rainbowColor = (h) => hsvToHex(((h % 360) + 360) % 360, 0.78, 1);
/* Move along the rainbow and make that the current color. */
function nextRainbow(step) {
  state.hue = (state.hue + step) % 360;
  state.color = rainbowColor(state.hue);
  return state.color;
}
function paintSegment(nail, x0, y0, x1, y1) {
  let len = Math.hypot(x1 - x0, y1 - y0);
  if (state.rainbow && len > 10) {   // short pieces so the colors blend smoothly
    const n = Math.ceil(len / 10);
    for (let i = 0; i < n; i++) {
      paintSegment(nail, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, x0 + (x1 - x0) * (i + 1) / n, y0 + (y1 - y0) * (i + 1) / n);
    }
    return;
  }
  const c = state.rainbow ? nextRainbow(len * 0.45) : state.color;
  clipped(nail, (ctx) => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (state.tool === 'brush') {
      ctx.strokeStyle = c;
      ctx.lineWidth = BRUSH * 2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    } else if (state.tool === 'shimmer') {
      // pearly satin: color drifts toward light and back as you paint
      const k = 0.5 + 0.5 * Math.sin(stroke.dist / 40);
      const pearl = c === '#FFFFFF' ? '#E9D6FF' : '#FFFFFF';
      ctx.strokeStyle = mix(c, pearl, 0.12 + k * 0.4);
      ctx.lineWidth = BRUSH * 2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      const n = Math.max(2, len * 0.5);
      for (let i = 0; i < n; i++) {
        const t = Math.random(), a = rand(0, TAU), d = Math.sqrt(Math.random()) * BRUSH;
        ctx.beginPath();
        ctx.arc(x0 + (x1 - x0) * t + Math.cos(a) * d, y0 + (y1 - y0) * t + Math.sin(a) * d, rand(0.8, 2), 0, TAU);
        ctx.fill();
      }
    } else if (state.tool === 'glitter') {
      ctx.strokeStyle = shade(c, c === '#2E2A33' ? 0 : -0.12);
      ctx.lineWidth = BRUSH * 2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      const flakes = [shade(c, 0.35), shade(c, 0.18), shade(c, -0.35), shade(c, -0.2), c, shade(c, 0.6)];
      const n = state.rainbow ? Math.max(40, len * 9) : Math.max(140, len * 9);
      for (let i = 0; i < n; i++) {
        const t = Math.random();
        const a = rand(0, TAU), d = Math.sqrt(Math.random()) * BRUSH * 1.02;
        const px = x0 + (x1 - x0) * t + Math.cos(a) * d, py = y0 + (y1 - y0) * t + Math.sin(a) * d;
        ctx.fillStyle = Math.random() < 0.04 ? '#FFFFFF' : pick(flakes);
        const sz = rand(1.5, 4);
        ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
      }
      if (Math.random() < 0.35 + len / 60) addTwinkle(nail, x1 + rand(-BRUSH, BRUSH), y1 + rand(-BRUSH, BRUSH), rand(10, 18));
    }
  });
  stroke.dist += len;
}

function applyFill(nail) {
  clipped(nail, (ctx) => {
    if (!state.rainbow) { ctx.fillStyle = state.color; ctx.fillRect(0, 0, NW, NH); return; }
    // rainbow bands from tip to cuticle
    const bands = ['#FF3B5C', '#FF9A3D', '#FFE14D', '#5BD15B', '#3D8BFF', '#A259FF'];
    const top = NH * SHAPE_TOP[state.shape], hh = (NH - top) / bands.length;
    ctx.fillStyle = bands[0]; ctx.fillRect(0, 0, NW, top + hh);
    bands.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(0, top + i * hh - 1, NW, hh + 2); });
  });
}

function applyPattern(nail, kind) {
  const c = state.color;
  // contrast helper: if painting white-on-nothing, still visible thanks to outline-free fill
  clipped(nail, (ctx) => {
    ctx.fillStyle = c;
    // rainbow: each stripe, dot or heart is the next color along
    const rb = (i) => { if (state.rainbow) ctx.fillStyle = rainbowColor(i * 50); };
    if (kind === 'stripes') {
      ctx.save();
      ctx.translate(NW / 2, NH / 2);
      ctx.rotate(-0.6);
      for (let y = -NH, i = 0; y < NH; y += 90, i++) { rb(i); ctx.fillRect(-NW * 1.5, y, NW * 3, 40); }
      ctx.restore();
    } else if (kind === 'dots') {
      let row = 0;
      for (let y = 40; y < NH; y += 85, row++) {
        for (let x = row % 2 ? 80 : 35; x < NW; x += 95) {
          rb(row * 2 + x / 95); ctx.beginPath(); ctx.arc(x, y, 24, 0, TAU); ctx.fill();
        }
      }
    } else if (kind === 'hearts') {
      let row = 0;
      for (let y = 70; y < NH + 40; y += 120, row++) {
        for (let x = row % 2 ? 125 : 50; x < NW + 40; x += 150) {
          rb(row * 2 + x / 150); heartPath(ctx, x, y, 80); ctx.fill();
        }
      }
    }
  });
}

/* ---------------------------------------------------------------- input */
function toNail(e) {
  const r = nailCanvas.getBoundingClientRect(), L = nailLayout();
  const sx = e.clientX - r.left, sy = e.clientY - r.top;
  return { sx, sy, x: ((sx - L.x) / L.w) * NW, y: ((sy - L.y) / L.h) * NH };
}

nailCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio();
  if (state.view !== 'nail' || state.washing !== null || stroke) return;
  const p = toNail(e);
  const nail = nails[state.nail];
  const t = state.tool;
  if (t === 'brush' || t === 'glitter' || t === 'shimmer') {
    stroke = { id: e.pointerId, x: p.x, y: p.y, dist: 0, lastSound: 0 };
    Object.assign(brushCur, { x: p.sx, y: p.sy, tilt: 0, down: true });
    try { nailCanvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    paintSegment(nail, p.x, p.y, p.x + 0.1, p.y + 0.1);
    t === 'glitter' ? sfx.tink() : sfx.swish();
  } else if (t === 'fill') {
    applyFill(nail); sfx.fill(); burst(p.sx, p.sy, 18);
  } else if (t === 'stripes' || t === 'dots' || t === 'hearts') {
    applyPattern(nail, t); sfx.fill(); burst(p.sx, p.sy, 16);
  } else if (t === 'sticker') {
    if (state.rainbow) nextRainbow(50);
    clipped(nail, (ctx) => drawSticker(ctx, state.sticker, p.x, p.y, state.sticker.startsWith('char:') ? 210 : 150));
    if ([...GEMS, 'pearl', 'star'].includes(state.sticker)) addTwinkle(nail, p.x - 25, p.y - 30, 22);
    sfx.sticker(); burst(p.sx, p.sy, 10, ['#FFFFFF', '#FFE14D', '#FF9FD0']);
  }
});
nailCanvas.addEventListener('pointermove', (e) => {
  if (!stroke || e.pointerId !== stroke.id) return;
  e.preventDefault();
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of events.length ? events : [e]) {
    const p = toNail(ev);
    paintSegment(nails[state.nail], stroke.x, stroke.y, p.x, p.y);
    stroke.x = p.x; stroke.y = p.y;
    // lean the brush a little against the direction she's moving
    brushCur.tilt += (Math.max(-0.35, Math.min(0.35, -(p.sx - brushCur.x) * 0.02)) - brushCur.tilt) * 0.25;
    brushCur.x = p.sx; brushCur.y = p.sy;
  }
  const now = performance.now();
  if (now - stroke.lastSound > 110) {
    stroke.lastSound = now;
    state.tool === 'glitter' ? sfx.tink() : sfx.swish();
  }
});
const endStroke = (e) => {
  if (stroke && e.pointerId === stroke.id) { stroke = null; if (state.rainbow) { refreshTools(); refreshTray(); } brushCur.down = false; brushCur.upAt = performance.now(); }
};
nailCanvas.addEventListener('pointerup', endStroke);
nailCanvas.addEventListener('pointercancel', endStroke);

/* Tap a finger on the hand to zoom in. Generous hit areas for small fingers. */
handCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio();
  if (state.view !== 'hand') return;
  const r = handCanvas.getBoundingClientRect(), fit = handFit();
  const dx = (e.clientX - r.left - fit.ox) / fit.s, dy = (e.clientY - r.top - fit.oy) / fit.s;
  let best = -1, bestD = Infinity;
  FINGERS.forEach((f, i) => {
    const a = rad(f.a), px = dx - f.x, py = dy - f.y;
    const lx = px * Math.cos(a) + py * Math.sin(a);   // into finger frame
    const ly = -px * Math.sin(a) + py * Math.cos(a);
    if (Math.abs(lx) < f.wb * 0.75 && ly < -f.len * 0.25 && ly > -f.len - 60) {
      const c = nailCenterDesign(i), d = Math.hypot(dx - c.x, dy - c.y);
      if (d < bestD) { bestD = d; best = i; }
    }
  });
  if (best >= 0) openNail(best);
});

function openNail(i) {
  state.nail = i;
  state.view = 'zoomIn';
  sfx.zoomIn();
  state.anim = {
    start: performance.now(), dur: 450,
    done: () => {
      state.view = 'nail';
      $('#nailScreen').classList.remove('hidden');
      $('#handScreen').classList.add('hidden');
    },
  };
}
function closeNail() {
  if (state.view !== 'nail') return;
  stroke = null;
  state.washing = null;
  state.particles = [];
  state.view = 'zoomOut';
  sfx.zoomOut();
  $('#handScreen').classList.remove('hidden');
  $('#nailScreen').classList.add('hidden');
  state.anim = { start: performance.now(), dur: 450, done: () => { state.view = 'hand'; } };
}

function wash() {
  if (state.view !== 'nail' || state.washing !== null) return;
  state.washing = performance.now();
  state.washCleared = false;
  state.bubbles = Array.from({ length: 26 }, () => ({ x: rand(0, 1), r: rand(0.05, 0.13), v: rand(0.8, 1.3), d: rand(0, 0.25), p: rand(0, TAU) }));
  sfx.wash();
}

/* ---------------------------------------------------------------- icons */
const ICONS = {
  hand: `<svg viewBox="0 0 64 64"><path d="M18 58c-4-6-9-14-11-19-1-3 3-5 5-2l5 6V14c0-2.5 4-2.5 4 0v18h2V8c0-2.5 4-2.5 4 0v24h2V10c0-2.5 4-2.5 4 0v22h2V16c0-2.5 4-2.5 4 0v26c0 7-3 12-6 16z" fill="#FFD9C2" stroke="#C47B5A" stroke-width="2.5" stroke-linejoin="round"/><rect x="18.2" y="13" width="2.6" height="4" rx="1.3" fill="#FF5FA2"/><rect x="24.2" y="7" width="2.6" height="4" rx="1.3" fill="#FFE14D"/><rect x="30.2" y="9" width="2.6" height="4" rx="1.3" fill="#7FD8FF"/><rect x="36.2" y="15" width="2.6" height="4" rx="1.3" fill="#A259FF"/></svg>`,
  wash: `<svg viewBox="0 0 64 64"><circle cx="24" cy="38" r="15" fill="#CDEFFF" stroke="#5BB8E8" stroke-width="3"/><circle cx="44" cy="22" r="10" fill="#CDEFFF" stroke="#5BB8E8" stroke-width="3"/><circle cx="48" cy="46" r="7" fill="#CDEFFF" stroke="#5BB8E8" stroke-width="3"/><circle cx="19" cy="32" r="4" fill="#fff"/><circle cx="41" cy="18" r="3" fill="#fff"/><circle cx="46" cy="44" r="2" fill="#fff"/></svg>`,
  soundOn: `<svg viewBox="0 0 64 64"><path d="M10 25h10l13-11v36L20 39H10z" fill="#FF5FA2"/><path d="M40 23c4 5 4 13 0 18M46 17c8 8 8 22 0 30" stroke="#FF5FA2" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`,
  soundOff: `<svg viewBox="0 0 64 64"><path d="M10 25h10l13-11v36L20 39H10z" fill="#C9B6C2"/><path d="M41 24l14 16M55 24L41 40" stroke="#C9B6C2" stroke-width="4" stroke-linecap="round"/></svg>`,
  brush: `<svg viewBox="0 0 64 64"><path d="M6 57c7-5 14 0 21-3s12 1 20-2" stroke="var(--edge, transparent)" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M6 57c7-5 14 0 21-3s12 1 20-2" stroke="var(--c)" stroke-width="6" fill="none" stroke-linecap="round"/><g transform="rotate(32 34 30)"><rect x="28" y="-2" width="12" height="28" rx="4" fill="#3B2E3A"/><rect x="31" y="1" width="3" height="21" rx="1.5" fill="#fff" fill-opacity=".35"/><rect x="32.5" y="25" width="3" height="7" fill="#D6CEDA"/><path d="M29 32h10l2.5 14q-7.5 4-15 0z" fill="var(--c)" stroke="#3B2E3A" stroke-width="1.6" stroke-linejoin="round"/><path d="M31.5 35l-.8 10M34 35v11M36.5 35l.8 10" stroke="#3B2E3A" stroke-opacity=".28" stroke-width="1.1" stroke-linecap="round"/><path d="M30.5 34l-.6 6" stroke="#fff" stroke-opacity=".6" stroke-width="1.6" stroke-linecap="round"/></g></svg>`,
  glitter: `<svg viewBox="0 0 64 64"><path d="M30 6q3 15 18 18-15 3-18 18-3-15-18-18 15-3 18-18z" fill="var(--c)" stroke="#3B2E3A" stroke-width="1.5" stroke-linejoin="round"/><path d="M50 36q2 8 9 9-7 2-9 9-2-7-9-9 7-1 9-9z" fill="#FFD86B"/><path d="M14 42q1.5 6 7 7-5.5 1.5-7 7-1.5-5.5-7-7 5.5-1 7-7z" fill="#FF9FD0"/><circle cx="46" cy="10" r="2.5" fill="#FFD86B"/><circle cx="8" cy="20" r="2" fill="var(--c)"/><circle cx="34" cy="54" r="2.5" fill="var(--c)"/></svg>`,
  shimmer: `<svg viewBox="0 0 64 64"><defs><linearGradient id="sh" x1="0" x2="1"><stop offset="0" stop-color="var(--c)"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="var(--c)"/></linearGradient></defs><path d="M6 44c10-18 20 6 30-12s16-6 22-10" stroke="url(#sh)" stroke-width="14" fill="none" stroke-linecap="round"/><path d="M6 44c10-18 20 6 30-12s16-6 22-10" stroke="#3B2E3A" stroke-opacity=".25" stroke-width="16" fill="none" stroke-linecap="round" style="mix-blend-mode:multiply"/><path d="M47 8q1.5 5 6 6-4.5 1-6 6-1-5-6-6 5-1 6-6z" fill="#FFD86B"/></svg>`,
  fill: `<svg viewBox="0 0 64 64"><path d="M14 20l18-12 16 24-18 12z" fill="#fff" stroke="#3B2E3A" stroke-width="3" stroke-linejoin="round"/><path d="M14 20l16 24c-2 1-5 1-7-1L11 26c-1-2 0-5 3-6z" fill="var(--c)" stroke="var(--edge, none)" stroke-width="1.5"/><path d="M48 32c4 6 8 10 8 15a6 6 0 0 1-12 0c0-5 4-9 4-15z" fill="var(--c)" stroke="#3B2E3A" stroke-width="2"/></svg>`,
  stripes: `<svg viewBox="0 0 64 64"><defs><clipPath id="cs"><circle cx="32" cy="32" r="25"/></clipPath></defs><circle cx="32" cy="32" r="25" fill="var(--pbg, #fff)"/><g clip-path="url(#cs)" fill="var(--c)" stroke="var(--edge, none)" stroke-width="1.5"><path d="M-10 30L30-10l8 8L-2 38zM-2 54L54-2l8 8L6 62zM18 70L70 18l8 8L26 78z"/></g><circle cx="32" cy="32" r="25" fill="none" stroke="#3B2E3A" stroke-width="3"/></svg>`,
  dots: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="25" fill="var(--pbg, #fff)" stroke="#3B2E3A" stroke-width="3"/><g fill="var(--c)" stroke="var(--edge, none)" stroke-width="1.5"><circle cx="22" cy="20" r="5"/><circle cx="40" cy="18" r="5"/><circle cx="31" cy="32" r="5"/><circle cx="17" cy="38" r="5"/><circle cx="46" cy="34" r="5"/><circle cx="26" cy="48" r="5"/><circle cx="40" cy="47" r="5"/></g></svg>`,
  hearts: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="25" fill="var(--pbg, #fff)" stroke="#3B2E3A" stroke-width="3"/><g fill="var(--c)" stroke="var(--edge, none)" stroke-width="1.5"><path d="M22 30c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z"/><path d="M42 30c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z"/><path d="M32 50c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z"/></g></svg>`,
  sticker: `<svg viewBox="0 0 64 64"><path d="M32 5l8 17 18 2-13 12 4 18-17-9-17 9 4-18L6 24l18-2z" fill="#FFE14D" stroke="#E0A000" stroke-width="3" stroke-linejoin="round"/><circle cx="26" cy="30" r="2.5" fill="#7A4A00"/><circle cx="38" cy="30" r="2.5" fill="#7A4A00"/><path d="M27 37q5 4 10 0" stroke="#7A4A00" stroke-width="2.5" fill="none" stroke-linecap="round"/><circle cx="52" cy="50" r="7" fill="#FF8CC6"/><circle cx="52" cy="50" r="3" fill="#FFE14D"/></svg>`,
};

const TOOLS = ['brush', 'glitter', 'shimmer', 'fill', 'stripes', 'dots', 'hearts', 'sticker'];

/* ---------------------------------------------------------------- UI */
function buildUI() {
  // skin tones
  const skins = $('#skins');
  SKINS.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'skin' + (i === state.skin ? ' on' : '');
    b.style.background = c;
    b.addEventListener('click', () => {
      state.skin = i; store.set('skin', i); sfx.note(i);
      skins.querySelectorAll('.skin').forEach((el, j) => el.classList.toggle('on', j === i));
    });
    skins.appendChild(b);
  });

  // tools
  const tools = $('#tools');
  TOOLS.forEach((t) => {
    const b = document.createElement('button');
    b.className = 'tool';
    b.dataset.tool = t;
    b.innerHTML = ICONS[t];
    b.addEventListener('click', () => { state.tool = t; sfx.pop(); refreshTools(); refreshPalette(); });
    tools.appendChild(b);
  });

  document.querySelectorAll('.shape-btn').forEach((b) => {
    b.appendChild(document.createElement('canvas'));
    b.addEventListener('click', () => {
      state.shape = SHAPES[(SHAPES.indexOf(state.shape) + 1) % SHAPES.length];
      store.set('shape', state.shape);
      sfx.pop(); sfx.sparkle(0.05);
      refreshShape();
    });
  });
  refreshShape();

  $('#backBtn').innerHTML = ICONS.hand;
  $('#backBtn').addEventListener('click', closeNail);
  $('#washBtn').innerHTML = ICONS.wash;
  $('#washBtn').addEventListener('click', wash);
  document.querySelectorAll('.sound-btn').forEach((b) => b.addEventListener('click', () => {
    state.muted = !state.muted; store.set('muted', state.muted ? '1' : '0');
    refreshSound(); sfx.pop();
  }));

  refreshTools(); refreshPalette(); refreshSound();
}

function refreshTools() {
  document.documentElement.style.setProperty('--c', state.color);
  // light colors (white, pale pink...) get a darker backdrop and edges so they stay visible
  const [r, g, b] = hexToRgb(state.color);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 190;
  document.documentElement.classList.toggle('light-pick', light);
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === state.tool));
}
/* The shape button shows the current nail shape. */
function refreshShape() {
  document.querySelectorAll('.shape-btn canvas').forEach((c) => {
    const S = 128;
    c.width = c.height = S;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    const w = S * 0.44, h = w * 1.76, x = (S - w) / 2, y = (S - h) / 2;
    nailPath(ctx, x, y, w, h);
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#FF8CC6'); g.addColorStop(1, '#E0307E');
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.clip();
    const ty = y + h * SHAPE_TOP[state.shape];
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath(); ctx.ellipse(x + w * 0.72, ty + (y + h - ty) * 0.5, w * 0.06, (y + h - ty) * 0.28, 0, 0, TAU); ctx.fill();
    ctx.restore();
  });
}
function refreshSound() {
  document.querySelectorAll('.sound-btn').forEach((b) => { b.innerHTML = state.muted ? ICONS.soundOff : ICONS.soundOn; });
}

/* A little bottle of polish for the color swatches. */
function bottleSVG(c) {
  const rainbow = c === 'rainbow';
  const body = rainbow ? 'url(#rbb)' : c;
  const defs = rainbow
    ? '<defs><linearGradient id="rbb" x1="0" y1="0" x2="0" y2="1">' +
      ['#FF3B5C', '#FF9A3D', '#FFE14D', '#5BD15B', '#3D8BFF', '#A259FF'].map((col, i) =>
        `<stop offset="${i / 6}" stop-color="${col}"/><stop offset="${(i + 1) / 6}" stop-color="${col}"/>`).join('') +
      '</linearGradient></defs>'
    : '';
  const neck = rainbow ? '#FF9A3D' : shade(c, -0.15);
  return `<svg viewBox="0 0 48 66">${defs}` +
    `<rect x="15" y="1" width="18" height="23" rx="5" fill="#3B2E3A"/>` +
    `<rect x="18.5" y="4" width="4" height="16" rx="2" fill="#fff" fill-opacity=".3"/>` +
    `<rect x="18" y="23" width="12" height="6" fill="${neck}" stroke="rgba(59,46,58,.35)" stroke-width="1.5"/>` +
    `<rect x="3" y="27" width="42" height="37" rx="13" fill="${body}" stroke="rgba(59,46,58,.4)" stroke-width="2"/>` +
    `<path d="M33 31c5 2 8 7 8 14" stroke="rgba(0,0,0,.12)" stroke-width="5" fill="none" stroke-linecap="round"/>` +
    `<rect x="9" y="33" width="5" height="22" rx="2.5" fill="#fff" fill-opacity=".6"/>` +
    `</svg>`;
}

let paletteMode = null;
function refreshPalette() {
  const pal = $('#palette');
  const mode = 'colors';
  if (mode !== paletteMode) {
    paletteMode = mode;
    pal.innerHTML = '';
    if (mode === 'colors') {
      COLORS.forEach((c, i) => {
        const b = document.createElement('button');
        b.className = 'swatch bottle';
        b.dataset.color = c;
        b.innerHTML = bottleSVG(c);
        b.addEventListener('click', () => { state.rainbow = false; state.color = c; sfx.note(i); refreshTools(); refreshPalette(); });
        pal.appendChild(b);
      });

      state.recent.forEach((c, i) => {
        const b = document.createElement('button');
        b.className = 'swatch bottle recent';
        b.dataset.color = c;
        b.innerHTML = bottleSVG(c);
        b.addEventListener('click', () => { state.rainbow = false; state.color = c; sfx.note(i + 3); refreshTools(); refreshPalette(); });
        pal.appendChild(b);
      });
      // the two special buttons always sit together at the end
      const rbw = document.createElement('button');
      rbw.className = 'swatch bottle rainbow-swatch';
      rbw.innerHTML = bottleSVG('rainbow');
      rbw.addEventListener('click', () => {
        state.rainbow = true; state.color = rainbowColor(state.hue);
        sfx.sparkle(); refreshTools(); refreshPalette();
      });
      pal.appendChild(rbw);
      const w = document.createElement('button');
      w.className = 'swatch wheel-swatch';
      w.addEventListener('click', () => { sfx.sparkle(); openWheel(); });
      pal.appendChild(w);
    }
  }
  pal.querySelectorAll('.swatch').forEach((b) => {
    const on = b.classList.contains('rainbow-swatch') ? state.rainbow
      : state.rainbow ? false
      : b.classList.contains('wheel-swatch')
      ? !COLORS.includes(state.color) && !state.recent.includes(state.color)
      : b.dataset.color === state.color;
    b.classList.toggle('on', on);
  });
  pal.style.setProperty('--custom', state.customColor);
  refreshTray();
}

/* Sticker tray: shown with the sticker tool; icons follow the selected color. */
let trayColor = null;
function refreshTray() {
  const tray = $('#tray');
  if (!tray.children.length) {
    STICKERS.forEach((st) => {
      const b = document.createElement('button');
      b.className = 'swatch sticker';
      b.dataset.sticker = st;
      const cv = document.createElement('canvas');
      cv.width = cv.height = 120;
      b.appendChild(cv);
      b.addEventListener('click', () => { state.sticker = st; sfx.sticker(); refreshTray(); });
      tray.appendChild(b);
    });
    const abc = document.createElement('button');
    abc.className = 'swatch sticker abc';
    abc.dataset.sticker = 'char:' + state.lastChar;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 120;
    abc.appendChild(cv);
    abc.addEventListener('click', () => { sfx.sparkle(); openLetters(); });
    tray.appendChild(abc);
  }
  tray.classList.toggle('hidden', state.tool !== 'sticker');
  if (trayColor !== state.color) {
    trayColor = state.color;
    tray.querySelectorAll('canvas').forEach((cv) => {
      const c = cv.getContext('2d');
      c.clearRect(0, 0, 120, 120);
      drawSticker(c, cv.parentElement.dataset.sticker, 60, 62, 100);
    });
  }
  tray.querySelectorAll('.sticker').forEach((b) => b.classList.toggle('on', b.dataset.sticker === state.sticker));
}

/* ---------------------------------------------------------------- letters & numbers */
function buildLetters() {
  const box = $('#letterGrid'), nums = $('#numberGrid');
  box.innerHTML = ''; nums.innerHTML = '';
  const tile = (ch, parent) => {
    const b = document.createElement('button');
    b.className = 'letter-tile';
    b.textContent = ch;
    b.addEventListener('click', () => pickChar(ch));
    parent.appendChild(b);
  };
  [...(state.lower ? LETTERS.toLowerCase() : LETTERS)].forEach((ch) => tile(ch, box));
  [...DIGITS].forEach((ch) => tile(ch, nums));
  document.querySelectorAll('.case-tab').forEach((t) => t.classList.toggle('on', (t.dataset.lower === '1') === state.lower));
}
function openLetters() {
  buildLetters();
  $('#letterModal').style.setProperty('--c', state.color);
  $('#letterModal').classList.remove('hidden');
}
function closeLetters() { $('#letterModal').classList.add('hidden'); }
function pickChar(ch) {
  state.lastChar = ch;
  state.sticker = 'char:' + ch;
  const abc = $('#tray .abc');
  if (abc) abc.dataset.sticker = state.sticker;
  trayColor = null;   // redraw the ABC tile with the new character
  sfx.sticker();
  refreshTray();
  closeLetters();
}
document.querySelectorAll('.case-tab').forEach((t) => t.addEventListener('click', () => {
  const lower = t.dataset.lower === '1';
  if (lower === state.lower) return;
  state.lower = lower;
  store.set('lower', lower ? '1' : '');
  sfx.pop();
  buildLetters();
}));
$('#letterModal').addEventListener('pointerdown', (e) => { if (e.target.id === 'letterModal') closeLetters(); });

/* ---------------------------------------------------------------- color wheel */
const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
function hsvToHex(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return toHex(f(5) * 255, f(3) * 255, f(1) * 255);
}
function mixHex(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return toHex(...A.map((v, i) => v + (B[i] - v) * t));
}
/* Shade strip: light on the left, the picked color in the middle, dark on the right. */
function shadeAt(t) {
  const base = hsvToHex(state.wheelHS[0], state.wheelHS[1], 1);
  return t < 0.5 ? mixHex(base, '#FFFFFF', (0.5 - t) * 1.5) : mixHex(base, '#000000', (t - 0.5) * 1.6);
}

const wheelCv = $('#wheel'), shadesCv = $('#shades');
let wheelImg = null;
function drawWheel() {
  const S = Math.round(wheelCv.clientWidth * DPR);
  if (!S) return;
  if (!wheelImg || wheelImg.width !== S) {
    wheelCv.width = wheelCv.height = S;
    const ctx = wheelCv.getContext('2d');
    const img = ctx.createImageData(S, S), R = S / 2;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - R + 0.5, dy = y - R + 0.5, d = Math.hypot(dx, dy) / R;
        const i = (y * S + x) * 4;
        if (d > 1) { img.data[i + 3] = 0; continue; }
        const [r, g, b] = hexToRgb(hsvToHex((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, d, 1));
        img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b;
        img.data[i + 3] = d > 0.99 ? (1 - d) * 100 * 255 : 255;   // smooth edge
      }
    }
    wheelImg = img;
  }
  const ctx = wheelCv.getContext('2d');
  ctx.putImageData(wheelImg, 0, 0);
  // marker on the current pick
  const R = S / 2, [h, sat] = state.wheelHS, a = h * Math.PI / 180;
  const mx = R + Math.cos(a) * sat * R, my = R + Math.sin(a) * sat * R;
  ctx.beginPath(); ctx.arc(mx, my, S * 0.045, 0, TAU);
  ctx.fillStyle = hsvToHex(h, sat, 1); ctx.fill();
  ctx.lineWidth = S * 0.012; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.lineWidth = S * 0.004; ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.stroke();
}
let shadeT = 0.5, wheelPreview = null;   // position on the shade strip; color being built
{ const t = Number(store.get('shadeT', '0.5')); if (t >= 0 && t <= 1) shadeT = t; }
function previewColor() { return shadeAt(shadeT); }
function drawShades() {
  const W = Math.round(shadesCv.clientWidth * DPR), H = Math.round(shadesCv.clientHeight * DPR);
  if (!W) return;
  shadesCv.width = W; shadesCv.height = H;
  const ctx = shadesCv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, 0);
  for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, shadeAt(i / 10));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // slider knob
  const r = H * 0.38, x = Math.max(r + 4, Math.min(W - r - 4, shadeT * W));
  ctx.beginPath(); ctx.arc(x, H / 2, r, 0, TAU);
  ctx.fillStyle = previewColor(); ctx.fill();
  ctx.lineWidth = H * 0.09; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.lineWidth = H * 0.03; ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.stroke();
}
function updatePreview() {
  wheelPreview = previewColor();
  drawWheel(); drawShades();
  $('#wheelOk').style.setProperty('--pick', wheelPreview);
}
function openWheel() {
  $('#wheelModal').classList.remove('hidden');
  requestAnimationFrame(updatePreview);
}
function closeWheel() { $('#wheelModal').classList.add('hidden'); }
/* Remember a finished wheel pick as a quick swatch (palette colors aren't repeated). */
function addRecent(c) {
  if (COLORS.includes(c)) return;
  state.recent = [c, ...state.recent.filter((x) => x !== c)].slice(0, 5);
  store.set('recent', state.recent.join(','));
  paletteMode = null;   // rebuild the swatches
  refreshPalette();
}
function applyWheel() {
  const hex = wheelPreview || previewColor();
  state.rainbow = false;
  state.customColor = state.color = hex;
  store.set('customColor', hex);
  store.set('wheelHS', state.wheelHS.join(','));
  store.set('shadeT', String(shadeT));
  addRecent(hex);
  refreshTools(); refreshPalette();
  sfx.sparkle();
  closeWheel();
}

let lastTink = 0;
const tink = () => { const now = performance.now(); if (now - lastTink > 90) { lastTink = now; sfx.tink(); } };
/* Drag helper: keeps following the finger until it lifts; never closes the picker. */
function dragOn(cv, move) {
  let id = null;
  cv.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    id = e.pointerId;
    try { cv.setPointerCapture(id); } catch { /* ignore */ }
    move(e);
  });
  cv.addEventListener('pointermove', (e) => { if (id === e.pointerId) move(e); });
  const end = (e) => { if (id === e.pointerId) id = null; };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
}
dragOn(wheelCv, (e) => {
  const r = wheelCv.getBoundingClientRect(), R = r.width / 2;
  const dx = e.clientX - r.left - R, dy = e.clientY - r.top - R;
  state.wheelHS = [(Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, Math.min(1, Math.hypot(dx, dy) / R)];
  updatePreview(); tink();
});
dragOn(shadesCv, (e) => {
  const r = shadesCv.getBoundingClientRect();
  shadeT = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  updatePreview(); tink();
});
$('#wheelOk').addEventListener('click', applyWheel);
// tapping the dimmed background cancels and keeps the old color
$('#wheelModal').addEventListener('pointerdown', (e) => { if (e.target.id === 'wheelModal') closeWheel(); });

/* ---------------------------------------------------------------- guards */
// No pinch-zoom, double-tap zoom, long-press menus or pull-to-refresh.
['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault()));
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

/* ---------------------------------------------------------------- start */
buildUI();
resize();
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe($('#stageWrap'));
requestAnimationFrame(frame);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
