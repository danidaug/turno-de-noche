// Carga de modelos GLB (monstruo, personaje y atrezo de oficina) y utilidades de huesos/IK
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Q, lowerMat, lowerTree } from './quality.js';

export const ASSETS = { ready: false };
let loading = null;

export function loadAssets(onProgress) {
  if (loading) return loading;
  const loader = new GLTFLoader();
  const files = { monster: '/assets/monster.glb', characters: '/assets/characters.glb', props: '/assets/office_props.glb' };
  const prog = {};
  const report = () => { const v = Object.values(prog); onProgress?.(v.reduce((a, b) => a + b, 0) / 3); };
  loading = Promise.all(Object.entries(files).map(([k, url]) => new Promise((res, rej) => {
    loader.load(url, (g) => { prog[k] = 1; report(); res([k, g]); }, (e) => { if (e.total) { prog[k] = e.loaded / e.total; report(); } }, rej);
  }))).then((list) => {
    for (const [k, g] of list) ASSETS[k] = g;
    // atrezo: un nodo por mueble, con su malla (o mallas, si tiene varios materiales)
    ASSETS.prop = {};
    const lowered = new Map();
    lowerTree(ASSETS.monster.scene); 
    // personajes: un nodo raíz por persona (m01…m20 hombres, f01…f20 mujeres)
    ASSETS.chars = {};
    for (const node of ASSETS.characters.scene.children) ASSETS.chars[node.name] = node;
    ASSETS.charList = Object.keys(ASSETS.chars).sort((a, b) => (a[0] === b[0] ? a.localeCompare(b) : a[0] === 'm' ? -1 : 1));
    ASSETS.props.scene.updateMatrixWorld(true);
    for (const node of ASSETS.props.scene.children) {
      const parts = [];
      node.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.clone();
        // geometría relativa al propio mueble (quita el desplazamiento en fila del exportador)
        const m = new THREE.Matrix4().copy(node.matrixWorld).invert().multiply(o.matrixWorld);
        g.applyMatrix4(m);
        const src = o.material;
        if (src.map) src.map.anisotropy = Q.anisotropy;
        src.metalness = Math.min(src.metalness, .3);
        // varios muebles comparten material: se convierte una sola vez
        const mat = lowered.get(src) || lowered.set(src, lowerMat(src)).get(src);
        parts.push({ geometry: g, material: mat });
      });
      ASSETS.prop[node.name] = parts;
    }
    ASSETS.ready = true;
    return ASSETS;
  });
  return loading;
}

// ------------------------------------------------------------------ huesos
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export function worldPos(o, out = new THREE.Vector3()) { return out.setFromMatrixPosition(o.matrixWorld); }
export function worldQuat(o, out = new THREE.Quaternion()) { o.matrixWorld.decompose(_v, out, _v2); return out; }

// fija la rotación de mundo de un hueso
export function setWorldQuat(bone, q) {
  worldQuat(bone.parent, _q2).invert();
  bone.quaternion.copy(_q2.multiply(q));
  bone.updateMatrixWorld(true);
}

// gira el hueso (rotación mínima) para que "tip" (posición de mundo de un descendiente) apunte hacia "target"
export function aimBone(bone, tip, target, weight = 1) {
  const p = worldPos(bone, _a);
  const from = _b.subVectors(tip, p), to = _c.subVectors(target, p);
  if (from.lengthSq() < 1e-8 || to.lengthSq() < 1e-8) return;
  from.normalize(); to.normalize();
  const rot = new THREE.Quaternion().setFromUnitVectors(from, to);
  if (weight < 1) rot.slerp(_q.identity(), 1 - weight);
  const wq = worldQuat(bone, new THREE.Quaternion());
  setWorldQuat(bone, rot.multiply(wq));
}

// IK de dos huesos: upper -> mid -> end. pole = dirección (mundo) hacia la que se dobla la articulación
export function ik2(upper, mid, end, target, pole) {
  const pA = worldPos(upper, new THREE.Vector3()), pB = worldPos(mid, new THREE.Vector3()), pC = worldPos(end, new THREE.Vector3());
  const la = pA.distanceTo(pB), lb = pB.distanceTo(pC);
  const toT = target.clone().sub(pA);
  let d = toT.length();
  d = Math.min(Math.max(d, Math.abs(la - lb) + 1e-3), la + lb - 1e-3);
  const dir = toT.lengthSq() > 1e-8 ? toT.normalize() : new THREE.Vector3(0, -1, 0);
  const a = (la * la - lb * lb + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, la * la - a * a));
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-6) side.set(0, 0, 1).addScaledVector(dir, -dir.z);
  side.normalize();
  const knee = pA.clone().addScaledVector(dir, a).addScaledVector(side, h);
  aimBone(upper, pB, knee);
  aimBone(mid, worldPos(end, pC), pA.clone().addScaledVector(dir, d));
}
