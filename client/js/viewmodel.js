// Objetos en primera persona: la tablilla con la hoja de tareas (Q) y el plano de papel (Tab),
// sujetos con los BRAZOS DEL PROPIO PERSONAJE (su malla con esqueleto, recortada a los brazos y movida con IK).
// Se dibujan en una capa de profundidad propia (nunca atraviesan paredes) y sin luces de escena:
// el brillo lo pone la linterna. Sustituyen a la interfaz durante la partida.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { CHAR_SCALE, boneKey } from './player.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const L = V(-.35, .55, .75).normalize(); // luz "horneada" en los vértices
const ease = (t) => t * t * (3 - 2 * t);
const easeBack = (t) => { const c = 1.4; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const ARM_BONES = ['Arm', 'ForeArm', 'Hand', 'HandIndex1', 'HandIndex2', 'HandIndex3', 'HandIndex4'];

// geometría con sombreado de vértices (MeshBasic no usa luces: más barato y legible)
function shaded(geo, color) {
  geo = geo.toNonIndexed(); geo.computeVertexNormals();
  const n = geo.attributes.normal, c = new Float32Array(n.count * 3), col = new THREE.Color(color);
  for (let i = 0; i < n.count; i++) {
    const d = Math.max(0, n.getX(i) * L.x + n.getY(i) * L.y + n.getZ(i) * L.z);
    const k = .5 + .55 * d;
    c[i * 3] = col.r * k; c[i * 3 + 1] = col.g * k; c[i * 3 + 2] = col.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();

export class ViewModel {
  constructor(camera) {
    this.camera = camera;
    this.mats = [];
    this.root = new THREE.Group(); camera.add(this.root);
    this.items = {};
    this.level = 1;
    this.sway = V(); this.lastYaw = null; this.lastPitch = null;
    this.target = null; // 'clip' | 'map' | null
    this.arms = null;
    this.reach = null; // { R, L (puntos del mundo), grip, soft }: manos que van hacia algo del escenario
    this.rk = { Left: 0, Right: 0 }; this.rp = { Left: V(-.3, -.6, -.15), Right: V(.3, -.6, -.15) }; this.grip = .3;
    // capa propia: justo antes de dibujar los objetos en mano se borra la profundidad de la escena
    const clr = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)),
      new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }));
    clr.renderOrder = 999; clr.frustumCulled = false; clr.visible = false;
    clr.onBeforeRender = (r) => { r.state.buffers.depth.setMask(true); r.clearDepth(); };
    this.root.add(clr); this.clearer = clr;
    // --- hoja de tareas
    this.sheetCanvas = document.createElement('canvas'); this.sheetCanvas.width = 768; this.sheetCanvas.height = 1035;
    this.sheetTex = new THREE.CanvasTexture(this.sheetCanvas); this.sheetTex.colorSpace = THREE.SRGBColorSpace; this.sheetTex.anisotropy = 4;
    this.sheetBase = this.makeSheetBase();
    // --- plano
    this.mapCanvas = document.createElement('canvas'); this.mapCanvas.width = this.mapCanvas.height = 512;
    this.mapTex = new THREE.CanvasTexture(this.mapCanvas); this.mapTex.colorSpace = THREE.SRGBColorSpace; this.mapTex.anisotropy = 4;
    this.build();
  }

  mat(o) {
    const m = new THREE.MeshBasicMaterial({ transparent: true, depthTest: true, depthWrite: true, fog: false, side: THREE.DoubleSide, ...o });
    m.userData.base = (o.color ? new THREE.Color(o.color) : new THREE.Color(1, 1, 1));
    this.mats.push(m); return m;
  }
  mesh(geo, mat, order) { const m = new THREE.Mesh(geo, mat); m.renderOrder = order; m.frustumCulled = false; return m; }

  // punto donde va la muñeca, hacia dónde apuntan los dedos, hacia dónde mira la palma y hacia dónde se curvan
  anchor(item, pos, finger, palm, curl) {
    const o = new THREE.Object3D(); o.position.copy(pos); item.add(o);
    o.userData = { finger: finger.normalize(), palm: palm.normalize(), curl: curl.normalize() };
    return o;
  }

  build() {
    // ---------------- tablilla
    const clip = new THREE.Group(); clip.visible = false; this.root.add(clip);
    const W = .23, H = .31;
    const board = this.mesh(shaded(new THREE.BoxGeometry(W, H, .007), 0x7a5634), this.mat({ vertexColors: true }), 1001);
    board.position.z = -.004; clip.add(board);
    const paper = this.mesh(new THREE.PlaneGeometry(W - .018, (W - .018) * 690 / 512), this.mat({ map: this.sheetTex }), 1002);
    paper.position.set(0, -.012, .0005); clip.add(paper);
    const clipM = this.mat({ vertexColors: true });
    const c1 = this.mesh(shaded(new THREE.BoxGeometry(.09, .028, .012), 0xa8acb2), clipM, 1003); c1.position.set(0, H / 2 - .016, .006); clip.add(c1);
    const c2 = this.mesh(shaded(new THREE.CylinderGeometry(.006, .006, .06, 8), 0xc8ccd2), clipM, 1003); c2.rotation.z = Math.PI / 2; c2.position.set(0, H / 2 - .003, .01); clip.add(c2);
    // las manos agarran los cantos: dedos hacia arriba por detrás, palma hacia el centro de la tablilla
    const anchors = {
      Left: this.anchor(clip, V(-W / 2 - .03, -.14, -.04), V(.12, 1, -.45), V(1, 0, 0), V(.5, 0, -1)),
      Right: this.anchor(clip, V(W / 2 + .03, -.16, -.04), V(-.12, 1, -.45), V(-1, 0, 0), V(-.5, 0, -1)),
    };
    this.items.clip = { g: clip, k: 0, anchors, up: V(0, -.03, -.36), upRot: new THREE.Euler(-.2, 0, 0), down: V(.12, -.6, -.3), downRot: new THREE.Euler(-1.25, .2, .35) };
    // ---------------- plano de papel (doblado, sujeto por las esquinas de abajo)
    const map = new THREE.Group(); map.visible = false; this.root.add(map);
    const MW = .31, MH = .31;
    const mg = new THREE.PlaneGeometry(MW, MH, 4, 4);
    // pliegues: el papel se arquea un poco en los dobleces
    const p = mg.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, Math.abs(Math.sin(x / MW * Math.PI * 2)) * .006 - Math.abs(y) * .03); }
    mg.computeVertexNormals();
    const mp = this.mesh(mg, this.mat({ map: this.mapTex }), 1002); map.add(mp);
    const manchors = {
      Left: this.anchor(map, V(-MW / 2 - .03, -MH / 2 + .02, -.04), V(.12, 1, -.45), V(1, 0, 0), V(.5, 0, -1)),
      Right: this.anchor(map, V(MW / 2 + .03, -MH / 2 + .005, -.04), V(-.12, 1, -.45), V(-1, 0, 0), V(-.5, 0, -1)),
    };
    this.items.map = { g: map, k: 0, anchors: manchors, up: V(0, .005, -.45), upRot: new THREE.Euler(-.14, 0, 0), down: V(-.1, -.62, -.3), downRot: new THREE.Euler(-1.3, -.2, -.3) };
  }

  // ------------------------------------------------------------ brazos del personaje
  setCharacter(charMesh) { this.buildArms(charMesh?.src); }

  buildArms(src) {
    if (this.arms) { this.root.remove(this.arms.root); this.arms.geo.dispose(); this.arms.mat.dispose(); this.mats = this.mats.filter(m => m !== this.arms.mat); this.arms = null; }
    if (!src) return;
    const model = cloneSkinned(src);
    const inner = new THREE.Group(); inner.scale.setScalar(CHAR_SCALE); inner.rotation.y = -Math.PI / 2; inner.add(model);
    const root = new THREE.Group(); root.add(inner); root.rotation.y = Math.PI; // el personaje mira hacia donde mira la cámara
    this.root.add(root);
    const bones = {}; let sm = null;
    model.traverse((o) => { if (o.isBone) bones[boneKey(o.name)] = o; if (o.isSkinnedMesh) sm = o; });
    const rest = {}; for (const k in bones) rest[k] = bones[k].quaternion.clone();
    // solo los triángulos de los brazos (hombro hacia fuera)
    const keys = sm.skeleton.bones.map(b => boneKey(b.name));
    const keep = new Set(); for (const s of ['Left', 'Right']) for (const b of ARM_BONES) keep.add(s + b);
    const g = sm.geometry.clone(), si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const dom = new Array(si.count);
    for (let i = 0; i < si.count; i++) { let best = 0, bw = -1; for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > bw) { bw = w; best = si.getComponent(i, j); } } dom[i] = keys[best]; }
    const idx = g.index ? g.index.array : [...Array(si.count).keys()], out = [];
    for (let t = 0; t < idx.length; t += 3) {
      const n = (keep.has(dom[idx[t]]) ? 1 : 0) + (keep.has(dom[idx[t + 1]]) ? 1 : 0) + (keep.has(dom[idx[t + 2]]) ? 1 : 0);
      if (n >= 2) out.push(idx[t], idx[t + 1], idx[t + 2]);
    }
    g.setIndex(out);
    sm.geometry = g;
    const mat = new THREE.MeshBasicMaterial({ map: sm.material.map, transparent: true, depthTest: true, depthWrite: true, fog: false, side: THREE.DoubleSide });
    mat.userData.base = new THREE.Color(.92, .92, .92); this.mats.push(mat);
    sm.material = mat; sm.renderOrder = 1005; sm.frustumCulled = false; sm.castShadow = false; sm.receiveShadow = false;
    // eje de la palma en el espacio de cada hueso de la mano: el eje (X o Z) en el que la mano es más plana
    const palm = {};
    const pos = g.attributes.position, v = V();
    for (const s of ['Left', 'Right']) {
      const hi = keys.indexOf(s + 'Hand'); const M = new THREE.Matrix4().multiplyMatrices(sm.skeleton.boneInverses[hi], sm.bindMatrix);
      let n = 0, mx = 0, mz = 0, sx = 0, sz = 0;
      const pts = [];
      for (let i = 0; i < pos.count; i++) if (dom[i] === s + 'Hand' || (dom[i] || '').startsWith(s + 'HandIndex')) { v.fromBufferAttribute(pos, i).applyMatrix4(M); pts.push(v.x, v.z); mx += v.x; mz += v.z; n++; }
      mx /= n || 1; mz /= n || 1;
      for (let i = 0; i < pts.length; i += 2) { sx += (pts[i] - mx) ** 2; sz += (pts[i + 1] - mz) ** 2; }
      palm[s] = sx < sz ? V(1, 0, 0) : V(0, 0, 1);
    }
    // colocar el cuerpo para que los ojos queden en la cámara
    this.camera.updateMatrixWorld(true); root.updateMatrixWorld(true);
    const hp = root.worldToLocal(bones.Head.getWorldPosition(V()));
    root.position.set(hp.x, -hp.y - .1, hp.z + .1);
    root.updateMatrixWorld(true);
    const P = (k) => bones[k].getWorldPosition(V());
    const lenU = P('LeftArm').distanceTo(P('LeftForeArm')), lenF = P('LeftForeArm').distanceTo(P('LeftHand'));
    root.visible = false;
    this.arms = { root, bones, rest, sm, geo: g, mat, palm, lenU, lenF };
  }

  // gira un hueso (en mundo) para que su dirección hacia el hijo sea `dir`
  aimW(name, child, dir) {
    const B = this.arms.bones, b = B[name], c = B[child]; if (!b || !c) return;
    b.getWorldPosition(_a); c.getWorldPosition(_b);
    _c.subVectors(_b, _a).normalize();
    _q.setFromUnitVectors(_c, _d.copy(dir).normalize());
    b.parent.getWorldQuaternion(_pq); b.getWorldQuaternion(_bq);
    b.quaternion.copy(_pq.invert().multiply(_q.multiply(_bq)));
    b.updateMatrixWorld(true);
  }
  // gira un hueso sobre su propio eje para que su eje local `axis` mire lo más posible hacia `want`
  rollW(name, child, axis, want) {
    const B = this.arms.bones, b = B[name], c = B[child]; if (!b || !c) return;
    b.getWorldPosition(_a); c.getWorldPosition(_b);
    const d = _c.subVectors(_b, _a).normalize();
    b.getWorldQuaternion(_bq);
    const cur = _d.copy(axis).applyQuaternion(_bq); cur.addScaledVector(d, -cur.dot(d)).normalize();
    const w = _e.copy(want); w.addScaledVector(d, -w.dot(d)).normalize();
    if (cur.dot(w) < 0) w.negate(); // la mano es simétrica: basta con que quede de canto
    const ang = Math.atan2(d.dot(_a.crossVectors(cur, w)), cur.dot(w));
    _q.setFromAxisAngle(d, ang);
    b.parent.getWorldQuaternion(_pq);
    b.quaternion.copy(_pq.invert().multiply(_q.multiply(_bq)));
    b.updateMatrixWorld(true);
  }

  poseArms(it) {
    const A = this.arms; if (!A) return;
    A.root.visible = !!it;
    if (!it) return;
    for (const k in A.rest) A.bones[k].quaternion.copy(A.rest[k]);
    this.camera.updateMatrixWorld(true);
    const camQ = this.camera.getWorldQuaternion(new THREE.Quaternion());
    const itQ = it.g.getWorldQuaternion(new THREE.Quaternion());
    for (const s of ['Left', 'Right']) {
      const an = it.anchors[s];
      this.solveArm(s, an.getWorldPosition(V()), an.userData.finger.clone().applyQuaternion(itQ), an.userData.palm.clone().applyQuaternion(itQ), an.userData.curl.clone().applyQuaternion(itQ), 1, camQ);
    }
  }
  // un brazo: muñeca en T, dedos hacia fin, palma y cierre de la mano (grip 0 abierta .. 1 puño)
  solveArm(s, T, fin, palm, curl, grip, camQ) {
    const A = this.arms;
    {
      const S = A.bones[s + 'Arm'].getWorldPosition(V());
      // IK de dos huesos: codo hacia abajo y hacia fuera
      const toT = T.clone().sub(S); let d = toT.length(); const dir = toT.divideScalar(d || 1);
      d = Math.max(.05, Math.min(A.lenU + A.lenF - .003, d));
      const pole = V(s === 'Left' ? -.75 : .75, -1, .1).applyQuaternion(camQ);
      const perp = pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const x = (A.lenU * A.lenU - A.lenF * A.lenF + d * d) / (2 * d), h = Math.sqrt(Math.max(0, A.lenU * A.lenU - x * x));
      const E = S.clone().addScaledVector(dir, x).addScaledVector(perp, h);
      this.aimW(s + 'Arm', s + 'ForeArm', E.clone().sub(S));
      const E2 = A.bones[s + 'ForeArm'].getWorldPosition(V());
      this.aimW(s + 'ForeArm', s + 'Hand', T.clone().sub(E2));
      // mano: dedos y palma según el agarre
      this.aimW(s + 'Hand', s + 'HandIndex1', fin);
      this.rollW(s + 'Hand', s + 'HandIndex1', A.palm[s], palm);
      // dedos que se cierran alrededor del borde
      this.aimW(s + 'HandIndex1', s + 'HandIndex2', fin.clone().addScaledVector(curl, .9 * grip));
      this.aimW(s + 'HandIndex2', s + 'HandIndex3', fin.clone().multiplyScalar(1 - .7 * grip).addScaledVector(curl, grip));
      this.aimW(s + 'HandIndex3', s + 'HandIndex4', fin.clone().multiplyScalar(1 - 1.3 * grip).addScaledVector(curl, grip));
    }
  }

  // manos hacia un punto del escenario (en su propia capa: si está lejos se acorta el brazo en la misma dirección)
  poseReach(dt) {
    const A = this.arms; if (!A) return false;
    const cam = this.camera; let any = false;
    for (const [s, k] of [['Left', 'L'], ['Right', 'R']]) {
      const p = this.reach?.[k];
      this.rk[s] += ((p ? this.reach.soft ?? 1 : 0) - this.rk[s]) * Math.min(1, dt * (p ? 11 : 8));
      if (p) { const c = cam.worldToLocal(p.clone()); if (this.rk[s] < .08) this.rp[s].copy(c); else this.rp[s].lerp(c, Math.min(1, dt * 22)); }
      if (this.rk[s] > .02) any = true;
    }
    this.grip += ((this.reach?.grip ?? .3) - this.grip) * Math.min(1, dt * 14);
    A.root.visible = any; if (!any) return false;
    for (const k in A.rest) A.bones[k].quaternion.copy(A.rest[k]);
    cam.updateMatrixWorld(true);
    const camQ = cam.getWorldQuaternion(new THREE.Quaternion());
    for (const s of ['Left', 'Right']) {
      if (this.rk[s] <= .02) continue;
      const sg = s === 'Left' ? -1 : 1, c = this.rp[s].clone(), sh = cam.worldToLocal(A.bones[s + 'Arm'].getWorldPosition(V()));
      let l = c.length(); const max = A.lenU + A.lenF - .01; if (l > .62) c.multiplyScalar(.62 / l), l = .62;
      const fin = c.clone().sub(V(sg * .2, -.24, .05)).normalize(); fin.x -= sg * .15; fin.normalize();
      while (l > .25 && c.clone().addScaledVector(fin, -.12).distanceTo(sh) > max) { c.multiplyScalar((l - .02) / l); l -= .02; } // hasta donde llega el brazo
      const rest = V(sg * .34, -.62, -.12), k = ease(Math.min(1, this.rk[s])), q = (v) => v.normalize().applyQuaternion(camQ);
      const side = this.reach?.pose; // de lado, pulgar arriba: agarrar una taza o el auricular
      if (side && s === 'Right') {
        const f = side === 'ear' ? V(-.35, .3, -.85) : V(-.42, .12, -.9);
        const w = rest.lerp(this.rp[s].clone().add(side === 'ear' ? V(.05, -.05, .09) : V(.09, -.01, .06)), k);
        this.solveArm(s, cam.localToWorld(w), q(f), q(V(-1, 0, .1)), q(V(-1, 0, .25)), this.grip, camQ);
        continue;
      }
      const T = cam.localToWorld(rest.lerp(c.addScaledVector(fin, -.12), k));
      this.solveArm(s, T, q(fin), q(V(-sg * .5, -.85, 0)), q(V(-sg * .35, -.9, -.1)), this.grip * .5, camQ);
    }
    return true;
  }

  toggle(which) { this.target = this.target === which ? null : which; return this.target; }
  hide() { this.target = null; }
  get showing() { return this.target; }
  visibleK(which) { return this.items[which].k; }

  // dt, estado de movimiento y luz
  update(dt, { yaw, pitch, speed = 0, phase = 0, light = 1, alive = true, fear = 0 }) {
    if (!alive) this.target = null;
    // inercia con el ratón
    if (this.lastYaw != null) {
      let dy = yaw - this.lastYaw; dy = ((dy + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const dp = pitch - this.lastPitch;
      this.sway.x += (dy * .5 - this.sway.x) * Math.min(1, dt * 6);
      this.sway.y += (-dp * .5 - this.sway.y) * Math.min(1, dt * 6);
    }
    this.lastYaw = yaw; this.lastPitch = pitch;
    this.sway.x *= Math.max(0, 1 - dt * 5); this.sway.y *= Math.max(0, 1 - dt * 5);
    const walk = Math.min(1, speed / 3);
    const t = performance.now() / 1000;
    let shown = null;
    for (const [name, it] of Object.entries(this.items)) {
      const other = name === 'clip' ? this.items.map : this.items.clip;
      const want = this.target === name && other.k < .12 ? 1 : 0;
      const sp = want ? 2.6 : 4;
      it.k = want ? Math.min(1, it.k + dt * sp) : Math.max(0, it.k - dt * sp);
      it.g.visible = it.k > 0.001;
      if (!it.g.visible) continue;
      if (!shown || it.k > shown.k) shown = it;
      const e = want ? easeBack(it.k) : ease(it.k);
      it.g.position.lerpVectors(it.down, it.up, e);
      it.g.rotation.set(
        it.downRot.x + (it.upRot.x - it.downRot.x) * e,
        it.downRot.y + (it.upRot.y - it.downRot.y) * e,
        it.downRot.z + (it.upRot.z - it.downRot.z) * e);
      // balanceo al andar, respiración, inercia y temblor de miedo
      const bx = Math.sin(phase) * .009 * walk, by = -Math.abs(Math.cos(phase)) * .01 * walk;
      it.g.position.x += bx + this.sway.x * .12 + Math.sin(t * 1.1) * .0015;
      it.g.position.y += by + this.sway.y * .1 + Math.sin(t * 1.7) * .002;
      it.g.rotation.z += -this.sway.x * .5 + Math.sin(phase) * .015 * walk;
      it.g.rotation.x += this.sway.y * .4;
      if (fear > .5) { const f = (fear - .5) * .006; it.g.position.x += (Math.random() - .5) * f; it.g.position.y += (Math.random() - .5) * f; }
    }
    let reaching = false;
    if (shown) { this.rk.Left = this.rk.Right = 0; this.poseArms(shown); }
    else reaching = this.poseReach(dt);
    this.clearer.visible = !!shown || reaching;
    // brillo: lo da la linterna (o lo poco que haya sin ella)
    this.level += (light - this.level) * Math.min(1, dt * 12);
    if (shown || reaching) for (const m of this.mats) m.color.copy(m.userData.base).multiplyScalar(this.level);
    return !!shown;
  }

  // ------------------------------------------------------------ hoja de tareas (se dibuja en unidades de 512×690)
  makeSheetBase() {
    const c = document.createElement('canvas'); c.width = 768; c.height = 1035;
    const x = c.getContext('2d'); x.scale(1.5, 1.5);
    x.fillStyle = '#f1ebdc'; x.fillRect(0, 0, 512, 690);
    for (let i = 0; i < 1500; i++) { x.fillStyle = `rgba(90,70,40,${Math.random() * .03})`; x.fillRect(Math.random() * 512, Math.random() * 690, 2, 2); }
    const g = x.createRadialGradient(256, 345, 260, 256, 345, 470); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(70,50,20,.18)');
    x.fillStyle = g; x.fillRect(0, 0, 512, 690);
    x.fillStyle = '#1b1814'; x.textAlign = 'left';
    x.font = 'bold 34px Arial, "Liberation Sans", sans-serif'; x.fillText('TAREAS DEL TURNO', 24, 70);
    x.fillRect(24, 82, 464, 3);
    x.fillRect(24, 140, 464, 1.5);
    x.save(); x.translate(290, 672); x.rotate(-.05); x.fillStyle = 'rgba(170,20,20,.8)'; x.font = 'bold 18px "Segoe Print", "Comic Sans MS", cursive';
    x.fillText('¡no habléis alto!', 0, 0); x.restore();
    return c;
  }

  // filas: [{ id, label, room, done, strike(0..1) }]; devuelve true si hay animación pendiente
  drawSheet({ time, done, quota, rows }) {
    const x = this.sheetCanvas.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.sheetBase, 0, 0); x.setTransform(1.5, 0, 0, 1.5, 0, 0);
    const hand = '"Segoe Print", "Comic Sans MS", cursive';
    const sans = 'Arial, "Liberation Sans", sans-serif';
    x.fillStyle = '#1b1814'; x.font = `bold 26px ${sans}`;
    x.fillText('Hora', 24, 124); x.fillText('Hechas', 250, 124);
    x.fillStyle = 'rgba(20,32,130,.95)'; x.font = `bold 30px ${hand}`;
    x.fillText(time, 92, 126); x.fillText(`${done} de ${quota}`, 350, 126);
    // primero las pendientes, luego las tachadas más recientes (el número es el del plano)
    const list = rows.map((r, i) => ({ r, n: i + 1 }));
    list.sort((a, b) => (a.r.done - b.r.done) || (a.r.done ? b.n - a.n : a.n - b.n));
    let y = 182, anim = false;
    const maxW = 512 - 80 - 18;
    for (const { r, n } of list) {
      x.font = `bold 25px ${sans}`;
      // partir el texto en dos líneas como mucho
      const words = `${n}. ${r.label}`.split(' '); const lines = [''];
      for (const w of words) {
        const cur = lines[lines.length - 1], t = cur ? cur + ' ' + w : w;
        if (x.measureText(t).width > maxW && cur) { if (lines.length === 2) { lines[1] += '…'; break; } lines.push(w); } else lines[lines.length - 1] = t;
      }
      const hRow = lines.length * 28 + 32;
      if (y + hRow - 20 > 640) break;
      // casilla
      x.strokeStyle = '#1b1814'; x.lineWidth = 2.2; x.strokeRect(24, y - 22, 26, 26);
      x.fillStyle = r.done ? '#6b6458' : (r.urgent ? '#9a0a0a' : '#1b1814');
      lines.forEach((l, i) => x.fillText(l, 64, y + i * 28));
      x.fillStyle = '#5a5246'; x.font = `20px ${sans}`;
      x.fillText(r.room, 64, y + lines.length * 28 - 2);
      if (r.done) {
        const s = Math.min(1, r.strike);
        if (s < 1) anim = true;
        // tachado a boli rojo, línea a línea
        x.strokeStyle = 'rgba(185,15,15,.95)'; x.lineWidth = 3.5; x.lineCap = 'round';
        x.font = `bold 25px ${sans}`;
        lines.forEach((l, i) => {
          const part = Math.max(0, Math.min(1, s * lines.length * 1.2 - i));
          if (part <= 0) return;
          const yy = y + i * 28 - 9 + r.wob, x0 = 60, x1 = 60 + (x.measureText(l).width + 8) * part;
          x.beginPath(); x.moveTo(x0, yy);
          for (let xx = x0; xx <= x1; xx += 10) x.lineTo(xx, yy + Math.sin(xx * .07 + r.wob) * 1.6 + (xx - x0) * r.tilt);
          x.stroke();
        });
        if (s > .8) { x.beginPath(); x.moveTo(27, y - 10); x.lineTo(36, y + 1); x.lineTo(56, y - 30); x.stroke(); }
      }
      y += hRow;
      x.fillStyle = 'rgba(40,60,110,.25)'; x.fillRect(24, y - 30, 464, 1);
    }
    this.sheetTex.needsUpdate = true;
    return anim;
  }

  // plano: draw(ctx, size) pinta el plano y los puntos; aquí se añade el papel doblado encima
  drawMap(draw) {
    const c = this.mapCanvas, x = c.getContext('2d'), N = c.width;
    draw(x, N);
    // amarilleado y pliegues
    x.fillStyle = 'rgba(150,120,60,.10)'; x.fillRect(0, 0, N, N);
    for (const f of [.25, .5, .75]) {
      const g = x.createLinearGradient(f * N - 6, 0, f * N + 6, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.5, 'rgba(60,40,10,.22)'); g.addColorStop(.55, 'rgba(255,255,255,.18)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(f * N - 6, 0, 12, N);
    }
    const g2 = x.createLinearGradient(0, N / 2 - 6, 0, N / 2 + 6);
    g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(.5, 'rgba(60,40,10,.22)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g2; x.fillRect(0, N / 2 - 6, N, 12);
    const v = x.createRadialGradient(N / 2, N / 2, N * .35, N / 2, N / 2, N * .75); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(60,40,10,.3)');
    x.fillStyle = v; x.fillRect(0, 0, N, N);
    this.mapTex.needsUpdate = true;
  }

  // para compilar los materiales antes de empezar (evita tirones la primera vez)
  showAllForCompile(on) {
    for (const it of Object.values(this.items)) it.g.visible = on || it.k > 0.001;
    if (this.arms) this.arms.root.visible = on;
    this.clearer.visible = on;
  }
}
