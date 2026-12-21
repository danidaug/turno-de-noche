// Texturas procedurales en canvas (sin assets externos)
import * as THREE from 'three';
import { Q } from './quality.js';

function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rnd(a, b) { return a + Math.random() * (b - a); }

function tex(c, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Q.anisotropy;
  return t;
}

function noise(ctx, w, h, amount, alpha = 0.08) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function stains(ctx, w, h, n, color, rmin, rmax) {
  for (let i = 0; i < n; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = rnd(rmin, rmax);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

// ---- superficies (estilo oficina de los 90 / backrooms) ----
// moqueta gris azulada con motas, juntas de losetas 50 cm y manchas de desgaste
export function carpetTexture() {
  const S = 512, c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#4f5a66'; ctx.fillRect(0, 0, S, S);
  const img = ctx.getImageData(0, 0, S, S), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = Math.random();
    let k = (Math.random() - .5) * 46;
    if (r < .06) k -= 40; else if (r > .97) k += 38;
    d[i] += k * .9; d[i + 1] += k * .95; d[i + 2] += k + (r > .985 ? 30 : 0);
  }
  ctx.putImageData(img, 0, 0);
  stains(ctx, S, S, 10, 'rgba(40,34,26,.28)', 20, 90);
  stains(ctx, S, S, 4, 'rgba(25,20,15,.35)', 8, 25);
  ctx.strokeStyle = 'rgba(20,24,30,.35)'; ctx.lineWidth = 2;
  for (let i = 0; i <= S; i += S / 2) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke(); }
  return tex(c);
}
export function carpetBump() {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const v = 100 + Math.random() * 155; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return tex(c, true, false);
}
// linóleo (cafetería, baños, almacén): baldosas 30 cm crema y gris
export function linoTexture() {
  const S = 512, c = canvas(S), ctx = c.getContext('2d');
  const n = 8, s = S / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dark = (x + y) % 2 === 0;
    ctx.fillStyle = dark ? '#8c8676' : '#c9c1a8';
    ctx.fillRect(x * s, y * s, s, s);
  }
  noise(ctx, S, S, 22);
  stains(ctx, S, S, 14, 'rgba(70,55,30,.25)', 15, 70);
  ctx.strokeStyle = 'rgba(40,36,30,.5)'; ctx.lineWidth = 1.5;
  for (let i = 0; i <= S; i += s) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke(); }
  return tex(c);
}
// pared: pintura amarillenta sobre yeso, con rodapié, suciedad a la altura de la mano y humedades
export function wallTexture() {
  const W = 512, H = 512, c = canvas(W, H), ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#d9c890'); g.addColorStop(.5, '#d6c48a'); g.addColorStop(1, '#c4b078');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  noise(ctx, W, H, 18);
  stains(ctx, W, H, 18, 'rgba(120,95,40,.16)', 30, 120);
  // goteras desde el techo
  for (let i = 0; i < 6; i++) {
    const x = Math.random() * W, len = rnd(60, 260);
    const gr = ctx.createLinearGradient(0, 0, 0, len);
    gr.addColorStop(0, 'rgba(110,80,30,.35)'); gr.addColorStop(1, 'rgba(110,80,30,0)');
    ctx.fillStyle = gr; ctx.fillRect(x, 0, rnd(4, 14), len);
  }
  // roces a media altura
  stains(ctx, W, H * .75, 10, 'rgba(70,60,40,.12)', 8, 30);
  // rodapié (parte inferior: v=0 es el suelo; el canvas va al revés)
  const bb = H * 0.035;
  ctx.fillStyle = '#4a4033'; ctx.fillRect(0, H - bb, W, bb);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, H - bb - 2, W, 2);
  // marcas de la junta del falso techo arriba
  ctx.fillStyle = 'rgba(80,70,50,.35)'; ctx.fillRect(0, 0, W, 3);
  return tex(c);
}
export function wallBump() {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, S, S);
  noise(ctx, S, S, 60);
  for (let i = 0; i < 300; i++) { ctx.fillStyle = `rgba(${Math.random() < .5 ? 0 : 255},0,0,.0)`; }
  stains(ctx, S, S, 40, 'rgba(255,255,255,.12)', 3, 10);
  return tex(c, true, false);
}
// falso techo: placas de 60 cm con perfil metálico y textura de fibra, algunas manchadas
export function ceilingTexture() {
  const S = 512, c = canvas(S), ctx = c.getContext('2d');
  const n = 2, s = S / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    ctx.fillStyle = `rgb(${226 + rnd(-8, 4)},${222 + rnd(-8, 4)},${208 + rnd(-8, 4)})`;
    ctx.fillRect(x * s, y * s, s, s);
  }
  // perforaciones de fibra mineral
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = `rgba(90,85,70,${rnd(.08, .35)})`;
    ctx.fillRect(Math.random() * S, Math.random() * S, rnd(1, 2.5), rnd(1, 2.5));
  }
  if (Math.random() < 1) stains(ctx, S, S, 2, 'rgba(150,110,40,.35)', 30, 80); // humedades
  ctx.strokeStyle = '#e8e6df'; ctx.lineWidth = 7;
  for (let i = 0; i <= S; i += s) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(80,80,80,.5)'; ctx.lineWidth = 1.5;
  for (let i = 0; i <= S; i += s) { ctx.beginPath(); ctx.moveTo(i + 4, 0); ctx.lineTo(i + 4, S); ctx.moveTo(0, i + 4); ctx.lineTo(S, i + 4); ctx.stroke(); }
  return tex(c);
}
// difusor de la luminaria fluorescente (rejilla prismática)
export function lightPanelTexture() {
  const W = 256, H = 128, c = canvas(W, H), ctx = c.getContext('2d');
  ctx.fillStyle = '#fffdf2'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(200,200,190,.35)';
  for (let x = 0; x < W; x += 6) ctx.fillRect(x, 0, 2, H);
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
  ctx.strokeStyle = '#d9d8d0'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, W, H);
  return tex(c, false);
}
export function woodTexture() {
  const S = 512, c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#7a5530'; ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 120; i++) {
    const y = Math.random() * S;
    ctx.strokeStyle = `rgba(${rnd(40, 70)},${rnd(25, 40)},${rnd(10, 20)},${rnd(.15, .45)})`;
    ctx.lineWidth = rnd(.5, 3);
    ctx.beginPath(); ctx.moveTo(0, y);
    for (let x = 0; x <= S; x += 32) ctx.lineTo(x, y + Math.sin(x * .02 + i) * rnd(1, 5));
    ctx.stroke();
  }
  noise(ctx, S, S, 16);
  return tex(c);
}
// plástico beige envejecido (monitores CRT, teclados)
export function beigeTexture() {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#c8bd9e'; ctx.fillRect(0, 0, S, S);
  noise(ctx, S, S, 14);
  stains(ctx, S, S, 6, 'rgba(120,100,60,.2)', 6, 30);
  return tex(c);
}
export function keyboardTexture() {
  const W = 256, H = 96, c = canvas(W, H), ctx = c.getContext('2d');
  ctx.fillStyle = '#b9ae90'; ctx.fillRect(0, 0, W, H);
  const rows = 5;
  for (let r = 0; r < rows; r++) for (let k = 0; k < 16; k++) {
    if (r === 4 && k > 3 && k < 12) { if (k === 4) { ctx.fillStyle = '#d8cfb4'; ctx.fillRect(6 + 4 * 13.5, 8 + r * 17, 8 * 13.5 - 3, 14); } continue; }
    ctx.fillStyle = k > 12 ? '#9c937a' : '#d8cfb4';
    ctx.fillRect(6 + k * 13.5 + (r % 2) * 3, 8 + r * 17, 11, 14);
  }
  noise(ctx, W, H, 12);
  return tex(c, false);
}
// ventana nocturna con persianas venecianas
export function blindsTexture() {
  const W = 256, H = 256, c = canvas(W, H), ctx = c.getContext('2d');
  ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, W, H);
  // luces lejanas de la ciudad
  for (let i = 0; i < 25; i++) { ctx.fillStyle = `rgba(255,${rnd(150, 220)},${rnd(60, 140)},${rnd(.2, .7)})`; ctx.fillRect(Math.random() * W, H * .4 + Math.random() * H * .5, 2, 2); }
  for (let y = 0; y < H; y += 10) {
    const g = ctx.createLinearGradient(0, y, 0, y + 7);
    g.addColorStop(0, '#d8d2bc'); g.addColorStop(1, '#8f8a78');
    ctx.fillStyle = g; ctx.fillRect(0, y, W, 7);
  }
  // una lama torcida
  ctx.save(); ctx.translate(W * .6, H * .55); ctx.rotate(.18); ctx.fillStyle = '#a49e88'; ctx.fillRect(-60, 0, 120, 7); ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(W * .3, 0, 2, H); ctx.fillRect(W * .7, 0, 2, H);
  return tex(c, false);
}
// carteles motivacionales / avisos de empresa
const POSTERS = [
  ['TRABAJO EN EQUIPO', '#2b4a7a', '#f0e8d0', 'Juntos llegamos más lejos'],
  ['¡SONRÍE!', '#b8a030', '#1a1a1a', 'El cliente siempre te ve'],
  ['SEGURIDAD', '#a52a1a', '#fff', 'No corras por los pasillos'],
  ['PRODUCTIVIDAD', '#2f5a3a', '#eee', 'Cada minuto cuenta'],
  ['NO ESTÁS SOLO', '#222', '#c8c0a8', 'Nunca. Estás. Solo.'],
  ['TURNO DE NOCHE', '#4a2a5a', '#eee', 'Ficha a las 09:00'],
];
export function posterTexture(v = 0) {
  const [title, bg, fg, sub] = POSTERS[v % POSTERS.length];
  const W = 256, H = 352, c = canvas(W, H), ctx = c.getContext('2d');
  ctx.fillStyle = '#ece6d4'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = bg; ctx.fillRect(12, 12, W - 24, H * .62);
  // dibujo simple: sol/montaña/figuras
  ctx.fillStyle = fg; ctx.globalAlpha = .85;
  if (v % 3 === 0) { for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(70 + i * 58, 120, 18, 0, 7); ctx.fill(); ctx.fillRect(56 + i * 58, 140, 28, 60); } }
  else if (v % 3 === 1) { ctx.beginPath(); ctx.arc(W / 2, 110, 50, 0, 7); ctx.fill(); ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(W / 2, 120, 30, 0.2, Math.PI - .2); ctx.lineWidth = 6; ctx.strokeStyle = bg; ctx.stroke(); ctx.fillRect(W / 2 - 22, 90, 10, 10); ctx.fillRect(W / 2 + 12, 90, 10, 10); }
  else { ctx.beginPath(); ctx.moveTo(30, 210); ctx.lineTo(110, 70); ctx.lineTo(160, 150); ctx.lineTo(190, 110); ctx.lineTo(230, 210); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#1a1a1a'; ctx.font = 'bold 26px Arial'; ctx.textAlign = 'center';
  ctx.fillText(title, W / 2, H * .62 + 50, W - 20);
  ctx.font = 'italic 16px Georgia'; ctx.fillText(sub, W / 2, H * .62 + 80, W - 30);
  stains(ctx, W, H, 4, 'rgba(120,90,40,.25)', 10, 50);
  if (v === 4) { ctx.fillStyle = 'rgba(110,0,0,.8)'; ctx.font = 'bold 22px Arial'; ctx.fillText('ÉL TE VE', W / 2, H - 20); }
  noise(ctx, W, H, 10);
  return tex(c, false);
}

const screenCache = {};
export function screenTexture(kind = 'sheet') {
  if (screenCache[kind]) return screenCache[kind];
  const c = canvas(128, 96), ctx = c.getContext('2d');
  if (kind === 'sheet') {
    ctx.fillStyle = '#c9d6c8'; ctx.fillRect(0, 0, 128, 96);
    ctx.fillStyle = '#3a6b45'; ctx.fillRect(0, 0, 128, 10);
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    for (let x = 0; x < 128; x += 16) { ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x, 96); ctx.stroke(); }
    for (let y = 10; y < 96; y += 7) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke(); }
    ctx.fillStyle = '#222';
    for (let i = 0; i < 50; i++) ctx.fillRect((i % 8) * 16 + 2, 12 + Math.floor(i / 8) * 7, rnd(4, 12), 3);
  } else if (kind === 'face') {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 128, 96);
    drawMonsterFace(ctx, 128, 96, { scream: true, bg: false });
    noise(ctx, 128, 96, 120);
  } else if (kind === 'off') {
    ctx.fillStyle = '#050607'; ctx.fillRect(0, 0, 128, 96);
  }
  const t = tex(c, false);
  screenCache[kind] = t;
  return t;
}

export function labelTexture(text, bg = '#d8c35a', fg = '#222', w = 256, h = 128) {
  const c = canvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  noise(ctx, w, h, 20);
  ctx.fillStyle = fg; ctx.font = `bold ${h * 0.28}px Courier New`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2);
  return tex(c, false);
}

export function cardboardTexture() {
  const c = canvas(128), ctx = c.getContext('2d');
  ctx.fillStyle = '#9a7a4e'; ctx.fillRect(0, 0, 128, 128);
  noise(ctx, 128, 128, 22);
  ctx.fillStyle = 'rgba(150,140,110,.8)'; ctx.fillRect(0, 56, 128, 16); // cinta
  return tex(c, false);
}

export function rackTexture() {
  const c = canvas(64, 256), ctx = c.getContext('2d');
  ctx.fillStyle = '#0b0c0e'; ctx.fillRect(0, 0, 64, 256);
  for (let y = 4; y < 256; y += 14) {
    ctx.fillStyle = '#1a1c20'; ctx.fillRect(3, y, 58, 11);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = Math.random() < .6 ? '#29ff5a' : (Math.random() < .5 ? '#ff9a1a' : '#ff2020');
      ctx.fillRect(6 + i * 5, y + 4, 2, 2);
    }
  }
  return tex(c, false);
}

// Mancha de sangre (alfa)
let splatTex = null;
export function bloodSplatTexture() {
  if (splatTex) return splatTex;
  const c = canvas(256), ctx = c.getContext('2d');
  ctx.translate(128, 128);
  const blob = (x, y, r, a) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(.75, `rgba(255,255,255,${a * .9})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  };
  blob(0, 0, 70, 1);
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, d = rnd(40, 115), r = rnd(4, 18);
    blob(Math.cos(a) * d, Math.sin(a) * d, r, 1);
    // estela hacia el centro
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = r * 0.6;
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * d * .5, Math.sin(a) * d * .5); ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d); ctx.stroke();
  }
  splatTex = new THREE.CanvasTexture(c);
  return splatTex;
}

// ------------------------------------------------------------ CARA DEL MONSTRUO
// Calavera alargada, cuencas negras con pupilas diminutas, boca vertical enorme llena de dientes.
export function drawMonsterFace(ctx, w, h, opts = {}) {
  const scream = opts.scream ?? true;
  const cx = w / 2, cy = h / 2;
  const s = Math.min(w, h) / 100;
  ctx.save();
  if (opts.bg !== false) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); }
  // pelo/sombra alrededor
  for (let i = 0; i < 220; i++) {
    const a = Math.random() * Math.PI * 2, r0 = 36 * s, r1 = r0 + rnd(5, 30) * s;
    ctx.strokeStyle = `rgba(0,0,0,${rnd(.4, .9)})`; ctx.lineWidth = rnd(.5, 2) * s;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r0 * .7, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1 * .8, cy + Math.sin(a) * r1 * 1.1); ctx.stroke();
  }
  // cráneo
  const skull = ctx.createRadialGradient(cx, cy - 10 * s, 4 * s, cx, cy, 46 * s);
  skull.addColorStop(0, '#b3a597'); skull.addColorStop(.5, '#6e6058'); skull.addColorStop(1, '#0d0908');
  ctx.fillStyle = skull;
  ctx.beginPath(); ctx.ellipse(cx, cy, 27 * s, 42 * s, 0, 0, Math.PI * 2); ctx.fill();
  // arrugas / grietas
  ctx.strokeStyle = 'rgba(40,25,20,.55)';
  for (let i = 0; i < 26; i++) {
    ctx.lineWidth = rnd(.4, 1.4) * s;
    const x = cx + rnd(-22, 22) * s, y = cy + rnd(-38, 20) * s;
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + rnd(-6, 6) * s, y + rnd(4, 12) * s, x + rnd(-4, 4) * s, y + rnd(10, 22) * s); ctx.stroke();
  }
  // cuencas
  for (const sx of [-1, 1]) {
    const ex = cx + sx * (sx < 0 ? 11.5 : 10) * s, ey = cy - (sx < 0 ? 12 : 14.5) * s;
    const eg = ctx.createRadialGradient(ex, ey, 1 * s, ex, ey, 11 * s);
    eg.addColorStop(0, '#000'); eg.addColorStop(.6, '#050302'); eg.addColorStop(1, 'rgba(30,15,10,0)');
    ctx.fillStyle = eg; ctx.beginPath(); ctx.ellipse(ex, ey, 9 * s, 10.5 * s, sx * .25, 0, Math.PI * 2); ctx.fill();
    // pupila
    ctx.fillStyle = '#f4efe6'; ctx.beginPath(); ctx.arc(ex + sx * .5 * s, ey + 1 * s, 1.8 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(ex + sx * .5 * s, ey + 1 * s, .8 * s, 0, Math.PI * 2); ctx.fill();
  }
  // nariz
  ctx.fillStyle = '#120a08';
  ctx.beginPath(); ctx.moveTo(cx - 2 * s, cy - 3 * s); ctx.lineTo(cx - 4 * s, cy + 6 * s); ctx.lineTo(cx + 4 * s, cy + 6 * s); ctx.lineTo(cx + 2 * s, cy - 3 * s); ctx.fill();
  // boca enorme
  const mh = (scream ? 30 : 16) * s, mw = (scream ? 11 : 9) * s, my = cy + 10 * s + mh / 2;
  ctx.fillStyle = '#060202';
  ctx.beginPath(); ctx.ellipse(cx, my, mw, mh, 0, 0, Math.PI * 2); ctx.fill();
  const inner = ctx.createRadialGradient(cx, my, 0, cx, my, mh);
  inner.addColorStop(0, '#2a0303'); inner.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = inner; ctx.beginPath(); ctx.ellipse(cx, my, mw * .8, mh * .85, 0, 0, Math.PI * 2); ctx.fill();
  // dientes largos
  ctx.fillStyle = '#d9cbb0';
  for (let i = 0; i < 9; i++) {
    const t = (i + .5) / 9, x = cx - mw + t * mw * 2, top = my - mh * Math.sqrt(1 - Math.pow((x - cx) / mw, 2));
    const len = rnd(.35, .6) * mh;
    ctx.beginPath(); ctx.moveTo(x - 1.1 * s, top); ctx.lineTo(x + 1.1 * s, top); ctx.lineTo(x + rnd(-.5, .5) * s, top + len); ctx.fill();
    const bot = my + mh * Math.sqrt(1 - Math.pow((x - cx) / mw, 2));
    ctx.beginPath(); ctx.moveTo(x - 1 * s, bot); ctx.lineTo(x + 1 * s, bot); ctx.lineTo(x + rnd(-.5, .5) * s, bot - len * .8); ctx.fill();
  }
  // babas
  ctx.strokeStyle = 'rgba(200,190,170,.5)'; ctx.lineWidth = .6 * s;
  for (let i = 0; i < 5; i++) { const x = cx + rnd(-mw, mw) * .7; ctx.beginPath(); ctx.moveTo(x, my - mh * .7); ctx.lineTo(x + rnd(-2, 2) * s, my + mh * .6); ctx.stroke(); }
  ctx.restore();
  // grano y suciedad
  if (w >= 200) {
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const n = (Math.random() - .5) * 70;
      d[i] = Math.max(0, d[i] + n); d[i + 1] = Math.max(0, d[i + 1] + n * .9); d[i + 2] = Math.max(0, d[i + 2] + n * .8);
    }
    ctx.putImageData(img, 0, 0);
    stains(ctx, w, h, 10, 'rgba(20,5,0,.45)', 6 * s, 16 * s);
  }
}

export function monsterFaceTexture(scream = true) {
  const c = canvas(256, 256), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  drawMonsterFace(ctx, 256, 256, { scream, bg: false });
  return tex(c, false);
}

export function monsterFaceDataURL() {
  const c = canvas(512, 512), ctx = c.getContext('2d');
  drawMonsterFace(ctx, 512, 512, { scream: true });
  return c.toDataURL();
}
