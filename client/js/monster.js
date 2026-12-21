// El monstruo (monster.glb): criatura pálida de sonrisa sangrienta que repta a cuatro patas.
// Animación del modelo + pasos procedurales (IK) que plantan manos y pies en el suelo,
// cabeza que sigue a la víctima y modo "despedazar" para la escena de muerte.
import * as THREE from 'three';
import { Q, lowerMat } from './quality.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ASSETS, aimBone, ik2, worldPos, worldQuat, setWorldQuat } from './assets.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const MONSTER_SCALE = 2.0;
// caja del modelo original: centro x -0.75, suelo y -0.19, z de -0.42 a 0.76 (mira a +z)
const OFFSET = V(0.75, 0.19, -0.17);
const LIMBS = [ // [hueso superior, medio, final, lado, par de marcha]
  ['ArmL', 'ForearmL', 'HandL', 1, 0], ['ArmR', 'ForearmR', 'HandR', -1, 1],
  ['legL', 'sheenL', 'footL', 1, 1], ['legR', 'sheenR', 'footR', -1, 0],
];

export class MonsterView {
  constructor(scene, map, opts = {}) {
    this.scene = scene; this.map = map; this.phantom = !!opts.phantom;
    this.pos = V(-100, 0, -100); this.target = this.pos.clone();
    this.yaw = 0; this.targetYaw = 0; this.state = 'dormant'; this.speed = 0;
    this.time = Math.random() * 10;
    this.onStep = null;
    this.feed = null; // {target: Vector3, bite: 0..1, reach: 0..1}

    this.group = new THREE.Group();
    this.model = cloneSkinned(ASSETS.monster.scene);
    this.model.position.copy(OFFSET);
    this.inner = new THREE.Group(); this.inner.scale.setScalar(MONSTER_SCALE); this.inner.add(this.model);
    this.group.add(this.inner);
    this.bones = {};
    this.model.traverse((o) => {
      if (o.isBone) this.bones[o.name] = o;
      if (o.isSkinnedMesh) {
        o.castShadow = Q.shadows > 0; o.receiveShadow = true; o.frustumCulled = false;
        o.material = lowerMat(o.material.clone());
        if (this.phantom) { o.material.color.setRGB(.05, .03, .03); o.material.roughness = 1; o.material.normalScale?.set(2, 2); }
        else { o.material.emissive = new THREE.Color(0x200505); o.material.emissiveIntensity = .25; }
        this.mat = o.material;
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    const clip = ASSETS.monster.animations[0];
    this.action = this.mixer.clipAction(clip); this.action.play();
    this.mixer.update(Math.random() * clip.duration);
    scene.add(this.group);
    this.group.updateMatrixWorld(true);
    // posiciones de reposo de manos/pies (en coordenadas del grupo)
    this.limbs = LIMBS.map(([u, m, e, side, pair]) => {
      const home = this.group.worldToLocal(worldPos(this.bones[e]));
      home.y = 0.05;
      return { u: this.bones[u], m: this.bones[m], e: this.bones[e], side, pair, home, planted: null, step: null };
    });
    this.stepPair = 0; this.stepCd = 0;
    this.jawOpen = 0;
  }

  setTarget(x, y, z, yaw, state, speed) {
    if (!this.feed && (this.pos.x < -50 || Math.hypot(x - this.pos.x, z - this.pos.z) > 6)) { this.pos.set(x, 0, z); this.limbs.forEach(l => { l.planted = null; l.step = null; }); }
    this.target.set(x, 0, z); this.targetYaw = yaw; this.state = state; this.speed = speed;
  }
  placeStatic(x, y, z, yaw) {
    this.pos.set(x, 0, z); this.target.set(x, 0, z); this.yaw = this.targetYaw = yaw; this.speed = 0;
    this.limbs.forEach(l => { l.planted = null; l.step = null; });
  }

  update(dt, camPos) {
    this.time += dt;
    const k = 1 - Math.exp(-dt * 10);
    if (!this.feed) this.pos.lerp(this.target, k);
    let dy = ((this.targetYaw - this.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    this.yaw += dy * Math.min(1, dt * 6);
    const chase = this.state === 'chase';
    // ondulación del cuerpo al reptar
    const moving = Math.min(1, this.speed / 3);
    this.group.position.set(this.pos.x, Math.sin(this.time * 9) * .04 * moving, this.pos.z);
    this.group.rotation.set(0, this.yaw, Math.sin(this.time * 4.5) * .04 * moving);
    this.action.timeScale = this.feed ? 2.2 : chase ? 1.8 : .6 + moving;
    this.mixer.update(dt);
    this.group.updateMatrixWorld(true);

    // ---- pasos procedurales
    const fwd = V(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const right = V(Math.cos(this.yaw), 0, -Math.sin(this.yaw)); // +x local del grupo
    const lead = Math.min(.9, this.speed * .2);
    const stride = .55 + this.speed * .1;
    this.stepCd -= dt;
    const stepping = this.limbs.some(l => l.step);
    for (const L of this.limbs) {
      const desired = this.group.localToWorld(L.home.clone()).addScaledVector(fwd, lead); desired.y = .05;
      if (!L.planted) { L.planted = desired.clone(); continue; }
      if (!L.step && !stepping && this.stepCd <= 0 && L.pair === this.stepPair && L.planted.distanceTo(desired) > stride * .5) {
        L.step = { from: L.planted.clone(), to: desired.clone().addScaledVector(fwd, lead * .5), t: 0, dur: Math.max(.09, .26 - this.speed * .03) };
      }
    }
    if (!stepping && this.limbs.some(l => l.step)) { this.stepPair = 1 - this.stepPair; }
    for (const L of this.limbs) {
      let tip = L.planted;
      if (L.step) {
        const s = L.step; s.t += dt / s.dur;
        const t = Math.min(1, s.t);
        tip = s.from.clone().lerp(s.to, t); tip.y += Math.sin(t * Math.PI) * (.25 + this.speed * .03);
        if (t >= 1) { L.planted = s.to; L.step = null; tip = L.planted; this.stepCd = .02; this.onStep?.(L.planted, this.speed); }
      }
      if (this.feed && L.side && L.u.name.startsWith('Arm')) continue; // los brazos agarran a la víctima
      const pole = right.clone().multiplyScalar(L.side * 1.2).add(V(0, L.u.name.startsWith('leg') ? 1.2 : .6, 0)).addScaledVector(fwd, L.u.name.startsWith('leg') ? .3 : -.6);
      ik2(L.u, L.m, L.e, tip, pole);
    }

    // ---- modo despedazar: manos a la víctima, cabeza a morder
    const B = this.bones;
    if (this.feed) {
      const f = this.feed;
      for (const L of this.limbs) {
        if (!L.u.name.startsWith('Arm')) continue;
        const grip = f.target.clone().addScaledVector(right, L.side * (.28 + (f.pull?.[L.side] || 0) * .6));
        grip.y += (f.pull?.[L.side] || 0) * .3;
        const pole = right.clone().multiplyScalar(L.side * 1.4).add(V(0, .8, 0)).addScaledVector(fwd, -.6);
        ik2(L.u, L.m, L.e, grip, pole);
      }
      const biteAt = f.biteAt || f.target;
      aimBone(B.neck, worldPos(B.head), biteAt, .8);
      aimBone(B.head, worldPos(B.frontface), biteAt, .5 + f.bite * .5);
      this.jawOpen += ((f.bite > .1 ? 1 : .35 + Math.sin(this.time * 20) * .2) - this.jawOpen) * Math.min(1, dt * 12);
    } else if (camPos && !this.phantom) {
      // la cabeza sigue a la cámara (giro antinatural) con espasmos
      const d = camPos.distanceTo(this.group.position);
      if (d < 16) {
        const twitch = Math.sin(this.time * 31) * Math.sin(this.time * 7.3) > .7 ? .5 : 0;
        const look = camPos.clone().add(V(twitch, twitch * .5, 0));
        aimBone(B.neck, worldPos(B.head), look, .45);
        aimBone(B.head, worldPos(B.frontface), look, .7);
      }
      this.jawOpen += ((chase ? .7 + Math.sin(this.time * 14) * .3 : .1) - this.jawOpen) * Math.min(1, dt * 5);
    }
    if (B.jaw && this.jawOpen > .01) {
      B.jaw.rotateX(this.jawOpen * .5);
      B.jaw.updateMatrixWorld(true);
    }
  }

  get facePos() { return worldPos(this.bones.frontface); }
  get headQuat() { return worldQuat(this.bones.head); }
  setVisible(v) { this.group.visible = v; }
  dispose() { this.scene.remove(this.group); this.mixer.stopAllAction(); this.mat?.dispose(); }
}

// Retrato del monstruo (para los sustos de pantalla): se renderiza una vez
export function renderMonsterPortrait(size = 768) {
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setSize(size, size, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const m = new MonsterView(scene, null);
  m.placeStatic(0, 0, 0, 0);
  m.feed = { target: V(0, 1.9, 2), biteAt: V(0, 1.85, 3), bite: 1 };
  m.update(0.016, null); m.update(0.016, null);
  const face = m.facePos;
  const cam = new THREE.PerspectiveCamera(32, 1, .05, 20);
  cam.position.copy(face).add(V(.15, .02, 1.45));
  cam.lookAt(face.clone().add(V(0, -.08, 0)));
  const key = new THREE.PointLight(0xffe0d0, 6, 6, 1.5); key.position.copy(face).add(V(.3, -.5, .8)); scene.add(key);
  const rim = new THREE.PointLight(0xff2000, 8, 6, 1.5); rim.position.copy(face).add(V(-.6, .4, -.3)); scene.add(rim);
  scene.add(new THREE.AmbientLight(0x301010, .5));
  r.render(scene, cam);
  const url = r.domElement.toDataURL('image/jpeg', .9);
  m.dispose(); r.dispose(); r.forceContextLoss?.();
  return url;
}
