// Miniaturas de los personajes para la sala de espera (se dibujan una vez con un renderizador aparte)
import * as THREE from 'three';
import { CharacterMesh, characterList } from './player.js';

export function renderCharacterThumbs(w = 96, h = 150) {
  const out = {};
  const list = characterList();
  if (!list.length) return out;
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
  r.setPixelRatio(1); r.setSize(w, h, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.1;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff1d8, 0x2a2418, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(1.5, 2.5, 3); scene.add(key);
  const cam = new THREE.PerspectiveCamera(26, w / h, .1, 20);
  cam.position.set(.45, 1.15, 4.1); cam.lookAt(0, .88, 0);
  const canvas2 = document.createElement('canvas'); canvas2.width = w; canvas2.height = h;
  const ctx = canvas2.getContext('2d');
  for (const id of list) {
    const m = new CharacterMesh(scene, id);
    m.setPose({ feet: new THREE.Vector3(0, 0, 0), yaw: .25, speed: 0, crouch: false, air: false, pitch: 0, hold: false, phase: 0 });
    r.render(scene, cam);
    ctx.clearRect(0, 0, w, h); ctx.drawImage(r.domElement, 0, 0);
    out[id] = canvas2.toDataURL('image/png');
    m.dispose();
  }
  r.dispose(); r.forceContextLoss?.();
  return out;
}
