// Servidor: estáticos + WebSocket (salas, sincronización, IA del monstruo, tareas, turno, señalización WebRTC)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { generateMap, findPath, lineOfSight, tileOf, TILE, TASK_INFO, mulberry32 } from '../shared/map.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
const STATIC = [
  ['/vendor/three/', path.join(ROOT, 'node_modules/three/')],
  ['/vendor/cannon-es/', path.join(ROOT, 'node_modules/cannon-es/')],
  ['/shared/', path.join(ROOT, 'shared/')],
  ['/', path.join(ROOT, 'client/')],
];

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }); res.end('ok'); return; }
  if (url === '/') url = '/index.html';
  for (const [prefix, dir] of STATIC) {
    if (!url.startsWith(prefix)) continue;
    const file = path.normalize(path.join(dir, url.slice(prefix.length)));
    if (!file.startsWith(dir)) break;
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('404'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end('404');
});

const wss = new WebSocketServer({ server });
const rooms = new Map();
let nextId = 1;

const SHIFT_SECONDS = 12 * 60;    // 09:00 -> 17:00 en 12 minutos reales
const GRACE = 40;                 // segundos antes de que el monstruo despierte
const COLORS = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#f1c40f', '#e84393'];

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(room, msg, except) {
  const s = JSON.stringify(msg);
  for (const p of room.players.values()) if (p !== except && p.ws.readyState === 1) p.ws.send(s);
}
function lobbyInfo(room) {
  return { t: 'lobby', code: room.code, host: room.host, phase: room.phase,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, alive: p.alive, char: p.char })) };
}

function getRoom(code) {
  if (!rooms.has(code)) rooms.set(code, { code, players: new Map(), phase: 'lobby', host: null, game: null });
  return rooms.get(code);
}

const cleanChar = (c) => (typeof c === 'string' && /^[mf]\d\d$/.test(c) ? c : 'm01');

wss.on('connection', (ws) => {
  let me = null, room = null;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!me) {
      if (m.t !== 'join') return;
      const code = String(m.room || 'OFICINA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'OFICINA';
      room = getRoom(code);
      if (room.players.size >= 8) { send(ws, { t: 'error', msg: 'La sala está llena (máx. 8).' }); return; }
      const used = new Set([...room.players.values()].map(p => p.color));
      me = { id: nextId++, ws, name: String(m.name || 'Empleado').slice(0, 16), color: COLORS.find(c => !used.has(c)) || COLORS[0],
        alive: room.phase !== 'playing', state: null, char: cleanChar(m.char), x: 0, z: 0, y: 1, crouch: false, flash: true, lastNoise: 0 };
      if (room.phase === 'playing') me.alive = false; // entra como espectador
      room.players.set(me.id, me);
      if (!room.host) room.host = me.id;
      send(ws, { t: 'welcome', id: me.id, color: me.color, room: room.code });
      broadcast(room, lobbyInfo(room));
      broadcast(room, { t: 'peer', id: me.id, name: me.name }, me);
      if (room.phase === 'playing') send(ws, startPayload(room));
      return;
    }
    handle(room, me, m);
  });
  ws.on('close', () => {
    if (!me) return;
    room.players.delete(me.id);
    broadcast(room, { t: 'leave', id: me.id });
    if (room.host === me.id) room.host = room.players.keys().next().value ?? null;
    if (room.players.size === 0) { rooms.delete(room.code); return; }
    broadcast(room, lobbyInfo(room));
    if (room.phase === 'playing') { releaseHeld(room, me.id); checkEnd(room); }
  });
});

function handle(room, me, m) {
  const g = room.game;
  switch (m.t) {
    case 'char': // personaje elegido en la sala de espera
      me.char = cleanChar(m.char);
      broadcast(room, lobbyInfo(room));
      break;
    case 'start':
      if (room.phase !== 'playing' && me.id === room.host) startGame(room);
      break;
    case 'state':
      me.state = m.s;
      if (Array.isArray(m.pos)) { me.x = +m.pos[0] || 0; me.y = +m.pos[1] || 0; me.z = +m.pos[2] || 0; }
      me.crouch = !!m.crouch; me.flash = !!m.flash; me.sprint = !!m.sprint;
      break;
    case 'noise': // voz, golpes, carreras...
      if (g && me.alive) addNoise(g, +m.x, +m.z, Math.min(30, +m.r || 0), me.id);
      break;
    case 'task': {
      if (!g || !me.alive) break;
      const task = g.active.find(t => t.id === m.id);
      if (!task) break;
      if (task.type === 'files') { // la caja tiene que estar de verdad en el archivo
        const p = g.propPos.get(task.prop), ar = g.map.archive;
        if (!p || Math.hypot(p[0] - ar.x, p[2] - ar.z) > ar.radius + .4) break;
      } else {
        if (Math.hypot(task.x - me.x, task.z - me.z) > 4.5) break;
        if (task.t0 == null || g.time - task.t0 < TASK_INFO[task.type].min) break; // nadie arregla nada sin tocarlo
      }
      completeTask(room, task, me);
      break;
    }
    case 'tstate': { // estado del aparato (puertas, palancas, papeles…): se guarda y se reparte a los demás
      if (!g || !me.alive || !Array.isArray(m.s) || m.s.length > 12 || !m.s.every(Number.isFinite)) break;
      const task = g.active.find(t => t.id === m.id);
      if (!task || Math.hypot(task.x - me.x, task.z - me.z) > 5) break;
      task.t0 ??= g.time;
      task.s = m.s; task.by = me.id;
      broadcast(room, { t: 'tstate', id: task.id, s: m.s }, me);
      break;
    }
    case 'claim': // propiedad de un objeto físico
      if (!g) break;
      g.propOwner.set(m.id, me.id);
      broadcast(room, { t: 'owner', id: m.id, owner: me.id }, me);
      break;
    case 'prop':
      if (!g || g.propOwner.get(m.id) !== me.id) break;
      if (Array.isArray(m.d) && m.d.length === 7 && m.d.every(Number.isFinite)) g.propPos.set(m.id, m.d);
      broadcast(room, { t: 'prop', id: m.id, d: m.d, rest: !!m.rest }, me);
      if (m.rest) g.propOwner.delete(m.id);
      break;
    case 'chat': {
      const text = String(m.text || '').slice(0, 140).trim();
      if (!text) break;
      for (const p of room.players.values()) {
        const near = room.phase !== 'playing' || (p.alive === me.alive && Math.hypot(p.x - me.x, p.z - me.z) < 18) || (!p.alive);
        if (near || p === me) send(p.ws, { t: 'chat', id: me.id, name: me.name, text, dead: !me.alive });
      }
      if (g && me.alive) addNoise(g, me.x, me.z, 7, me.id);
      break;
    }
    case 'rtc': { // señalización WebRTC
      const to = room.players.get(m.to);
      if (to) send(to.ws, { t: 'rtc', from: me.id, data: m.data });
      break;
    }
    case 'ping': send(me.ws, { t: 'pong', c: m.c }); break;
  }
}

// ------------------------------------------------------------------ partida
function startGame(room) {
  const seed = (Math.random() * 1e9) | 0;
  const map = generateMap(seed);
  const R = mulberry32(seed ^ 0xbeef);
  // el monstruo empieza en la sala más lejana a recepción
  const rc = map.rooms[0];
  const far = [...map.rooms].sort((a, b) => Math.hypot(b.cx - rc.cx, b.cy - rc.cy) - Math.hypot(a.cx - rc.cx, a.cy - rc.cy))[0];
  const g = room.game = {
    seed, map, R, time: 0, done: 0, quota: Math.min(16, 8 + room.players.size * 2),
    active: [], cooldown: new Map(), propOwner: new Map(), propPos: new Map(), noises: [], kills: 0, blackout: false, blackoutTimer: 90 + R() * 60,
    scareTimer: 25, nextTaskId: 1000,
    monster: { x: (far.cx + 0.5) * TILE, z: (far.cy + 0.5) * TILE, y: 1.7, yaw: 0, state: 'dormant', path: [], target: null,
      lastSeen: null, lostTimer: 0, stateTimer: 0, speed: 0, chaseId: null, idle: 0, feed: 0 },
  };
  room.phase = 'playing';
  for (const p of room.players.values()) { p.alive = true; p.x = map.spawn.x; p.z = map.spawn.z; p.state = null; }
  for (let i = 0; i < 4; i++) spawnTask(room);
  broadcast(room, startPayload(room));
  broadcast(room, lobbyInfo(room));
}

function startPayload(room) {
  const g = room.game;
  return { t: 'start', seed: g.seed, quota: g.quota, done: g.done, shift: SHIFT_SECONDS, time: g.time,
    active: g.active, players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, alive: p.alive, char: p.char })),
    blackout: g.blackout };
}

function spawnTask(room) {
  const g = room.game;
  const busy = new Set(g.active.map(t => t.src));
  const pool = g.map.tasks.filter(t => t.type !== 'breaker' && !busy.has(t.id) && !(g.cooldown.get(t.id) > g.time));
  if (!pool.length) return;
  // evita repetir demasiados del mismo tipo
  const counts = {};
  g.active.forEach(t => counts[t.type] = (counts[t.type] || 0) + 1);
  const pref = pool.filter(t => !(counts[t.type] >= 2));
  const src = (pref.length ? pref : pool)[Math.floor(g.R() * (pref.length ? pref : pool).length)];
  const task = { id: g.nextTaskId++, src: src.id, type: src.type, x: src.x, z: src.z, room: src.room, prop: src.prop,
    label: TASK_INFO[src.type].label };
  g.active.push(task);
  broadcast(room, { t: 'tasks', active: g.active, done: g.done, quota: g.quota });
  if (task.type === 'phone') broadcast(room, { t: 'ring', x: task.x, z: task.z, id: task.id });
}

function completeTask(room, task, who) {
  const g = room.game;
  g.active = g.active.filter(t => t !== task);
  g.cooldown.set(task.src, g.time + 45);
  if (task.type === 'breaker') {
    g.blackout = false;
    g.blackoutTimer = 100 + g.R() * 80;
    broadcast(room, { t: 'power', on: true });
  } else g.done++;
  if (task.type === 'files') { g.propPos.delete(task.prop); broadcast(room, { t: 'respawnProp', id: task.prop }); }
  addNoise(g, task.x, task.z, TASK_INFO[task.type].noise, who.id);
  broadcast(room, { t: 'taskDone', id: task.id, by: who.name, type: task.type });
  broadcast(room, { t: 'tasks', active: g.active, done: g.done, quota: g.quota });
}

function addNoise(g, x, z, r, by) {
  if (!isFinite(x) || !isFinite(z) || r <= 0) return;
  g.noises.push({ x, z, r, by, t: g.time });
}

function alivePlayers(room) { return [...room.players.values()].filter(p => p.alive && p.state); }

function checkEnd(room) {
  const g = room.game;
  if (!g || room.phase !== 'playing') return;
  const alive = [...room.players.values()].filter(p => p.alive);
  let result = null;
  if (alive.length === 0) {
    // deja unos segundos para contemplar la carnicería
    if (g.allDeadAt == null) { g.allDeadAt = g.time; return; }
    if (g.time - g.allDeadAt < 9) return;
    result = { win: false, reason: 'Toda la plantilla ha sido... despedida.' };
  }
  else if (g.time >= SHIFT_SECONDS) {
    result = g.done >= g.quota
      ? { win: true, reason: `Jornada completada. ${alive.length} empleado(s) fichan la salida.` }
      : { win: false, reason: `Fin de la jornada: ${g.done}/${g.quota} tareas. El jefe no está contento. Nadie sale.` };
  }
  if (!result) return;
  room.phase = 'ended';
  broadcast(room, { t: 'end', ...result, done: g.done, quota: g.quota, kills: g.kills });
  setTimeout(() => {
    if (!rooms.has(room.code)) return;
    room.phase = 'lobby'; room.game = null;
    for (const p of room.players.values()) p.alive = true;
    broadcast(room, lobbyInfo(room));
  }, 12000);
}

// ------------------------------------------------------------------ IA del monstruo
function setPath(g, tx, ty) {
  const m = g.monster;
  const p = findPath(g.map, tileOf(m.x), tileOf(m.z), tx, ty);
  m.path = p || [];
}
function randomWanderTarget(g, room) {
  const ft = g.map.floorTiles;
  // tiende a acercarse a la plantilla: elige casillas a media distancia de algún jugador
  const ps = alivePlayers(room);
  for (let i = 0; i < 20; i++) {
    const t = ft[Math.floor(g.R() * ft.length)];
    if (!ps.length) return t;
    const d = Math.min(...ps.map(p => Math.hypot((t[0] + .5) * TILE - p.x, (t[1] + .5) * TILE - p.z)));
    const pressure = Math.min(1, g.time / SHIFT_SECONDS + 0.3);
    if (d < 6) continue;
    if (d < 30 - pressure * 12 || g.R() < 0.15) return t;
  }
  return ft[Math.floor(g.R() * ft.length)];
}

function canSee(g, m, p) {
  const d = Math.hypot(p.x - m.x, p.z - m.z);
  let range = p.flash ? 17 : 10;
  if (p.crouch) range *= 0.45;
  if (g.blackout) range *= p.flash ? 1 : 0.6;
  if (d > range) return false;
  if (d > 3.5) { // cono de visión
    const a = Math.atan2(p.x - m.x, p.z - m.z);
    let diff = Math.abs(((a - m.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (diff > 1.4 && m.state !== 'chase') return false;
  }
  return lineOfSight(g.map, m.x, m.z, p.x, p.z);
}

function updateMonster(room, dt) {
  const g = room.game, m = g.monster;
  const pressure = Math.min(1, g.time / SHIFT_SECONDS);
  m.stateTimer += dt;
  if (m.state === 'dormant') {
    if (g.time > GRACE) { m.state = 'wander'; broadcast(room, { t: 'roar', x: m.x, z: m.z }); }
    return;
  }
  if (m.feed > 0) { m.feed -= dt; m.speed = 0; if (m.feed <= 0) { m.state = 'wander'; m.path = []; } return; }

  const ps = alivePlayers(room);
  // vista
  let seen = null, seenD = 1e9;
  for (const p of ps) {
    if (canSee(g, m, p)) { const d = Math.hypot(p.x - m.x, p.z - m.z); if (d < seenD) { seen = p; seenD = d; } }
  }
  if (seen) {
    if (m.state !== 'chase') { broadcast(room, { t: 'spotted', id: seen.id }); m.stateTimer = 0; }
    m.state = 'chase'; m.chaseId = seen.id; m.lastSeen = { x: seen.x, z: seen.z }; m.lostTimer = 0;
  } else if (m.state === 'chase') {
    m.lostTimer += dt;
    if (m.lostTimer > 3.5) { m.state = 'investigate'; m.target = m.lastSeen; m.stateTimer = 0; setPath(g, tileOf(m.target.x), tileOf(m.target.z)); }
  }
  // oído
  if (m.state !== 'chase') {
    let best = null, bestScore = 0;
    for (const n of g.noises) {
      const d = Math.hypot(n.x - m.x, n.z - m.z);
      const heard = n.r * (1 + pressure * 0.6) - d;
      if (heard > bestScore) { bestScore = heard; best = n; }
    }
    if (best) {
      m.state = 'investigate'; m.target = { x: best.x, z: best.z }; m.stateTimer = 0;
      setPath(g, tileOf(best.x), tileOf(best.z));
    }
  }
  g.noises.length = 0;

  // movimiento
  let tx = null, tz = null;
  if (m.state === 'chase') {
    const p = room.players.get(m.chaseId);
    if (p && p.alive) {
      if (lineOfSight(g.map, m.x, m.z, p.x, p.z)) { tx = p.x; tz = p.z; m.path = []; }
      else {
        const goal = [tileOf(p.x), tileOf(p.z)];
        const last = m.path[m.path.length - 1];
        if (!last || last[0] !== goal[0] || last[1] !== goal[1]) setPath(g, goal[0], goal[1]);
      }
      // ¿atrapado?
      if (Math.hypot(p.x - m.x, p.z - m.z) < 1.25 && Math.abs((p.y || 1) - 1) < 2.5) killPlayer(room, p);
    } else { m.state = 'wander'; m.path = []; }
  }
  if (m.state === 'investigate' && m.path.length === 0) {
    m.idle += dt;
    if (m.idle > 3 + g.R() * 3) { m.idle = 0; m.state = 'wander'; }
  }
  if (m.state === 'wander' && m.path.length === 0) {
    m.idle += dt;
    if (m.idle > 1.5 + g.R() * 3) { m.idle = 0; const t = randomWanderTarget(g, room); setPath(g, t[0], t[1]); }
  }
  // acecho: si lleva mucho lejos de todos, se recoloca (fuera de la vista) más cerca
  const nearest = ps.length ? Math.min(...ps.map(p => Math.hypot(p.x - m.x, p.z - m.z))) : 0;
  if (m.state === 'wander' && nearest > 34 && m.stateTimer > 25) {
    const ft = g.map.floorTiles;
    for (let i = 0; i < 40; i++) {
      const t = ft[Math.floor(g.R() * ft.length)];
      const wx = (t[0] + .5) * TILE, wz = (t[1] + .5) * TILE;
      const ds = ps.map(p => Math.hypot(wx - p.x, wz - p.z));
      if (Math.min(...ds) > 14 && Math.min(...ds) < 24 && ps.every(p => !lineOfSight(g.map, wx, wz, p.x, p.z))) {
        m.x = wx; m.z = wz; m.path = []; m.stateTimer = 0; break;
      }
    }
  }

  if (tx === null && m.path.length) {
    const [px, py] = m.path[0];
    tx = (px + .5) * TILE; tz = (py + .5) * TILE;
    if (Math.hypot(tx - m.x, tz - m.z) < 0.4) m.path.shift();
  }
  const base = m.state === 'chase' ? 4.35 + pressure * 0.8 : m.state === 'investigate' ? 2.7 : 1.5 + pressure * 0.5;
  m.speed += (base - m.speed) * Math.min(1, dt * 2);
  if (tx !== null) {
    const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
    if (d > 0.05) {
      const step = Math.min(d, m.speed * dt);
      m.x += dx / d * step; m.z += dz / d * step;
      const yaw = Math.atan2(dx, dz);
      let dy = ((yaw - m.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      m.yaw += dy * Math.min(1, dt * 6);
    }
  }
  // altura: a veces trepa al techo
  const wantY = m.state === 'chase' ? 1.4 : (Math.sin(g.time * 0.13) > 0.3 ? 2.35 : 1.75);
  m.y += (wantY - m.y) * Math.min(1, dt * 1.5);
}

// quien muere o se va suelta lo que tuviera en la mano (la taza vuelve a la encimera, el teléfono queda colgado)
function releaseHeld(room, id) {
  for (const t of room.game?.active || []) {
    if (t.by !== id || (t.type !== 'coffee' && t.type !== 'phone') || t.s?.[0] !== 1) continue;
    t.s = t.type === 'coffee' ? [0, ...t.s.slice(1)] : [0, 0];
    broadcast(room, { t: 'tstate', id: t.id, s: t.s });
  }
}

function killPlayer(room, p) {
  const g = room.game, m = g.monster;
  if (!p.alive) return;
  p.alive = false; releaseHeld(room, p.id);
  g.kills++;
  m.feed = 6.4; m.state = 'feed'; m.path = []; m.chaseId = null; m.speed = 0;
  m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
  broadcast(room, { t: 'kill', id: p.id, x: p.x, y: p.y, z: p.z, name: p.name, mx: m.x, mz: m.z, myaw: m.yaw });
  broadcast(room, lobbyInfo(room));
  checkEnd(room);
}

// ------------------------------------------------------------------ eventos de terror
function updateEvents(room, dt) {
  const g = room.game;
  // apagones
  if (!g.blackout && g.time > GRACE + 30) {
    g.blackoutTimer -= dt;
    if (g.blackoutTimer <= 0) {
      g.blackout = true;
      broadcast(room, { t: 'power', on: false });
      const b = g.map.tasks.find(t => t.type === 'breaker');
      const task = { id: g.nextTaskId++, src: b.id, type: 'breaker', x: b.x, z: b.z, room: b.room, label: TASK_INFO.breaker.label };
      g.active.push(task);
      broadcast(room, { t: 'tasks', active: g.active, done: g.done, quota: g.quota });
    }
  }
  // sustos individuales
  g.scareTimer -= dt;
  if (g.scareTimer <= 0) {
    g.scareTimer = 18 + g.R() * 30 * (1 - Math.min(1, g.time / SHIFT_SECONDS) * 0.5);
    const ps = alivePlayers(room);
    if (ps.length) {
      const p = ps[Math.floor(g.R() * ps.length)];
      const types = ['whisper', 'flash', 'bang', 'lights', 'phantom', 'monitors', 'steps', 'mirror', 'elevator'];
      send(p.ws, { t: 'scare', kind: types[Math.floor(g.R() * types.length)], seed: (g.R() * 1e6) | 0 });
    }
  }
  // nuevas tareas
  const want = 4 + Math.floor(Math.min(1, g.time / SHIFT_SECONDS) * 2);
  const nonBreaker = g.active.filter(t => t.type !== 'breaker').length;
  if (nonBreaker < want && g.R() < dt * 0.25) spawnTask(room);
}

// ------------------------------------------------------------------ bucle
const TICK = 1 / 20;
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.phase !== 'playing' || !room.game) continue;
    const g = room.game;
    g.time += TICK;
    updateMonster(room, TICK);
    if (room.phase !== 'playing') continue;
    updateEvents(room, TICK);
    const states = {};
    for (const p of room.players.values()) if (p.state && p.alive) states[p.id] = p.state;
    const m = g.monster;
    broadcast(room, { t: 'tick', time: +g.time.toFixed(2), s: states,
      m: [+m.x.toFixed(2), +m.y.toFixed(2), +m.z.toFixed(2), +m.yaw.toFixed(2), m.state, +m.speed.toFixed(2)] });
    if (Math.floor(g.time / TICK) % 20 === 0) checkEnd(room);
  }
}, TICK * 1000);

// latido: evita que los proxies (Render) corten conexiones quietas en el lobby
setInterval(() => { for (const c of wss.clients) if (c.readyState === 1) c.ping(); }, 25000);

server.listen(PORT, () => {
  console.log(`\n  TURNO DE NOCHE  ->  http://localhost:${PORT}\n`);
});
