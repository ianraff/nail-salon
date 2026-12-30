'use strict';

/* =====================================================================
   Nail Salon — a no-words nail painting toy for little kids.
   Plain JavaScript + <canvas>. No libraries, works offline.
   ===================================================================== */

const $ = (s) => document.querySelector(s);
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const NW = 500, NH = 700;           // resolution of each nail's paint layer
const TAU = Math.PI * 2;

const COLORS = [
  '#FF3B5C', '#FF9A3D', '#FFE14D', '#5BD15B', '#3EDBB0', '#7FD8FF',
  '#3D8BFF', '#A259FF', '#FF5FA2', '#FFB3D1', '#FFFFFF', '#2E2A33',
];
const SKINS = ['#FFE3D0', '#F6CBA8', '#E2AE85', '#C68B5F', '#9C6441', '#6B4429'];
const STICKERS = ['heart', 'star', 'flower', 'gem', 'pearl', 'bow', 'butterfly', 'rainbow'];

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
  view: 'hand',      // hand | zoomIn | nail | zoomOut
  nail: 0,           // which nail is open
  anim: null,        // { start, dur, from, to, done }
  washing: null,     // start time of the wash animation
  washCleared: false,
  particles: [],
  bubbles: [],
};

/* Each nail keeps its own paint layer plus a list of twinkling sparkles. */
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
/* Nail outline inside a w×h box: rounded tip at the top, cuticle curve at the bottom. */
function nailPath(ctx, x, y, w, h) {
  const r = w * 0.2;
  ctx.beginPath();
  ctx.moveTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y - h * 0.004);
  ctx.quadraticCurveTo(x + w / 2, y - h * 0.02, x + w - r, y - h * 0.004);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h * 0.84);
  ctx.ellipse(x + w / 2, y + h * 0.84, w / 2, h * 0.16, 0, 0, Math.PI);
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
  if (type === 'heart') {
    heartPath(ctx, x, y + s * 0.05, s);
    const g = ctx.createLinearGradient(x, y - s / 2, x, y + s / 2);
    g.addColorStop(0, '#FF7FB0'); g.addColorStop(1, '#E8174F');
    ctx.fillStyle = g; ctx.fill(); outline();
    ctx.beginPath(); ctx.ellipse(x - s * 0.24, y - s * 0.17, s * 0.09, s * 0.05, -0.7, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fill();
  } else if (type === 'star') {
    starPath(ctx, x, y + s * 0.03, s * 0.52, 5, 0.48);
    const g = ctx.createLinearGradient(x, y - s / 2, x, y + s / 2);
    g.addColorStop(0, '#FFF27A'); g.addColorStop(1, '#FFB300');
    ctx.fillStyle = g; ctx.fill(); outline();
    ctx.fillStyle = '#7A4A00';
    ctx.beginPath(); ctx.arc(x - s * 0.1, y + s * 0.02, s * 0.04, 0, TAU); ctx.arc(x + s * 0.1, y + s * 0.02, s * 0.04, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y + s * 0.08, s * 0.07, 0.2, Math.PI - 0.2); ctx.lineWidth = s * 0.025; ctx.strokeStyle = '#7A4A00'; ctx.stroke();
  } else if (type === 'flower') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU - Math.PI / 2;
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * s * 0.25, y + Math.sin(a) * s * 0.25, s * 0.2, 0, TAU);
      ctx.fillStyle = i % 2 ? '#FFC2E0' : '#FF8CC6'; ctx.fill();
    }
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(x, y, s * 0.15, 0, TAU); ctx.fillStyle = '#FFD93D'; ctx.fill();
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
  } else if (type === 'pearl') {
    const r = s * 0.36;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
    g.addColorStop(0, '#FFFFFF'); g.addColorStop(0.5, '#FBF1F6'); g.addColorStop(1, '#D8C3D6');
    ctx.fillStyle = g; ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.38, r * 0.18, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (type === 'bow') {
    const c1 = '#FF5FA2', c2 = '#E0307E';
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
    wing(-s * 0.22, -s * 0.12, s * 0.22, s * 0.17, -0.5, '#A259FF');
    wing(s * 0.22, -s * 0.12, s * 0.22, s * 0.17, 0.5, '#A259FF');
    wing(-s * 0.17, s * 0.15, s * 0.14, s * 0.12, 0.5, '#7FD8FF');
    wing(s * 0.17, s * 0.15, s * 0.14, s * 0.12, -0.5, '#7FD8FF');
    ctx.shadowColor = 'transparent';
    wing(-s * 0.24, -s * 0.13, s * 0.07, s * 0.06, 0, '#FFE14D');
    wing(s * 0.24, -s * 0.13, s * 0.07, s * 0.06, 0, '#FFE14D');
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
  nailPath(ctx, x, y, w, h);
  ctx.save();
  ctx.clip();
  // natural nail: pale free edge at the tip, pinker nail bed
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#FCF1EE'); g.addColorStop(0.13, '#F8E2E0');
  g.addColorStop(0.16, '#F5CFCF'); g.addColorStop(1, '#EFC0C2');
  ctx.fillStyle = g;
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
  eg.addColorStop(0, 'rgba(60,20,30,0.22)'); eg.addColorStop(0.16, 'rgba(60,20,30,0)');
  eg.addColorStop(0.82, 'rgba(60,20,30,0)'); eg.addColorStop(1, 'rgba(60,20,30,0.26)');
  ctx.fillStyle = eg;
  ctx.fillRect(x, y, w, h);
  const cg = ctx.createLinearGradient(0, y + h * 0.82, 0, y + h);
  cg.addColorStop(0, 'rgba(60,20,30,0)'); cg.addColorStop(1, 'rgba(60,20,30,0.16)');
  ctx.fillStyle = cg;
  ctx.fillRect(x, y + h * 0.8, w, h * 0.2);
  // glossy shine streaks
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.beginPath(); ctx.ellipse(x + w * 0.76, y + h * 0.5, w * 0.032, h * 0.3, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.beginPath(); ctx.ellipse(x + w * 0.64, y + h * 0.34, w * 0.024, h * 0.15, 0, 0, TAU); ctx.fill();
  ctx.restore();
  nailPath(ctx, x, y, w, h);
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeStyle = 'rgba(90,40,40,0.18)';
  ctx.stroke();
  ctx.restore();
}

/* ---------------------------------------------------------------- soft shading helpers */
const OFF = 20000; // draw shapes far away and keep only their blurred shadow
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
/* Draw only a soft, blurred version of whatever `draw` paints. blur is in device pixels. */
function soft(ctx, blur, color, draw) {
  ctx.save();
  const m = ctx.getTransform();
  ctx.setTransform(1, 0, 0, 1, -OFF, 0);
  ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = OFF;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = ctx.strokeStyle = '#000';
  draw(ctx);
  ctx.restore();
}
/* Keep only the part of `layer` inside `mask`, then paint it onto ctx. */
function maskedOnto(ctx, layer, mask) {
  const l = layer.getContext('2d');
  l.save();
  l.setTransform(1, 0, 0, 1, 0, 0);
  l.globalCompositeOperation = 'destination-in';
  l.drawImage(mask, 0, 0);
  l.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}
/* Soft darkening along every inside edge of the mask: makes flat shapes look round. */
function innerShadow(ctx, mask, blur, color) {
  const W = mask.width, H = mask.height;
  const inv = makeCanvas(W, H), i = inv.getContext('2d');
  i.fillStyle = '#000'; i.fillRect(0, 0, W, H);
  i.globalCompositeOperation = 'destination-out';
  i.drawImage(mask, 0, 0);
  const layer = makeCanvas(W, H), l = layer.getContext('2d');
  l.shadowColor = color; l.shadowBlur = blur;
  l.drawImage(inv, 0, 0);
  maskedOnto(ctx, layer, mask);
}
function dropShadow(ctx, mask, blur, dy, color) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.shadowOffsetY = dy;
  ctx.drawImage(mask, 0, 0);
  ctx.shadowColor = 'transparent';
  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(mask, 0, 0);
  ctx.restore();
}
function rgba(hex, a, darken = 0) {
  const c = hexToRgb(hex).map((v) => Math.round(v * (1 - darken)));
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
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
  const w = f.wt * 0.8, h = w * 1.36;
  return { x: -w / 2, y: -f.len - f.wt * 0.02, w, h };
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
/* Point in a finger's own frame (origin at its base, pointing up) -> design space. */
function fp(f, lx, ly) {
  const a = rad(f.a), c = Math.cos(a), si = Math.sin(a);
  return { x: f.x + lx * c - ly * si, y: f.y + lx * si + ly * c };
}
/* One finger: slightly tapered, rounded tip, reaching down into the palm. */
function fingerShape(ctx, f) {
  const rt = f.wt / 2, rb = f.wb / 2, ext = f.wb;
  ctx.beginPath();
  ctx.moveTo(-rb * 1.05, ext);
  ctx.bezierCurveTo(-rb * 1.02, -f.len * 0.3, -rt, -f.len * 0.7, -rt, -f.len + rt * 0.9);
  ctx.bezierCurveTo(-rt, -f.len - rt * 0.12, rt, -f.len - rt * 0.12, rt, -f.len + rt * 0.9);
  ctx.bezierCurveTo(rt, -f.len * 0.7, rb * 1.02, -f.len * 0.3, rb * 1.05, ext);
  ctx.closePath();
}
/* Where neighbouring fingers' edges meet: used to round off and shade the webs. */
function webPoints() {
  const out = [];
  for (let i = 1; i < 4; i++) {
    const a = FINGERS[i], b = FINGERS[i + 1];
    const p = fp(a, -a.wb / 2, 0), q = fp(b, b.wb / 2, 0);
    out.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 - 18 });
  }
  const t = FINGERS[0], ix = FINGERS[1];
  const p = fp(ix, ix.wb / 2, 10), q = fp(t, -t.wb / 2, 0);
  out.unshift({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  return out;
}
function fillHand(ctx) {
  const [t, ix, mid, ring, pk] = FINGERS;
  // palm: everything between the finger bases, down past the bottom edge
  const A = fp(pk, -pk.wb / 2, 0), D = fp(t, t.wb / 2, 0), E = fp(t, -t.wb / 2, 0);
  ctx.beginPath();
  ctx.moveTo(A.x, A.y);
  ctx.lineTo(pk.x, pk.y);
  ctx.lineTo(ring.x, ring.y);
  ctx.lineTo(mid.x, mid.y);
  ctx.lineTo(ix.x, ix.y);
  const W = webPoints()[0];
  ctx.quadraticCurveTo(W.x + 6, W.y + 14, E.x, E.y);
  ctx.lineTo(D.x, D.y);
  ctx.bezierCurveTo(D.x - 40, D.y + 60, 660, 700, 650, 900);
  ctx.lineTo(215, 900);
  ctx.bezierCurveTo(215, 700, A.x + 10, A.y + 80, A.x, A.y);
  ctx.closePath();
  ctx.fill();
  FINGERS.forEach((f) => inFinger(ctx, f, () => { fingerShape(ctx, f); ctx.fill(); }));
  // soften the V where fingers meet
  webPoints().slice(1).forEach((w) => { ctx.beginPath(); ctx.arc(w.x, w.y + 10, 12, 0, TAU); ctx.fill(); });
}

/* The hand never changes while painting, so draw it once (per skin tone and size) into a bitmap. */
const HB = { x: -160, y: -40, w: 1100, h: 960 }; // area of design space kept in the bitmap
let handCache = null;
function buildHandCache(k) {
  const skin = SKINS[state.skin];
  const W = HB.w * k, H = HB.h * k;
  const design = (c) => c.setTransform(k, 0, 0, k, -HB.x * k, -HB.y * k);

  const mask = makeCanvas(W, H), m = mask.getContext('2d');
  design(m); m.fillStyle = '#000'; fillHand(m);

  const out = makeCanvas(W, H), o = out.getContext('2d');
  // soft shadow on the background, cast down and to the left
  o.save();
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.shadowColor = 'rgba(90,60,70,0.32)'; o.shadowBlur = 26 * k;
  o.shadowOffsetX = -10 * k; o.shadowOffsetY = 14 * k;
  o.drawImage(mask, 0, 0);
  o.shadowColor = 'transparent';
  o.globalCompositeOperation = 'destination-out';
  o.drawImage(mask, 0, 0);
  o.restore();

  design(o);
  o.fillStyle = skin;
  fillHand(o);

  // lighting layer: warm shadow along every edge, light down the middle of each finger
  innerShadow(o, mask, 22 * k, rgba(skin, 0.75, 0.42));
  innerShadow(o, mask, 5 * k, rgba(skin, 0.35, 0.5));

  const det = makeCanvas(W, H), d = det.getContext('2d');
  design(d);
  const warm = (a) => rgba(skin, a, 0.45);
  FINGERS.forEach((f, i) => inFinger(d, f, () => {
    // highlight running along the finger, a little left of centre (light from the upper left)
    soft(d, 14 * k, 'rgba(255,248,240,0.4)', (c) => {
      c.lineCap = 'round'; c.lineWidth = f.wt * 0.28;
      c.beginPath(); c.moveTo(-f.wt * 0.1, -f.len + f.wt * 1.2); c.lineTo(-f.wb * 0.08, -f.len * 0.08); c.stroke();
    });
    // darker on the right side of each finger
    soft(d, 18 * k, warm(0.22), (c) => {
      c.lineCap = 'round'; c.lineWidth = f.wt * 0.22;
      c.beginPath(); c.moveTo(f.wt * 0.36, -f.len + f.wt * 0.9); c.lineTo(f.wb * 0.4, 0); c.stroke();
    });
    // knuckle wrinkles: soft pairs of shadow and light, two bands on long fingers
    const bands = i === 0 ? [0.55] : [0.6, 0.3];
    bands.forEach((pos) => {
      const y = -f.len * pos, w = f.wt * 0.26;
      for (let n = 0; n < 3; n++) {
        const yy = y + n * 7, ww = w * (n === 1 ? 1 : 0.7);
        soft(d, 3 * k, warm(0.15), (c) => {
          c.lineCap = 'round'; c.lineWidth = 2.2;
          c.beginPath(); c.moveTo(-ww, yy); c.quadraticCurveTo(0, yy + 4, ww, yy); c.stroke();
        });
        soft(d, 3 * k, 'rgba(255,245,235,0.35)', (c) => {
          c.lineCap = 'round'; c.lineWidth = 2;
          c.beginPath(); c.moveTo(-ww, yy + 3); c.quadraticCurveTo(0, yy + 7, ww, yy + 3); c.stroke();
        });
      }
    });
    // nail fold: skin a touch darker right around the nail
    const b = nailBoxInFinger(f);
    soft(d, 5 * k, warm(0.4), (c) => { nailPath(c, b.x - 3, b.y + 3, b.w + 6, b.h + 3); c.fill(); });
  }));
  // warm shadows deep in the webs
  webPoints().forEach((w, i) => soft(d, 16 * k, warm(i === 0 ? 0.2 : 0.26), (c) => {
    c.beginPath(); c.ellipse(w.x, w.y - 4, 9, 22, 0, 0, TAU); c.fill();
  }));
  // gentle light across the back of the hand
  soft(d, 60 * k, 'rgba(255,248,240,0.22)', (c) => { c.beginPath(); c.ellipse(380, 560, 130, 50, -0.1, 0, TAU); c.fill(); });
  maskedOnto(o, det, mask);

  return { canvas: out, k, skin: state.skin };
}

function drawHandDesign(ctx, now) {
  const fitK = Math.min(2, Math.max(0.6, handFit().s * DPR));
  if (!handCache || handCache.skin !== state.skin || Math.abs(handCache.k - fitK) > 0.01) handCache = buildHandCache(fitK);
  ctx.drawImage(handCache.canvas, HB.x, HB.y, HB.w, HB.h);
  FINGERS.forEach((f, i) => inFinger(ctx, f, () => {
    const b = nailBoxInFinger(f);
    drawNail(ctx, nails[i], b.x, b.y, b.w, b.h, now);
  }));
}

/* ---------------------------------------------------------------- close-up finger */
let fingerCache = null;
function buildFingerCache() {
  const skin = SKINS[state.skin];
  const L = nailLayout();
  const W = SW * DPR, H = SH * DPR;
  const scr = (c) => c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const fw = L.w * 1.32, cx = SW / 2, ftop = L.y + L.w * 0.02;
  const path = (c) => {
    c.beginPath();
    c.moveTo(cx - fw * 0.55, SH + 40);
    c.bezierCurveTo(cx - fw * 0.54, SH * 0.7, cx - fw / 2, ftop + fw, cx - fw / 2, ftop + fw / 2);
    c.arc(cx, ftop + fw / 2, fw / 2, Math.PI, 0);
    c.bezierCurveTo(cx + fw / 2, ftop + fw, cx + fw * 0.54, SH * 0.7, cx + fw * 0.55, SH + 40);
    c.closePath();
  };
  const mask = makeCanvas(W, H), m = mask.getContext('2d');
  scr(m); path(m); m.fill();

  const out = makeCanvas(W, H), o = out.getContext('2d');
  dropShadow(o, mask, 40 * DPR, 20 * DPR, 'rgba(110,60,80,0.25)');
  scr(o);
  o.fillStyle = skin; path(o); o.fill();
  innerShadow(o, mask, fw * 0.13 * DPR, rgba(skin, 0.9, 0.5));
  innerShadow(o, mask, fw * 0.13 * DPR, rgba(skin, 0.5, 0.5));
  innerShadow(o, mask, 10 * DPR, rgba(skin, 0.3, 0.6));

  const det = makeCanvas(W, H), d = det.getContext('2d');
  scr(d);
  const side = d.createLinearGradient(cx - fw * 0.56, 0, cx + fw * 0.56, 0);
  side.addColorStop(0, rgba(skin, 0.55, 0.5)); side.addColorStop(0.22, rgba(skin, 0, 0.5));
  side.addColorStop(0.7, rgba(skin, 0, 0.5)); side.addColorStop(1, rgba(skin, 0.6, 0.5));
  d.fillStyle = side; d.fillRect(0, 0, SW, SH);
  soft(d, fw * 0.08 * DPR, rgba(skin, 0.4, 0.5), (c) => {
    c.lineWidth = fw * 0.16; c.beginPath(); c.arc(cx, ftop + fw / 2, fw / 2, Math.PI * 1.05, Math.PI * 1.95); c.stroke();
  });
  soft(d, fw * 0.12 * DPR, 'rgba(255,255,255,0.3)', (c) => {
    c.beginPath(); c.ellipse(cx - fw * 0.12, ftop + fw * 0.9, fw * 0.1, fw * 0.6, 0, 0, TAU); c.fill();
  });
  soft(d, 10 * DPR, rgba(skin, 0.4, 0.45), (c) => {
    nailPath(c, L.x - L.w * 0.03, L.y + L.h * 0.01, L.w * 1.06, L.h * 1.025); c.fill();
  });
  const jy = L.y + L.h * 1.2;
  if (jy < SH - 10) {
    soft(d, 6 * DPR, rgba(skin, 0.14, 0.5), (c) => {
      c.lineCap = 'round'; c.lineWidth = 4;
      for (let n = 0; n < 3; n++) {
        const yy = jy + n * 16, ww = fw * (n === 1 ? 0.28 : 0.2);
        c.beginPath(); c.moveTo(cx - ww, yy); c.quadraticCurveTo(cx, yy + 10, cx + ww, yy); c.stroke();
      }
    });
  }
  maskedOnto(o, det, mask);
  return { canvas: out, skin: state.skin, w: SW, h: SH };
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
  const h = Math.min(SH * 0.78, SW * 0.6 * 1.4);
  const w = h / 1.4;
  const y = (SH - h) / 2 + SH * 0.03;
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
  // big finger behind the nail (drawn once, then reused)
  if (!fingerCache || fingerCache.skin !== state.skin || fingerCache.w !== SW || fingerCache.h !== SH) fingerCache = buildFingerCache();
  ctx.drawImage(fingerCache.canvas, 0, 0, SW, SH);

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

function paintSegment(nail, x0, y0, x1, y1) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const c = state.color;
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
      const n = Math.max(140, len * 9);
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
  clipped(nail, (ctx) => { ctx.fillStyle = state.color; ctx.fillRect(0, 0, NW, NH); });
}

function applyPattern(nail, kind) {
  const c = state.color;
  // contrast helper: if painting white-on-nothing, still visible thanks to outline-free fill
  clipped(nail, (ctx) => {
    ctx.fillStyle = c;
    if (kind === 'stripes') {
      ctx.save();
      ctx.translate(NW / 2, NH / 2);
      ctx.rotate(-0.6);
      for (let y = -NH; y < NH; y += 90) ctx.fillRect(-NW * 1.5, y, NW * 3, 40);
      ctx.restore();
    } else if (kind === 'dots') {
      let row = 0;
      for (let y = 40; y < NH; y += 85, row++) {
        for (let x = row % 2 ? 80 : 35; x < NW; x += 95) {
          ctx.beginPath(); ctx.arc(x, y, 24, 0, TAU); ctx.fill();
        }
      }
    } else if (kind === 'hearts') {
      let row = 0;
      for (let y = 70; y < NH + 40; y += 120, row++) {
        for (let x = row % 2 ? 125 : 50; x < NW + 40; x += 150) {
          heartPath(ctx, x, y, 80); ctx.fill();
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
    try { nailCanvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    paintSegment(nail, p.x, p.y, p.x + 0.1, p.y + 0.1);
    t === 'glitter' ? sfx.tink() : sfx.swish();
  } else if (t === 'fill') {
    applyFill(nail); sfx.fill(); burst(p.sx, p.sy, 18);
  } else if (t === 'stripes' || t === 'dots' || t === 'hearts') {
    applyPattern(nail, t); sfx.fill(); burst(p.sx, p.sy, 16);
  } else if (t === 'sticker') {
    clipped(nail, (ctx) => drawSticker(ctx, state.sticker, p.x, p.y, 150));
    if (state.sticker === 'gem' || state.sticker === 'pearl' || state.sticker === 'star') addTwinkle(nail, p.x - 25, p.y - 30, 22);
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
  }
  const now = performance.now();
  if (now - stroke.lastSound > 110) {
    stroke.lastSound = now;
    state.tool === 'glitter' ? sfx.tink() : sfx.swish();
  }
});
const endStroke = (e) => { if (stroke && e.pointerId === stroke.id) stroke = null; };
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
  brush: `<svg viewBox="0 0 64 64"><rect x="26" y="4" width="12" height="26" rx="4" fill="#3B2E3A"/><path d="M24 30h16l-2 12c-1 6-11 6-12 0z" fill="var(--c)" stroke="#3B2E3A" stroke-width="2"/><path d="M27 33h4l-1 9" stroke="#fff" stroke-opacity=".6" stroke-width="2" fill="none"/><path d="M8 58c8-6 16 0 24-4s14 2 24-2" stroke="var(--c)" stroke-width="6" fill="none" stroke-linecap="round"/></svg>`,
  glitter: `<svg viewBox="0 0 64 64"><path d="M30 6q3 15 18 18-15 3-18 18-3-15-18-18 15-3 18-18z" fill="var(--c)" stroke="#3B2E3A" stroke-width="1.5" stroke-linejoin="round"/><path d="M50 36q2 8 9 9-7 2-9 9-2-7-9-9 7-1 9-9z" fill="#FFD86B"/><path d="M14 42q1.5 6 7 7-5.5 1.5-7 7-1.5-5.5-7-7 5.5-1 7-7z" fill="#FF9FD0"/><circle cx="46" cy="10" r="2.5" fill="#FFD86B"/><circle cx="8" cy="20" r="2" fill="var(--c)"/><circle cx="34" cy="54" r="2.5" fill="var(--c)"/></svg>`,
  shimmer: `<svg viewBox="0 0 64 64"><defs><linearGradient id="sh" x1="0" x2="1"><stop offset="0" stop-color="var(--c)"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="var(--c)"/></linearGradient></defs><path d="M6 44c10-18 20 6 30-12s16-6 22-10" stroke="url(#sh)" stroke-width="14" fill="none" stroke-linecap="round"/><path d="M6 44c10-18 20 6 30-12s16-6 22-10" stroke="#3B2E3A" stroke-opacity=".25" stroke-width="16" fill="none" stroke-linecap="round" style="mix-blend-mode:multiply"/><path d="M47 8q1.5 5 6 6-4.5 1-6 6-1-5-6-6 5-1 6-6z" fill="#FFD86B"/></svg>`,
  fill: `<svg viewBox="0 0 64 64"><path d="M14 20l18-12 16 24-18 12z" fill="#fff" stroke="#3B2E3A" stroke-width="3" stroke-linejoin="round"/><path d="M14 20l16 24c-2 1-5 1-7-1L11 26c-1-2 0-5 3-6z" fill="var(--c)"/><path d="M48 32c4 6 8 10 8 15a6 6 0 0 1-12 0c0-5 4-9 4-15z" fill="var(--c)" stroke="#3B2E3A" stroke-width="2"/></svg>`,
  stripes: `<svg viewBox="0 0 64 64"><defs><clipPath id="cs"><circle cx="32" cy="32" r="25"/></clipPath></defs><circle cx="32" cy="32" r="25" fill="#fff"/><g clip-path="url(#cs)" fill="var(--c)"><path d="M-10 30L30-10l8 8L-2 38zM-2 54L54-2l8 8L6 62zM18 70L70 18l8 8L26 78z"/></g><circle cx="32" cy="32" r="25" fill="none" stroke="#3B2E3A" stroke-width="3"/></svg>`,
  dots: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="25" fill="#fff" stroke="#3B2E3A" stroke-width="3"/><g fill="var(--c)"><circle cx="22" cy="20" r="5"/><circle cx="40" cy="18" r="5"/><circle cx="31" cy="32" r="5"/><circle cx="17" cy="38" r="5"/><circle cx="46" cy="34" r="5"/><circle cx="26" cy="48" r="5"/><circle cx="40" cy="47" r="5"/></g></svg>`,
  hearts: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="25" fill="#fff" stroke="#3B2E3A" stroke-width="3"/><g fill="var(--c)"><path d="M22 30c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z"/><path d="M42 30c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z"/><path d="M32 50c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z"/></g></svg>`,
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
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === state.tool));
}
function refreshSound() {
  document.querySelectorAll('.sound-btn').forEach((b) => { b.innerHTML = state.muted ? ICONS.soundOff : ICONS.soundOn; });
}

let paletteMode = null;
function refreshPalette() {
  const pal = $('#palette');
  const mode = state.tool === 'sticker' ? 'stickers' : 'colors';
  if (mode !== paletteMode) {
    paletteMode = mode;
    pal.innerHTML = '';
    if (mode === 'colors') {
      COLORS.forEach((c, i) => {
        const b = document.createElement('button');
        b.className = 'swatch';
        b.dataset.color = c;
        b.style.background = c;
        b.addEventListener('click', () => { state.color = c; sfx.note(i); refreshTools(); refreshPalette(); });
        pal.appendChild(b);
      });
    } else {
      STICKERS.forEach((s) => {
        const b = document.createElement('button');
        b.className = 'swatch sticker';
        b.dataset.sticker = s;
        const cv = document.createElement('canvas');
        cv.width = cv.height = 120;
        drawSticker(cv.getContext('2d'), s, 60, 62, 100);
        b.appendChild(cv);
        b.addEventListener('click', () => { state.sticker = s; sfx.sticker(); refreshPalette(); });
        pal.appendChild(b);
      });
    }
  }
  pal.querySelectorAll('.swatch').forEach((b) => {
    b.classList.toggle('on', mode === 'colors' ? b.dataset.color === state.color : b.dataset.sticker === state.sticker);
  });
}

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
