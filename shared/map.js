// Generación procedural de la oficina. Lo usan servidor y cliente:
// con la misma semilla ambos obtienen exactamente el mismo mapa.
// Planta enorme y diáfana (estilo "backrooms"): filas de escritorios con ordenadores,
// columnas, tabiques sueltos que forman laberinto y algunas salas cerradas.

export const TILE = 3;        // metros por casilla
export const WALL_H = 3.0;    // altura del falso techo
export const DOOR_H = 2.25;
export const W = 32, H = 32;  // casillas (96 x 96 m)

export const ROOM_NAMES = {
  recepcion: 'Recepción', archivo: 'Archivo', impresoras: 'Sala de copiadoras',
  cafeteria: 'Cafetería', servidores: 'Sala de ordenadores centrales', banos: 'Baños',
  jefe: 'Despacho del jefe', reuniones: 'Sala de reuniones', almacen: 'Almacén', pasillo: 'Planta abierta',
};

// Las tareas se hacen con las manos sobre aparatos de verdad (client/js/stations.js).
// min = segundos que como mínimo se tarda desde que alguien toca el aparato (lo comprueba el servidor)
export const TASK_INFO = {
  printer: { label: 'Arreglar la copiadora atascada',   min: 3.5, noise: 10 },
  coffee:  { label: 'Preparar café para el jefe',       min: 5,   noise: 6 },
  server:  { label: 'Reiniciar el ordenador central',   min: 3,   noise: 9 },
  report:  { label: 'Escribir el informe trimestral',   min: 4,   noise: 3 },
  phone:   { label: 'Contestar el teléfono',            min: 5,   noise: 5 },
  files:   { label: 'Llevar la caja de expedientes al Archivo', min: 0, noise: 0 },
  breaker: { label: 'Rearmar el cuadro eléctrico',      min: 1.5, noise: 12 },
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E, S, O, N  (x, y==z)

function edgeKey(x1, y1, x2, y2) {
  if (x2 > x1) return 'v' + x1 + ',' + y1;
  if (x2 < x1) return 'v' + x2 + ',' + y2;
  if (y2 > y1) return 'h' + x1 + ',' + y1;
  return 'h' + x2 + ',' + y2;
}

export function generateMap(seed) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const m = tryGenerate((seed + attempt * 7919) >>> 0);
    if (m) { m.seed = seed; return m; }
  }
  throw new Error('No se pudo generar el mapa');
}

function makeMapObject(tiles, rooms, doors, blocked) {
  return {
    tiles, rooms, doors, blocked, W, H, TILE,
    isFloor(x, y) { return x >= 0 && y >= 0 && x < W && y < H && tiles[y * W + x] !== -2; },
    areaAt(x, y) { return (x >= 0 && y >= 0 && x < W && y < H) ? tiles[y * W + x] : -2; },
    passable(x1, y1, x2, y2) {
      if (!this.isFloor(x1, y1) || !this.isFloor(x2, y2)) return false;
      const k = edgeKey(x1, y1, x2, y2);
      if (tiles[y1 * W + x1] === tiles[y2 * W + x2]) return !blocked.has(k);
      return doors.has(k);
    },
    wallBetween(x1, y1, x2, y2) {
      const f1 = this.isFloor(x1, y1), f2 = this.isFloor(x2, y2);
      if (!f1 && !f2) return false;
      if (f1 !== f2) return true;
      return !this.passable(x1, y1, x2, y2);
    },
  };
}

function tryGenerate(seed) {
  const R = mulberry32(seed);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1));

  const tiles = new Int16Array(W * H).fill(-1); // -2 macizo, -1 planta abierta, >=0 sala
  const rooms = [];
  const overlaps = (r, m = 1) => rooms.some(o =>
    r.x - m < o.x + o.w && r.x + r.w + m > o.x && r.y - m < o.y + o.h && r.y + r.h + m > o.y);

  rooms.push({ x: Math.floor(W / 2) - 2, y: H - 4, w: 5, h: 4, type: 'recepcion' });
  const types = ['archivo', 'impresoras', 'cafeteria', 'servidores', 'almacen', 'banos', 'jefe', 'reuniones', 'banos'];
  let ti = 0;
  for (let a = 0; a < 3000 && ti < types.length; a++) {
    const w = ri(3, 5), h = ri(3, 4);
    // salas pegadas a los bordes de la planta, como en una oficina real
    const side = ri(0, 3);
    const r = { w, h };
    if (side === 0) { r.x = 0; r.y = ri(0, H - h); }
    else if (side === 1) { r.x = W - w; r.y = ri(0, H - h); }
    else if (side === 2) { r.y = 0; r.x = ri(0, W - w); }
    else { r.y = H - h; r.x = ri(0, W - w); }
    if (R() < 0.25) { r.x = ri(3, W - w - 3); r.y = ri(3, H - h - 6); } // alguna en medio
    if (overlaps(r, 3)) continue;
    r.type = types[ti++];
    rooms.push(r);
  }
  if (rooms.length < 9) return null;
  rooms.forEach((r, i) => {
    r.id = i;
    r.cx = r.x + Math.floor(r.w / 2);
    r.cy = r.y + Math.floor(r.h / 2);
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) tiles[y * W + x] = i;
  });
  // núcleos macizos (ascensores, escaleras, patinillos)
  for (let i = 0, n = 0; i < 200 && n < 4; i++) {
    const b = { x: ri(3, W - 6), y: ri(3, H - 8), w: ri(1, 2), h: ri(1, 2) };
    if (overlaps(b, 2)) continue;
    let ok = true;
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (tiles[y * W + x] !== -1) ok = false;
    if (!ok) continue;
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) tiles[y * W + x] = -2;
    n++;
  }

  // puertas
  const doors = new Set();
  for (const r of rooms) {
    const cand = [];
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (tiles[ny * W + nx] === -1) cand.push(edgeKey(x, y, nx, ny));
      }
    }
    if (!cand.length) return null;
    const n = r.type === 'recepcion' ? 3 : 1 + (R() < 0.5 ? 1 : 0);
    for (let i = 0; i < n; i++) doors.add(cand[Math.floor(R() * cand.length)]);
  }

  const blocked = new Set();
  const map = makeMapObject(tiles, rooms, doors, blocked);
  const rc = rooms[0];
  const reachAll = () => {
    const seen = new Uint8Array(W * H), q = [rc.cy * W + rc.cx]; seen[q[0]] = 1;
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi], cx = c % W, cy = (c / W) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx, ny = cy + dy, n = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen[n] || !map.passable(cx, cy, nx, ny)) continue;
        seen[n] = 1; q.push(n);
      }
    }
    for (let i = 0; i < W * H; i++) if (tiles[i] !== -2 && !seen[i]) return false;
    return true;
  };
  if (!reachAll()) return null;

  // tabiques sueltos tipo laberinto en la planta abierta
  for (let a = 0, n = 0; a < 400 && n < 55; a++) {
    const horiz = R() < 0.5, len = ri(2, 6);
    const x0 = ri(1, W - 2), y0 = ri(1, H - 2);
    const keys = [];
    for (let i = 0; i < len; i++) {
      const x = horiz ? x0 + i : x0, y = horiz ? y0 : y0 + i;
      const x2 = horiz ? x : x + 1, y2 = horiz ? y + 1 : y;
      if (x2 >= W || y2 >= H || tiles[y * W + x] !== -1 || tiles[y2 * W + x2] !== -1) break;
      if (Math.abs(x - rc.cx) < 4 && y > H - 9) break; // deja libre la salida de recepción
      keys.push(edgeKey(x, y, x2, y2));
    }
    if (keys.length < 2) continue;
    keys.forEach(k => blocked.add(k));
    if (!reachAll()) { keys.forEach(k => blocked.delete(k)); continue; }
    n++;
  }

  buildWalls(map);
  populate(map, R, ri);
  return map;
}

function buildWalls(map) {
  const T = TILE;
  const segs = [];
  const doorList = [];
  const outer = (x, y) => x < 0 || y < 0 || x >= W || y >= H;
  for (let y = -1; y < H; y++) {
    let run = -1, runOuter = false;
    for (let x = 0; x <= W; x++) {
      const wall = x < W && map.wallBetween(x, y, x, y + 1);
      const o = x < W && (outer(x, y) || outer(x, y + 1));
      if (run >= 0 && (!wall || o !== runOuter)) { segs.push({ x1: run * T, z1: (y + 1) * T, x2: x * T, z2: (y + 1) * T, outer: runOuter }); run = -1; }
      if (wall && run < 0) { run = x; runOuter = o; }
      if (x < W && map.isFloor(x, y) && map.isFloor(x, y + 1) && map.areaAt(x, y) !== map.areaAt(x, y + 1)
        && map.passable(x, y, x, y + 1)) doorList.push({ x: (x + 0.5) * T, z: (y + 1) * T, axis: 'x' });
    }
  }
  for (let x = -1; x < W; x++) {
    let run = -1, runOuter = false;
    for (let y = 0; y <= H; y++) {
      const wall = y < H && map.wallBetween(x, y, x + 1, y);
      const o = y < H && (outer(x, y) || outer(x + 1, y));
      if (run >= 0 && (!wall || o !== runOuter)) { segs.push({ x1: (x + 1) * T, z1: run * T, x2: (x + 1) * T, z2: y * T, outer: runOuter }); run = -1; }
      if (wall && run < 0) { run = y; runOuter = o; }
      if (y < H && map.isFloor(x, y) && map.isFloor(x + 1, y) && map.areaAt(x, y) !== map.areaAt(x + 1, y)
        && map.passable(x, y, x + 1, y)) doorList.push({ x: (x + 1) * T, z: (y + 0.5) * T, axis: 'z' });
    }
  }
  map.walls = segs;
  map.doorList = doorList;
}

// ---------- mobiliario, tareas, objetos físicos, luces ----------
// furniture: {k, x, z, r}  (r = hacia dónde mira el frente del mueble; frente = +z local)
function populate(map, R, ri) {
  const T = TILE;
  const furniture = [], tasks = [], props = [], lights = [];
  let taskId = 0, propId = 0;
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const tileCenter = (tx, ty) => [(tx + 0.5) * T, (ty + 0.5) * T];
  const doorAdjacent = (tx, ty) => DIRS.some(([dx, dy]) => {
    const nx = tx + dx, ny = ty + dy;
    return map.isFloor(nx, ny) && map.areaAt(nx, ny) !== map.areaAt(tx, ty) && map.passable(tx, ty, nx, ny);
  });
  const wallDirs = (tx, ty) => DIRS.map(([dx, dy], i) => map.wallBetween(tx, ty, tx + dx, ty + dy) ? i : -1).filter(i => i >= 0);
  const againstWall = (tx, ty, d, depth, shift = 0) => {
    const [cx, cz] = tileCenter(tx, ty);
    const [dx, dz] = DIRS[d];
    const off = T / 2 - depth / 2 - 0.12;
    return { x: cx + dx * off + (-dz) * shift, z: cz + dz * off + dx * shift, r: Math.atan2(-dx, -dz) };
  };
  const addTask = (type, x, z, room) => { tasks.push({ id: taskId++, type, x, z, room }); return tasks[tasks.length - 1]; };
  // une una tarea con el mueble donde se hace (el cliente monta ahí el aparato manipulable)
  const link = (f, type, room) => { const tk = addTask(type, f.x, f.z, room); tk.r = f.r; f.task = tk.id; f.taskType = type; return tk; };
  const addProp = (k, x, y, z, r = 0) => { const p = { id: propId++, k, x, y, z, r }; props.push(p); return p; };
  const used = new Set();
  const useTile = (tx, ty) => used.add(tx + ',' + ty);
  const isUsed = (tx, ty) => used.has(tx + ',' + ty);
  const roomTiles = (r) => { const out = []; for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push([x, y]); return out; };
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const wallSpots = (list) => {
    const out = [];
    for (const [tx, ty] of list) {
      if (doorAdjacent(tx, ty) || isUsed(tx, ty)) continue;
      for (const d of wallDirs(tx, ty)) out.push([tx, ty, d]);
    }
    return shuffle(out);
  };
  const takeSpot = (list) => { const s = wallSpots(list)[0]; if (s) useTile(s[0], s[1]); return s || null; };

  // ---------------- salas
  const computers = [], deskSpots = [], filesTiles = [];
  for (const r of map.rooms) {
    const [cx, cz] = [(r.x + r.w / 2) * T, (r.y + r.h / 2) * T];
    const tl = roomTiles(r);
    switch (r.type) {
      case 'recepcion': {
        furniture.push({ k: 'reception', x: cx, z: cz - 0.8, r: Math.PI });
        for (let i = 0; i < 2; i++) { const s = takeSpot(tl); if (s) furniture.push({ k: 'elevator', ...againstWall(s[0], s[1], s[2], 0.3) }); }
        for (let i = 0; i < 3; i++) { const s = takeSpot(tl); if (s) furniture.push({ k: pick(['plant', 'armchair', 'cooler']), ...againstWall(s[0], s[1], s[2], 0.8) }); }
        furniture.push({ k: 'clock', ...againstWall(r.cx, r.y, 3, 0.05), y: 2.3 });
        break;
      }
      case 'archivo': {
        for (const [tx, ty, d] of wallSpots(tl).slice(0, 10)) {
          for (const sh of [-0.9, -0.3, 0.3, 0.9]) furniture.push({ k: 'cabinet', ...againstWall(tx, ty, d, 0.66, sh) });
          useTile(tx, ty);
        }
        furniture.push({ k: 'table', x: cx, z: cz, r: 0 });
        map.archive = { x: cx, z: cz, radius: 2 };
        break;
      }
      case 'impresoras': {
        for (let i = 0; i < 3; i++) {
          const s = takeSpot(tl); if (!s) break;
          const p = againstWall(s[0], s[1], s[2], 0.8);
          const f = { k: 'copier', ...p }; furniture.push(f);
          if (i < 2) link(f, 'printer', r.id);
        }
        for (let i = 0; i < 2; i++) { const s = takeSpot(tl); if (s) furniture.push({ k: 'cabinet', ...againstWall(s[0], s[1], s[2], 0.66) }); }
        for (let i = 0; i < 5; i++) addProp('box', cx + (R() - .5) * 3, 0.3 + i * 0.45, cz + (R() - .5) * 3, R() * 3);
        break;
      }
      case 'cafeteria': {
        let s = takeSpot(tl);
        if (s) { const p = againstWall(s[0], s[1], s[2], 0.7); const f = { k: 'counter', ...p }; furniture.push(f); link(f, 'coffee', r.id); }
        s = takeSpot(tl); if (s) furniture.push({ k: 'fridge', ...againstWall(s[0], s[1], s[2], 0.8) });
        s = takeSpot(tl); if (s) furniture.push({ k: 'cooler', ...againstWall(s[0], s[1], s[2], 0.5) });
        furniture.push({ k: 'table', x: cx, z: cz, r: 0 });
        for (const sg of [-1, 1]) for (const o of [-0.5, 0.5]) addProp('chair', cx + o, 0.55, cz + sg * 0.85, sg > 0 ? Math.PI : 0);
        break;
      }
      case 'servidores': {
        let n = 0;
        for (const [tx, ty, d] of wallSpots(tl).slice(0, 8)) {
          for (const sh of [-0.8, 0.8]) {
            const p = againstWall(tx, ty, d, 0.6, sh);
            if (furniture.some(o => Math.hypot(o.x - p.x, o.z - p.z) < 1.25)) continue; // en las esquinas se pisarían
            furniture.push({ k: n % 2 ? 'mainframe2' : 'mainframe', ...p });
            n++;
          }
          useTile(tx, ty);
        }
        // se trabaja en los que tienen el frente despejado
        furniture.filter(f => f.k.startsWith('mainframe') && !furniture.some(o => o !== f && Math.hypot(o.x - f.x - Math.sin(f.r) * .8, o.z - f.z - Math.cos(f.r) * .8) < .85))
          .slice(0, 2).forEach(f => link(f, 'server', r.id));
        break;
      }
      case 'banos': {
        for (const [tx, ty, d] of wallSpots(tl).slice(0, 4)) {
          furniture.push({ k: 'toilet', ...againstWall(tx, ty, d, 1.4) });
          furniture.push({ k: 'stall', ...againstWall(tx, ty, d, 1.4) });
          useTile(tx, ty);
        }
        for (let i = 0; i < 2; i++) { const s = takeSpot(tl); if (s) furniture.push({ k: 'sink', ...againstWall(s[0], s[1], s[2], 0.5) }); }
        break;
      }
      case 'jefe': {
        furniture.push({ k: 'bossdesk', x: cx, z: cz - 0.3, r: Math.PI });
        computers.push({ x: cx, z: cz - 0.3, room: r.id, boss: true });
        addProp('chair', cx, 0.55, cz - 1.2, Math.PI);
        for (let i = 0; i < 2; i++) { const s = takeSpot(tl); if (s) furniture.push({ k: 'plant', ...againstWall(s[0], s[1], s[2], 0.8) }); }
        for (let i = 0; i < 2; i++) { const s = takeSpot(tl); if (s) furniture.push({ k: 'cabinet', ...againstWall(s[0], s[1], s[2], 0.66) }); }
        const s = takeSpot(tl); if (s) furniture.push({ k: 'corkboard', ...againstWall(s[0], s[1], s[2], 0.15), y: 1.2 });
        break;
      }
      case 'reuniones': {
        const long = r.w >= r.h;
        furniture.push({ k: 'table', x: cx - (long ? 0.95 : 0), z: cz - (long ? 0 : 0.95), r: long ? 0 : Math.PI / 2 });
        furniture.push({ k: 'table', x: cx + (long ? 0.95 : 0), z: cz + (long ? 0 : 0.95), r: long ? 0 : Math.PI / 2 });
        for (let i = -1; i <= 1; i++) for (const sg of [-1, 1]) {
          const x = long ? cx + i * 1.2 : cx + sg * 0.95, z = long ? cz + sg * 0.95 : cz + i * 1.2;
          addProp('chair', x, 0.55, z, long ? (sg > 0 ? Math.PI : 0) : (sg > 0 ? -Math.PI / 2 : Math.PI / 2));
        }
        const s = takeSpot(tl); if (s) furniture.push({ k: 'corkboard', ...againstWall(s[0], s[1], s[2], 0.15), y: 1.2 });
        break;
      }
      case 'almacen': {
        const s = takeSpot(tl);
        if (s) { const p = againstWall(s[0], s[1], s[2], 0.25); furniture.push({ k: 'breaker', ...p }); map.breaker = { x: p.x, z: p.z, room: r.id }; }
        for (const [tx, ty, d] of wallSpots(tl).slice(0, 5)) furniture.push({ k: 'shelf', ...againstWall(tx, ty, d, 0.5) });
        for (let i = 0; i < 8; i++) addProp('box', cx + (R() - .5) * 4, 0.3 + (i % 3) * 0.45, cz + (R() - .5) * 4, R() * 3);
        filesTiles.push([r.cx, r.cy]);
        break;
      }
    }
  }
  if (!map.breaker) {
    const rc = map.rooms[0];
    map.breaker = { x: (rc.x + 0.2) * T, z: (rc.y + 1.5) * T, room: 0 };
    furniture.push({ k: 'breaker', x: map.breaker.x, z: map.breaker.z, r: Math.PI / 2 });
  }
  link(furniture.find(f => f.k === 'breaker'), 'breaker', map.breaker.room);
  if (!map.archive) { const rc = map.rooms[0]; map.archive = { x: (rc.x + 1) * T, z: (rc.y + 1) * T, radius: 2 }; }

  // ---------------- planta abierta
  const openTiles = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map.areaAt(x, y) === -1) openTiles.push([x, y]);
  const nearWall = (x, y) => wallDirs(x, y).length > 0;
  let nCopier = 0;
  const offX = ri(0, 2);
  // filas de puestos de trabajo (dos escritorios espalda con espalda por casilla)
  for (const [x, y] of openTiles) {
    if (nearWall(x, y) || doorAdjacent(x, y) || isUsed(x, y)) continue;
    if ((x + offX) % 4 === 0 || y % 2 === 1 || R() < 0.18) continue;
    const [cx, cz] = tileCenter(x, y);
    useTile(x, y);
    for (const sg of [-1, 1]) {
      const r = sg > 0 ? 0 : Math.PI;            // el puesto mira hacia +z o -z (donde se sienta el empleado)
      const dz = cz + sg * 0.43;
      furniture.push({ k: 'workstation', x: cx, z: dz, r, variant: R() < 0.12 ? 'typewriter' : (R() < 0.5 ? 'crt' : 'crt2') });
      deskSpots.push(furniture[furniture.length - 1]);
      if (R() < 0.85) addProp('chair', cx + (R() - .5) * .3, 0.55, dz + sg * 0.85, r + Math.PI + (R() - .5) * .9);
      if (R() < 0.15) addProp('bin', cx + 0.75, 0.3, dz + sg * 0.6);
    }
    if (R() < 0.3) filesTiles.push([x, y]);
  }
  // columnas en las esquinas de casilla de la planta abierta
  for (let y = 2; y < H - 1; y += 3) for (let x = 2; x < W - 1; x += 3) {
    const around = [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]];
    if (!around.every(([a, b]) => map.areaAt(a, b) === -1)) continue;
    if (map.wallBetween(x - 1, y - 1, x, y - 1) || map.wallBetween(x - 1, y, x, y) || map.wallBetween(x - 1, y - 1, x - 1, y) || map.wallBetween(x, y - 1, x, y)) continue;
    furniture.push({ k: 'pillar', x: x * T, z: y * T, r: 0 });
  }
  // cosas junto a las paredes de la planta abierta
  for (const [x, y, d] of wallSpots(openTiles)) {
    const roll = R();
    if (roll < 0.10) furniture.push({ k: 'cabinet', ...againstWall(x, y, d, 0.66, (R() - .5) * 1.5) });
    else if (roll < 0.14) furniture.push({ k: 'plant', ...againstWall(x, y, d, 0.8, (R() - .5) * 1.5) });
    else if (roll < 0.16) furniture.push({ k: 'cooler', ...againstWall(x, y, d, 0.5) });
    else if (roll < 0.21) furniture.push({ k: 'corkboard', ...againstWall(x, y, d, 0.15, (R() - .5)), y: 1.25 });
    else if (roll < 0.29) furniture.push({ k: 'poster', ...againstWall(x, y, d, 0.02, (R() - .5)), y: 1.6, v: ri(0, 5) });
    else if (roll < 0.305) furniture.push({ k: 'clock', ...againstWall(x, y, d, 0.05), y: 2.35 });
    else if (roll < 0.32 && nCopier < 5) {
      nCopier++;
      const f = { k: 'copier', ...againstWall(x, y, d, 0.8) }; furniture.push(f);
      if (nCopier <= 3) link(f, 'printer', -1);
    } else continue;
    useTile(x, y);
  }
  // carteles de salida sobre las puertas
  for (const dr of map.doorList) furniture.push({ k: 'exit', x: dr.x, z: dr.z, r: dr.axis === 'x' ? 0 : Math.PI / 2, y: DOOR_H + 0.25 });

  // tareas en escritorios
  shuffle(deskSpots);
  for (let i = 0; i < 6 && deskSpots.length; i++) { const f = deskSpots.pop(); if (f.variant === 'typewriter') f.variant = 'crt'; link(f, 'report', -1); }
  for (let i = 0; i < 5 && deskSpots.length; i++) { link(deskSpots.pop(), 'phone', -1); }
  const boss = computers.find(c => c.boss);
  if (boss) link(furniture.find(f => f.k === 'bossdesk'), 'report', boss.room);
  // cajas de expedientes
  shuffle(filesTiles);
  for (let i = 0; i < Math.min(10, Math.max(4, filesTiles.length)); i++) {
    const t = filesTiles[i % Math.max(1, filesTiles.length)] || [map.rooms[0].cx, map.rooms[0].cy];
    const [x, z] = tileCenter(t[0], t[1]);
    const p = addProp('files', x + (R() - .5) * 1.2, 0.3 + Math.floor(i / Math.max(1, filesTiles.length)) * 0.5, z + (R() > .5 ? 1.3 : -1.3), R() * 3);
    const tk = addTask('files', p.x, p.z, map.areaAt(t[0], t[1]));
    tk.prop = p.id;
  }

  // luces de techo
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!map.isFloor(x, y)) continue;
    const [lx, lz] = tileCenter(x, y);
    lights.push({ x: lx, z: lz, flicker: R() < 0.15 });
  }
  const floorTiles = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map.isFloor(x, y)) floorTiles.push([x, y]);

  const rc = map.rooms[0];
  map.spawn = { x: (rc.x + rc.w / 2) * T, z: (rc.y + rc.h / 2 + 0.6) * T };
  map.furniture = furniture;
  map.tasks = tasks;
  map.props = props;
  map.lights = lights;
  map.floorTiles = floorTiles;
}

// ---------- utilidades de navegación ----------
export function tileOf(x) { return Math.floor(x / TILE); }

export function roomNameAt(map, x, z) {
  const tx = tileOf(x), ty = tileOf(z);
  const a = map.areaAt(tx, ty);
  if (a === -1) {
    const ns = ty < H / 3 ? 'norte' : ty > H * 2 / 3 ? 'sur' : '';
    const eo = tx < W / 3 ? 'oeste' : tx > W * 2 / 3 ? 'este' : '';
    const zone = ns && eo ? `${ns}-${eo}` : (ns || eo || 'central');
    return `Planta abierta · zona ${zone}`;
  }
  if (a < 0) return '';
  return ROOM_NAMES[map.rooms[a].type];
}

// BFS sobre la rejilla, devuelve lista de casillas [x,y] (sin la inicial)
export function findPath(map, sx, sy, tx, ty) {
  if (!map.isFloor(sx, sy) || !map.isFloor(tx, ty)) return null;
  const prev = new Int32Array(W * H).fill(-1);
  const start = sy * W + sx, goal = ty * W + tx;
  prev[start] = start;
  const q = [start];
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    if (c === goal) break;
    const cx = c % W, cy = (c / W) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (prev[n] !== -1 || !map.passable(cx, cy, nx, ny)) continue;
      prev[n] = c; q.push(n);
    }
  }
  if (prev[goal] === -1) return null;
  const path = [];
  for (let c = goal; c !== start; c = prev[c]) path.push([c % W, (c / W) | 0]);
  return path.reverse();
}

// línea de visión 2D (paredes de la rejilla, ignora muebles)
export function lineOfSight(map, x1, z1, x2, z2) {
  const dx = x2 - x1, dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  const steps = Math.ceil(len / 0.2);
  let px = tileOf(x1), py = tileOf(z1);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const nx = tileOf(x1 + dx * t), ny = tileOf(z1 + dz * t);
    if (nx === px && ny === py) continue;
    if (nx !== px && ny !== py) {
      const ok = (map.passable(px, py, nx, py) && map.passable(nx, py, nx, ny)) ||
                 (map.passable(px, py, px, ny) && map.passable(px, ny, nx, ny));
      if (!ok) return false;
    } else if (!map.passable(px, py, nx, ny)) return false;
    px = nx; py = ny;
  }
  return true;
}

// rayo 3D contra suelo, techo y paredes (marcha a pasos). Devuelve {d, x,y,z, nx,ny,nz} o null
export function raycast3(map, ox, oy, oz, dx, dy, dz, maxD = 6) {
  const step = 0.12;
  let px = tileOf(ox), py = tileOf(oz);
  for (let d = step; d <= maxD; d += step) {
    const x = ox + dx * d, y = oy + dy * d, z = oz + dz * d;
    if (y <= 0.02) return { d, x, y: 0.02, z, nx: 0, ny: 1, nz: 0 };
    if (y >= WALL_H - 0.02) return { d, x, y: WALL_H - 0.02, z, nx: 0, ny: -1, nz: 0 };
    const tx = tileOf(x), ty = tileOf(z);
    if (tx !== px || ty !== py) {
      if (tx !== px && map.wallBetween(px, py, tx, py)) {
        const wx = Math.max(px, tx) * TILE;
        return { d, x: wx - Math.sign(tx - px) * 0.1, y, z, nx: -Math.sign(tx - px), ny: 0, nz: 0 };
      }
      if (ty !== py && map.wallBetween(tx, py, tx, ty)) {
        const wz = Math.max(py, ty) * TILE;
        return { d, x, y, z: wz - Math.sign(ty - py) * 0.1, nx: 0, ny: 0, nz: -Math.sign(ty - py) };
      }
      px = tx; py = ty;
    }
  }
  return null;
}
