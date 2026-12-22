import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { generateMap, lineOfSight, raycast3, roomNameAt, TILE, WALL_H, ROOM_NAMES } from '/shared/map.js';
import { createPhysics, buildWorld, G } from './world.js';
import { LocalPlayer, RemotePlayer, characterList, BODY_H } from './player.js';
import { renderCharacterThumbs } from './charpreview.js';
import { MonsterView, renderMonsterPortrait } from './monster.js';
import { ASSETS, loadAssets } from './assets.js';
import { DeathScene } from './death.js';
import { ViewModel } from './viewmodel.js';
import { Stations } from './stations.js';
import { Gore, ScreenBlood } from './gore.js';
import { Voice } from './voice.js';
import * as A from './audio.js';
import { Q, QUALITY_CHOICE, QUALITY_NAME, GPU_NAME, PRESETS, setQualityChoice, DynamicRes } from './quality.js';
import { drawMonsterFace, monsterFaceDataURL } from './textures.js';

const $ = (id) => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ------------------------------------------------------------------ render
const canvas = $('view');
// sin antialias en el lienzo: con post-procesado no sirve (en alta se usa MSAA en el render target)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Q.scale);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = Q.shadows > 0;
renderer.shadowMap.type = Q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = Q.shadows > 0;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.info.autoReset = false;
renderer.toneMappingExposure = 1.15;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020202);
scene.fog = new THREE.FogExp2(0x2a271c, Q.fog);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, Q.far);
scene.add(camera);
// tablilla de tareas (Q) y plano de papel (Tab) en primera persona: sustituyen a la interfaz
const vm = new ViewModel(camera);

const composer = new EffectComposer(renderer, Q.msaa ? new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: Q.msaa }) : undefined);
composer.addPass(new RenderPass(scene, camera));
const post = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, fear: { value: 0 }, flash: { value: 0 }, res: { value: new THREE.Vector2(innerWidth, innerHeight) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float time, fear, flash; uniform vec2 res; varying vec2 vUv;
    float rnd(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv; vec2 c = uv - .5;
      uv += vec2(sin(uv.y*40.0+time*30.0), 0.0) * fear * fear * .0025;
      float ab = .0012 + fear * .009;
      vec3 col = vec3(texture2D(tDiffuse, uv + c*ab).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c*ab).b);
      float l = dot(col, vec3(.299,.587,.114));
      col = mix(col, vec3(l), .3 + fear*.35) * vec3(1.0, 1.03, .9);
      col.r += fear * .06 * (l + .02);
      float vig = smoothstep(.85, .18, length(c) * (1.0 + fear * .7));
      col *= mix(.25, 1.0, vig);
      col += (rnd(uv*res + fract(time)*91.0) - .5) * (.045 + fear*.07);
      col = mix(col, vec3(.5,0.,0.), flash);
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
composer.addPass(post); // el propio pase hace el tone mapping y sRGB (ahorra un pase de pantalla completa)
function applyScale(sc) {
  renderer.setPixelRatio(sc); renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(sc); composer.setSize(innerWidth, innerHeight);
  post.uniforms.res.value.set(innerWidth * sc, innerHeight * sc);
}
const dynRes = new DynamicRes(applyScale);
addEventListener('resize', () => {
  applyScale(dynRes.scale);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
});
// calidad baja: sin post-procesado; viñeta y destello rojo con capas CSS (casi gratis)
const fxVig = document.createElement('div'), fxRed = document.createElement('div');
if (!Q.post) {
  fxVig.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 38%,rgba(0,0,0,.92) 100%);opacity:.75';
  fxRed.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;background:#800;opacity:0';
  canvas.after(fxVig, fxRed);
}
function renderFrame() {
  renderer.info.reset();
  if (Q.post) { composer.render(); return; }
  renderer.render(scene, camera);
  const f = post.uniforms.fear.value, fl = Math.min(1, post.uniforms.flash.value);
  const v = (.75 + f * .25).toFixed(2), r = Math.max(fl, f * .12).toFixed(2);
  if (fxVig._v !== v) { fxVig._v = v; fxVig.style.opacity = v; }
  if (fxRed._v !== r) { fxRed._v = r; fxRed.style.opacity = r; }
}

// linterna local (proyecta sombras) + linternas de los demás
const flashlight = new THREE.SpotLight(0xfff0d0, 55, 30, .48, .55, 1.4);
flashlight.castShadow = Q.shadows > 0; flashlight.shadow.mapSize.set(Q.shadows || 1, Q.shadows || 1); flashlight.shadow.camera.near = .3; flashlight.shadow.bias = -0.0006;
scene.add(flashlight, flashlight.target);
const remoteFlash = Array.from({ length: Q.remoteFlash }, (_, i) => i).map(() => { const s = new THREE.SpotLight(0xfff0d0, 0, 24, .45, .6, 1.4); scene.add(s, s.target); return s; });

// ------------------------------------------------------------------ estado
const S = {
  phase: 'menu', myId: null, myName: '', myColor: '#c0392b', host: null, players: new Map(),
  map: null, world: null, physics: null, me: null, remotes: new Map(), monster: null, phantom: null, gore: null, mVoice: null,
  tasks: [], done: 0, quota: 0, shift: 720, time: 0, flashOn: true, power: true,
  fear: 0, flashT: 0, shake: 0, spect: 0, deadAt: null, stations: null, deaths: [],
};
const cam = { yaw: Math.PI, pitch: -0.1, dist: 3, pivot: V() };
const input = { f: 0, b: 0, l: 0, r: 0, sprint: 0, jump: 0, crouch: 0 };
const screenBlood = new ScreenBlood($('bloodScreen'));
let ws = null;
const net = { send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); } };
const voice = new Voice(net);
const faceURL = monsterFaceDataURL();
$('flashFace').style.backgroundImage = `url(${faceURL})`;
// modelos 3D: se cargan en segundo plano desde el menú
loadAssets((p) => { $('loadState').textContent = p < 1 ? `Cargando la oficina… ${Math.round(p * 100)}%` : ''; })
  .then(() => {
    $('loadState').textContent = '';
    try { $('flashFace').style.backgroundImage = `url(${renderMonsterPortrait()})`; } catch (e) { console.warn(e); }
    try { charThumbs = renderCharacterThumbs(); } catch (e) { console.warn(e); }
    buildCharPicker();
    if (S.players.size) onLobby({ host: S.host, players: [...S.players.values()], phase: 'lobby-refresh' });
  })
  .catch((e) => { console.error(e); $('loadState').textContent = 'Error cargando los modelos 3D'; });

A.preloadSamples();

// selector de calidad (se aplica recargando la página)
$('qualitySel').value = QUALITY_CHOICE;
$('qualityInfo').textContent = (QUALITY_CHOICE === 'auto' ? `Detectada: ${PRESETS[QUALITY_NAME].label}` : `Calidad ${Q.label}`) + ' · F3 muestra los FPS';
$('qualityInfo').title = GPU_NAME;
$('qualitySel').addEventListener('change', (e) => { setQualityChoice(e.target.value); location.reload(); });

// ------------------------------------------------------------------ elección de personaje
S.myChar = localStorage.getItem('tdn_char') || ((Math.random() < .5 ? 'm' : 'f') + String(1 + Math.floor(Math.random() * 20)).padStart(2, '0'));
localStorage.setItem('tdn_char', S.myChar);
let charThumbs = {};
function buildCharPicker() {
  const list = characterList();
  if (!list.includes(S.myChar)) S.myChar = list[0];
  $('charPick').innerHTML = list.map(id => `<button class="charOpt${id === S.myChar ? ' sel' : ''}" data-id="${id}" title="${id[0] === 'm' ? 'Empleado' : 'Empleada'} ${id.slice(1)}"><img src="${charThumbs[id] || ''}" alt=""></button>`).join('');
  $('charPick').onclick = (e) => {
    const b = e.target.closest('.charOpt'); if (!b) return;
    S.myChar = b.dataset.id; localStorage.setItem('tdn_char', S.myChar);
    for (const o of $('charPick').children) o.classList.toggle('sel', o.dataset.id === S.myChar);
    net.send({ t: 'char', char: S.myChar });
  };
}

$('nameInput').value = localStorage.getItem('tdn_name') || '';
$('roomInput').value = new URLSearchParams(location.search).get('sala') || localStorage.getItem('tdn_room') || '';

// ------------------------------------------------------------------ conexión
$('joinBtn').onclick = async () => {
  const name = $('nameInput').value.trim() || 'Empleado ' + (1000 + Math.floor(Math.random() * 9000));
  const room = ($('roomInput').value.trim() || 'OFICINA').toUpperCase();
  localStorage.setItem('tdn_name', name); localStorage.setItem('tdn_room', room);
  S.myName = name;
  A.initAudio();
  $('joinBtn').disabled = true; $('joinBtn').textContent = 'CONECTANDO…';
  const mic = await voice.initMic();
  $('micState').textContent = mic ? 'Micrófono: activo' : 'Micrófono: no disponible (solo chat de texto)';
  ws = new WebSocket(serverURL());
  ws.onopen = () => net.send({ t: 'join', name, room, char: S.myChar });
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => { toast('Conexión perdida con la oficina. Recarga la página.', 999); $('joinBtn').disabled = false; $('joinBtn').textContent = 'FICHAR ENTRADA'; };
};
$('startBtn').onclick = () => net.send({ t: 'start' });
// servidor del juego: el mismo host (local / Render) o el que diga config.js (web en Vercel)
function serverURL() {
  const cfg = (window.TDN_SERVER || '').trim();
  if (cfg) return cfg.replace(/^http/, 'ws');
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
}
// el servidor gratuito se duerme: lo despertamos en cuanto se abre la página
if (window.TDN_SERVER) fetch(serverURL().replace(/^ws/, 'http') + '/healthz', { mode: 'no-cors' }).catch(() => {});

function onMessage(m) {
  switch (m.t) {
    case 'error': $('menuError').textContent = m.msg; break;
    case 'welcome':
      S.myId = m.id; S.myColor = m.color; voice.myId = m.id;
      $('menu').classList.add('hidden');
      if (S.phase === 'menu') { S.phase = 'lobby'; $('lobby').classList.remove('hidden'); }
      $('lobbyCode').textContent = m.room;
      history.replaceState(null, '', '?sala=' + m.room);
      break;
    case 'lobby': onLobby(m); break;
    case 'peer': break;
    case 'leave': {
      S.players.delete(m.id); voice.remove(m.id);
      const r = S.remotes.get(m.id); if (r) { r.dispose(); S.remotes.delete(m.id); }
      break;
    }
    case 'start': startGame(m); break;
    case 'tick': onTick(m); break;
    case 'tasks': S.tasks = m.active; S.done = m.done; S.quota = m.quota; S.stations?.sync(S.tasks); syncSheet(); break;
    case 'tstate': S.stations?.remote(m.id, m.s); { const t = S.tasks.find(t => t.id === m.id); if (t) t.s = m.s; } break;
    case 'taskDone':
      { const r = sheet.rows.find(r => r.id === m.id); if (r && !r.done) { r.done = true; r.strike = 0; sheet.dirty = true; } }
      A.ding(); break;
    case 'ring': break;
    case 'power': setPower(m.on); break;
    case 'kill': onKill(m); break;
    case 'spotted': onSpotted(m); break;
    case 'roar': if (S.monster) { A.roar({ x: m.x, y: 2, z: m.z }, .9); } break;
    case 'scare': doScare(m.kind); break;
    case 'owner': onOwner(m); break;
    case 'prop': onPropMsg(m); break;
    case 'respawnProp': respawnProp(m.id); break;
    case 'chat': onChat(m); break;
    case 'rtc': voice.onSignal(m.from, m.data); break;
    case 'end': onEnd(m); break;
  }
}

function onLobby(m) {
  S.host = m.host;
  S.players = new Map(m.players.map(p => [p.id, p]));
  for (const p of m.players) {
    if (p.id !== S.myId) voice.connectTo(p.id);
    const r = S.remotes.get(p.id); if (r && !p.alive && r.alive) { r.alive = false; r.mesh.setVisible(false); }
  }
  $('lobbyList').innerHTML = m.players.map(p =>
    `<li style="border-color:${p.color}">${charThumbs[p.char] ? `<img class="lobbyChar" src="${charThumbs[p.char]}">` : ''}${esc(p.name)}${p.id === S.myId ? ' (tú)' : ''} ${p.id === m.host ? '<span class="host">· anfitrión</span>' : ''}</li>`).join('');
  const isHost = m.host === S.myId;
  $('startBtn').classList.toggle('hidden', !isHost);
  $('lobbyWait').classList.toggle('hidden', isHost);
  if (m.phase === 'lobby' && S.phase === 'ended') backToLobby();
}
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ------------------------------------------------------------------ partida
async function startGame(m) {
  if (!ASSETS.ready) { toast('Cargando modelos…', 3); await loadAssets(); }
  cleanupGame();
  S.phase = 'playing';
  S.map = generateMap(m.seed);
  dynRes.reset();
  S.physics = createPhysics();
  S.world = buildWorld(S.map, scene, S.physics);
  S.gore = new Gore(scene, S.physics, S.map);
  S.tasks = m.active; S.done = m.done; S.quota = m.quota; S.shift = m.shift; S.time = m.time;
  S.power = true; setPower(!m.blackout, true);
  const meInfo = m.players.find(p => p.id === S.myId);
  const spawn = { x: S.map.spawn.x + ((S.myId % 4) - 1.5) * 0.9, z: S.map.spawn.z + (Math.floor(S.myId / 4) % 2) * 0.9 };
  S.me = new LocalPlayer(S.physics, scene, meInfo?.char || S.myChar, spawn);
  S.me.onGrab = (prop) => claimProp(prop);
  S.me.stepCb = (pos, speed) => { A.step({ x: pos.x, y: .1, z: pos.z }, speed > 4 ? .16 : .08, surfaceAt(pos.x, pos.z)); if (speed > 4) sendNoise(pos.x, pos.z, 6); };
  S.me.body.addEventListener('collide', (e) => {
    if (e.body.prop) claimProp(e.body.prop);
    const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (v > 5.5 && performance.now() - (S._lastBodyHit || 0) > 400) { S._lastBodyHit = performance.now(); const p = S.me.body.position; A.impact('body', { x: p.x, y: p.y, z: p.z }, Math.min(.8, v * .09)); }
  });
  if (meInfo && !meInfo.alive) { killLocal(true); }
  for (const p of m.players) {
    if (p.id === S.myId) continue;
    const r = new RemotePlayer(p.id, p.name, p.color, S.physics, scene, p.char);
    r.alive = p.alive; S.remotes.set(p.id, r);
  }
  for (const prop of S.world.props) setupProp(prop);
  S.monster = new MonsterView(scene, S.map);
  S.monster.onStep = (pos, speed) => {
    if (camera.position.distanceTo(pos) < 24 && performance.now() - (S._lastCrack || 0) > 60) { S._lastCrack = performance.now(); A.crack(pos, .25 + Math.min(.4, speed * .08)); }
  };
  S.phantom = new MonsterView(scene, S.map, { phantom: true }); S.phantom.setVisible(false);
  S.mVoice = A.monsterVoice();
  S.stations = new Stations({ map: S.map, scene, camera, send: (m) => net.send(m), noise: sendNoise, powered: () => S.power });
  S.stations.sync(S.tasks);
  sheet.rows = []; syncSheet();
  vm.setCharacter(S.me.mesh);
  vm.showAllForCompile(true);
  try { renderer.compile(scene, camera); } catch (e) { console.warn(e); }
  vm.showAllForCompile(false); // compila los shaders ahora y no a mitad de partida
  cam.yaw = Math.PI; cam.pitch = -.1;
  screenBlood.clear();
  $('lobby').classList.add('hidden'); $('endScreen').classList.add('hidden');
  $('hud').classList.remove('hidden'); $('deadBanner').classList.add('hidden');
  setTimeout(() => { if (S.phase === 'playing' && S.me?.alive && !vm.showing) toggleHeld('clip'); }, 1600); // empiezas mirando la hoja
  drawPlanBase();
  lockPointer();
}

const TILE_FLOOR = new Set(['cafeteria', 'banos', 'almacen', 'servidores']);
function surfaceAt(x, z) {
  const a = S.map?.areaAt(Math.floor(x / TILE), Math.floor(z / TILE));
  return a >= 0 && TILE_FLOOR.has(S.map.rooms[a].type) ? 'tile' : 'carpet';
}

// ------------------------------------------------------------------ hoja de tareas (tablilla)
const sheet = { rows: [], dirty: true, timeStr: '', lastStrike: 0 };
function syncSheet() {
  if (!S.map || !S.tasks) return;
  const active = new Set(S.tasks.map(t => t.id));
  for (const t of S.tasks) {
    if (sheet.rows.some(r => r.id === t.id)) continue;
    sheet.rows.push({ id: t.id, label: t.label, room: roomNameAt(S.map, t.x, t.z).replace('Planta abierta · ', ''), urgent: t.type === 'breaker',
      done: false, strike: 0, wob: (Math.random() - .5) * 4, tilt: (Math.random() - .5) * .012 });
    sheet.dirty = true;
  }
  for (const r of sheet.rows) if (!r.done && !active.has(r.id)) { r.done = true; r.strike = 0; sheet.dirty = true; }
  // caben 12 líneas: se van quitando las tachadas más antiguas
  while (sheet.rows.length > 12) { const i = sheet.rows.findIndex(r => r.done); if (i < 0) break; sheet.rows.splice(i, 1); }
}
function shiftClock() {
  const mins = 9 * 60 + Math.min(1, S.time / S.shift) * 480;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(Math.floor(mins % 60)).padStart(2, '0')}`;
}
let mapDrawT = 0;
function updateHeld(dt) {
  const me = S.me;
  const light = S.flashOn && me?.alive ? .08 + .92 * Math.min(1, flashlight.intensity / 55) : (S.power ? .62 : .2);
  const any = vm.update(dt, { yaw: cam.yaw, pitch: cam.pitch, speed: me?.grounded ? me.speed : 0, phase: me?.walkPhase || 0, light, alive: !!me?.alive, fear: S.fear });
  if (!any) return;
  if (vm.visibleK('clip') > 0) {
    const ts = shiftClock();
    let anim = false;
    for (const r of sheet.rows) if (r.done && r.strike < 1 && vm.visibleK('clip') > .85) {
      if (r.strike === 0 && performance.now() - sheet.lastStrike > 300) { sheet.lastStrike = performance.now(); A.paper(.22, true); }
      r.strike = Math.min(1, r.strike + dt * 1.8); anim = true;
    }
    if (anim || sheet.dirty || ts !== sheet.timeStr) {
      sheet.dirty = false; sheet.timeStr = ts;
      vm.drawSheet({ time: ts, done: S.done, quota: S.quota, rows: sheet.rows, name: S.myName });
    }
  }
  if (vm.visibleK('map') > 0 && S.map) {
    mapDrawT -= dt;
    if (mapDrawT <= 0) { mapDrawT = .2; vm.drawMap(drawPlan); }
  }
}
function toggleHeld(which) {
  if (!S.me?.alive) return;
  if (which === 'map' && !vm.showing) mapDrawT = 0;
  if (which === 'clip') sheet.dirty = true;
  vm.toggle(which);
  A.paper(.3);
}

function cleanupGame() {
  vm.hide(); for (const it of Object.values(vm.items)) { it.k = 0; it.g.visible = false; }
  sheet.rows = []; sheet.dirty = true;
  S.clockSnd?.stop(); S.clockSnd = null; S.chairSnd?.stop(); S.chairSnd = null; A.stopMusic();
  S.remotes.forEach(r => r.dispose()); S.remotes.clear();
  S.me?.destroy(); S.me = null;
  S.stations?.dispose(); S.stations = null; vm.reach = null;
  S.world?.dispose(); S.world = null;
  S.gore?.dispose(); S.gore = null;
  S.monster?.dispose(); S.monster = null;
  S.phantom?.dispose(); S.phantom = null;
  S.mVoice?.stop(); S.mVoice = null;
  S.deadAt = null;
  for (const d of S.deaths) d.dispose(); S.deaths = [];
}

function onTick(m) {
  S.time = m.time;
  for (const [id, arr] of Object.entries(m.s)) {
    const r = S.remotes.get(+id);
    if (r) r.receive(arr);
  }
  if (S.monster) {
    const [x, y, z, yaw, st, sp] = m.m;
    S.monster.setTarget(x, y, z, yaw, st, sp);
  }
}

function setPower(on, silent) {
  if (!S.world) return;
  S.power = on;
  S.world.setPower(on);
  if (!silent) A.powerDown(on);
}

// ------------------------------------------------------------------ muerte y gore
function onKill(m) {
  if (m.id === S.myId) {
    if (!S.me || !S.gore || !S.me.alive) return;
    const me = S.me;
    killLocal(false, false);
    startDeath(me.mesh, true, m, () => { $('deadBanner').classList.remove('hidden'); });
    return;
  }
  const r = S.remotes.get(m.id);
  if (r && r.pose && r.alive) {
    r.alive = false;
    startDeath(r.mesh, false, m);
  } else if (r) { r.alive = false; r.mesh.setVisible(false); }
}

function startDeath(char, local, m, done) {
  try {
    S.deaths.push(new DeathScene({ scene, map: S.map, gore: S.gore, monster: S.monster, character: char, local, audio: A, screenBlood, camera, myaw: m.myaw, onDone: done }));
  } catch (e) { // por si algo falla: despiece instantáneo
    console.error(e);
    try { S.gore.massacre(char, null, S.monster ? S.monster.pos.clone() : null); } catch { }
    char.setVisible(false); done?.();
  }
}

function killLocal(spectatorOnly, banner = true) {
  const me = S.me;
  me.alive = false; me.using = false;
  me.releaseAll(); S.stations?.letGo();
  S.deadAt = me.pose ? me.pose.pos.clone() : V(S.map.spawn.x, 1, S.map.spawn.z);
  me.body.position.set(0, -80, 0); me.body.velocity.set(0, 0, 0); me.body.type = CANNON.Body.STATIC;
  if (spectatorOnly) me.mesh.setVisible(false);
  if (banner) $('deadBanner').classList.remove('hidden');
  if (spectatorOnly) $('deadBanner').firstChild.textContent = 'ESPECTADOR';
}

// ------------------------------------------------------------------ objetos físicos sincronizados
function setupProp(prop) {
  prop.body.addEventListener('collide', (e) => {
    const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (v > 3.2 && performance.now() - (prop.lastHit || 0) > 150) {
      prop.lastHit = performance.now();
      const p = prop.body.position;
      A.impact(prop.k === 'box' ? ['box', 'crateB', 'crateR'][prop.id % 3] : prop.k, { x: p.x, y: p.y, z: p.z }, Math.min(.6, v * .08));
      if (prop.owner === S.myId) sendNoise(p.x, p.z, Math.min(16, v * 2.2));
    }
  });
}
function claimProp(prop) {
  if (!S.me?.alive || prop.owner === S.myId) return;
  prop.owner = S.myId; prop.target = null;
  prop.body.type = CANNON.Body.DYNAMIC; prop.body.wakeUp();
  net.send({ t: 'claim', id: prop.id });
}
function onOwner(m) {
  const prop = S.world?.props[m.id]; if (!prop) return;
  prop.owner = m.owner;
  // si lo tenía agarrado, lo suelto
  if (S.me?.hold?.prop === prop) S.me.drop(false);
  prop.body.type = CANNON.Body.KINEMATIC; prop.body.velocity.set(0, 0, 0); prop.body.angularVelocity.set(0, 0, 0);
}
function onPropMsg(m) {
  const prop = S.world?.props[m.id]; if (!prop) return;
  if (m.rest) {
    const [x, y, z, qx, qy, qz, qw] = m.d;
    prop.body.position.set(x, y, z); prop.body.quaternion.set(qx, qy, qz, qw);
    prop.body.type = CANNON.Body.DYNAMIC; prop.body.velocity.set(0, 0, 0); prop.body.angularVelocity.set(0, 0, 0);
    prop.owner = null; prop.target = null; prop.body.sleep();
    return;
  }
  if (prop.owner === S.myId) return;
  prop.body.type = CANNON.Body.KINEMATIC;
  prop.target = m.d;
}
function respawnProp(id) {
  const prop = S.world?.props[id]; if (!prop) return;
  if (S.me?.hold?.prop === prop) S.me.drop(false);
  const h = prop.home;
  prop.body.type = CANNON.Body.DYNAMIC;
  prop.body.position.set(h.x, h.y, h.z); prop.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), h.r);
  prop.body.velocity.set(0, 0, 0); prop.body.angularVelocity.set(0, 0, 0);
  prop.owner = null; prop.target = null;
}
let propSendT = 0;
function updateProps(dt) {
  const props = S.world.props;
  propSendT -= dt;
  const send = propSendT <= 0; if (send) propSendT = 1 / 15;
  const held = new Set(S.me?.heldProps() || []);
  for (const prop of props) {
    const b = prop.body;
    if (prop.target && prop.owner !== S.myId) {
      const [x, y, z, qx, qy, qz, qw] = prop.target;
      const k = 1 - Math.exp(-dt * 12);
      b.velocity.set((x - b.position.x) * 12, (y - b.position.y) * 12, (z - b.position.z) * 12);
      b.position.set(b.position.x + (x - b.position.x) * k, b.position.y + (y - b.position.y) * k, b.position.z + (z - b.position.z) * k);
      const q = new CANNON.Quaternion(qx, qy, qz, qw); b.quaternion.slerp(q, k, b.quaternion);
    }
    if (prop.owner === S.myId && send) {
      const r = (v) => Math.round(v * 1000) / 1000;
      const d = [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w].map(r);
      const resting = b.sleepState === CANNON.Body.SLEEPING || (b.velocity.lengthSquared() < .01 && b.angularVelocity.lengthSquared() < .01);
      if (resting && !held.has(prop)) { prop.restT = (prop.restT || 0) + 1 / 15; } else prop.restT = 0;
      if (prop.restT > .8) { net.send({ t: 'prop', id: prop.id, d, rest: true }); prop.owner = null; prop.restT = 0; }
      else net.send({ t: 'prop', id: prop.id, d });
    }
    // entrega de expedientes (el dueño, o cualquiera cercano si nadie la controla)
    if (prop.k === 'files' && S.me?.alive && S.me.pose && (prop.owner === S.myId || (prop.owner == null && S.me.pose.pos.distanceTo(prop.mesh.position) < 5))) {
      const ar = S.map.archive;
      if (Math.hypot(b.position.x - ar.x, b.position.z - ar.z) < ar.radius && b.position.y < 1.6 && !held.has(prop) && b.velocity.lengthSquared() < .3) { // hay que dejarla dentro, no basta con pasar
        const task = S.tasks.find(t => t.type === 'files' && t.prop === prop.id);
        if (task && !prop.delivering) { prop.delivering = true; net.send({ t: 'task', id: task.id }); setTimeout(() => prop.delivering = false, 2000); }
      }
    }
    prop.mesh.position.set(b.position.x, b.position.y, b.position.z);
    prop.mesh.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
  }
}

// ------------------------------------------------------------------ sustos
function doScare(kind) {
  if (!S.me?.alive) return;
  const p = S.me.pose.pos;
  const back = V(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  switch (kind) {
    case 'flash': {
      const el = $('flashFace'); el.classList.remove('hidden'); A.sting(.25);
      setTimeout(() => el.classList.add('hidden'), 90);
      break;
    }
    case 'whisper': A.whisper({ x: p.x + back.x * 1.2, y: 1.6, z: p.z + back.z * 1.2 }, 2.5, .5); break;
    case 'mirror': A.speakCreepy(`${S.myName}… vuelve… al trabajo`); break;
    case 'bang': {
      const a = Math.random() * Math.PI * 2;
      A.bang({ x: p.x + Math.cos(a) * 4, y: 1.5, z: p.z + Math.sin(a) * 4 }, 1); S.shake = .25;
      sendNoise(p.x, p.z, 4);
      break;
    }
    case 'lights':
      S.world.lightsOff(p.x, p.z, 16, S.world.timeNow() + 4.5);
      A.thud(null, .4, 40); A.flicker({ x: p.x, y: 2.9, z: p.z }, .6);
      setTimeout(() => showPhantom(true), 4400);
      break;
    case 'phantom': showPhantom(false); break;
    case 'elevator': { const a = Math.random() * Math.PI * 2; A.elevator({ x: p.x + Math.cos(a) * 12, y: 1.5, z: p.z + Math.sin(a) * 12 }); break; }
    case 'monitors':
      S.world.screensFace(true); A.crtStatic({ x: p.x - back.x * 2, y: 1, z: p.z - back.z * 2 }); A.whisper(null, 1.5, .2);
      setTimeout(() => S.world?.screensFace(false), 2600);
      break;
    case 'steps': {
      for (let i = 0; i < 7; i++) setTimeout(() => {
        if (!S.me?.alive) return;
        const pp = S.me.pose.pos, d = 6 - i * .7;
        A.step({ x: pp.x + back.x * d, y: .1, z: pp.z + back.z * d }, .35, surfaceAt(pp.x, pp.z));
      }, i * 380);
      break;
    }
  }
}

function showPhantom(close) {
  if (!S.me?.alive || !S.phantom) return;
  const p = S.me.pose.pos;
  const fwd = V(Math.sin(cam.yaw), 0, Math.cos(cam.yaw));
  const hit = raycast3(S.map, p.x, 1.6, p.z, fwd.x, 0, fwd.z, close ? 7 : 15);
  const d = hit ? Math.max(2.5, hit.d - 1) : (close ? 6 : 13);
  if (d < 3 && !close) return;
  const x = p.x + fwd.x * d, z = p.z + fwd.z * d;
  S.phantom.placeStatic(x, 1.8, z, cam.yaw + Math.PI);
  S.phantom.state = 'chase';
  S.phantom.setVisible(true);
  S.phantomT = close ? .7 : 4.5;
  if (close) { A.sting(.6); S.shake = .4; }
}

function onSpotted(m) {
  if (m.id === S.myId) {
    A.sting(.55); S.shake = .5; S.flashT = .25;
    if (S.monster) A.screech({ x: S.monster.pos.x, y: 1.8, z: S.monster.pos.z }, .7, 1.4);
  } else if (S.monster && camera.position.distanceTo(S.monster.pos) < 25) {
    A.screech({ x: S.monster.pos.x, y: 1.8, z: S.monster.pos.z }, .5, 1.2);
  }
}

// ------------------------------------------------------------------ chat
function onChat(m) {
  const div = document.createElement('div');
  if (m.dead) div.className = 'dead';
  div.innerHTML = `<b style="color:${S.players.get(m.id)?.color || '#ccc'}">${esc(m.name)}${m.dead ? ' (muerto)' : ''}:</b> ${esc(m.text)}`;
  $('chatLog').appendChild(div);
  while ($('chatLog').children.length > 7) $('chatLog').firstChild.remove();
  setTimeout(() => { div.style.opacity = 0; setTimeout(() => div.remove(), 1000); }, 9000);
  const r = S.remotes.get(m.id);
  if (r) { r.bubble = m.text; r.bubbleT = 5; }
}
$('chatInput').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') { const t = e.target.value.trim(); if (t) net.send({ t: 'chat', text: t }); e.target.value = ''; e.target.blur(); e.target.classList.add('hidden'); lockPointer(); }
  if (e.key === 'Escape') { e.target.blur(); e.target.classList.add('hidden'); }
});

function onEnd(m) {
  S.phase = 'ended';
  document.exitPointerLock?.();
  $('endTitle').textContent = m.win ? 'JORNADA COMPLETADA' : 'DESPEDIDOS';
  $('endTitle').style.color = m.win ? '#7fc28a' : '#c0392b';
  $('endReason').textContent = `${m.reason}  (Tareas: ${m.done}/${m.quota} · Bajas: ${m.kills})`;
  $('endScreen').classList.remove('hidden');
  A.music(m.win);
}
function backToLobby() {
  S.phase = 'lobby';
  cleanupGame();
  $('hud').classList.add('hidden'); $('endScreen').classList.add('hidden'); $('lobby').classList.remove('hidden');
  $('labels').innerHTML = ''; screenBlood.clear();
}

// ------------------------------------------------------------------ entrada
const keymap = { KeyW: 'f', KeyS: 'b', KeyA: 'l', KeyD: 'r', ShiftLeft: 'sprint', ShiftRight: 'sprint', Space: 'jump', KeyC: 'crouch', ControlLeft: 'crouch' };
addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if (S.phase !== 'playing') return;
  if (S.stations?.focused) { // escribiendo en el ordenador: el teclado es el del juego
    if (e.key !== 'Escape' && !/^F\d/.test(e.key)) { e.preventDefault(); S.stations.key(e); }
    return;
  }
  if (keymap[e.code]) { input[keymap[e.code]] = 1; e.preventDefault(); }
  if (e.code === 'KeyF' && !e.repeat) { S.flashOn = !S.flashOn; A.thud(null, .08, 400); }
  if (e.code === 'KeyM' && !e.repeat) { voice.setMuted(!voice.muted); $('voice').classList.toggle('muted', voice.muted); toast(voice.muted ? 'Micrófono silenciado' : 'Micrófono activo', 1.5); }
  if (e.code === 'Tab') { e.preventDefault(); if (!e.repeat) toggleHeld('map'); }
  if (e.code === 'KeyQ' && !e.repeat) toggleHeld('clip');
  if (e.code === 'KeyT' && !e.repeat) { e.preventDefault(); const ci = $('chatInput'); ci.classList.remove('hidden'); ci.focus(); clearInput(); }
});
addEventListener('keyup', (e) => {
  if (keymap[e.code]) input[keymap[e.code]] = 0;
});
addEventListener('blur', clearInput);
function clearInput() { for (const k in input) input[k] = 0; }
canvas.addEventListener('mousedown', (e) => {
  if (S.phase !== 'playing') return;
  if (document.pointerLockElement !== canvas) { lockPointer(); return; }
  if (!S.me?.alive) { if (e.button === 0) S.spect++; return; }
  if (vm.showing) { vm.hide(); A.paper(.25); return; } // con la tablilla o el plano en la mano, el clic los guarda
  if (S.stations?.focused) { S.stations.letGo(); return; } // te levantas del teclado
  if (e.button === 0) {
    if (S.me.hold) S.me.drop(false);
    else if (S.stations?.press()) { if (S.stations.focused) clearInput(); }
    else if (!S.stations?.carrying) S.me.tryGrab(cam);
  }
  if (e.button === 2 && S.me.hold) { S.me.drop(true, cam); sendNoise(S.me.pose.pos.x, S.me.pose.pos.z, 5); }
});
addEventListener('mouseup', (e) => { if (e.button === 0) S.stations?.endDrag(); });
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement !== canvas) { S.stations?.endDrag(); if (S.stations?.focused) S.stations.letGo(); } });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  let k = 0.0024;
  if (S.stations?.dragging) { S.stations.move(e.movementX, e.movementY); k *= .12; } // el ratón mueve lo que tienes agarrado
  else if (S.stations?.focused) k *= .1;
  cam.yaw -= e.movementX * k;
  cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch - e.movementY * k));
});
addEventListener('wheel', (e) => { cam.dist = Math.max(1.6, Math.min(5, cam.dist + Math.sign(e.deltaY) * .3)); });

// ------------------------------------------------------------------ utilidades
function lockPointer() { try { const r = canvas.requestPointerLock?.(); r?.catch?.(() => { }); } catch { } }
function sendNoise(x, z, r) { net.send({ t: 'noise', x: +x.toFixed(2), z: +z.toFixed(2), r }); }
let toastT = 0;
function toast(text, secs = 3) { $('toast').textContent = text; toastT = secs; }

// plano de la oficina
const planBase = document.createElement('canvas'); planBase.width = planBase.height = 600;
function drawPlanBase() {
  const ctx = planBase.getContext('2d'), map = S.map, s = 600 / (map.W * TILE);
  ctx.fillStyle = '#e9e2cf'; ctx.fillRect(0, 0, 600, 600);
  for (const [x, y] of map.floorTiles) { ctx.fillStyle = map.areaAt(x, y) === -1 ? '#d6cfbb' : '#f6f1e4'; ctx.fillRect(x * TILE * s, y * TILE * s, TILE * s + 1, TILE * s + 1); }
  ctx.strokeStyle = '#2a2622'; ctx.lineWidth = 2.5;
  for (const w of map.walls) { ctx.beginPath(); ctx.moveTo(w.x1 * s, w.z1 * s); ctx.lineTo(w.x2 * s, w.z2 * s); ctx.stroke(); }
  ctx.fillStyle = '#3a3530'; ctx.font = 'bold 11px Courier New'; ctx.textAlign = 'center';
  for (const r of map.rooms) ctx.fillText(ROOM_NAMES[r.type].toUpperCase(), (r.x + r.w / 2) * TILE * s, (r.y + r.h / 2) * TILE * s);
  ctx.fillStyle = '#1a1a1a'; ctx.font = 'bold 16px Courier New'; ctx.fillText('PLANTA 13 — EVACUACIÓN', 300, 20);
}
function drawPlan(ctx, N = 600) {
  const s = N / (S.map.W * TILE), k = N / 600;
  const hand = '"Segoe Print", "Comic Sans MS", cursive';
  ctx.drawImage(planBase, 0, 0, N, N);
  // archivo (destino de las cajas), marcado a boli
  const ar = S.map.archive;
  ctx.strokeStyle = 'rgba(25,40,120,.85)'; ctx.lineWidth = 2 * k; ctx.setLineDash([5 * k, 4 * k]);
  ctx.beginPath(); ctx.arc(ar.x * s, ar.z * s, ar.radius * s, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  // tareas pendientes: círculo rojo a mano con el número de la hoja
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const t of S.tasks) {
    const n = sheet.rows.findIndex(r => r.id === t.id) + 1;
    const x = t.x * s, y = t.z * s, w = (t.id * 37 % 10) / 10;
    ctx.strokeStyle = t.type === 'breaker' ? 'rgba(200,10,10,.95)' : 'rgba(175,18,18,.9)'; ctx.lineWidth = 2.4 * k;
    ctx.beginPath(); ctx.ellipse(x, y, 11 * k, 9 * k, w, .2, Math.PI * 2.15); ctx.stroke();
    ctx.fillStyle = 'rgba(175,18,18,.95)'; ctx.font = `bold ${Math.round(13 * k)}px ${hand}`;
    ctx.fillText(t.type === 'breaker' ? '!' : String(n || '?'), x, y + 1);
  }
  // compañeros
  for (const r of S.remotes.values()) if (r.alive && r.pose) { ctx.fillStyle = r.color; ctx.beginPath(); ctx.arc(r.pose.pos.x * s, r.pose.pos.z * s, 4.5 * k, 0, Math.PI * 2); ctx.fill(); }
  // tú: flecha y "usted está aquí"
  const p = S.me?.alive ? S.me.pose?.pos : null;
  if (p) {
    ctx.save(); ctx.translate(p.x * s, p.z * s);
    ctx.fillStyle = 'rgba(25,40,120,.9)'; ctx.font = `bold ${Math.round(11 * k)}px ${hand}`; ctx.fillText('usted', 0, -17 * k);
    ctx.rotate(-cam.yaw + Math.PI);
    ctx.beginPath(); ctx.moveTo(0, -9 * k); ctx.lineTo(6 * k, 7 * k); ctx.lineTo(0, 3 * k); ctx.lineTo(-6 * k, 7 * k); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

// ------------------------------------------------------------------ medidor de rendimiento (F3)
const fpsEl = document.createElement('div');
fpsEl.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:50;font:12px/1.35 monospace;color:#9f9;background:rgba(0,0,0,.6);padding:4px 7px;pointer-events:none;white-space:pre;display:none';
document.body.appendChild(fpsEl);
let fpsShow = localStorage.getItem('tdn_fps') === '1', fpsT = 0;
addEventListener('keydown', (e) => { if (e.code === 'F3') { e.preventDefault(); fpsShow = !fpsShow; localStorage.setItem('tdn_fps', fpsShow ? '1' : '0'); } });
function updateFpsMeter() {
  fpsEl.style.display = fpsShow ? '' : 'none';
  if (!fpsShow || (fpsT += 1) % 20) return;
  const i = renderer.info.render;
  fpsEl.textContent = `${dynRes.fps.toFixed(0)} FPS · calidad ${Q.label} · resolución ${Math.round(dynRes.scale * 100)}%\n${i.calls} dibujos · ${(i.triangles / 1000).toFixed(0)}k triángulos`;
}

// ------------------------------------------------------------------ bucle principal
const STEP = 1 / 60;
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();
let acc = 0, last = performance.now(), sendT = 0, flickT = 2, clockT = 0, hbT = 0, ringT = 0, micT = 0, workT = 0, noiseWorkT = 0;
const clock = { t: 0 };

function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const realDt = (now - last) / 1000;
  const dt = Math.min(0.05, realDt) * (window.__tdnScale || 1); last = now;
  dynRes.tick(realDt); updateFpsMeter();
  clock.t += dt;
  post.uniforms.time.value = clock.t;
  screenBlood.update(dt);
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').textContent = ''; }

  // nivel de micro (también en sala de espera)
  const lvl = voice.micLevel();
  const lv = (lvl * 100).toFixed(0);
  if (hudCache._mic !== lv) { hudCache._mic = lv; $('lobbyMeter').style.width = lv + '%'; }

  if (S.phase !== 'playing' && S.phase !== 'ended' || !S.world) {
    for (const id of voice.peers.keys()) voice.setPeer(id, 'flat');
    renderer.setClearColor(0x000000); renderer.clear();
    return;
  }
  const me = S.me;
  // física
  const blocked = document.activeElement?.tagName === 'INPUT' || S.phase !== 'playing';
  const inp = blocked ? {} : input;
  acc += dt; let n = 0;
  while (acc >= STEP && n < Q.maxSub) { me.applyForces(STEP, inp, cam); S.physics.step(STEP); acc -= STEP; n++; }
  if (n === Q.maxSub) acc = 0;
  me.update(dt, cam);
  updateProps(dt);
  // ruedas de la silla que más rueda cerca de ti
  if (A.hasSample('chair_roll')) {
    S.chairSnd ??= A.loopAt('chair_roll');
    let best = null, bv = .7;
    for (const pr of S.world.props) {
      if (pr.k !== 'chair') continue;
      const b = pr.body;
      if (b.position.y > .9 || Math.abs(b.position.x - camera.position.x) > 14 || Math.abs(b.position.z - camera.position.z) > 14) continue;
      const v = Math.hypot(b.velocity.x, b.velocity.z); if (v > bv) { bv = v; best = b; }
    }
    if (best) { S.chairSnd.setPos(best.position.x, .3, best.position.z); S.chairSnd.setVol(Math.min(.7, (bv - .5) * .35), .08); } else S.chairSnd.setVol(0, .15);
  }
  for (const r of S.remotes.values()) {
    r.update(dt);
    if (r.alive && r.pose && r.speed > .5) { // pasos de los demás
      r.stepT = (r.stepT || 0) - dt * Math.min(3, r.speed / 1.8);
      if (r.stepT <= 0) { r.stepT = .45; A.step({ x: r.pose.pos.x, y: .1, z: r.pose.pos.z }, r.speed > 4 ? .18 : .1, surfaceAt(r.pose.pos.x, r.pose.pos.z)); }
    }
  }
  S.gore.update(dt);

  // escenas de muerte
  for (const d of S.deaths) d.update(dt);
  S.deaths = S.deaths.filter(d => !d.done);
  // monstruo
  const mon = S.monster;
  mon.update(dt, camera.position);
  S.mVoice?.set(mon.pos.x, mon.pos.y, mon.pos.z, mon.state);
  // el monstruo (malla con miles de triángulos) solo se dibuja si está en el campo de visión y cerca
  camera.updateMatrixWorld();
  _frustum.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  _sph.center.set(mon.pos.x, mon.pos.y + 1.5, mon.pos.z); _sph.radius = 3.2;
  mon.inner.visible = camera.position.distanceTo(_sph.center) < Q.far + 3 && _frustum.intersectsSphere(_sph);
  if (S.phantom.group.visible) {
    S.phantom.update(dt, camera.position);
    S.phantomT -= dt;
    const pd = me.pose ? me.pose.pos.distanceTo(S.phantom.pos) : 99;
    if (S.phantomT <= 0 || pd < 4.5) { S.phantom.setVisible(false); if (pd < 4.5) A.whisper(null, .8, .5); }
  }
  S.world.update(dt, camera.position, mon.pos, _frustum);

  // cámara
  updateCamera(dt);
  camera.updateMatrixWorld();
  updateHands(dt);
  A.setListener(camera);
  updateHeld(dt);

  // linternas
  if (me.alive && me.pose) {
    const aim = S.stations?.focused ? camera.getWorldDirection(V()) : V(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
    const hp = camera.position;
    // al trabajar en un aparato la linterna se acerca a la vista y abre el haz: de cerca alumbra justo lo que manejas
    nearK += ((S.stations?.near ? 1 : 0) - nearK) * Math.min(1, dt * 5);
    const right = V(-Math.cos(cam.yaw), 0, Math.sin(cam.yaw));
    flashlight.position.copy(hp).addScaledVector(right, .25 - nearK * .19).add(V(0, -.1 + nearK * .16, 0)).addScaledVector(aim, .25 - nearK * .4);
    flashlight.target.position.copy(hp).addScaledVector(aim, 10 - nearK * 9);
    flashlight.angle = .48 + nearK * .22;
    const flick = S.power ? 1 : (Math.random() < .02 ? .2 : 1);
    flashlight.intensity = S.flashOn ? (55 - nearK * (S.stations?.focused ? 51 : 40)) * flick : 0;
  } else flashlight.intensity = 0;
  const rlist = [...S.remotes.values()].filter(r => r.alive && r.flash && r.pose)
    .sort((a, b) => a.pose.pos.distanceToSquared(camera.position) - b.pose.pos.distanceToSquared(camera.position));
  remoteFlash.forEach((L, i) => {
    const r = rlist[i];
    if (!r) { L.intensity = 0; return; }
    const P = r.pose, aim = V(Math.sin(P.aimYaw) * Math.cos(P.aimPitch), Math.sin(P.aimPitch), Math.cos(P.aimYaw) * Math.cos(P.aimPitch));
    L.position.copy(P.head).addScaledVector(aim, .3);
    L.target.position.copy(P.head).addScaledVector(aim, 10);
    L.intensity = 40;
  });

  // miedo
  const mdist = camera.position.distanceTo(mon.pos);
  const targetFear = mon.state === 'dormant' ? 0 : Math.max(0, Math.min(1, (16 - mdist) / 14)) * (mon.state === 'chase' ? 1 : .75);
  S.fear += (targetFear - S.fear) * Math.min(1, dt * 2);
  post.uniforms.fear.value = me.alive ? S.fear : .15;
  S.flashT = Math.max(0, S.flashT - dt);
  post.uniforms.flash.value = S.flashT * 2;
  hbT -= dt;
  if (S.fear > .25 && hbT <= 0 && me.alive) { A.heartbeat(S.fear); hbT = 1.1 - S.fear * .65; }
  if (A.audio.ambGain) A.audio.ambGain.gain.value = .22 + S.fear * .2;

  // fluorescentes que chisporrotean cerca del monstruo
  flickT -= dt;
  if (flickT <= 0) {
    flickT = 1.2 + Math.random() * 2.5;
    if (S.power && mon.state !== 'dormant' && mdist < 15) A.flicker({ x: mon.pos.x + (Math.random() - .5) * 6, y: 2.9, z: mon.pos.z + (Math.random() - .5) * 6 }, .45);
  }
  // tic-tac del reloj de pared más cercano
  clockT -= dt;
  if (clockT <= 0 && A.hasSample('clock_tick')) {
    clockT = 1;
    S.clockSnd ??= A.loopAt('clock_tick');
    let best = null, bd = 9;
    for (const f of S.map.furniture) if (f.k === 'clock') { const d = Math.hypot(f.x - camera.position.x, f.z - camera.position.z); if (d < bd) { bd = d; best = f; } }
    if (best) { S.clockSnd.setPos(best.x, best.y ?? 2.3, best.z); S.clockSnd.setVol(.35, .5); } else S.clockSnd.setVol(0, .5);
  }

  // ruido del micro -> el monstruo te oye
  micT -= dt;
  if (micT <= 0 && me.alive && me.pose) { micT = .4; if (lvl > .08) sendNoise(me.pose.pos.x, me.pose.pos.z, 4 + lvl * 22); }

  // teléfonos sonando
  ringT -= dt;
  if (ringT <= 0) { ringT = 3.5; for (const t of S.tasks) if (t.type === 'phone' && S.stations?.ringing(t.id)) A.ring({ x: t.x, y: 1, z: t.z }); }

  // voz por proximidad
  for (const id of voice.peers.keys()) {
    const r = S.remotes.get(id);
    const pinfo = S.players.get(id);
    const peerAlive = r ? r.alive : pinfo?.alive;
    let mode = 'mute', pos = null, occ = false;
    if (me.alive) {
      if (peerAlive && r?.pose) { mode = 'pos'; pos = r.pose.head; occ = !lineOfSight(S.map, me.pose.pos.x, me.pose.pos.z, pos.x, pos.z); }
    } else {
      if (!peerAlive) mode = 'flat';
      else if (r?.pose) { mode = 'pos'; pos = r.pose.head; }
    }
    voice.setPeer(id, mode, pos, occ);
  }

  // red
  sendT -= dt;
  if (sendT <= 0 && me.alive && me.pose) {
    sendT = 1 / 20;
    net.send({ t: 'state', s: me.netState(cam, S.flashOn), pos: [me.pose.pos.x, me.pose.pos.y, me.pose.pos.z].map(v => +v.toFixed(2)),
      crouch: me.crouch, flash: S.flashOn, sprint: me.sprinting });
  }
  updateHUD(dt);
  renderFrame();
}

function updateCamera(dt) {
  const me = S.me;
  const ds = S.deaths.find(d => d.local && !d.done);
  if (ds && ds.cameraUpdate(camera, dt)) { post.uniforms.fear.value = 1; return; }
  if (me.alive && me.pose) { firstPerson(me, dt); return; }
  let focus;
  {
    const alive = [...S.remotes.values()].filter(r => r.alive && r.pose);
    if (alive.length) { const r = alive[S.spect % alive.length]; focus = r.pose.head.clone().add(V(0, .2, 0)); $('specName').textContent = `Observando a ${r.name} · clic para cambiar`; }
    else { focus = (S.deadAt || V()).clone().add(V(0, 1, 0)); $('specName').textContent = ''; }
  }
  cam.pivot.lerp(focus, 1 - Math.exp(-dt * 18));
  const dir = V(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
  const right = V(-Math.cos(cam.yaw), 0, Math.sin(cam.yaw));
  const want = dir.clone().negate().multiplyScalar(cam.dist).addScaledVector(right, .45).add(V(0, .15, 0));
  const len = want.length(); const wd = want.clone().divideScalar(len);
  const hit = raycast3(S.map, cam.pivot.x, cam.pivot.y, cam.pivot.z, wd.x, wd.y, wd.z, len);
  const d = hit ? Math.max(.3, hit.d - .25) : len;
  camera.position.copy(cam.pivot).addScaledVector(wd, d);
  camera.lookAt(cam.pivot.clone().addScaledVector(dir, 5));
  if (S.shake > 0) {
    S.shake = Math.max(0, S.shake - dt);
    camera.position.add(V((Math.random() - .5), (Math.random() - .5), (Math.random() - .5)).multiplyScalar(S.shake * .25));
  }
  // agitación de cámara cuando el monstruo está muy cerca
  if (S.fear > .6 && me.alive) camera.rotation.z += (Math.random() - .5) * (S.fear - .6) * .05;
}

// primera persona: ojos del personaje, balanceo al andar y agacharse suave
let bobT = 0, leanK = 0, focusK = 0, nearK = 0;
const lean = V(), focusEye = V(), focusLook = V();
function firstPerson(me, dt) {
  if (cam.pitch < -1.15 && !me.alive) cam.pitch = -1.15;
  const eye = me.eyePos(cam);
  const sp = me.grounded ? Math.min(1, me.speed / 5) : 0;
  bobT = me.walkPhase;
  eye.y += Math.abs(Math.sin(bobT)) * .05 * sp - .025 * sp;
  const side = Math.cos(bobT) * .03 * sp;
  eye.x += -Math.cos(cam.yaw) * side; eye.z += Math.sin(cam.yaw) * side;
  // rozar el techo bajo no: la cámara nunca atraviesa paredes porque va dentro del cuerpo
  // te inclinas hacia lo que tienes agarrado
  const dr = S.stations?.dragging; leanK += ((dr ? 1 : 0) - leanK) * Math.min(1, dt * 7);
  if (dr) { const h = dr.st.handPos(dr).sub(eye), l = h.length(); lean.copy(h).multiplyScalar(Math.max(0, Math.min(.4, l - .85)) / l); }
  if (leanK > .01) eye.addScaledVector(lean, leanK);
  camera.position.copy(eye);
  const dir = V(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
  camera.lookAt(eye.clone().add(dir));
  // sentado al ordenador: la cara a un palmo de la pantalla
  const fs = S.stations?.focused; focusK += ((fs ? 1 : 0) - focusK) * Math.min(1, dt * 6);
  if (fs) { const f = fs.def.eye(); focusEye.copy(f.eye); focusLook.copy(f.look); }
  if (focusK > .01) {
    const k = focusK * focusK * (3 - 2 * focusK), q0 = camera.quaternion.clone();
    camera.position.lerp(focusEye, k); camera.lookAt(focusLook);
    camera.quaternion.slerpQuaternions(q0, camera.quaternion.clone(), k);
  }
  camera.rotation.z += Math.sin(bobT) * .006 * sp;
  if (S.shake > 0) {
    S.shake = Math.max(0, S.shake - dt);
    camera.position.add(V((Math.random() - .5), (Math.random() - .5), (Math.random() - .5)).multiplyScalar(S.shake * .12));
  }
  if (S.fear > .6) camera.rotation.z += (Math.random() - .5) * (S.fear - .6) * .05;
}

// las manos: la única pista de lo que se puede tocar es que tu mano se estira hacia ello
let grabT = 0, grabProp = null;
function updateHands(dt) {
  const me = S.me, st = S.stations; if (!st) return;
  const can = me.alive && !!me.pose && !me.hold && !vm.showing && S.phase === 'playing';
  if (me.hold && st.busy) st.letGo();
  const o = camera.position, d = me.aimDir(cam);
  st.update(dt, o, d, can);
  me.using = st.busy;
  if (!me.alive || vm.showing) { vm.reach = null; return; }
  let r = st.hands();
  if (me.hold) { // llevas algo: una mano a cada lado
    const p = me.hold.prop.mesh.position, w = me.hold.prop.k === 'bin' ? .17 : .27, x = -Math.cos(cam.yaw), z = Math.sin(cam.yaw);
    r = { R: V(p.x + x * w, p.y, p.z + z * w), L: V(p.x - x * w, p.y, p.z - z * w), grip: .45 };
  } else if (!r && can) {
    grabT -= dt; if (grabT <= 0) { grabT = .1; grabProp = me.lookAt(cam); }
    if (grabProp) { const p = grabProp.mesh.position; r = { R: V(p.x, p.y + .12, p.z), grip: .15, soft: .7 }; }
  }
  vm.reach = r;
}

const hudCache = {};
function setText(id, v, html) { if (hudCache[id] === v) return; hudCache[id] = v; if (html) $(id).innerHTML = v; else $(id).textContent = v; }
let hudT = 0;
function updateHUD(dt) {
  hudT -= dt;
  const slow = hudT <= 0; if (slow) hudT = 1 / 6;
  if (slow) updateHUDText();
}
// sin interfaz durante la partida: hora, cuota y tareas están en la tablilla (Q) y el plano en el papel (Tab)
function updateHUDText() {
  $('clickToPlay').classList.toggle('hidden', document.pointerLockElement === canvas || S.phase !== 'playing' || document.activeElement?.tagName === 'INPUT');
}

loop();

// depuración desde la consola
window.__tdn = { S, cam, input, scene, camera, renderer, composer, net, voice, onMessage: (m) => onMessage(m) };
