// Sonido 100% procedural con WebAudio
import * as THREE from 'three';
import { Q } from './quality.js';
const PAN = Q.hrtf ? 'HRTF' : 'equalpower'; // HRTF suena mejor pero cuesta mucha CPU
export const audio = {
  ctx: null, master: null, sfx: null, voiceBus: null, ambGain: null, humGain: null,
  noiseBuf: null, fear: 0, _hb: 0, _breathNode: null,
};

export function initAudio() {
  if (audio.ctx) { audio.ctx.resume(); return audio; }
  const ctx = audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
  audio.master = ctx.createGain(); audio.master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 6;
  audio.master.connect(comp).connect(ctx.destination);
  audio.sfx = ctx.createGain(); audio.sfx.connect(audio.master);
  audio.voiceBus = ctx.createGain(); audio.voiceBus.gain.value = 1.4; audio.voiceBus.connect(audio.master);
  // buffer de ruido
  const len = ctx.sampleRate * 2;
  audio.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = audio.noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  // ambiente: ruido marrón grave + zumbido de fluorescentes
  const amb = noiseSrc(true);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
  audio.ambGain = ctx.createGain(); audio.ambGain.gain.value = 0.25;
  amb.connect(lp).connect(audio.ambGain).connect(audio.master); amb.start();
  // humBus: se apaga en los apagones. Dentro, el zumbido sintético (hasta que carga la grabación)
  audio.humBus = ctx.createGain(); audio.humBus.connect(audio.master);
  audio.humGain = ctx.createGain(); audio.humGain.gain.value = 0.025; audio.humGain.connect(audio.humBus);
  for (const f of [50, 100, 150]) {
    const o = ctx.createOscillator(); o.type = f === 100 ? 'sawtooth' : 'sine'; o.frequency.value = f;
    const g = ctx.createGain(); g.gain.value = f === 100 ? 0.15 : 0.5;
    o.connect(g).connect(audio.humGain); o.start();
  }
  // cuando llegan las grabaciones de ambiente, sustituyen al ruido sintético
  audio.onSample = (name) => {
    if (name === 'room_tone' && !audio._room) {
      audio._room = play('room_tone', null, { loop: true, vol: 0.45, dest: audio.ambGain });
      amb.stop();
    }
    if (name === 'fluorescent_hum' && !audio._hum) {
      audio._hum = play('fluorescent_hum', null, { loop: true, vol: 0.32, dest: audio.humBus });
      audio.humGain.gain.value = 0;
    }
  };
  preloadSamples();
  sampleList.then(() => decodeSamples());
  return audio;
}

// ---------------------------------------------------------------- grabaciones (ElevenLabs)
// Cada efecto usa la grabación si ya está cargada; si no, sigue con el sonido sintético.
const SAMPLES = {};          // nombre -> [AudioBuffer]
const raw = {};              // archivo -> { name, data: Promise<ArrayBuffer|null> }
let sampleList = null, decoding = false;
export function preloadSamples() {
  if (sampleList) return sampleList;
  sampleList = fetch('/assets/sfx/manifest.json').then(r => r.json()).then(m => {
    for (const [name, n] of Object.entries(m)) for (let i = 1; i <= n; i++) {
      const f = n > 1 ? `${name}_${i}` : name;
      raw[f] = { name, data: fetch(`/assets/sfx/${f}.ogg`).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null) };
    }
    if (audio.ctx) decodeSamples();
  }).catch((e) => console.warn('Sin grabaciones de sonido', e));
  return sampleList;
}
function decodeSamples() {
  if (decoding || !audio.ctx || !Object.keys(raw).length) return;
  decoding = true;
  for (const { name, data } of Object.values(raw)) {
    data.then(ab => ab && audio.ctx.decodeAudioData(ab)).then(buf => {
      if (!buf) return;
      (SAMPLES[name] ??= []).push(buf);
      audio.onSample?.(name);
    }).catch(() => { });
  }
}
export const hasSample = (name) => !!SAMPLES[name]?.length;

// reproduce una variante al azar. pos = null -> sin posición (en la cabeza)
export function play(name, pos, o = {}) {
  const list = SAMPLES[name];
  if (!audio.ctx || !list?.length) return null;
  const ctx = audio.ctx, t = now() + (o.delay || 0);
  const src = ctx.createBufferSource();
  src.buffer = list[(Math.random() * list.length) | 0];
  src.loop = !!o.loop;
  src.playbackRate.value = o.rate ?? (0.93 + Math.random() * 0.14);
  const g = ctx.createGain(); g.gain.value = o.vol ?? 1;
  const panner = !o.dest && pos ? out(pos, o) : null;
  src.connect(g).connect(o.dest || panner || audio.sfx);
  src.start(t, o.loop ? Math.random() * src.buffer.duration : 0);
  if (o.maxDur) {
    g.gain.setValueAtTime(o.vol ?? 1, t + Math.max(0, o.maxDur - .3));
    g.gain.linearRampToValueAtTime(0.0001, t + o.maxDur);
    src.stop(t + o.maxDur + .05);
  }
  src.onended = () => { g.disconnect(); panner?.disconnect(); };
  return {
    src, gain: g, panner,
    setPos(x, y, z) { if (!panner) return; const tt = now(); panner.positionX.setTargetAtTime(x, tt, .05); panner.positionY.setTargetAtTime(y, tt, .05); panner.positionZ.setTargetAtTime(z, tt, .05); },
    setVol(v, tc = .1) { g.gain.setTargetAtTime(v, now(), tc); },
    stop(fade = .15) { const tt = now(); g.gain.cancelScheduledValues(tt); g.gain.setValueAtTime(g.gain.value, tt); g.gain.linearRampToValueAtTime(0.0001, tt + fade); try { src.stop(tt + fade + .02); } catch { } },
  };
}

// bucle posicional que se puede mover y subir/bajar (reloj, sillas…)
export function loopAt(name) {
  return play(name, { x: 0, y: -50, z: 0 }, { loop: true, vol: 0, ref: 1.2, rolloff: 1.4, rate: 1 });
}

function noiseSrc(loop = false) {
  const s = audio.ctx.createBufferSource(); s.buffer = audio.noiseBuf; s.loop = loop;
  if (loop) s.loopStart = 0;
  return s;
}
const now = () => audio.ctx.currentTime;

function env(g, t, a, peak, d, sustain = 0) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain), t + a + d);
}

// destino posicional o plano
function out(pos, opts = {}) {
  const ctx = audio.ctx;
  if (!pos) return audio.sfx;
  const p = ctx.createPanner();
  p.panningModel = PAN; p.distanceModel = 'inverse';
  p.refDistance = opts.ref ?? 1.5; p.maxDistance = 60; p.rolloffFactor = opts.rolloff ?? 1.2;
  p.positionX.value = pos.x; p.positionY.value = pos.y ?? 1.2; p.positionZ.value = pos.z;
  p.connect(audio.sfx);
  return p;
}

export function setListener(cam) {
  if (!audio.ctx) return;
  const l = audio.ctx.listener, t = now();
  const p = cam.position;
  const f = cam.getWorldDirection(_v);
  if (l.positionX) {
    l.positionX.setTargetAtTime(p.x, t, 0.02); l.positionY.setTargetAtTime(p.y, t, 0.02); l.positionZ.setTargetAtTime(p.z, t, 0.02);
    l.forwardX.setTargetAtTime(f.x, t, 0.02); l.forwardY.setTargetAtTime(f.y, t, 0.02); l.forwardZ.setTargetAtTime(f.z, t, 0.02);
    l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
  } else { l.setPosition(p.x, p.y, p.z); l.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
}
const _v = new THREE.Vector3();

// ---------------------------------------------------------------- efectos
export function thud(pos, vol = 0.5, freq = 70) {
  if (!audio.ctx) return;
  const ctx = audio.ctx, t = now();
  const o = ctx.createOscillator(); o.frequency.setValueAtTime(freq * 1.8, t); o.frequency.exponentialRampToValueAtTime(freq * .6, t + .2);
  const g = ctx.createGain(); env(g, t, .005, vol, .25);
  o.connect(g).connect(out(pos)); o.start(t); o.stop(t + .4);
  const n = noiseSrc(); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
  const g2 = ctx.createGain(); env(g2, t, .002, vol * .5, .12);
  n.connect(f).connect(g2).connect(out(pos)); n.start(t); n.stop(t + .2);
}

export function step(pos, vol = 0.12, surface = 'carpet') {
  if (!audio.ctx) return;
  if (play(surface === 'tile' ? 'step_tile' : 'step_carpet', pos, { vol: Math.min(.9, vol * (surface === 'tile' ? 2.4 : 3)), rate: .9 + Math.random() * .2 })) return;
  const ctx = audio.ctx, t = now();
  const n = noiseSrc(); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 300 + Math.random() * 200; f.Q.value = 1.2;
  const g = ctx.createGain(); env(g, t, .004, vol, .09);
  n.connect(f).connect(g).connect(out(pos)); n.start(t, Math.random()); n.stop(t + .15);
}

// chasquido crujiente de las patas del monstruo
export function crack(pos, vol = 0.5) {
  if (!audio.ctx) return;
  if (play('monster_step', pos, { vol: Math.min(1, vol * 1.7), ref: 2, rate: .8 + Math.random() * .3 })) return;
  const ctx = audio.ctx, t = now();
  for (let i = 0; i < 3; i++) {
    const tt = t + i * (0.01 + Math.random() * 0.03);
    const n = noiseSrc(); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800 + Math.random() * 2500; f.Q.value = 4;
    const g = ctx.createGain(); env(g, tt, .001, vol * (1 - i * .25), .03);
    n.connect(f).connect(g).connect(out(pos, { ref: 2 })); n.start(tt, Math.random()); n.stop(tt + .06);
  }
}

export function screech(pos, vol = 0.8, dur = 1.6) {
  if (!audio.ctx) return;
  if (play('monster_scream', pos, { vol: vol * 1.1, ref: 4, rolloff: .7, maxDur: Math.max(1.2, dur + .6) })) return;
  const ctx = audio.ctx, t = now();
  const dist = ctx.createWaveShaper(); dist.curve = distCurve(60);
  const g = ctx.createGain(); env(g, t, .03, vol, dur, 0.001);
  const bus = ctx.createBiquadFilter(); bus.type = 'highpass'; bus.frequency.value = 250;
  dist.connect(bus).connect(g).connect(out(pos, { ref: 4, rolloff: .7 }));
  for (const base of [620, 655, 910, 1330]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(base * .7, t); o.frequency.exponentialRampToValueAtTime(base * 1.3, t + .15);
    o.frequency.exponentialRampToValueAtTime(base * .55, t + dur);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 18 + Math.random() * 20;
    const lg = ctx.createGain(); lg.gain.value = base * .08; lfo.connect(lg).connect(o.frequency);
    const og = ctx.createGain(); og.gain.value = .25;
    o.connect(og).connect(dist); o.start(t); o.stop(t + dur + .1); lfo.start(t); lfo.stop(t + dur + .1);
  }
  const n = noiseSrc(); const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 2500; nf.Q.value = .7;
  const ng = ctx.createGain(); ng.gain.value = .6;
  n.connect(nf).connect(ng).connect(dist); n.start(t); n.stop(t + dur);
}

export function roar(pos, vol = 0.7) {
  if (!audio.ctx) return;
  if (play('monster_growl', pos, { vol: vol * 1.3, ref: 6, rolloff: .5, rate: .8, maxDur: 3.2 })) {
    play('monster_scream', pos, { vol: vol * .5, ref: 6, rolloff: .5, rate: .7, delay: .5, maxDur: 2.2 });
    return;
  }
  const ctx = audio.ctx, t = now(), dur = 2.8;
  const g = ctx.createGain(); env(g, t, .3, vol, dur, .001);
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(300, t); f.frequency.linearRampToValueAtTime(1400, t + .8); f.frequency.linearRampToValueAtTime(200, t + dur);
  const dist = ctx.createWaveShaper(); dist.curve = distCurve(30);
  dist.connect(f).connect(g).connect(out(pos, { ref: 6, rolloff: .5 }));
  for (const fr of [55, 58, 110, 83]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(fr, t); o.frequency.linearRampToValueAtTime(fr * .7, t + dur);
    o.connect(dist); o.start(t); o.stop(t + dur);
  }
  const n = noiseSrc(); n.connect(dist); n.start(t); n.stop(t + dur);
}

export function sting(vol = 0.6) { // golpe de susto
  if (!audio.ctx) return;
  if (vol >= .5 ? play('jumpscare', null, { vol: Math.min(1, vol * 1.1), rate: 1 }) : play('stinger_small', null, { vol: Math.min(.8, vol * 2.2), rate: 1 })) return;
  const ctx = audio.ctx, t = now();
  const g = ctx.createGain(); env(g, t, .005, vol, 1.4, .001);
  g.connect(audio.sfx);
  for (const f of [233, 247, 466, 494, 700]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const og = ctx.createGain(); og.gain.value = .15; o.connect(og).connect(g); o.start(t); o.stop(t + 1.5);
  }
  thud(null, vol, 45);
}

export function whisper(pos, dur = 2.2, vol = 0.35) {
  if (!audio.ctx) return;
  if (play('whisper', pos, { vol: Math.min(1, vol * 2), ref: .8, maxDur: Math.max(1, dur + .5) })) return;
  const ctx = audio.ctx, t = now();
  const n = noiseSrc();
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
  const out1 = out(pos, { ref: .8 });
  for (let i = 0; i < 8; i++) { // sílabas
    const tt = t + i * dur / 8;
    g.gain.linearRampToValueAtTime(vol * (0.4 + Math.random() * .6), tt + .05);
    g.gain.linearRampToValueAtTime(0.0001, tt + dur / 8 * .9);
  }
  const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 6;
  for (let i = 0; i < 8; i++) f1.frequency.setValueAtTime(800 + Math.random() * 2200, t + i * dur / 8);
  n.connect(f1).connect(g).connect(out1); n.start(t, Math.random()); n.stop(t + dur);
}

export function bang(pos, vol = 0.9) {
  if (play(Math.random() < .5 ? 'door_slam' : 'distant_bang', pos, { vol, ref: 3, rolloff: .8 })) return;
  thud(pos, vol, 55);
  setTimeout(() => thud(pos, vol * .7, 60), 140);
  setTimeout(() => thud(pos, vol * .8, 50), 420);
}

export function ring(pos) {
  if (!audio.ctx) return;
  if (play('phone_ring', pos, { vol: .7, ref: 2, rate: 1, maxDur: 3.3 })) return;
  const ctx = audio.ctx, t = now();
  const g = ctx.createGain(); g.gain.value = 0;
  for (let i = 0; i < 2; i++) { g.gain.setValueAtTime(.12, t + i * .5); g.gain.setValueAtTime(0, t + i * .5 + .4); }
  g.connect(out(pos, { ref: 2 }));
  for (const f of [440, 480]) { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t); o.stop(t + 1); }
  const am = ctx.createOscillator(); am.type = 'square'; am.frequency.value = 20; const ag = ctx.createGain(); ag.gain.value = .05;
  am.connect(ag).connect(g.gain); am.start(t); am.stop(t + 1);
}

export function ding() {
  if (!audio.ctx) return;
  if (play('task_done', null, { vol: .35, rate: 1 })) return;
  const ctx = audio.ctx, t = now();
  for (const [f, d] of [[880, 0], [1320, .12]]) {
    const o = ctx.createOscillator(); o.frequency.value = f; const g = ctx.createGain(); env(g, t + d, .005, .15, .6);
    o.connect(g).connect(audio.sfx); o.start(t + d); o.stop(t + d + .7);
  }
}

// ruido de trabajo mientras se hace una tarea (impresora, teclado, café…)
const work = { type: null, loop: null, last: 0, to: 0, beep: 0 };
function stopWork() { work.loop?.stop(.25); work.loop = null; work.type = null; }
export function workTick(type, pos) {
  if (!audio.ctx) return;
  const ctx = audio.ctx, t = now();
  const START = { printer: 'copier_jam', phone: 'phone_pickup', breaker: 'breaker', server: 'server_boot' };
  const LOOP = { report: 'typing', printer: 'copier_run', coffee: 'coffee' };
  if (hasSample(START[type] || LOOP[type])) {
    if (work.type !== type || t - work.last > .7) { // empieza una tarea
      stopWork(); work.type = type;
      if (START[type]) play(START[type], pos, { vol: type === 'breaker' ? .9 : .6, ref: 2 });
      if (LOOP[type]) work.loop = play(LOOP[type], pos, { vol: .5, ref: 2, loop: true, rate: 1, delay: START[type] ? 1.2 : 0 });
    }
    if (type === 'server' && t - work.beep > 1.6) { work.beep = t; play('server_beep', pos, { vol: .4, ref: 2, delay: .8 }); }
    work.last = t;
    clearTimeout(work.to); work.to = setTimeout(stopWork, 650);
    return;
  }
  if (type === 'report') { for (let i = 0; i < 4; i++) { const tt = t + Math.random() * .2; const n = noiseSrc(); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 3000; const g = ctx.createGain(); env(g, tt, .001, .08, .02); n.connect(f).connect(g).connect(out(pos)); n.start(tt, Math.random()); n.stop(tt + .04); } return; }
  const n = noiseSrc(); const f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = { printer: 900, coffee: 400, server: 2200, breaker: 150, phone: 600 }[type] || 700; f.Q.value = 2;
  const g = ctx.createGain(); env(g, t, .02, type === 'printer' ? .3 : .15, .2);
  n.connect(f).connect(g).connect(out(pos)); n.start(t, Math.random()); n.stop(t + .3);
  if (type === 'printer' && Math.random() < .5) thud(pos, .25, 120);
}

export function powerDown(on) {
  if (!audio.ctx) return;
  const ctx = audio.ctx, t = now();
  audio.humBus.gain.setTargetAtTime(on ? 1 : 0, t + (on ? .6 : 0), .3);
  if (play(on ? 'power_up' : 'power_down', null, { vol: .8, rate: 1 })) return;
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(on ? 40 : 120, t); o.frequency.exponentialRampToValueAtTime(on ? 120 : 25, t + 1.2);
  const g = ctx.createGain(); env(g, t, .02, .35, 1.3, .001);
  o.connect(g).connect(audio.sfx); o.start(t); o.stop(t + 1.4);
  thud(null, .8, 40);
}

export function heartbeat(rate) {
  if (!audio.ctx) return;
  const ctx = audio.ctx;
  if (hasSample('heartbeat')) { // bucle grabado: más fuerte y rápido con el miedo; se apaga solo si dejan de llamarlo
    audio._hbLoop ??= play('heartbeat', null, { loop: true, vol: 0, rate: 1 });
    const h = audio._hbLoop, t = now();
    h.src.playbackRate.setTargetAtTime(.85 + rate * .55, t, .3);
    h.gain.gain.cancelScheduledValues(t);
    h.gain.gain.setTargetAtTime(.25 + rate * .55, t, .15);
    h.gain.gain.setTargetAtTime(0, t + 1.4, .5);
    return;
  }
  audio._hb -= 1;
  const t = now();
  for (const [d, v] of [[0, .5], [.16, .35]]) {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(60, t + d); o.frequency.exponentialRampToValueAtTime(30, t + d + .15);
    const g = ctx.createGain(); env(g, t + d, .01, v * rate, .18);
    o.connect(g).connect(audio.sfx); o.start(t + d); o.stop(t + d + .3);
  }
}

// respiración/estertor continuo del monstruo (posicional)
export function monsterVoice() {
  if (!audio.ctx) return null;
  const ctx = audio.ctx;
  if (hasSample('monster_breath') && hasSample('monster_chase') && hasSample('monster_growl')) {
    // tres bucles grabados en el mismo punto; se mezclan según el estado
    const p = ctx.createPanner(); p.panningModel = PAN; p.distanceModel = 'inverse'; p.refDistance = 2.2; p.rolloffFactor = 1.1; p.maxDistance = 50;
    p.connect(audio.sfx);
    const L = { breath: play('monster_breath', null, { loop: true, vol: 0, dest: p, rate: .9 }),
      growl: play('monster_growl', null, { loop: true, vol: 0, dest: p, rate: .85 }),
      chase: play('monster_chase', null, { loop: true, vol: 0, dest: p, rate: 1 }) };
    return { panner: p,
      set(x, y, z, state) {
        const t = now();
        p.positionX.setTargetAtTime(x, t, .05); p.positionY.setTargetAtTime(y, t, .05); p.positionZ.setTargetAtTime(z, t, .05);
        const mix = { dormant: [.25, 0, 0], wander: [.7, .15, 0], investigate: [.35, .75, 0], chase: [0, .3, 1], feed: [0, .8, .6] }[state] || [.6, 0, 0];
        L.breath.setVol(mix[0], .4); L.growl.setVol(mix[1], .4); L.chase.setVol(mix[2], .25);
      },
      stop() { for (const h of Object.values(L)) h.stop(.3); setTimeout(() => p.disconnect(), 500); },
    };
  }
  const p = ctx.createPanner(); p.panningModel = PAN; p.distanceModel = 'inverse'; p.refDistance = 2; p.rolloffFactor = 1.1; p.maxDistance = 50;
  const n = noiseSrc(true);
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 350; f.Q.value = 3;
  const g = ctx.createGain(); g.gain.value = 0;
  const lfo = ctx.createOscillator(); lfo.frequency.value = .35; const lg = ctx.createGain(); lg.gain.value = .25;
  lfo.connect(lg).connect(g.gain);
  const growl = ctx.createOscillator(); growl.type = 'sawtooth'; growl.frequency.value = 48;
  const gg = ctx.createGain(); gg.gain.value = .08;
  const gf = ctx.createBiquadFilter(); gf.type = 'lowpass'; gf.frequency.value = 220;
  growl.connect(gf).connect(gg).connect(g);
  n.connect(f).connect(g).connect(p).connect(audio.sfx);
  n.start(); lfo.start(); growl.start();
  return { panner: p, gain: g, lfo, filter: f,
    set(x, y, z, state) {
      const t = now();
      p.positionX.setTargetAtTime(x, t, .05); p.positionY.setTargetAtTime(y, t, .05); p.positionZ.setTargetAtTime(z, t, .05);
      const chase = state === 'chase';
      lfo.frequency.setTargetAtTime(chase ? 2.2 : .35, t, .3);
      lg.gain.setTargetAtTime(chase ? .5 : .25, t, .3);
      f.frequency.setTargetAtTime(chase ? 700 : 350, t, .3);
      gg.gain.setTargetAtTime(chase ? .25 : .08, t, .3);
    },
    stop() { try { n.stop(); lfo.stop(); growl.stop(); } catch { } p.disconnect(); },
  };
}

// carne desgarrándose
export function splatter(pos, vol = 0.9) {
  if (!audio.ctx) return;
  if (hasSample('rip_flesh')) {
    play('rip_flesh', pos, { vol: vol * 1.1, ref: 3 });
    play('blood_splash', pos, { vol: vol * .9, ref: 3, delay: .08 + Math.random() * .1 });
    return;
  }
  const ctx = audio.ctx, t = now();
  for (let i = 0; i < 6; i++) {
    const tt = t + i * .05 + Math.random() * .05;
    const n = noiseSrc(); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500 + Math.random() * 900;
    const g = ctx.createGain(); env(g, tt, .003, vol * (1 - i * .12), .18);
    n.connect(f).connect(g).connect(out(pos, { ref: 3 })); n.start(tt, Math.random()); n.stop(tt + .25);
  }
  crack(pos, vol);
  thud(pos, vol, 50);
}

function distCurve(k) {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; c[i] = (3 + k) * x * 20 * Math.PI / 180 / (Math.PI + k * Math.abs(x)); }
  return c;
}

export function speakCreepy(text) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES'; u.pitch = 0.05; u.rate = 0.55; u.volume = 0.7;
    speechSynthesis.speak(u);
  } catch { }
}

// ---------------------------------------------------------------- efectos nuevos (grabados, con respaldo sintético)
const IMPACT = { chair: 'chair_hit', box: 'box_hit', files: 'box_hit', crateB: 'crate_hit', crateR: 'crate_hit', bin: 'bin_hit', body: 'body_impact' };
export function impact(kind, pos, vol = .4) {
  if (!audio.ctx) return;
  if (play(IMPACT[kind] || 'box_hit', pos, { vol: Math.min(.9, vol * 1.2), ref: 2 })) return;
  thud(pos, vol, kind === 'chair' ? 90 : 120);
}

// despiece: 'rip' | 'bone' | 'bite' | 'squelch' | 'drop'
const GORE = { rip: 'rip_flesh', bone: 'bone_crack', bite: 'bite_crunch', squelch: 'gore_squelch', drop: 'body_drop', splash: 'blood_splash' };
export function gore(kind, pos, vol = .9) {
  if (!audio.ctx) return;
  if (play(GORE[kind], pos, { vol, ref: 3 })) return;
  if (kind === 'bone' || kind === 'bite') crack(pos, vol);
  else if (kind === 'drop' || kind === 'squelch') thud(pos, vol * .6, 50);
  else splatter(pos, vol);
}

export function flicker(pos, vol = .5) { if (audio.ctx) play('light_flicker', pos, { vol, ref: 2 }); }
export function crtStatic(pos, vol = .4) { if (audio.ctx && !play('crt_static', pos, { vol, ref: 2 })) whisper(null, 1.5, .2); }
export function elevator(pos) { if (audio.ctx && !play('elevator_ding', pos, { vol: .7, ref: 4, rolloff: .6, rate: .97 })) ding(); }
export function music(win) {
  if (!audio.ctx) return;
  audio._music?.stop(.5);
  audio._music = play(win ? 'music_win' : 'music_lose', null, { vol: .85, rate: 1 });
  if (!audio._music && !win) roar(null, .6);
}
export function stopMusic() { audio._music?.stop(1); audio._music = null; }

// papel: sacar/guardar la tablilla o el plano (ruido filtrado en ráfagas), y bolígrafo al tachar
export function paper(vol = .25, pen = false) {
  if (!audio.ctx) return;
  const ctx = audio.ctx, t = now();
  const bursts = pen ? 1 : 3;
  for (let i = 0; i < bursts; i++) {
    const s = t + i * (.05 + Math.random() * .05);
    const n = noiseSrc(); const f = ctx.createBiquadFilter();
    f.type = pen ? 'bandpass' : 'highpass'; f.frequency.value = pen ? 3200 : 1800 + Math.random() * 1500; f.Q.value = pen ? 2 : .7;
    const g = ctx.createGain(); const d = pen ? .45 : .06 + Math.random() * .08;
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(vol * (pen ? .5 : 1), s + .01);
    if (pen) g.gain.setValueAtTime(vol * .35, s + d * .7);
    g.gain.exponentialRampToValueAtTime(.0001, s + d);
    n.connect(f).connect(g).connect(audio.sfx); n.start(s, Math.random()); n.stop(s + d + .05);
  }
}
