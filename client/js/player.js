// Personajes: gente normal de oficina (characters.glb, estilo PSX) con física de cápsula,
// animación procedural (andar, correr, agacharse, cargar cosas) y cámara en primera persona.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { stdMat, lowerMat, Q } from './quality.js';
import { G } from './world.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ASSETS, worldPos } from './assets.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// el modelo mide ~4,6 unidades y mira a +X: se escala a metros y se gira para que mire a +Z
export const CHAR_SCALE = 1.78 / 4.62;
export const BODY_H = 0.9;        // centro del cuerpo físico sobre el suelo
export const EYE_H = 1.6, EYE_CROUCH = 1.08;

// trozos en los que se puede despedazar (hueso de Mixamo -> trozo)
const PIECE = {
  Hips: 'torsoL', Spine: 'torsoL', Spine1: 'torsoU', Spine2: 'torsoU', LeftShoulder: 'torsoU', RightShoulder: 'torsoU',
  Neck: 'head', Head: 'head', HeadTop_End: 'head',
  LeftArm: 'armL', LeftForeArm: 'armL', LeftHand: 'armL', RightArm: 'armR', RightForeArm: 'armR', RightHand: 'armR',
  LeftUpLeg: 'legL', LeftLeg: 'legL', LeftFoot: 'legL', LeftToeBase: 'legL', LeftToe_End: 'legL',
  RightUpLeg: 'legR', RightLeg: 'legR', RightFoot: 'legR', RightToeBase: 'legR', RightToe_End: 'legR',
};
export const boneKey = (name) => name.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');
const pieceOf = (name) => { const k = boneKey(name); return PIECE[k] || (/Left.*Hand/.test(k) ? 'armL' : /Right.*Hand/.test(k) ? 'armR' : 'torsoU'); };

// lista de personajes disponibles (id del nodo en el GLB: m01…m20, f01…f20)
export function characterList() { return (ASSETS.charList || []); }
export function charIndex(id) { const l = characterList(); const i = l.indexOf(id); return i < 0 ? 0 : i; }

const _ax = V(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _bq = new THREE.Quaternion();
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const _p1 = V(), _p2 = V(), _cur = V(), _want = V(), _u = V(), _f = V(), _fa = V(), _hd = V(), _h1 = V(), _h2 = V();

// ------------------------------------------------------------ malla con esqueleto + animación procedural
export class CharacterMesh {
  static _px = new WeakMap();
  constructor(scene, charId) {
    this.scene = scene;
    const src = ASSETS.chars?.[charId] || Object.values(ASSETS.chars || {})[0];
    this.src = src; // modelo original (para los brazos en primera persona)
    this.root = new THREE.Group();              // posición (pies) + rumbo del personaje
    this.inner = new THREE.Group();             // escala y giro del modelo
    this.inner.scale.setScalar(CHAR_SCALE);
    this.inner.rotation.y = -Math.PI / 2;
    const model = cloneSkinned(src);
    this.inner.add(model); this.root.add(this.inner);
    this.bones = {};
    model.traverse((o) => {
      if (o.isBone) this.bones[boneKey(o.name)] = o;
      if (o.isSkinnedMesh) {
        this.skinned = o;
        const m = lowerMat(o.material.clone());
        if (m.isMeshStandardMaterial) { m.roughness = .85; m.metalness = 0; }
        o.material = m; this.mat = m;
        o.castShadow = Q.shadows > 0; o.receiveShadow = true; o.frustumCulled = false;
      }
    });
    this.rest = {};
    for (const [k, b] of Object.entries(this.bones)) this.rest[k] = b.quaternion.clone();
    this.hipsRest = this.bones.Hips.position.clone();
    scene.add(this.root);
    this.visible = true;
    this.anim = { phase: 0 };
    this.seed = Math.random() * 100; // cada personaje respira y se mueve a su ritmo
  }

  // gira un hueso alrededor de un eje expresado en el espacio del personaje (x izquierda, y arriba, z delante)
  rot(name, axis, angle) {
    const b = this.bones[name]; if (!b || !angle) return;
    _ax.copy(axis).applyQuaternion(this.root.quaternion);
    _q.setFromAxisAngle(_ax, angle);
    b.parent.getWorldQuaternion(_pq);
    b.getWorldQuaternion(_bq);
    b.quaternion.copy(_pq.invert().multiply(_q.multiply(_bq)));
    b.updateMatrixWorld(true);
  }

  // orienta un hueso para que apunte (hacia su hijo) en una dirección del espacio del personaje
  aim(name, child, dir) {
    const b = this.bones[name], c = this.bones[child]; if (!b || !c) return;
    b.getWorldPosition(_p1); c.getWorldPosition(_p2);
    _cur.subVectors(_p2, _p1).normalize();
    _want.copy(dir).normalize().applyQuaternion(this.root.quaternion);
    _q.setFromUnitVectors(_cur, _want);
    b.parent.getWorldQuaternion(_pq);
    b.getWorldQuaternion(_bq);
    b.quaternion.copy(_pq.invert().multiply(_q.multiply(_bq)));
    b.updateMatrixWorld(true);
  }

  // s = { feet: Vector3, yaw, speed, crouch, air, pitch, hold, phase, t }
  setPose(s) {
    const B = this.bones, A = this.anim;
    for (const k in this.rest) B[k].quaternion.copy(this.rest[k]);
    B.Hips.position.copy(this.hipsRest);
    // suavizado de velocidad / estados (evita saltos de pose)
    const t = (s.t ?? 0) + this.seed;
    const dt = s.t == null ? 1 : Math.max(0, Math.min(.1, t - (A.lt ?? t)));
    A.lt = t;
    const kk = s.t == null ? 1 : Math.min(1, dt * 8);
    A.spd = (A.spd ?? s.speed) + (s.speed - (A.spd ?? s.speed)) * kk;
    A.cr = (A.cr ?? 0) + ((s.crouch ? 1 : 0) - (A.cr ?? 0)) * Math.min(1, s.t == null ? 1 : dt * 10);
    A.hd = (A.hd ?? 0) + ((s.hold ? 1 : 0) - (A.hd ?? 0)) * Math.min(1, s.t == null ? 1 : dt * 8);
    A.ai = (A.ai ?? 0) + ((s.air ? 1 : 0) - (A.ai ?? 0)) * Math.min(1, s.t == null ? 1 : dt * 10);
    const spd = A.spd, crouch = A.cr, hold = A.hd, air = A.ai;
    const walk = Math.min(1, spd / 2.6), run = Math.max(0, Math.min(1, (spd - 3.4) / 1.8));
    const idle = 1 - walk;
    const ph = s.phase, sn = Math.sin(ph);
    // respiración y balanceo de peso en reposo
    const breathe = Math.sin(t * 1.7);
    const sway = Math.sin(t * .47) * idle;
    // raíz: rebote al andar, bajada al agacharse, pequeño vaivén lateral en reposo
    const bob = Math.abs(Math.cos(ph)) * .04 * walk * (1 + run * .8);
    this.root.position.copy(s.feet);
    this.root.position.y += bob - crouch * .42 - walk * .015;
    this.root.rotation.set(0, s.yaw, 0);
    this.root.updateMatrixWorld(true);
    // cadera: gira con los pasos y se inclina hacia la pierna que carga el peso
    this.rot('Hips', Y, sn * .1 * walk);
    this.rot('Hips', Z, sway * .035 + Math.cos(ph) * .03 * walk);
    // tronco (compensa la cadera para que los hombros queden rectos)
    const lean = .05 * walk + .16 * run + crouch * .35 + hold * .04;
    this.rot('Spine', Z, -sway * .03 - Math.cos(ph) * .025 * walk);
    this.rot('Spine', X, lean * .5);
    this.rot('Spine1', X, lean * .3 - breathe * .012);
    this.rot('Spine1', Y, -sn * .14 * walk);                     // hombros al contrario que la cadera
    this.rot('Spine2', X, -breathe * .01);
    // hombros: suben un poco al respirar
    this.rot('LeftShoulder', Z, breathe * .012);
    this.rot('RightShoulder', Z, -breathe * .012);
    // cabeza: mira donde apunta la cámara y, quieto, echa vistazos alrededor
    const pitch = Math.max(-1, Math.min(1, s.pitch || 0));
    const look = (Math.sin(t * .31) * .22 + Math.sin(t * .83 + 1.3) * .06) * idle * (1 - hold);
    this.rot('Spine2', X, -pitch * .2);
    this.rot('Neck', X, -pitch * .35 - lean * .45);
    this.rot('Neck', Y, look * .5);
    this.rot('Head', X, -pitch * .35 + Math.sin(t * .57) * .03 * idle);
    this.rot('Head', Y, look * .6);
    this.rot('Head', Z, Math.sin(t * .4) * .03 * idle);
    // piernas: ciclo de paso; en reposo, una rodilla algo flexionada (peso sobre una pierna)
    for (const side of ['Left', 'Right']) {
      const sg = side === 'Left' ? 1 : -1;
      const p = side === 'Left' ? ph : ph + Math.PI;
      const swing = Math.sin(p) * (.42 * walk + .25 * run);
      const kneeW = Math.max(0, -Math.cos(p)) * (.75 * walk + .7 * run) + .1 * walk;
      const rest = idle * (.06 + sg * sway * 1.6 * .05);
      this.rot(side + 'UpLeg', X, -swing - crouch * 1.25 - air * .5 * (sg > 0 ? 1 : .4) - rest * .5);
      this.rot(side + 'UpLeg', Z, -sg * .03 * idle);
      this.rot(side + 'Leg', X, kneeW + crouch * 2.1 + air * .9 + rest);
      this.rot(side + 'Foot', X, -crouch * .85 - Math.max(0, Math.sin(p)) * .25 * walk - rest * .5);
    }
    // brazos: cuelgan relajados con el codo algo doblado; balanceo al andar; al correr, codos a 90º
    for (const side of ['Left', 'Right']) {
      const sg = side === 'Left' ? 1 : -1;
      const p = side === 'Left' ? ph + Math.PI : ph;
      const sw = Math.sin(p) * (.5 * walk + .55 * run);
      _u.set(sg * (.14 + .08 * run + breathe * .006), -1, .03 + sw + crouch * .3).normalize();
      // codo: se dobla hacia delante y un poco hacia el cuerpo
      const bend = .28 + .25 * walk + Math.max(0, Math.sin(p)) * .3 * walk + 1.15 * run + crouch * .3;
      _f.set(-sg * .3, 0, 1).addScaledVector(_u, -_u.z).normalize();
      _fa.copy(_u).multiplyScalar(Math.cos(bend)).addScaledVector(_f, Math.sin(bend)).normalize();
      if (hold > 0) {
        _u.lerp(_h1.set(sg * .22, -.55, 1).normalize(), hold).normalize();
        _fa.lerp(_h2.set(-sg * .45, .05, 1).normalize(), hold).normalize();
      }
      this.aim(side + 'Arm', side + 'ForeArm', _u);
      this.aim(side + 'ForeArm', side + 'Hand', _fa);
      // mano y dedos: relajados, curvados hacia la palma
      const curl = .35 + hold * .5 + run * .3;
      _hd.copy(_fa).add(_h1.set(-sg * .15, 0, .12)).normalize();
      this.aim(side + 'Hand', side + 'HandIndex1', _hd);
      _hd.addScaledVector(_h1.set(-sg, 0, .6).normalize(), curl).normalize();
      this.aim(side + 'HandIndex1', side + 'HandIndex2', _hd);
      _hd.addScaledVector(_h1.set(-sg, 0, .6).normalize(), curl).normalize();
      this.aim(side + 'HandIndex2', side + 'HandIndex3', _hd);
    }
  }

  // color medio de la textura en la zona de un hueso (para pintar las manos en primera persona)
  limbColor(boneName) {
    const sm = this.skinned, g = sm?.geometry, img = this.mat?.map?.image;
    if (!img) return null;
    const N = 64;
    let px = CharacterMesh._px.get(img);
    if (!px) {
      const c = document.createElement('canvas'); c.width = c.height = N;
      const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, N, N);
      px = ctx.getImageData(0, 0, N, N).data; CharacterMesh._px.set(img, px);
    }
    const bi = sm.skeleton.bones.findIndex(b => boneKey(b.name) === boneName);
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, uv = g.attributes.uv;
    let r = 0, gg = 0, b = 0, n = 0;
    for (let i = 0; i < si.count; i++) {
      let best = 0, bw = -1;
      for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > bw) { bw = w; best = si.getComponent(i, j); } }
      if (best !== bi) continue;
      const x = Math.min(N - 1, Math.max(0, Math.floor(uv.getX(i) * N))), y = Math.min(N - 1, Math.max(0, Math.floor(uv.getY(i) * N)));
      const o = (y * N + x) * 4; r += px[o]; gg += px[o + 1]; b += px[o + 2]; n++;
    }
    if (!n) return null;
    return new THREE.Color().setRGB(r / n / 255, gg / n / 255, b / n / 255, THREE.SRGBColorSpace);
  }

  setVisible(v) { this.visible = v; this.root.visible = v; }

  // geometría "horneada" en la pose actual y separada por trozos (para despedazar)
  bake() {
    const sm = this.skinned, g = sm.geometry;
    this.root.updateMatrixWorld(true);
    sm.skeleton.update();
    const n = g.attributes.position.count;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, uv = g.attributes.uv;
    const pos = new Float32Array(n * 3), piece = new Array(n);
    const keys = sm.skeleton.bones.map(b => pieceOf(b.name));
    const v = V();
    for (let i = 0; i < n; i++) {
      sm.getVertexPosition(i, v); v.applyMatrix4(sm.matrixWorld);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      let best = 0, bw = -1;
      for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > bw) { bw = w; best = si.getComponent(i, j); } }
      piece[i] = keys[best];
    }
    const idx = g.index ? g.index.array : [...Array(n).keys()];
    const tris = {};
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      const k = piece[a] === piece[b] || piece[a] === piece[c] ? piece[a] : piece[b];
      (tris[k] || (tris[k] = [])).push(a, b, c);
    }
    const J = (k) => worldPos(this.bones[k]);
    const joints = { armL: J('LeftArm'), armR: J('RightArm'), legL: J('LeftUpLeg'), legR: J('RightUpLeg'), head: J('Neck'), torsoU: J('Spine1'), torsoL: J('Spine1') };
    const out = {};
    for (const [k, list] of Object.entries(tris)) {
      const remap = new Map(), P = [], UV = [];
      const I = list.map((vi) => {
        let r = remap.get(vi);
        if (r === undefined) { r = remap.size; remap.set(vi, r); P.push(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]); if (uv) UV.push(uv.getX(vi), uv.getY(vi)); }
        return r;
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
      geo.setIndex(I);
      geo.computeBoundingBox();
      const center = geo.boundingBox.getCenter(V());
      geo.translate(-center.x, -center.y, -center.z);
      geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();
      out[k] = { geometry: geo, center, joint: joints[k] };
    }
    out.joints = { shoulderL: joints.armL, shoulderR: joints.armR, hipL: joints.legL, hipR: joints.legR, neck: joints.head, waist: joints.torsoU };
    return out;
  }
  // material para los trozos del cadáver (con la ropa del personaje)
  get corpseMat() { return this.mat; }
  dispose() { this.scene.remove(this.root); this.mat?.dispose(); }
}

// ------------------------------------------------------------ jugador local (cápsula + primera persona)
export class LocalPlayer {
  constructor(physics, scene, charId, spawn) {
    this.physics = physics;
    this.mesh = new CharacterMesh(scene, charId);
    this.mesh.setVisible(false); // primera persona: no te ves a ti mismo
    const b = this.body = new CANNON.Body({
      mass: 70, material: physics.mats.player, allowSleep: false, fixedRotation: true,
      collisionFilterGroup: G.PLAYER, collisionFilterMask: G.WORLD | G.PROP | G.REMOTE, linearDamping: 0,
    });
    b.addShape(new CANNON.Sphere(0.3), new CANNON.Vec3(0, -0.6, 0));
    b.addShape(new CANNON.Sphere(0.3), new CANNON.Vec3(0, -0.1, 0));
    b.addShape(new CANNON.Sphere(0.28), new CANNON.Vec3(0, 0.42, 0));
    b.updateMassProperties();
    b.position.set(spawn.x, BODY_H + .05, spawn.z);
    physics.addBody(b);
    this.yaw = 0; this.pitch = 0;
    this.grounded = false; this.jumpCd = 0; this.airT = 0;
    this.stamina = 1; this.sprinting = false; this.crouch = false; this.crouchK = 0;
    this.walkPhase = 0; this.stepCb = null;
    this.alive = true;
    this.onGrab = null;
    this.speed = 0;
    this.pose = null;
    this.hold = null;  // { prop, dist }
    this.using = false; // manejando un aparato (los demás te ven con los brazos por delante)
    this.eye = V();
    this._ray = new CANNON.RaycastResult();
  }

  // se llama antes de cada paso de física (60 Hz)
  applyForces(dt, input, cam) {
    if (!this.alive) return;
    const b = this.body;
    // ¿en el suelo?
    const from = b.position, to = new CANNON.Vec3(from.x, from.y - BODY_H - .08, from.z);
    this._ray.reset();
    this.grounded = this.physics.raycastClosest(from, to, { collisionFilterMask: G.WORLD | G.PROP | G.REMOTE, skipBackfaces: true }, this._ray);
    this.jumpCd -= dt;
    this.airT = this.grounded ? 0 : this.airT + dt;
    // dirección de movimiento relativa a la cámara
    const fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw);
    let mx = 0, mz = 0;
    if (input.f) { mx += fx; mz += fz; }
    if (input.b) { mx -= fx; mz -= fz; }
    if (input.l) { mx += fz; mz -= fx; }
    if (input.r) { mx -= fz; mz += fx; }
    const ml = Math.hypot(mx, mz);
    if (ml > 0) { mx /= ml; mz /= ml; }
    this.crouch = !!input.crouch;
    this.sprinting = input.sprint && ml > 0 && input.f && this.stamina > 0.05 && !this.crouch && !this.hold;
    this.stamina = Math.max(0, Math.min(1, this.stamina + (this.sprinting ? -dt / 5.5 : dt / 7)));
    const speed = this.crouch ? 1.5 : this.sprinting ? 5.2 : this.hold ? 2.6 : 3.1;
    const k = Math.min(1, dt * (this.grounded ? 14 : 2.5));
    b.velocity.x += (mx * speed - b.velocity.x) * k;
    b.velocity.z += (mz * speed - b.velocity.z) * k;
    if (this.grounded && b.velocity.y < 0 && !input.jump) b.velocity.y = Math.max(b.velocity.y, -2);
    if (input.jump && this.grounded && this.jumpCd <= 0 && !this.crouch) { b.velocity.y = 6.2; this.jumpCd = 0.4; }
    this.yaw = cam.yaw; this.pitch = cam.pitch;
    this.updateHold(dt, cam);
  }

  // ---------------------------------------------------------- coger objetos (clic izquierdo)
  eyePos(cam, out = V()) {
    const b = this.body;
    return out.set(b.position.x, b.position.y - BODY_H + (EYE_H + (EYE_CROUCH - EYE_H) * this.crouchK), b.position.z);
  }
  aimDir(cam, out = V()) { return out.set(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch)); }
  tryGrab(cam) {
    if (!this.alive || this.hold) return false;
    const r = this._look(cam), prop = r.hasHit && r.body?.prop;
    if (!prop) return false;
    this.onGrab?.(prop);
    const pb = prop.body;
    pb.collisionFilterMask &= ~G.PLAYER; // que no te empuje mientras lo llevas
    pb.wakeUp();
    this.hold = { prop, dist: Math.max(1.05, Math.min(1.7, r.distance)) };
    return true;
  }
  lookAt(cam) { const r = this._look(cam); return (r.hasHit && r.body?.prop) || null; } // objeto suelto al alcance de la mano
  _look(cam) {
    const e = this.eyePos(cam), d = this.aimDir(cam);
    const from = new CANNON.Vec3(e.x, e.y, e.z), to = new CANNON.Vec3(e.x + d.x * 2.6, e.y + d.y * 2.6, e.z + d.z * 2.6);
    const r = new CANNON.RaycastResult();
    this.physics.raycastClosest(from, to, { collisionFilterMask: G.PROP | G.WORLD, skipBackfaces: true }, r);
    return r;
  }
  drop(throwIt, cam) {
    const h = this.hold; if (!h) return;
    const pb = h.prop.body;
    pb.collisionFilterMask |= G.PLAYER;
    if (throwIt && cam) { const d = this.aimDir(cam); pb.velocity.set(pb.velocity.x + d.x * 8, pb.velocity.y + d.y * 8 + 1.5, pb.velocity.z + d.z * 8); }
    this.hold = null;
  }
  updateHold(dt, cam) {
    const h = this.hold; if (!h) return;
    const pb = h.prop.body;
    if (pb.type !== CANNON.Body.DYNAMIC) { this.drop(false); return; } // otro jugador se lo ha llevado
    const e = this.eyePos(cam), d = this.aimDir(cam);
    const tx = e.x + d.x * h.dist, ty = Math.max(.35, e.y - .25 + d.y * h.dist), tz = e.z + d.z * h.dist;
    const ex = tx - pb.position.x, ey = ty - pb.position.y, ez = tz - pb.position.z;
    if (ex * ex + ey * ey + ez * ez > 2.2 * 2.2) { this.drop(false); return; } // se ha quedado enganchado
    const v = 14, max = 9;
    let vx = ex * v, vy = ey * v, vz = ez * v; const l = Math.hypot(vx, vy, vz);
    if (l > max) { vx *= max / l; vy *= max / l; vz *= max / l; }
    pb.velocity.set(vx, vy, vz);
    // se va girando para quedar "de frente"
    _q.setFromAxisAngle(Y, cam.yaw);
    const cq = new THREE.Quaternion(pb.quaternion.x, pb.quaternion.y, pb.quaternion.z, pb.quaternion.w).slerp(_q, Math.min(1, dt * 6));
    pb.quaternion.set(cq.x, cq.y, cq.z, cq.w);
    pb.angularVelocity.set(0, 0, 0);
  }
  releaseAll() { this.drop(false); }
  heldProps() { return this.hold ? [this.hold.prop] : []; }

  // tras la física: animación procedural y pose
  update(dt, cam) {
    const b = this.body;
    const pos = V(b.position.x, b.position.y, b.position.z);
    this.speed = Math.hypot(b.velocity.x, b.velocity.z);
    this.crouchK += ((this.crouch ? 1 : 0) - this.crouchK) * Math.min(1, dt * 10);
    const prevPhase = this.walkPhase;
    if (this.grounded && this.speed > .3) this.walkPhase += dt * (3.2 + this.speed * 1.55);
    if (this.speed > 0.3 && this.grounded && Math.floor(prevPhase / Math.PI) !== Math.floor(this.walkPhase / Math.PI)) this.stepCb?.(pos, this.speed);
    const feet = V(pos.x, pos.y - BODY_H, pos.z);
    const head = V(pos.x, feet.y + (EYE_H + (EYE_CROUCH - EYE_H) * this.crouchK) + .08, pos.z);
    this.pose = { pos, feet, head, yaw: this.yaw, aimYaw: this.yaw, aimPitch: this.pitch, speed: this.speed, crouch: this.crouch,
      air: this.airT > .15, hold: !!this.hold || this.using, phase: this.walkPhase };
    if (this.alive) this.mesh.setPose({ feet, yaw: this.yaw, speed: this.speed, crouch: this.crouch, air: this.airT > .15, pitch: this.pitch, hold: !!this.hold, phase: this.walkPhase, t: performance.now() / 1000 });
  }

  netState(cam, flash) {
    const p = this.pose; if (!p) return null;
    const r = (v) => Math.round(v * 100) / 100;
    const flags = (flash ? 1 : 0) | (this.crouch ? 2 : 0) | (this.speed > 4 ? 4 : 0) | (this.hold || this.using ? 8 : 0) | (p.air ? 16 : 0);
    return [r(p.feet.x), r(p.feet.y), r(p.feet.z), r(this.yaw), r(this.pitch), r(this.speed), flags];
  }

  destroy() {
    this.releaseAll();
    this.physics.removeBody(this.body);
    this.mesh.dispose();
  }
}

// ------------------------------------------------------------ jugadores remotos
export class RemotePlayer {
  constructor(id, name, color, physics, scene, charId) {
    this.id = id; this.name = name; this.color = color;
    this.mesh = new CharacterMesh(scene, charId);
    this.mesh.setVisible(false);
    this.physics = physics;
    this.body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: G.REMOTE, collisionFilterMask: G.PLAYER | G.PROP | G.GORE });
    this.body.addShape(new CANNON.Box(new CANNON.Vec3(0.28, 0.85, 0.28)));
    this.body.position.set(0, -50, 0);
    physics.addBody(this.body);
    this.pose = null; this.target = null; this.alive = true;
    this.speed = 0; this.phase = 0;
  }
  receive(a) {
    const t = { feet: V(a[0], a[1], a[2]), yaw: a[3], pitch: a[4], speed: a[5], flags: a[6] | 0 };
    if (!this.target) {
      this.target = t;
      this.pose = { feet: t.feet.clone(), pos: V(), head: V(), yaw: t.yaw, aimYaw: t.yaw, aimPitch: t.pitch, flags: t.flags, speed: 0 };
      this.mesh.setVisible(this.alive);
    }
    this.target = t;
  }
  update(dt) {
    if (!this.pose || !this.target) return;
    const k = 1 - Math.exp(-dt * 14);
    const P = this.pose, T = this.target;
    P.feet.lerp(T.feet, k);
    let dy = ((T.yaw - P.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    P.yaw += dy * k; P.aimYaw = P.yaw;
    P.aimPitch += (T.pitch - P.aimPitch) * k;
    P.flags = T.flags; P.speed = T.speed;
    const crouch = !!(T.flags & 2), air = !!(T.flags & 16);
    P.pos.set(P.feet.x, P.feet.y + BODY_H, P.feet.z);
    P.head.set(P.feet.x, P.feet.y + (crouch ? EYE_CROUCH : EYE_H) + .08, P.feet.z);
    this.speed = T.speed;
    if (!air && T.speed > .3) this.phase += dt * (3.2 + T.speed * 1.55);
    if (this.alive) this.mesh.setPose({ feet: P.feet, yaw: P.yaw, speed: T.speed, crouch, air, pitch: P.aimPitch, hold: !!(T.flags & 8), phase: this.phase, t: performance.now() / 1000 });
    const b = this.body;
    if (this.alive) {
      b.velocity.set((T.feet.x - P.feet.x) * 10, (T.feet.y - P.feet.y) * 10, (T.feet.z - P.feet.z) * 10);
      b.position.set(P.pos.x, P.pos.y - .05, P.pos.z);
    } else b.position.set(0, -50, 0);
  }
  get flash() { return !!(this.pose && (this.pose.flags & 1)); }
  dispose() { this.mesh.dispose(); this.physics.removeBody(this.body); }
}
