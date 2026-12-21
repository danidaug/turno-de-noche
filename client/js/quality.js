// Calidad gráfica: niveles (baja = Raspberry Pi / portátiles flojos), detección automática
// y resolución dinámica según los FPS reales.
import * as THREE from 'three';

const DPR = Math.min(devicePixelRatio || 1, 2);
export const PRESETS = {
  baja: {
    label: 'Baja', scale: .75, minScale: .5, maxScale: 1, targetFps: 40,
    post: false, msaa: 0, shadows: 0, softShadows: false, lights: 2, remoteFlash: 1, lambert: true, bump: false,
    far: 34, fog: .052, particles: 700, decals: 420, gibs: 90, chunks: 30, smallProps: false, anisotropy: 1,
    hrtf: false, physIters: 8, maxSub: 2, propShadows: false,
  },
  media: {
    label: 'Media', scale: 1, minScale: .6, maxScale: 1, targetFps: 50,
    post: true, msaa: 0, shadows: 512, softShadows: false, lights: 4, remoteFlash: 2, lambert: false, bump: true,
    far: 42, fog: .042, particles: 1600, decals: 1000, gibs: 180, chunks: 60, smallProps: true, anisotropy: 2,
    hrtf: true, physIters: 10, maxSub: 3, propShadows: true,
  },
  alta: {
    label: 'Alta', scale: Math.min(DPR, 1.5), minScale: .75, maxScale: Math.min(DPR, 1.5), targetFps: 55,
    post: true, msaa: 4, shadows: 1024, softShadows: true, lights: 8, remoteFlash: 3, lambert: false, bump: true,
    far: 50, fog: .04, particles: 2600, decals: 1600, gibs: 260, chunks: 90, smallProps: true, anisotropy: 4,
    hrtf: true, physIters: 12, maxSub: 4, propShadows: true,
  },
};

// ---------------------------------------------------------------- detección
export function detectQuality() {
  let gpu = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { }
  const ua = navigator.userAgent;
  const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8;
  const weakGpu = /V3D|VideoCore|Broadcom|Mali|Adreno|PowerVR|llvmpipe|SwiftShader|softpipe|Software/i.test(gpu);
  const armLinux = /Linux/.test(ua) && /aarch64|armv\d|arm64/i.test(ua + navigator.platform);
  const mobile = /Android|iPhone|iPad/i.test(ua);
  let q = 'alta';
  if (weakGpu || armLinux || mobile || cores <= 4 && mem <= 4) q = 'baja';
  else if (/Intel/i.test(gpu) && !/Arc/i.test(gpu) || cores <= 4 || mem <= 4) q = 'media';
  return { q, gpu };
}

const urlQ = new URLSearchParams(location.search).get('calidad');
const saved = localStorage.getItem('tdn_quality') || 'auto';
const choice = ({ baja: 'baja', low: 'baja', media: 'media', medium: 'media', alta: 'alta', high: 'alta' })[urlQ] || saved;
if (PRESETS[choice] && urlQ) localStorage.setItem('tdn_quality', choice); // ?calidad=baja se recuerda
const det = detectQuality();
export const QUALITY_CHOICE = PRESETS[choice] ? choice : 'auto';
export const QUALITY_NAME = PRESETS[choice] ? choice : det.q;
export const GPU_NAME = det.gpu;
export const Q = { ...PRESETS[QUALITY_NAME], name: QUALITY_NAME };

export function setQualityChoice(v) { localStorage.setItem('tdn_quality', v); }

// ---------------------------------------------------------------- materiales
// En calidad baja se usa Lambert (difuso, sin especular PBR): mucho más barato por píxel.
export function stdMat(o = {}) {
  if (!Q.lambert) return new THREE.MeshStandardMaterial(o);
  const { roughness, metalness, bumpMap, bumpScale, normalMap, normalScale, roughnessMap, metalnessMap, envMapIntensity, ...rest } = o;
  const m = new THREE.MeshLambertMaterial(rest);
  if (metalness) m.color.multiplyScalar(1 - metalness * .5);
  return m;
}
export function lowerMat(m) {
  if (!Q.lambert || !m || m.isMeshLambertMaterial || m.isMeshBasicMaterial || m.isShaderMaterial) return m;
  if (!m.isMeshStandardMaterial) return m;
  const l = new THREE.MeshLambertMaterial({
    name: m.name, color: m.color, map: m.map, emissive: m.emissive, emissiveMap: m.emissiveMap, emissiveIntensity: m.emissiveIntensity,
    alphaMap: m.alphaMap, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side,
    depthWrite: m.depthWrite, vertexColors: m.vertexColors, fog: m.fog,
  });
  if (m.metalness) l.color.multiplyScalar(1 - Math.min(.3, m.metalness) * .5);
  return l;
}
export function lowerTree(root) {
  if (!Q.lambert) return;
  root.traverse((o) => { if (o.material) o.material = Array.isArray(o.material) ? o.material.map(lowerMat) : lowerMat(o.material); });
}

// ---------------------------------------------------------------- resolución dinámica
// Baja/sube la resolución interna para mantener los FPS objetivo.
export class DynamicRes {
  constructor(apply) {
    this.apply = apply; this.scale = Q.scale; this.acc = 0; this.frames = 0; this.calm = 0; this.fps = 60; this.enabled = true;
    apply(this.scale);
  }
  // tras cargar un nivel hay tirones (compilar shaders, subir texturas): no cuentan
  reset(warmup = 2.5) { this.warmup = warmup; this.acc = 0; this.frames = 0; this.calm = 0; if (this.scale !== Q.scale) { this.scale = Q.scale; this.apply(this.scale); } }
  tick(realDt) {
    if (this.warmup > 0) { this.warmup -= Math.min(realDt, .1); return; }
    this.acc += realDt; this.frames++;
    if (this.acc < 1) return;
    this.fps = this.frames / this.acc; this.acc = 0; this.frames = 0;
    if (!this.enabled || document.hidden) return;
    let s = this.scale;
    const now = performance.now();
    // si bajar la resolución no subió los FPS, el límite no es la GPU (pantalla a 30 Hz, CPU...):
    // se deshace y no se vuelve a intentar en un rato
    if (this.lastDrop) {
      const d = this.lastDrop; this.lastDrop = null;
      if (this.fps < d.fps * 1.06) { this.lockUntil = now + 30000; s = d.scale; this.calm = 0; this.scale = s; this.apply(s); return; }
    }
    if (this.fps < Q.targetFps * .9 && s > Q.minScale && !(this.lockUntil > now)) {
      this.lastDrop = { fps: this.fps, scale: s };
      s = Math.max(Q.minScale, s - (this.fps < Q.targetFps * .6 ? .15 : .08)); this.calm = 0;
    }
    else if (this.fps > Math.min(58, Q.targetFps + 8) && s < Q.maxScale) { if (++this.calm >= 3) { s = Math.min(Q.maxScale, s + .05); this.calm = 0; } }
    else this.calm = 0;
    if (Math.abs(s - this.scale) > .001) { this.scale = +s.toFixed(2); this.apply(this.scale); }
  }
}
