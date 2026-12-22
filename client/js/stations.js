// Aparatos de las tareas: se manejan con las manos, sin textos ni barras de progreso.
// Cada aparato es un puñado de números (puerta 0..1, palanca 0..1, papel fuera…): `apply` los convierte en
// movimiento, y esos mismos números viajan por la red, así que los compañeros ven la tapa abierta y pueden ayudar.
// Tipos de pieza:  drag = se agarra y se arrastra con el ratón · click = se pulsa, se coge o se deja
import * as THREE from 'three';
import * as A from './audio.js';
import { Q, stdMat } from './quality.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const REACH = 1.95;       // distancia máxima ojo-pieza
const LEASH = 2.4;        // si te alejas más, se te escapa
const UNIT = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(.5, .5, 1, 14);

// ------------------------------------------------------------------ materiales compartidos
let MT = null;
function mats() {
  if (MT) return MT;
  const s = (color, roughness = .6, metalness = 0) => stdMat({ color, roughness, metalness });
  const led = (c) => new THREE.MeshBasicMaterial({ color: c });
  return MT = {
    beige: s(0xb9ae8f), beige2: s(0x9d9378), dark: s(0x1b1c1e), hole: s(0x0b0b0c, .9), rubber: s(0x2a2a2c, .9),
    metal: s(0x6d7275, .5, .4), steel: s(0xa4aaad, .3, .6), white: s(0xd8d4c8, .5), red: s(0x8e1d14, .5), green: s(0x1f6b34, .5),
    cream: s(0xcfc6ae, .4), coffee: s(0x1d0d05, .2), mug: s(0xe6e2d8, .3), paper: stdMat({ color: 0xe8e4d8, roughness: .95, side: THREE.DoubleSide }),
    ledOff: led(0x2a1512), ledRed: led(0xff2a14), ledGreen: led(0x38ff6a), ledAmber: led(0xffb020),
  };
}
const box = (p, m, x, y, z, sx, sy, sz) => { const o = new THREE.Mesh(UNIT, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.receiveShadow = true; p.add(o); return o; };
const cyl = (p, m, x, y, z, r, h) => { const o = new THREE.Mesh(CYL, m); o.position.set(x, y, z); o.scale.set(r * 2, h, r * 2); o.receiveShadow = true; p.add(o); return o; };
const pivot = (p, x, y, z) => { const o = new THREE.Group(); o.position.set(x, y, z); p.add(o); return o; };

// pegatina de instrucciones del fabricante (forma parte del aparato)
function sticker(st, lines, x, y, z, w, h, o = {}) {
  const c = document.createElement('canvas'); c.width = 384; c.height = Math.round(384 * h / w);
  const g = c.getContext('2d'); g.fillStyle = o.bg || '#e3d9b4'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = o.fg || '#2a2418'; g.lineWidth = 6; g.strokeRect(6, 6, c.width - 12, c.height - 12);
  g.fillStyle = o.fg || '#2a2418'; g.textAlign = o.center ? 'center' : 'left'; g.textBaseline = 'middle';
  const lh = (c.height - 24) / lines.length;
  lines.forEach((l, i) => {
    let fs = lh * .74; g.font = `bold ${fs}px Arial, sans-serif`;
    const mw = g.measureText(l).width; if (mw > c.width - 44) { fs *= (c.width - 44) / mw; g.font = `bold ${fs}px Arial, sans-serif`; }
    g.fillText(l, o.center ? c.width / 2 : 22, 12 + lh * (i + .5));
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Q.anisotropy;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), stdMat({ map: t, roughness: .8 }));
  m.position.set(x, y, z); (o.parent || st.g).add(m);
  st.trash.push(m.geometry, m.material, t);
  return m;
}
// hoja arrugada
function crumpled(st, w, h, amp, seed) {
  const g = new THREE.PlaneGeometry(w, h, 5, 5), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, (Math.sin(i * 12.9898 + seed * 78.2) * 43758.5 % 1) * amp);
  g.computeVertexNormals(); st.trash.push(g);
  const m = new THREE.Mesh(g, mats().paper); m.receiveShadow = true; return m;
}

// ------------------------------------------------------------------ definición de cada aparato
// devuelve { s0, parts, apply(s, t, dt), think(s, dt) (solo quien lo maneja), done(s) }
const BUILD = {
  // ---------------- copiadora: abrir la tapa, arrancar los papeles, cerrar y darle al verde
  printer(st) {
    const M = mats(), g = st.g, D = 0, RUN = 4;
    for (const b of [[0, .14, 0, 1, .28, .66], [0, .84, 0, 1, .12, .66], [-.45, .53, 0, .1, .5, .66], [.45, .53, 0, .1, .5, .66], [0, .53, -.2, .8, .5, .26]]) box(g, M.beige, ...b).castShadow = Q.propShadows;
    box(g, M.beige2, 0, .93, -.05, 1, .06, .56); box(g, M.dark, -.2, .97, .2, .4, .03, .14);
    box(g, M.beige2, .57, .66, 0, .16, .04, .4);
    box(g, M.hole, 0, .53, -.065, .8, .5, .01);
    for (const y of [.36, .52, .68]) { const r = cyl(g, M.rubber, 0, y, .1, .028, .78); r.rotation.z = Math.PI / 2; }
    const door = pivot(g, -.4, .53, .335);
    box(door, M.beige2, .4, 0, 0, .8, .5, .022); box(door, M.dark, .73, 0, .022, .03, .16, .03);
    sticker(st, ['ATASCO DE PAPEL', '1  ABRA LA TAPA', '2  TIRE DEL PAPEL', '3  CIERRE', '4  PULSE EL VERDE'], .33, .02, .0125, .42, .3, { parent: door });
    const btn = box(g, M.green, .36, .975, .22, .07, .03, .05), led = box(g, M.ledOff, .25, .965, .22, .025, .02, .025);
    const spots = [[-.18, .4, .5], [.12, .56, -.35], [-.02, .7, .2]];
    const jams = spots.map(([x, y, rz], i) => { const m = crumpled(st, .24, .2, .05, st.src * 3 + i); m.position.set(x, y, .16); m.rotation.set(-.5, .15, rz); g.add(m); m.userData.r0 = m.rotation.clone(); return m; });
    const sheet = box(g, M.paper, .3, .69, 0, .21, .004, .29);
    const doorAt = (p) => { const a = p * 1.95; return V(-.4 + Math.cos(a) * .73, .53, .35 + Math.sin(a) * .73); };
    const jamAt = (i) => (p) => V(spots[i][0], spots[i][1] - p * .05, .22 + p * .42);
    const parts = [
      { kind: 'drag', i: D, obj: door, box: [[0, -.25, -.03], [.8, .25, .05]], path: doorAt, slam: 'crateB', snap: (p) => (p < .12 ? 0 : p > .9 ? 1 : null) },
      ...jams.map((m, i) => ({
        kind: 'drag', i: 1 + i, obj: m, box: [[-.13, -.11, -.05], [.13, .11, .07]], path: jamAt(i), res: .5, grip: 1,
        on: (s) => s[D] > .55 && s[1 + i] < 1, snap: (p) => (p < 1 ? 0 : 1),
        onMove: (p, dp) => { st.acc = (st.acc || 0) + Math.abs(dp); if (st.acc > .16) { st.acc = 0; A.crumple(st.at(m), .35); if (Math.random() < .35) A.play('copier_jam', st.at(m), { vol: .3, ref: 1.5, maxDur: .7 }); st.noise(5); } },
        onEnd: (p) => { if (p >= 1) { A.crumple(st.at(m), .8); st.noise(6); } },
      })),
      { kind: 'click', obj: btn, box: [[-.8, -1, -.8], [.8, 1.6, .8]], press: btn, act: (s) => {
        A.clack(st.at(btn), .5, 900);
        if (!st.power() || s[RUN] > 0 && !st.stale()) return;
        if (s[D] < .06 && s[1] >= 1 && s[2] >= 1 && s[3] >= 1) { s[RUN] = Math.max(s[RUN], .01); st.loop = A.play('copier_run', st.at(btn), { loop: true, vol: .55, ref: 2, rate: 1 }); }
        else { A.buzz(st.at(btn)); st.err = .8; st.noise(6); }
      } },
    ];
    return {
      s0: [0, 0, 0, 0, 0], parts,
      apply(s, t, dt) {
        door.rotation.y = -s[D] * 1.95;
        jams.forEach((m, i) => {
          const p = s[1 + i];
          if (p >= 1) { // suelto: cae al suelo y ahí se queda
            const f = m.userData.f ||= { y: m.position.y, v: 0, a: Math.random() * 6 };
            if (f.y > .05) { f.v -= 9 * dt; f.y = Math.max(.05, f.y + f.v * dt); m.rotation.x += dt * 5; m.rotation.z += dt * 3; m.position.set(spots[i][0] + .1 * Math.sin(f.a), f.y, .62 + .08 * Math.cos(f.a)); }
          } else {
            m.userData.f = null; const q = jamAt(i)(p), k = st.drag?.i === 1 + i ? .012 : 0;
            m.position.set(q.x + (Math.random() - .5) * k, q.y + (Math.random() - .5) * k, q.z - .06); m.rotation.copy(m.userData.r0); m.scale.set(1, 1 + p * .5, 1 - p * .5);
          }
          m.visible = !st.idle || p >= 1;
        });
        st.err = Math.max(0, (st.err || 0) - dt);
        led.material = !st.power() ? M.ledOff : s[RUN] > 0 || st.idle ? M.ledGreen : (st.err > 0 ? Math.sin(t * 40) > 0 : Math.sin(t * 6) > 0) ? M.ledRed : M.ledOff;
        sheet.position.x = .3 + clamp(s[RUN] * 1.3) * .29; sheet.visible = s[RUN] > 0;
      },
      think(s, dt) { if (s[RUN] > 0 && s[RUN] < 1) { s[RUN] = Math.min(1, s[RUN] + dt / 3); if (s[RUN] >= 1) { st.loop?.stop(.3); st.loop = null; } return true; } },
      done: (s) => s[RUN] >= 1,
    };
  },

  // ---------------- café: taza bajo la máquina, encender, esperar y a la bandeja del jefe
  coffee(st) {
    const M = mats(), g = st.g, Y = .94, P = 0, F = 1, B = 2; // P: 0 encimera · 1 en la mano · 2 máquina · 3 bandeja
    box(g, M.dark, -.45, Y + .2, -.13, .28, .4, .16).castShadow = Q.propShadows;
    box(g, M.dark, -.45, Y + .35, .02, .28, .11, .2); box(g, M.metal, -.45, Y + .02, .03, .26, .04, .2);
    cyl(g, M.steel, -.45, Y + .285, .04, .022, .04);
    const btn = cyl(g, M.red, -.38, Y + .35, .125, .02, .02); btn.rotation.x = Math.PI / 2;
    const led = box(g, M.ledOff, -.52, Y + .35, .122, .018, .018, .006);
    sticker(st, ['CAFÉ'], -.45, Y + .375, .1215, .09, .03, { center: true, bg: '#2a2a2c', fg: '#d8c9a0' });
    box(g, M.red, .5, Y + .012, .06, .38, .02, .3); box(g, M.steel, .5, Y + .024, .06, .33, .006, .25);
    sticker(st, ['PARA EL JEFE', 'solo · sin azúcar'], .5, Y + .1, -.1, .2, .12, { center: true, bg: '#f1ebdc' }).rotation.x = -.2;
    const mug = new THREE.Group(); g.add(mug);
    const body = new THREE.Mesh(st.own(new THREE.CylinderGeometry(.042, .036, .1, 14, 1, true)), M.mug); body.position.y = .05; body.material.side = THREE.DoubleSide; mug.add(body);
    cyl(mug, M.mug, 0, .004, 0, .036, .008);
    const ear = new THREE.Mesh(st.own(new THREE.TorusGeometry(.026, .007, 6, 12)), M.mug); ear.position.set(.05, .05, 0); mug.add(ear);
    const liq = cyl(mug, M.coffee, 0, .05, 0, .037, .004);
    const stream = cyl(g, M.coffee, -.45, Y + .17, .04, .005, .2);
    const at = [V(.08, Y, .16), null, V(-.45, Y + .04, .04), V(.5, Y + .028, .06)];
    const here = () => s_()[P] === 1 && st.carry; const s_ = () => st.s;
    const parts = [
      { kind: 'click', obj: mug, box: [[-.06, -.01, -.06], [.09, .12, .06]], grip: .8, on: (s) => (s[P] === 0 || s[P] === 2 || s[P] === 3) && !(s[B] && s[F] < 1 && !st.stale()) && !st.carry,
        act: (s) => { st.from = s[P]; s[P] = 1; st.carry = true; A.clack(st.at(mug), .25, 1800); } },
      { kind: 'click', obj: g, box: [[-.6, Y - .02, -.05], [-.3, Y + .29, .2]], hand: () => at[2].clone().add(V(0, .06, .05)), on: here, act: (s) => { s[P] = 2; st.carry = false; A.clack(st.at(mug), .3, 1500); } },
      { kind: 'click', obj: g, box: [[.28, Y - .03, -.12], [.72, Y + .16, .24]], hand: () => at[3].clone().add(V(0, .06, .05)), on: here, act: (s) => { s[P] = 3; st.carry = false; A.clack(st.at(mug), .3, 1300); } },
      { kind: 'click', obj: g, box: [[-.2, Y - .03, 0], [.24, Y + .12, .34]], hand: () => at[0].clone().add(V(0, .06, .05)), on: here, act: (s) => { s[P] = 0; st.carry = false; A.clack(st.at(mug), .3, 1500); } },
      { kind: 'click', obj: btn, box: [[-1.4, -1, -1.4], [1.4, 3, 1.4]], press: btn, on: () => !st.carry, act: (s) => {
        A.clack(st.at(btn), .4, 1100);
        if (!st.power() || s[F] >= 1 || s[B] && !st.stale()) return;
        if (s[P] !== 2) { A.buzz(st.at(btn)); return; }
        s[B] = 1; st.noise(7); st.loop = A.play('coffee', st.at(btn), { vol: .6, ref: 1.6, loop: true, rate: 1 });
      } },
    ];
    return {
      s0: [0, 0, 0], parts,
      apply(s, t, dt) {
        mug.visible = s[P] !== 1 || !!st.carry; // la de un compañero va en su mano
        if (st.carry) { const k = st.near = (st.near || 0) + ((st.all.hover ? 1 : 0) - (st.near || 0)) * Math.min(1, dt * 8); st.toHand(mug, .15 - k * .04, -.17 + k * .02, .4 + k * .05, 2.4); st.handAt.y += .055; } else { const p = at[s[P]] || at[0]; mug.position.copy(p); mug.rotation.set(0, .7, 0); }
        liq.visible = s[F] > .03; liq.position.y = .012 + clamp(s[F]) * .076;
        const pour = s[B] && s[F] < 1 && st.power(); stream.visible = !!pour; if (pour) stream.scale.x = stream.scale.z = .009 + Math.random() * .003;
        led.material = !st.power() ? M.ledOff : pour ? (Math.sin(t * 8) > 0 ? M.ledAmber : M.ledOff) : s[F] >= 1 ? M.ledGreen : M.ledRed;
      },
      think(s, dt) { if (s[B] && s[F] < 1 && st.power()) { s[F] = Math.min(1, s[F] + dt / 5); if (s[F] >= 1) { st.loop?.stop(.4); st.loop = null; A.play('server_beep', st.at(btn), { vol: .25, ref: 1.5 }); } return true; } },
      letGo(s) { if (st.carry) { st.carry = false; s[P] = st.from || 0; } },
      done: (s) => s[P] === 3 && s[F] >= 1,
    };
  },

  // ---------------- ordenador central: palanca abajo, tres interruptores arriba, palanca arriba
  server(st) {
    const M = mats(), g = pivot(st.g, 0, 1.22, .3), L = 0, BOOT = 4;
    box(g, M.metal, 0, 0, .03, .56, .42, .06); box(g, M.dark, -.09, -.02, .063, .3, .28, .006); box(g, M.dark, .2, -.02, .063, .08, .28, .006);
    sticker(st, ['PARADA: PALANCA ABAJO', 'SUBA 1 · 2 · 3', 'ARRANQUE: PALANCA ARRIBA'], 0, .165, .062, .52, .075, { parent: g, bg: '#1d1d1f', fg: '#e6c21a' });
    const xs = [-.19, -.09, .01];
    const tog = xs.map((x) => { const p = pivot(g, x, -.04, .066); box(p, M.steel, 0, 0, .035, .022, .022, .07); return p; });
    const led = xs.map((x) => box(g, M.ledOff, x, .07, .067, .022, .022, .01));
    const lev = pivot(g, .2, -.02, .066); box(lev, M.steel, 0, 0, .06, .025, .025, .12); box(lev, M.red, 0, 0, .125, .05, .06, .045);
    const swing = (o, x, y, len, a) => (p) => V(x, 1.22 + y + Math.sin((p * 2 - 1) * a) * len, .366 + Math.cos((p * 2 - 1) * a) * len);
    const parts = [
      { kind: 'drag', i: L, obj: lev, box: [[-.045, -.05, 0], [.045, .05, .17]], path: swing(lev, .2, -.02, .13, .9), len: .3, res: .7, slam: 'breaker', slamVol: .7, grip: 1,
        snap: (p) => (p > .6 ? 1 : 0), onEnd: (p) => { if (p < .1) A.play('power_down', st.at(lev), { vol: .4, ref: 2, maxDur: 1.4 }); } },
      ...tog.map((o, i) => ({ kind: 'drag', i: 1 + i, obj: o, box: [[-.04, -.045, 0], [.04, .045, .09]], path: swing(o, xs[i], -.04, .07, .6), len: .14, slam: 'click', grip: .4,
        snap: (p, s) => (p > .5 && s[L] < .1 ? 1 : 0) })), // con corriente saltan solos
    ];
    return {
      s0: [1, 0, 0, 0, 0], parts,
      apply(s, t) {
        lev.rotation.x = -(s[L] * 2 - 1) * .9; tog.forEach((o, i) => { o.rotation.x = -(s[1 + i] * 2 - 1) * .6; });
        const on = st.power() && s[L] > .9;
        led.forEach((o, i) => { o.material = !on ? M.ledOff : st.idle || s[BOOT] > (i + 1) / 4 ? M.ledGreen : s[BOOT] > 0 ? (Math.sin(t * 25 + i) > 0 ? M.ledAmber : M.ledOff) : Math.sin(t * 7 + i * 2) > 0 ? M.ledRed : M.ledOff; });
      },
      think(s, dt) {
        const ok = s[L] > .97 && s[1] > .97 && s[2] > .97 && s[3] > .97 && st.power();
        if (!ok) { if (s[BOOT] > 0) { s[BOOT] = 0; return true; } return false; }
        if (s[BOOT] >= 1) return false;
        if (s[BOOT] === 0) { A.play('server_boot', st.at(lev), { vol: .7, ref: 2 }); st.noise(9); }
        s[BOOT] = Math.min(1, s[BOOT] + dt / 2.4); return true;
      },
      done: (s) => s[BOOT] >= 1,
    };
  },

  // ---------------- cuadro eléctrico: abrir la puerta, subir los caídos y empujar la palanca general
  breaker(st) {
    const M = mats(), g = pivot(st.g, 0, 1.4, 0), D = 0, G0 = 7;
    box(g, M.metal, 0, 0, -.085, .6, .8, .03); for (const s of [-1, 1]) { box(g, M.metal, s * .29, 0, 0, .02, .8, .2); box(g, M.metal, 0, s * .39, 0, .6, .02, .2); }
    box(g, M.hole, 0, 0, -.065, .56, .76, .01); box(g, M.beige2, -.08, 0, -.03, .34, .62, .05);
    const door = pivot(g, -.3, 0, .105);
    box(door, M.metal, .3, 0, 0, .6, .8, .015); box(door, M.dark, .55, 0, .02, .025, .1, .03);
    sticker(st, ['PELIGRO', 'ALTA TENSIÓN'], .28, .12, .009, .4, .2, { parent: door, center: true, bg: '#e6c21a', fg: '#000' });
    sticker(st, ['1  SUBA LOS CAÍDOS', '2  PALANCA GENERAL ARRIBA'], .28, -.12, .009, .4, .12, { parent: door });
    const xy = []; for (let r = 0; r < 3; r++) for (const x of [-.16, -.01]) xy.push([x, .2 - r * .2]);
    const br = xy.map(([x, y]) => { box(g, M.dark, x, y, -.002, .09, .13, .012); const p = pivot(g, x, y, .004); box(p, M.white, 0, 0, .025, .04, .03, .05); return p; });
    const led = xy.map(([x, y]) => box(g, M.ledOff, x + .058, y, .002, .012, .012, .01));
    const mas = pivot(g, .19, 0, -.02); box(g, M.dark, .19, 0, -.045, .09, .4, .03); box(mas, M.steel, 0, 0, .07, .025, .025, .14); box(mas, M.red, 0, 0, .145, .07, .07, .05);
    const doorAt = (p) => { const a = p * 2.1; return V(-.3 + Math.cos(a) * .55, 1.4, .12 + Math.sin(a) * .55); };
    const open = (s) => s[D] > .5;
    const swing = (x, y, z, len, a) => (p) => V(x, 1.4 + y + Math.sin((p * 2 - 1) * a) * len, z + Math.cos((p * 2 - 1) * a) * len);
    const parts = [
      { kind: 'drag', i: D, obj: door, box: [[0, -.4, -.03], [.6, .4, .05]], path: doorAt, slam: 'crateB', snap: (p) => (p < .1 ? 0 : p > .9 ? 1 : null) },
      ...br.map((o, i) => ({ kind: 'drag', i: 1 + i, obj: o, box: [[-.05, -.06, -.01], [.05, .06, .07]], path: swing(xy[i][0], xy[i][1], .004, .05, .7), len: .14, slam: 'click', grip: .4, on: open, snap: (p) => (p > .5 ? 1 : 0) })),
      { kind: 'drag', i: G0, obj: mas, box: [[-.06, -.07, 0], [.06, .07, .19]], path: swing(.19, 0, -.02, .15, 1), len: .4, res: .55, slam: 'breaker', slamVol: .9, grip: 1, on: open,
        snap: (p, s) => {
          if (p < .85) return 0;
          if (s.slice(1, 7).every(v => v > .97)) return 1;
          A.flicker(st.at(mas), .8); A.thud(st.at(mas), .5, 90); st.noise(14); st.err = .35; return 0; // chispazo: queda alguno caído
        } },
    ];
    const down = (id) => { const a = [0, 0, 1, 0, 1, 1]; const s = []; for (let i = 0; i < 6; i++) s.push(a[(i * 5 + id) % 6]); return s; };
    const spark = new THREE.PointLight(0x9fd0ff, 0, 5, 1.5); spark.position.set(.1, 0, .3); if (!Q.lambert) g.add(spark);
    return {
      s0: (id) => [0, ...down(id), 0], idle: [0, 1, 1, 1, 1, 1, 1, 1], parts,
      apply(s, t, dt) {
        door.rotation.y = -s[D] * 2.1;
        br.forEach((o, i) => { o.rotation.x = -(s[1 + i] * 2 - 1) * .7; led[i].material = s[1 + i] > .9 ? M.ledGreen : Math.sin(t * 9) > 0 ? M.ledRed : M.ledOff; });
        mas.rotation.x = -(s[G0] * 2 - 1);
        st.err = Math.max(0, (st.err || 0) - dt); spark.intensity = st.err > 0 ? Math.random() * 8 : 0;
      },
      done: (s) => s[G0] > .97 && s.slice(1, 7).every(v => v > .97),
    };
  },

  // ---------------- teléfono: descolgar, escuchar hasta el final y colgar
  phone(st) {
    const M = mats(), P = 0, T = 1, base = pivot(st.g, .52, .76, .12); // P: 0 colgado · 1 descolgado
    box(base, M.cream, 0, .03, 0, .2, .06, .22); const top = box(base, M.cream, 0, .065, -.03, .2, .04, .14); top.rotation.x = .12;
    for (let i = 0; i < 12; i++) box(base, M.dark, -.035 + (i % 3) * .035, .064, .035 + ((i / 3) | 0) * .02, .022, .008, .013);
    for (const s of [-1, 1]) box(base, M.cream, s * .07, .095, -.04, .02, .03, .05);
    const led = box(base, M.ledOff, .08, .064, .09, .016, .01, .012);
    const hs = new THREE.Group(); base.add(hs);
    box(hs, M.cream, 0, .018, 0, .2, .022, .036); for (const s of [-1, 1]) cyl(hs, M.cream, s * .088, -.002, 0, .03, .034);
    const cord = new THREE.Mesh(new THREE.BufferGeometry(), M.dark); cord.frustumCulled = false; base.add(cord);
    const rest = V(0, .115, -.04);
    const LINES = ['Sabemos que está usted ahí. Siga trabajando.', 'No se dé la vuelta. Termine el informe.', 'Le llamamos desde su propia mesa.', 'Su sustituto ya ha llegado. Está detrás de usted.', 'Quédese hasta tarde. Todos se quedan.'];
    const parts = [
      { kind: 'click', obj: hs, box: [[-.13, -.05, -.06], [.13, .06, .06]], grip: 1, on: (s) => s[P] === 0 && !st.carry, act: (s) => {
        s[P] = 1; s[T] = 0; st.carry = true; A.play('phone_pickup', st.at(hs), { vol: .6, ref: 1.5 });
        st.said = false;
      } },
      { kind: 'click', obj: base, box: [[-.16, -.03, -.16], [.16, .2, .16]], hand: () => V(.52, .9, .1), on: () => st.carry, act: (s) => {
        s[P] = 0; st.carry = false; A.dial(false); A.clack(st.at(base), .6, 700); st.noise(3);
        try { speechSynthesis.cancel(); } catch { }
        if (s[T] < 1) s[T] = 0; else st.hung = true;
      } },
    ];
    let cordKey = '';
    return {
      s0: [0, 0], parts, silent: (s) => s[P] === 1 || s[T] >= 1, // deja de sonar
      apply(s, t) {
        if (st.carry) st.toHand(hs, .27, -.05, .32, 1.2, 1.35); else if (s[P] === 0) { hs.position.copy(rest); hs.rotation.set(0, 0, 0); } else { hs.position.set(.17, .01, .05); hs.rotation.set(0, .8, 0); }
        led.material = !st.idle && s[P] === 0 && s[T] < 1 ? (Math.sin(t * 14) > 0 ? M.ledRed : M.ledOff) : s[P] ? M.ledGreen : M.ledOff;
        const e = hs.localToWorld(V(-.09, 0, 0)); base.worldToLocal(e);
        const key = e.x.toFixed(2) + e.y.toFixed(2) + e.z.toFixed(2);
        if (key !== cordKey) { // el cable cuelga entre la base y el auricular
          cordKey = key; const a = V(-.1, .03, .04), mid = a.clone().add(e).multiplyScalar(.5); mid.y -= Math.max(.02, .22 - a.distanceTo(e) * .2); mid.z += .05;
          cord.geometry.dispose(); cord.geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, e), 14, .006, 5);
        }
      },
      think(s, dt) {
        if (!st.carry || s[T] >= 1) return false;
        if (!st.said && s[T] > .12) { st.said = true; A.speakCreepy(LINES[st.taskId % LINES.length]); A.whisper(null, 4, .22); }
        s[T] = Math.min(1, s[T] + dt / 7);
        if (s[T] >= 1) A.dial(true); // han colgado: solo queda el tono
        return true;
      },
      letGo(s) { if (st.carry) { st.carry = false; s[P] = 0; if (s[T] < 1) s[T] = 0; A.dial(false); try { speechSynthesis.cancel(); } catch { } A.impact('bin', st.at(base), .4); st.noise(6); } },
      done: (s) => s[P] === 0 && s[T] >= 1,
      dispose() { cord.geometry.dispose(); A.dial(false); },
    };
  },

  // ---------------- informe: te inclinas sobre el teclado y lo escribes de verdad
  report(st) {
    const boss = st.f.k === 'bossdesk', sx = boss ? -.5 : 0, sy = boss ? 1.06 : 1.02, sz = boss ? .026 : .056, kz = .22, ky = boss ? .83 : .79;
    const TEXTS = [['VENTAS DEL TRIMESTRE', 'BAJAS DE PERSONAL: 14', 'TODO VA BIEN AQUI'], ['NADIE HA SALIDO HOY', 'LAS PUERTAS NO ABREN', 'SEGUIMOS TRABAJANDO'],
      ['INFORME DE LA PLANTA', 'HAY ALGO EN EL PASILLO', 'NO HAGA RUIDO'], ['ESTIMADO JEFE', 'HE OIDO PASOS OTRA VEZ', 'NO ERAN DE NADIE'], ['OBJETIVOS CUMPLIDOS', 'EL PUESTO 13 ESTA VACIO', 'YA NO LO BUSCAMOS']];
    const c = document.createElement('canvas'); c.width = 512; c.height = 400; const x = c.getContext('2d');
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(st.own(new THREE.PlaneGeometry(.33, .26)), st.own(new THREE.MeshBasicMaterial({ map: tx }))); st.trash.push(tx);
    scr.position.set(sx, sy, sz); st.g.add(scr);
    const lines = () => TEXTS[st.taskId % TEXTS.length], total = () => lines().reduce((a, l) => a + l.length + 1, 0);
    let drawn = '', bad = 0;
    const draw = (n, blink) => {
      x.fillStyle = '#03140a'; x.fillRect(0, 0, 512, 400); x.font = 'bold 30px "Courier New", monospace'; x.textBaseline = 'top';
      x.fillStyle = '#1f8a4a'; x.fillText('INFORME.TXT', 18, 18); x.fillRect(18, 56, 476, 3);
      let k = n;
      lines().forEach((l, i) => {
        const y = 86 + i * 76, w = x.measureText('A').width, did = clamp(k, 0, l.length); k -= l.length + 1;
        x.fillStyle = '#125a30'; x.fillText(l, 18, y); x.fillStyle = '#03140a'; x.fillRect(18, y - 2, w * did, 34);
        x.fillStyle = '#6dffa0'; x.fillText(l.slice(0, did), 18, y);
        const cur = k < 0 && k + l.length + 1 >= 0; // línea con el cursor
        if (cur && did === l.length) { x.fillStyle = '#e0c040'; x.fillText('<INTRO>', 18 + w * (did + 1), y); }
        if (cur && (blink || bad > 0)) { x.fillStyle = bad > 0 ? '#ff4030' : '#6dffa0'; x.fillRect(18 + w * did, y + 28, w, 5); if (bad > 0) x.fillRect(18 + w * did, y - 2, w, 34); }
      });
      for (let y = 0; y < 400; y += 4) { x.fillStyle = 'rgba(0,0,0,.22)'; x.fillRect(0, y, 512, 1.5); }
      tx.needsUpdate = true;
    };
    const norm = (k) => k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    return {
      s0: [0],
      parts: [{ kind: 'click', obj: st.g, box: [[sx - .27, ky - .06, -.05], [sx + .27, sy + .2, .34]], hand: () => V(sx + .05, ky + .03, kz), on: () => st.power(), act: () => { st.focus = true; A.clack(st.at(scr), .25, 1600); } }],
      eye: () => ({ eye: st.g.localToWorld(V(sx, sy + .13, sz + .5)), look: st.g.localToWorld(V(sx, sy - .045, sz)) }),
      hands: () => { const t = performance.now(), k = (st.keyT || 0) > t - 90 ? .022 : 0, r = st.keySide; return { L: st.g.localToWorld(V(sx - .1, ky + .035 - (r ? 0 : k), kz + .02)), R: st.g.localToWorld(V(sx + .1, ky + .035 - (r ? k : 0), kz + .02)) }; },
      key(e, s) {
        let n = s[0], want = '\n'; for (const l of lines()) { if (n < l.length) { want = l[n]; break; } if (n === l.length) break; n -= l.length + 1; }
        const got = e.key === 'Enter' ? '\n' : e.key.length === 1 ? norm(e.key) : null; if (got == null || s[0] >= total()) return false;
        st.keyT = performance.now(); st.keySide = !st.keySide; A.key(st.at(scr), got === '\n');
        if (got === want) { s[0]++; if (got === '\n') st.noise(4); return true; }
        bad = .25; A.buzz(st.at(scr), .5); st.noise(7); return false; // el ordenador pita: te pueden oír
      },
      apply(s, t, dt) {
        scr.visible = !st.idle && st.power(); if (!scr.visible) { st.focus = false; return; }
        bad = Math.max(0, bad - dt); const b = Math.sin(t * 7) > 0, k = s[0] + '|' + b + '|' + (bad > 0) + '|' + st.taskId; if (k !== drawn) { drawn = k; draw(s[0], b); }
      },
      done: (s) => s[0] >= total(),
    };
  },
};

// ------------------------------------------------------------------ un aparato
class Station {
  constructor(all, tk, f) {
    this.all = all; this.src = tk.id; this.type = tk.type; this.f = f; this.trash = [];
    this.g = new THREE.Group(); this.g.position.set(f.x, 0, f.z); this.g.rotation.y = f.r; all.group.add(this.g); this.g.updateMatrixWorld(true);
    this.idle = true; this.taskId = 0; this.carry = false; this.focus = false; this.drag = null; this.loop = null; this.snaps = new Map();
    this.def = BUILD[tk.type](this);
    this.s = (this.def.idle || this.zero(0)).slice(); this.sent = ''; this.sendT = 0; this.mine = false; this.lastNet = -9;
    if (this.def.idle == null && tk.type === 'server') this.s = [1, 1, 1, 1, 1];
    for (const p of this.def.parts) { p.st = this; p.bb = new THREE.Box3(V(...p.box[0]), V(...p.box[1])); }
    this.def.apply(this.s, 0, 0);
  }
  zero(id) { return (typeof this.def.s0 === 'function' ? this.def.s0(id) : this.def.s0).slice(); }
  own(o) { this.trash.push(o); return o; }
  at(o) { return o.getWorldPosition(V()); }
  power() { return this.type === 'breaker' || this.type === 'phone' || this.all.powered(); }
  noise(r) { this.all.noise(this.g.position.x, this.g.position.z, r); }
  stale() { return !this.mine && performance.now() / 1000 - this.lastNet > 1.2; } // el compañero que lo manejaba lo ha dejado a medias
  // coloca un objeto en la mano: derecha, arriba y adelante respecto a los ojos
  toHand(o, r, u, f, ry = 0, rz = 0) {
    const cam = this.all.camera; cam.updateMatrixWorld();
    const w = cam.localToWorld(V(r, u, -f)); this.handAt = w.clone();
    const q = cam.getWorldQuaternion(new THREE.Quaternion());
    if (!rz) q.setFromEuler(new THREE.Euler(0, new THREE.Euler().setFromQuaternion(q, 'YXZ').y + ry, 0)); // la taza va siempre derecha
    else q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz)));
    o.parent.updateWorldMatrix(true, false);
    o.position.copy(o.parent.worldToLocal(w)); o.quaternion.copy(o.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); o.updateMatrixWorld(true);
  }
  arm(task) { this.taskId = task.id; this.idle = false; this.s = task.s ? task.s.slice() : this.zero(task.id); this.mine = false; this.hung = false; this.finT = 0; this.sent = JSON.stringify(this.s); this.snaps.clear(); }
  finish() { this.release(); this.idle = true; this.loop?.stop(.3); this.loop = null; }
  release() { if (this.drag) this.all.endDrag(); this.def.letGo?.(this.s); this.focus = false; }
  handPos(p) { return p.kind === 'drag' ? this.g.localToWorld(p.path(this.s[p.i])) : p.hand ? this.g.localToWorld(p.hand()) : p.obj.localToWorld(p.bb.getCenter(V())); }
  touch() { this.mine = true; }
  dispose() { this.loop?.stop(.1); this.def.dispose?.(); this.trash.forEach(o => o.dispose?.()); }
}

// ------------------------------------------------------------------ todos los aparatos de la planta
const _ray = new THREE.Ray(), _inv = new THREE.Matrix4(), _hit = V();
export class Stations {
  constructor({ map, scene, camera, send, noise, powered }) {
    Object.assign(this, { camera, send, noise, powered });
    this.group = new THREE.Group(); scene.add(this.group); this.scene = scene;
    this.list = [];
    for (const f of map.furniture) if (f.task != null) this.list.push(new Station(this, map.tasks.find(t => t.id === f.task), f));
    this.hover = null; this.dragging = null; this.t = 0; this.vel = 0; this.pressT = 0;
  }
  sync(active) {
    for (const st of this.list) {
      const task = active.find(t => t.src === st.src);
      if (task && st.taskId !== task.id) st.arm(task);
      else if (!task && !st.idle) st.finish();
    }
  }
  remote(id, s) {
    const st = this.list.find(o => !o.idle && o.taskId === id); if (!st || !Array.isArray(s) || s.length !== st.s.length) return;
    st.lastNet = performance.now() / 1000; st.mine = false; st.snaps.clear();
    for (let i = 0; i < s.length; i++) if (!(this.dragging?.st === st && this.dragging.i === i)) st.s[i] = s[i];
    st.sent = JSON.stringify(st.s);
  }
  ringing(id) { const st = this.list.find(o => o.taskId === id && !o.idle); return !st || !st.def.silent?.(st.s); }
  get focused() { return this.list.find(o => o.focus) || null; }
  get carrying() { return this.list.find(o => o.carry) || null; }
  get busy() { return !!(this.dragging || this.focused || this.carrying); }

  // pieza a la que miras (y que puedes tocar)
  pick(origin, dir) {
    let best = null, bd = REACH;
    const only = this.carrying;
    for (const st of this.list) {
      if (st.idle || only && st !== only) continue;
      const dx = st.g.position.x - origin.x, dz = st.g.position.z - origin.z; if (dx * dx + dz * dz > 9) continue;
      if (st.g.worldToLocal(_hit.copy(origin)).z < 0) continue; // desde detrás no
      for (const p of st.def.parts) {
        if (p.on && !p.on(st.s)) continue;
        _inv.copy(p.obj.matrixWorld).invert(); _ray.set(origin, dir).applyMatrix4(_inv); // sin normalizar: vale para mallas escaladas
        if (!_ray.intersectBox(p.bb, _hit)) continue;
        const d = _hit.applyMatrix4(p.obj.matrixWorld).distanceTo(origin);
        if (d < bd) { bd = d; best = p; }
      }
    }
    return best;
  }
  press() { // clic izquierdo: true si había algo que tocar
    const p = this.hover; if (!p) return false;
    const st = p.st; st.touch();
    if (p.kind === 'click') { this.pressed = p; this.pressT = .18; p.act(st.s); this.flush(st, true); }
    else { this.dragging = p; st.drag = p; st.snaps.delete(p.i); this.vel = 0; A.clack(st.at(p.obj), .12, 1200); }
    return true;
  }
  // el ratón mueve la pieza en la dirección en la que se movería la mano
  move(mx, my) {
    const p = this.dragging; if (!p) return;
    const st = p.st, s = st.s, a = st.g.localToWorld(p.path(0)), d = st.g.localToWorld(p.path(1)).sub(a), cur = s[p.i];
    const near = st.g.localToWorld(p.path(clamp(cur + .08))).sub(st.g.localToWorld(p.path(clamp(cur - .08)))).normalize();
    const L = p.len || d.length() * 1.15; d.normalize().add(near).normalize();
    const e = this.camera.matrixWorld.elements;
    const gx = d.x * e[0] + d.y * e[1] + d.z * e[2], up = d.x * e[4] + d.y * e[5] + d.z * e[6], back = d.x * e[8] + d.y * e[9] + d.z * e[10];
    const gy = up - back * clamp(1 - 2.2 * Math.hypot(gx, up)), gl = Math.max(.5, Math.hypot(gx, gy)); // manda lo que se ve en pantalla; hacia ti = ratón hacia abajo
    const dp = (mx * gx - my * gy) / gl * .0024 * (p.res || 1) / L;
    const v = clamp(cur + dp), real = v - cur; s[p.i] = v;
    this.vel = this.vel * .7 + real * .3 * L * 60;
    p.onMove?.(v, real);
    if (real && (v === 0 || v === 1)) this.hitEnd(p, v);
    if (v === 1 && p.on && !p.on(s)) this.endDrag();
  }
  hitEnd(p, v) { // cuanto más bruto, más ruido
    const st = p.st, k = clamp(Math.abs(this.vel) / 3, .12, 1), at = st.at(p.obj);
    if (p.slam === 'click') A.clack(at, .35 + k * .3, 700); else if (p.slam === 'breaker') A.play('breaker', at, { vol: (p.slamVol || .6) * (.5 + k * .5), ref: 2 }) || A.thud(at, .5, 120);
    else if (p.slam) A.impact(p.slam, at, .1 + k * .45);
    if (p.slam) st.noise(p.slam === 'click' ? 2 : 3 + k * 12);
    p.onEnd?.(v);
  }
  endDrag() {
    const p = this.dragging; if (!p) return; this.dragging = null; const st = p.st; st.drag = null;
    const to = p.snap ? p.snap(st.s[p.i], st.s) : null;
    if (to != null && to !== st.s[p.i]) st.snaps.set(p.i, [to, p]);
    this.flush(st, true);
  }
  key(e) { const st = this.focused; if (!st) return false; st.touch(); if (st.def.key(e, st.s)) this.flush(st); return true; }
  letGo() { this.endDrag(); for (const st of this.list) if (st.carry || st.focus) { st.release(); this.flush(st, true); } this.hover = null; }

  flush(st, now) {
    if (st.idle || !st.mine) return;
    const s = st.s.map(v => Math.round(v * 1000) / 1000), k = JSON.stringify(s);
    if (k === st.sent && !st.fresh) return;
    if (!now && this.t - st.sendT < .1) return;
    st.sent = k; st.sendT = this.t; st.fresh = false; this.send({ t: 'tstate', id: st.taskId, s });
  }

  update(dt, origin, dir, canUse) {
    this.near = false;
    this.t += dt; this.pressT = Math.max(0, this.pressT - dt);
    for (const st of this.list) {
      const dx = st.g.position.x - origin.x, dz = st.g.position.z - origin.z, d2 = dx * dx + dz * dz;
      if (!st.idle && d2 < 3.6 && dx * dir.x + dz * dir.z > .25 * Math.sqrt(d2)) this.near = true;
      st.g.visible = d2 < (Q.far + 1) ** 2;
      for (const [i, [to, p]] of st.snaps) { // muelle: termina el recorrido solo
        const v = st.s[i] + Math.sign(to - st.s[i]) * dt * 5; const end = to > st.s[i] ? v >= to : v <= to;
        st.s[i] = end ? to : v; if (end) { st.snaps.delete(i); this.vel = 1; if (p.slam) this.hitEnd(p, to); }
      }
      if (!st.idle && st.mine) {
        st.def.think?.(st.s, dt); this.flush(st);
        if (st.def.done(st.s) && !st.drag) { st.finT -= dt; if (st.finT <= 0) { st.finT = 1; this.flush(st, true); this.send({ t: 'task', id: st.taskId }); } }
      }
      if (d2 < 400 || st.carry || st.focus) st.def.apply(st.s, this.t, dt);
      if ((st.carry || st.focus || st.drag) && d2 > LEASH * LEASH) { st.release(); this.flush(st, true); }
    }
    if (this.pressed) { const m = this.pressed.press; if (m) { m.userData.p0 ??= m.position.clone(); const ax = this.pressed.st.type === 'coffee' ? 'z' : 'y'; m.position.copy(m.userData.p0); if (this.pressT > 0) m.position[ax] -= .012; } if (this.pressT <= 0) this.pressed = null; }
    this.hover = !canUse || this.focused ? null : this.dragging || this.pick(origin, dir);
  }
  // dónde van las manos ahora: { R, L, grip } en el mundo, o null
  hands() {
    const f = this.focused; if (f) return { ...f.def.hands(), grip: .25 };
    if (this.dragging) return { R: this.dragging.st.handPos(this.dragging), grip: this.dragging.grip ?? .8 };
    const c = this.carrying, h = this.hover;
    if (c) return { R: c.handAt, grip: .55, pose: c.type === 'phone' ? 'ear' : 'mug' };
    if (h) return { R: h.st.handPos(h), grip: this.pressT > 0 ? .1 : (h.grip ?? .3) * .5, soft: this.pressT > 0 ? 1 : .8 };
    return null;
  }
  dispose() { this.letGo(); this.scene.remove(this.group); this.list.forEach(s => s.dispose()); this.list = []; }
}
