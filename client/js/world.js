// Construye la oficina (render + física) a partir del mapa compartido
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { TILE, WALL_H, DOOR_H } from '/shared/map.js';
import * as TX from './textures.js';
import { ASSETS } from './assets.js';
import { Q, stdMat, lowerMat } from './quality.js';

// el mapa se trocea en celdas para que la cámara descarte lo que no ve (frustum + distancia)
const CELL = 12;
const cellKey = (x, z) => Math.floor(x / CELL) + ',' + Math.floor(z / CELL);

export const G = { WORLD: 1, PLAYER: 2, PROP: 4, REMOTE: 8, HAND: 16, GORE: 32 };

// Fase amplia propia: los cientos de cajas estáticas (paredes, muebles) se guardan una vez en una
// rejilla; en cada paso solo se consultan las celdas que tocan los cuerpos despiertos.
// (El SAP de cannon recorría y ordenaba todos los cuerpos en cada paso.)
const STATIC = CANNON.Body.STATIC, SLEEPING = CANNON.Body.SLEEPING;
class OfficeBroadphase extends CANNON.Broadphase {
  constructor(world) {
    super(); this.world = world; this.cell = 3;
    this.sgrid = new Map(); this.globals = []; this.staticCount = -1;
    this.dgrid = new Map(); this.dyn = []; this.stamp = 0;
  }
  setWorld(w) { this.world = w; }
  _range(aabb) {
    const c = this.cell, lo = aabb.lowerBound, hi = aabb.upperBound;
    return [Math.floor(lo.x / c), Math.floor(hi.x / c), Math.floor(lo.z / c), Math.floor(hi.z / c)];
  }
  _rebuild(world, n) {
    this.sgrid.clear(); this.globals.length = 0; this.staticCount = n;
    for (const b of world.bodies) {
      if (b.type !== STATIC) continue;
      b.updateAABB();
      const lo = b.aabb.lowerBound, hi = b.aabb.upperBound;
      if (!isFinite(lo.x) || !isFinite(hi.x) || !isFinite(lo.z) || !isFinite(hi.z) || hi.x - lo.x > 60 || hi.z - lo.z > 60) { this.globals.push(b); continue; }
      const [x0, x1, z0, z1] = this._range(b.aabb);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = x * 4096 + z; let l = this.sgrid.get(k); if (!l) this.sgrid.set(k, l = []); l.push(b);
      }
    }
  }
  collisionPairs(world, p1, p2) {
    const dyn = this.dyn; dyn.length = 0; let ns = 0;
    for (const b of world.bodies) {
      if (b.type === STATIC) { ns++; continue; }
      if (b.aabbNeedsUpdate) b.updateAABB();
      dyn.push(b);
    }
    if (ns !== this.staticCount) this._rebuild(world, ns);
    // dinámicos en una rejilla temporal
    const dg = this.dgrid; for (const l of dg.values()) l.length = 0;
    for (const b of dyn) {
      const [x0, x1, z0, z1] = this._range(b.aabb);
      b._bpR = [x0, x1, z0, z1];
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = x * 4096 + z; let l = dg.get(k); if (!l) dg.set(k, l = []); l.push(b);
      }
    }
    for (const a of dyn) {
      if (a.sleepState === SLEEPING) continue; // dormido contra estático/dormido: nunca hace falta
      const st = ++this.stamp, [x0, x1, z0, z1] = a._bpR;
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = x * 4096 + z;
        const sl = this.sgrid.get(k);
        if (sl) for (const b of sl) {
          if (b._bpS === st) continue; b._bpS = st;
          if (this.needBroadphaseCollision(a, b) && a.aabb.overlaps(b.aabb)) { p1.push(a); p2.push(b); }
        }
        const dl = dg.get(k);
        if (dl) for (const b of dl) {
          if (b === a || b._bpS === st) continue; b._bpS = st;
          if (b.sleepState !== SLEEPING && b.id < a.id) continue; // ese par ya lo añade b
          if (this.needBroadphaseCollision(a, b) && a.aabb.overlaps(b.aabb)) { p1.push(a); p2.push(b); }
        }
      }
      for (const b of this.globals) if (this.needBroadphaseCollision(a, b)) { p1.push(a); p2.push(b); }
    }
  }
  aabbQuery(world, aabb, result = []) {
    const st = ++this.stamp;
    if (this.staticCount < 0) this._rebuild(world, world.bodies.filter(b => b.type === STATIC).length);
    const [x0, x1, z0, z1] = this._range(aabb);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const sl = this.sgrid.get(x * 4096 + z);
      if (sl) for (const b of sl) { if (b._bpS === st) continue; b._bpS = st; if (b.aabb.overlaps(aabb)) result.push(b); }
    }
    for (const b of this.globals) result.push(b);
    for (const b of world.bodies) {
      if (b.type === STATIC) continue;
      if (b.aabbNeedsUpdate) b.updateAABB();
      if (b.aabb.overlaps(aabb)) result.push(b);
    }
    return result;
  }
}

// Matriz de colisiones dispersa: la de cannon (ArrayCollisionMatrix) se borra entera en cada paso
// y ocupa N²/2 casillas (~465.000 con ~965 cuerpos). Esta solo guarda los pares que se tocan.
class SparseCollisionMatrix {
  constructor() { this.s = new Set(); }
  key(bi, bj) { let i = bi.id, j = bj.id; if (j > i) { const t = i; i = j; j = t; } return i * 67108864 + j; }
  get(bi, bj) { return this.s.has(this.key(bi, bj)); }
  set(bi, bj, v) { const k = this.key(bi, bj); if (v) this.s.add(k); else this.s.delete(k); }
  reset() { this.s.clear(); }
  setNumObjects() { }
}

export function createPhysics() {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -20, 0) });
  world.broadphase = new OfficeBroadphase(world);
  world.collisionMatrix = new SparseCollisionMatrix();
  world.collisionMatrixPrevious = new SparseCollisionMatrix();
  world.allowSleep = true;
  world.defaultContactMaterial.friction = 0.4;
  world.defaultContactMaterial.restitution = 0.05;
  world.mats = {
    player: new CANNON.Material('player'),
    hand: new CANNON.Material('hand'),
  };
  world.addContactMaterial(new CANNON.ContactMaterial(world.mats.player, world.defaultMaterial, { friction: 0, restitution: 0 }));
  world.addContactMaterial(new CANNON.ContactMaterial(world.mats.hand, world.defaultMaterial, { friction: 0.9, restitution: 0 }));
  world.solver.iterations = Q.physIters;
  return world;
}

// -------------------------------------------------- generador de cajas con UV en metros
class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.i = []; }
  box(cx, cy, cz, sx, sy, sz, rot = 0, us = 1, vs = 1, worldV = false) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const c = Math.cos(rot), s = Math.sin(rot);
    const tr = (x, y, z) => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
    const trn = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
    const faces = [
      [[hx, 0, 0], [1, 0, 0], [0, 0, -1], hz, [0, 1, 0], hy],
      [[-hx, 0, 0], [-1, 0, 0], [0, 0, 1], hz, [0, 1, 0], hy],
      [[0, 0, hz], [0, 0, 1], [1, 0, 0], hx, [0, 1, 0], hy],
      [[0, 0, -hz], [0, 0, -1], [-1, 0, 0], hx, [0, 1, 0], hy],
      [[0, hy, 0], [0, 1, 0], [1, 0, 0], hx, [0, 0, -1], hz],
      [[0, -hy, 0], [0, -1, 0], [1, 0, 0], hx, [0, 0, 1], hz],
    ];
    for (const [ctr, nrm, U, hu, V, hv] of faces) {
      const base = this.p.length / 3;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const vertical = nrm[1] === 0;
      for (const [a, b] of corners) {
        const x = ctr[0] + U[0] * hu * a + V[0] * hv * b;
        const y = ctr[1] + U[1] * hu * a + V[1] * hv * b;
        const z = ctr[2] + U[2] * hu * a + V[2] * hv * b;
        this.p.push(...tr(x, y, z));
        this.n.push(...trn(...nrm));
        const u = (a + 1) * hu / us;
        const v = worldV && vertical ? (cy + y) / vs : (b + 1) * hv / vs;
        this.uv.push(u, v);
      }
      this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  quad(x, y, z, sx, sz, us = 1) { // suelo horizontal
    const base = this.p.length / 3;
    const pts = [[x, z + sz], [x + sx, z + sz], [x + sx, z], [x, z]];
    for (const [px, pz] of pts) { this.p.push(px, y, pz); this.n.push(0, 1, 0); this.uv.push(px / us, -pz / us); }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}


// -------------------------------------------------- muebles
// cajas: [mat, x,y,z, sx,sy,sz, noCollide, us, vs]   glb: [nombre, x,y,z, rotY, sx, sy, sz]
function parts(k, f) {
  const P = [], M = [];
  const add = (m, x, y, z, sx, sy, sz, nc = false, us, vs) => P.push([m, x, y, z, sx, sy, sz, nc, us, vs]);
  const glb = (n, x = 0, y = 0, z = 0, r = 0, sx = 1, sy = sx, sz = sx) => M.push([n, x, y, z, r, sx, sy, sz]);
  const crt = (x, y, z, s = 1) => { // monitor CRT beige de los 90 mirando a +z
    add('beige', x, y + .03 * s, z, .3 * s, .06 * s, .26 * s, true);
    add('beige', x, y + .25 * s, z, .42 * s, .36 * s, .34 * s, true);
    add('beige', x, y + .24 * s, z - .25 * s, .32 * s, .26 * s, .2 * s, true);
    add('screen', x, y + .26 * s, z + .171 * s, .33 * s, .26 * s, .005, true, .33 * s, .26 * s);
    add('dark', x + .15 * s, y + .1 * s, z + .171 * s, .02, .02, .004, true);
  };
  const keyboard = (x, y, z) => add('keyboard', x, y + .015, z, .46, .03, .17, true, .46, .17);
  const clutter = () => {
    const r = Math.random();
    if (r < .3) glb('papers', .55 + Math.random() * .2, .76, (Math.random() - .5) * .3, Math.random() * .6 - .3);
    else if (r < .45) glb('mug', -.6, .76, .15, Math.random() * 6);
    else if (r < .6) glb('tray', .62, .76, -.1, .1);
    else if (r < .68) glb('ashtray', -.55, .76, .2);
    if (Math.random() < .25) glb('binder', -.75, .76, -.25, .2);
  };
  switch (k) {
    case 'workstation':
      glb('desk', 0, 0, 0, 0, 1, 1, 1);
      if (f.variant === 'typewriter') glb('typewriter', 0, .76, .02, 0);
      else { crt(0, .76, -.12); keyboard(0, .76, .22); }
      if (f.task == null) clutter();
      add('colbox', 0, .38, 0, 1.82, .76, .84);
      break;
    case 'bossdesk':
      glb('desk', 0, 0, 0, 0, 1.25, 1.05, 1.2);
      crt(-.5, .8, -.15); keyboard(-.5, .8, .22);
      glb('typewriter2', .55, .8, 0, -.3);
      glb('papers2', .1, .8, .1, .4);
      add('colbox', 0, .4, 0, 2.28, .8, 1.0);
      break;
    case 'table': glb('table', 0, 0, 0, 0, 1, 1, 1.4); add('colbox', 0, .38, 0, 1.9, .76, .97); break;
    case 'reception':
      add('wood', 0, .55, 0, 2.6, 1.1, .7); add('dark', 0, 1.12, .05, 2.7, .04, .85, true);
      crt(.6, 1.14, -.1, .9); glb('papers', -.6, 1.14, 0, .3); glb('mug', -.2, 1.14, .1);
      break;
    case 'elevator': add('steel', 0, 1.15, 0, 1.7, 2.3, .1); add('dark', 0, 1.15, .06, .02, 2.25, .02, true); add('red', .95, 1.3, .03, .08, .12, .05, true); break;
    case 'plant': glb('plant', 0, 0, 0, Math.random() * 6); add('colbox', 0, .4, 0, .5, .8, .5); break;
    case 'armchair': glb('armchair', 0, 0, 0, 0); add('colbox', 0, .45, 0, .8, .9, .85); break;
    case 'cooler': glb('cooler', 0, 0, 0, 0); add('colbox', 0, .67, 0, .55, 1.35, .45); break;
    case 'cabinet': glb('cabinet', 0, 0, 0, 0); add('colbox', 0, .67, 0, .55, 1.35, .66); break;
    case 'mainframe': case 'mainframe2': glb(k, 0, 0, 0, 0); add('colbox', 0, .95, 0, .72, 1.9, .58); break;
    case 'corkboard': glb('corkboard', 0, (f.y ?? 1.2) - .48, 0, 0); break;
    case 'clock': glb('clock', 0, (f.y ?? 2.3) - .18, 0, 0); break;
    case 'exit': glb('exit', 0, f.y ?? 2.5, 0, 0); glb('exit', 0, f.y ?? 2.5, 0, Math.PI); break;
    case 'poster': add('poster' + ((f.v ?? 0) % 6), 0, f.y ?? 1.6, 0, .55, .75, .01, true, .55, .75); break;
    case 'copier':
      if (f.task != null) { add('colbox', 0, .48, 0, 1.0, .96, .66); break; } // la monta stations.js, con tapa y papeles
      add('beige', 0, .45, 0, 1.0, .9, .66); add('beige2', 0, .93, -.05, 1.0, .06, .56);
      add('dark', -.2, .97, .2, .4, .03, .14, true); add('paper', .62, .7, 0, .26, .02, .32, true);
      add('beige2', .55, .66, 0, .14, .04, .4, true); add('red', -.38, .97, .24, .04, .02, .03, true);
      add('dark', 0, .3, .335, .9, .02, .01, true);
      break;
    case 'counter':
      add('wood', 0, .45, 0, 1.9, .9, .7); add('white', 0, .92, 0, 1.95, .04, .74, true);
      if (f.task == null) { glb('coffee', -.45, .94, -.05, 0); glb('mug', .1, .94, .1); glb('mug', .25, .94, .05, 2); add('white', .5, 1.09, -.05, .5, .3, .35); }
      add('colbox', 0, .5, 0, 1.95, 1.0, .74);
      break;
    case 'fridge': add('white', 0, .9, 0, .8, 1.8, .75); add('dark', .33, 1.1, .38, .03, .5, .03, true); break;
    case 'toilet': add('ceramic', 0, .22, -.3, .45, .45, .6); add('ceramic', 0, .55, -.6, .45, .4, .18); break;
    case 'stall': for (const sx of [-1, 1]) add('metal', sx * .72, 1.05, 0, .05, 1.9, 1.4); break;
    case 'sink': add('ceramic', 0, .85, 0, .65, .2, .5); add('dark', 0, .4, 0, .5, .75, .45); add('mirror', 0, 1.55, -.22, .8, .7, .02, true); break;
    case 'shelf':
      add('metal', 0, 1.0, 0, 1.6, 2.0, .45);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if (Math.random() < .7) add(Math.random() < .3 ? 'crateB' : 'cardboard', -.5 + j * .5, .25 + i * .48, .05, .4, .3, .35, true);
      break;
    case 'pillar': add('wall', 0, WALL_H / 2, 0, .62, WALL_H, .62, false, 3, WALL_H); break;
    case 'breaker': if (f.task != null) { add('colbox', 0, 1.4, 0, .6, .8, .2); break; } add('metal', 0, 1.4, 0, .6, .8, .2); add('label_peligro', 0, 1.4, .105, .5, .3, .01, true); add('red', .2, 1.7, .11, .06, .06, .03, true); break;
  }
  return [P, M];
}

// -------------------------------------------------- construcción
const SOFT_FLOOR = new Set(['cafeteria', 'banos', 'almacen', 'servidores']);

export function buildWorld(map, scene, physics) {
  const T = TILE;
  const group = new THREE.Group();
  scene.add(group);
  const disposables = [];
  const statics = [];

  const std = (o) => { if (!Q.bump) { delete o.bumpMap; delete o.bumpScale; } return stdMat(o); };
  const carpetMap = TX.carpetTexture(), carpetBump = TX.carpetBump(), wallMap = TX.wallTexture(), wallBump = TX.wallBump();
  const mats = {
    wall: std({ map: wallMap, bumpMap: wallBump, bumpScale: 1.2, roughness: .92 }),
    carpet: std({ map: carpetMap, bumpMap: carpetBump, bumpScale: 2, roughness: 1 }),
    lino: std({ map: TX.linoTexture(), roughness: .45 }),
    ceiling: std({ map: TX.ceilingTexture(), roughness: 1 }),
    wood: std({ map: TX.woodTexture(), roughness: .65 }),
    beige: std({ map: TX.beigeTexture(), roughness: .55 }),
    beige2: std({ color: 0x9d9378, roughness: .6 }),
    keyboard: std({ map: TX.keyboardTexture(), roughness: .6 }),
    metal: std({ color: 0x6d7275, roughness: .55, metalness: .4 }),
    steel: std({ color: 0x9aa0a3, roughness: .3, metalness: .8 }),
    frame: std({ color: 0xbfbcb2, roughness: .4, metalness: .5 }),
    blinds: std({ map: TX.blindsTexture(), roughness: .7 }),
    dark: std({ color: 0x1b1c1e, roughness: .6 }),
    white: std({ color: 0xd8d4c8, roughness: .5 }),
    ceramic: std({ color: 0xe0ddd5, roughness: .15 }),
    paper: std({ color: 0xe8e4d8, roughness: .9 }),
    mirror: std({ color: 0x223038, roughness: .05, metalness: 1 }),
    red: std({ color: 0x300000, emissive: 0xff1a0a, emissiveIntensity: 2 }),
    cardboard: std({ map: TX.cardboardTexture(), roughness: .9 }),
    crateB: std({ color: 0x1f4fa8, roughness: .5 }),
    screen: std({ map: TX.screenTexture('sheet'), emissiveMap: TX.screenTexture('sheet'), emissive: 0xffffff, emissiveIntensity: .9, roughness: .2 }),
    label_peligro: std({ map: TX.labelTexture('PELIGRO', '#e6c21a', '#000'), roughness: .8 }),
  };
  for (let i = 0; i < 6; i++) mats['poster' + i] = std({ map: TX.posterTexture(i), roughness: .85 });
  [carpetMap, carpetBump, wallMap, wallBump].forEach(t => t.repeat.set(1, 1));
  Object.values(mats).forEach(m => disposables.push(m));
  const geos = {}; // "material|celda" -> Geo
  const cellGeo = (k, x, z) => { const key = k + '|' + cellKey(x, z); return geos[key] || (geos[key] = new Geo()); };
  const proxies = {};
  const geo = (k) => proxies[k] || (proxies[k] = {
    box: (cx, cy, cz, ...r) => cellGeo(k, cx, cz).box(cx, cy, cz, ...r),
    quad: (x, y, z, sx, sz, us) => cellGeo(k, x + sx / 2, z + sz / 2).quad(x, y, z, sx, sz, us),
  });
  const glbList = {}; // nombre -> [Matrix4]
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s4 = new THREE.Vector3(), p4 = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

  const addStatic = (x, y, z, sx, sy, sz, rot = 0) => {
    const b = new CANNON.Body({ mass: 0, type: CANNON.Body.STATIC, collisionFilterGroup: G.WORLD, material: physics.defaultMaterial });
    b.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
    b.position.set(x, y, z);
    b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), rot);
    physics.addBody(b); statics.push(b);
  };

  // suelos
  for (const [tx, ty] of map.floorTiles) {
    const a = map.areaAt(tx, ty);
    const soft = a >= 0 && SOFT_FLOOR.has(map.rooms[a].type);
    geo(soft ? 'lino' : 'carpet').quad(tx * T, 0, ty * T, T, T, soft ? 2.4 : 1);
  }
  const floorBody = new CANNON.Body({ mass: 0, collisionFilterGroup: G.WORLD, material: physics.defaultMaterial });
  floorBody.addShape(new CANNON.Plane());
  floorBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  physics.addBody(floorBody); statics.push(floorBody);
  const ceilBody = new CANNON.Body({ mass: 0, collisionFilterGroup: G.WORLD, material: physics.defaultMaterial });
  ceilBody.addShape(new CANNON.Plane());
  ceilBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), Math.PI / 2);
  ceilBody.position.y = WALL_H;
  physics.addBody(ceilBody); statics.push(ceilBody);
  // falso techo (placas de 60 cm alineadas con las luminarias)
  for (const [tx, ty] of map.floorTiles) {
    const x = tx * T, z = ty * T, ceil = cellGeo('ceiling', x + T / 2, z + T / 2), base = ceil.p.length / 3;
    for (const [px, pz] of [[x, z], [x + T, z], [x + T, z + T], [x, z + T]]) { ceil.p.push(px, WALL_H, pz); ceil.n.push(0, -1, 0); ceil.uv.push((px + .3) / 1.2, pz / 1.2); }
    ceil.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  // paredes (y ventanas con persianas en las fachadas)
  const TH = 0.2;
  const outerSide = (w) => {
    if (w.z1 === w.z2) return w.z1 <= 0 ? [0, 1] : [0, -1];
    return w.x1 <= 0 ? [1, 0] : [-1, 0];
  };
  for (const w of map.walls) {
    const horiz = w.z1 === w.z2;
    const len = Math.hypot(w.x2 - w.x1, w.z2 - w.z1) + TH;
    const cx = (w.x1 + w.x2) / 2, cz = (w.z1 + w.z2) / 2;
    const sx = horiz ? len : TH, sz = horiz ? TH : len;
    geo('wall').box(cx, WALL_H / 2, cz, sx, WALL_H, sz, 0, 3, WALL_H, true);
    addStatic(cx, WALL_H / 2, cz, sx, WALL_H, sz);
    if (w.outer) {
      const [nx, nz] = outerSide(w);
      const n = Math.round((len - TH) / T);
      for (let i = 0; i < n; i++) {
        if (Math.random() < .15) continue;
        const t = (i + .5) * T;
        const x = horiz ? w.x1 + t : w.x1 + nx * (TH / 2 + .005), z = horiz ? w.z1 + nz * (TH / 2 + .005) : w.z1 + t;
        const r = horiz ? 0 : Math.PI / 2;
        geo('blinds').box(x, 1.6, z, 2.3, 1.45, .01, r, 2.3, 1.45);
        const fx = (dx, dy, sxx, syy) => geo('frame').box(x + (horiz ? dx : nx * .02), 1.6 + dy, z + (horiz ? nz * .02 : dx), horiz ? sxx : .05, syy, horiz ? .05 : sxx);
        fx(0, .76, 2.42, .07); fx(0, -.76, 2.42, .07); fx(-1.18, 0, .07, 1.55); fx(1.18, 0, .07, 1.55); fx(0, 0, .04, 1.45);
        geo('white').box(x + nx * .08, .83, z + nz * .08, horiz ? 2.5 : .16, .04, horiz ? .16 : 2.5);
      }
    }
  }
  // marcos de puerta (hueco de 1.4 m)
  const OPEN = 1.4, post = (T - OPEN) / 2;
  for (const d of map.doorList) {
    const ax = d.axis === 'x';
    for (const s of [-1, 1]) {
      const off = s * (OPEN / 2 + post / 2);
      const x = d.x + (ax ? off : 0), z = d.z + (ax ? 0 : off);
      const sx = ax ? post : TH, sz = ax ? TH : post;
      geo('wall').box(x, WALL_H / 2, z, sx, WALL_H, sz, 0, 3, WALL_H, true);
      addStatic(x, WALL_H / 2, z, sx, WALL_H, sz);
      geo('wood').box(d.x + (ax ? s * (OPEN / 2 + .03) : 0), DOOR_H / 2, d.z + (ax ? 0 : s * (OPEN / 2 + .03)), ax ? .06 : TH + .05, DOOR_H, ax ? TH + .05 : .06);
    }
    const lh = WALL_H - DOOR_H;
    geo('wall').box(d.x, DOOR_H + lh / 2, d.z, ax ? OPEN : TH, lh, ax ? TH : OPEN, 0, 3, WALL_H, true);
    addStatic(d.x, DOOR_H + lh / 2, d.z, ax ? OPEN : TH, lh, ax ? TH : OPEN);
    geo('wood').box(d.x, DOOR_H + .03, d.z, ax ? OPEN + .12 : TH + .05, .06, ax ? TH + .05 : OPEN + .12);
  }

  // muebles
  for (const f of map.furniture) {
    const c = Math.cos(f.r), s = Math.sin(f.r);
    const [P, Mg] = parts(f.k, f);
    const hasColbox = P.some(p => p[0] === 'colbox');
    for (const [m, x, y, z, sx, sy, sz, nc, us, vs] of P) {
      const wx = f.x + x * c + z * s, wz = f.z - x * s + z * c;
      if (m !== 'colbox') {
        if (us) geo(m).box(wx, y, wz, sx, sy, sz, f.r, us, vs);
        else if (m === 'wall') geo(m).box(wx, y, wz, sx, sy, sz, f.r, 3, WALL_H, true);
        else geo(m).box(wx, y, wz, sx, sy, sz, f.r);
      }
      const collides = hasColbox ? m === 'colbox' : !nc;
      if (collides) addStatic(wx, y, wz, sx, sy, sz, f.r);
    }
    for (const [n, x, y, z, r, sx, sy, sz] of Mg) {
      if (!ASSETS.prop?.[n]) continue;
      p4.set(f.x + x * c + z * s, y, f.z - x * s + z * c);
      q4.setFromAxisAngle(Y, f.r + r);
      (glbList[n] || (glbList[n] = [])).push(new THREE.Matrix4().compose(p4, q4, s4.set(sx, sy, sz)));
    }
  }
  // atrezo GLB instanciado
  // (todo el atrezo es estático: se fusiona en una malla por celda y material -> pocas llamadas de dibujo)
  const SMALL = new Set(['papers', 'papers2', 'mug', 'ashtray', 'tray', 'binder', 'clock', 'exit']);
  const DECOR = new Set(['papers', 'papers2', 'mug', 'ashtray', 'tray', 'binder']);
  // Los materiales de color liso (sin textura, sin brillo propio, opacos) se juntan en uno solo
  // con el color por vértice: así cada celda se dibuja con muy pocas llamadas.
  const batches = new Map(); // clave -> { mat, cast, items: [[geometry, matrix|null, color|null]] }
  const vcMats = {};
  const isPlain = (m) => !m.map && !m.transparent && !m.alphaMap && !(m.emissive && m.emissive.getHex() !== 0 && m.emissiveIntensity > 0);
  // dos variantes: mate y metálico/brillante (en calidad baja, una sola)
  const vcKey = (m) => Q.lambert ? 'vc' : ((m.metalness ?? 0) > .15 || (m.roughness ?? 1) < .3 ? 'vcShiny' : 'vcMatte');
  const vcMat = (m) => {
    const k = vcKey(m);
    return vcMats[k] || (vcMats[k] = stdMat(k === 'vcShiny' ? { vertexColors: true, roughness: .3, metalness: .3 } : { vertexColors: true, roughness: .65, metalness: 0 }));
  };
  const addBatch = (cell, mat, cast, geometry, matrix) => {
    const plain = isPlain(mat);
    const key = cell + '|' + (plain ? vcKey(mat) : mat.uuid + '|' + cast);
    let b = batches.get(key);
    if (!b) batches.set(key, b = { mat: plain ? vcMat(mat) : mat, cast, items: [] });
    b.cast ||= cast;
    b.items.push([geometry, matrix, plain ? mat.color : null]);
  };
  for (const [n, list] of Object.entries(glbList)) {
    if (!Q.smallProps && DECOR.has(n)) continue;
    const cast = !SMALL.has(n) && Q.propShadows;
    for (const part of ASSETS.prop[n]) {
      for (const m of list) addBatch(cellKey(m.elements[12], m.elements[14]), part.material, cast, part.geometry, m);
    }
  }
  // zona de entrega del archivo: línea pintada en el suelo (solo se ve si hay luz)
  const ring = new THREE.Mesh(new THREE.RingGeometry(map.archive.radius - .12, map.archive.radius, 48),
    stdMat({ color: 0x9a7f22, roughness: .9, transparent: true, opacity: .8, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(map.archive.x, .02, map.archive.z);
  group.add(ring);
  disposables.push(ring.geometry, ring.material);

  for (const [key, g] of Object.entries(geos)) {
    const [k, cell] = key.split('|');
    const cast = !['carpet', 'lino', 'ceiling', 'screen', 'red', 'blinds'].includes(k);
    const mat = mats[k] || mats.metal;
    if (k !== 'screen' && isPlain(mat)) { addBatch(cell, mat, cast, g.build(), null); continue; }
    const mesh = new THREE.Mesh(g.build(), mat);
    mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.castShadow = cast;
    group.add(mesh);
    disposables.push(mesh.geometry);
  }
  for (const b of batches.values()) {
    const mesh = new THREE.Mesh(mergeStatic(b.items), b.mat);
    mesh.castShadow = b.cast; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    group.add(mesh); disposables.push(mesh.geometry);
  }
  Object.values(vcMats).forEach(m => disposables.push(m));

  // -------------------------------------------------- luces
  const fixtures = map.lights.map(l => ({ ...l, b: 1, broken: Math.random() < .12, ph: Math.random() * 100 }));
  const panelGeo = new THREE.BoxGeometry(1.2, .04, .6);
  const panelMat = new THREE.MeshBasicMaterial({ map: TX.lightPanelTexture() });
  const panels = new THREE.InstancedMesh(panelGeo, panelMat, fixtures.length);
  const col = new THREE.Color();
  fixtures.forEach((f, i) => { m4.makeTranslation(f.x, WALL_H - .015, f.z); panels.setMatrixAt(i, m4); panels.setColorAt(i, col.setRGB(1, 1, 1)); });
  panels.computeBoundingSphere();
  group.add(panels);
  disposables.push(panelGeo, panelMat);

  const pool = [];
  for (let i = 0; i < Q.lights; i++) {
    const L = new THREE.PointLight(0xfff0c8, 0, 12, 1.5);
    group.add(L); pool.push(L);
  }
  const hemi = new THREE.HemisphereLight(0xfff1c8, 0x3a3020, .5);
  group.add(hemi);

  let power = true;
  const state = { time: 0 };

  function update(dt, camPos, monsterPos, frustum) {
    state.time += dt;
    const t = state.time;
    for (let i = 0; i < fixtures.length; i++) {
      const f = fixtures[i];
      let b = power && !f.broken ? 1 : 0;
      if (f.broken && power && Math.sin(t * 0.7 + f.ph) > 0.9) b = Math.random() < .5 ? .8 : 0; // fluorescente moribundo
      if (b > 0 && f.flicker) b *= (Math.sin(t * 13 + f.ph) > -.6 ? 1 : 0.1) * (Math.random() < .03 ? 0 : 1);
      if (monsterPos && b > 0) {
        const d = Math.hypot(f.x - monsterPos.x, f.z - monsterPos.z);
        if (d < 6) b = 0;
        else if (d < 13) b *= Math.random() < (13 - d) / 10 ? 0.05 : 1;
      }
      if (f.forcedOff > t) b = 0;
      f.b = b;
      panels.setColorAt(i, col.setRGB(.1 + b * 1.1, .1 + b * 1.08, .09 + b * .95));
    }
    panels.instanceColor.needsUpdate = true;
    // asignar luces reales a las lámparas encendidas más cercanas
    const near = [];
    for (const f of fixtures) if (f.b > 0.05) near.push([f, (f.x - camPos.x) ** 2 + (f.z - camPos.z) ** 2]);
    near.sort((a, b) => a[1] - b[1]);
    pool.forEach((L, i) => {
      const n = near[i];
      if (!n || n[1] > 400) { L.intensity = 0; return; }
      L.position.set(n[0].x, WALL_H - .3, n[0].z);
      L.intensity = n[0].b * 7;
    });
    // la luz ambiental baja cuando el monstruo está cerca o se va la luz
    let amb = power ? .5 : .04;
    if (monsterPos && power) amb *= Math.min(1, .25 + Math.hypot(camPos.x - monsterPos.x, camPos.z - monsterPos.z) / 18);
    hemi.intensity += (amb - hemi.intensity) * Math.min(1, dt * 3);
    hemi.color.setHex(power ? 0xfff1c8 : 0x401010);
    // sillas instanciadas
    updateInstancedProps(camPos, frustum);
  }

  function setPower(on) {
    power = on;
    const tx = on ? TX.screenTexture('sheet') : TX.screenTexture('off');
    mats.screen.map = tx; mats.screen.emissiveMap = tx; mats.screen.needsUpdate = true;
  }
  function screensFace(on) {
    if (!power) return;
    const tx = on ? TX.screenTexture('face') : TX.screenTexture('sheet');
    mats.screen.map = tx; mats.screen.emissiveMap = tx; mats.screen.emissiveIntensity = on ? 2 : .9; mats.screen.needsUpdate = true;
  }
  function lightsOff(x, z, radius, until) {
    for (const f of fixtures) if (Math.hypot(f.x - x, f.z - z) < radius) f.forcedOff = until;
  }

  // -------------------------------------------------- objetos físicos
  const props = map.props.map(p => makeProp(p, physics, group, disposables));
  const chairs = props.filter(p => p.k === 'chair');
  const chairIM = (ASSETS.prop?.chair || []).map(part => {
    const im = new THREE.InstancedMesh(part.geometry, part.material, Math.max(1, chairs.length));
    im.count = chairs.length; im.frustumCulled = false; im.castShadow = Q.propShadows; im.receiveShadow = true;
    group.add(im); return im;
  });
  // solo se dibujan las sillas cercanas que entran en cámara (antes, las 200+ siempre)
  const CHAIR_OFF = new THREE.Vector3(0, -.5, 0), _p = new THREE.Vector3(), _cs = new THREE.Sphere(new THREE.Vector3(), .8);
  const far2 = (Q.far + 1) ** 2;
  function updateInstancedProps(camPos, frustum) {
    let n = 0;
    for (let i = 0; i < chairs.length; i++) {
      const m = chairs[i].mesh;
      if (camPos) {
        const dx = m.position.x - camPos.x, dz = m.position.z - camPos.z;
        if (dx * dx + dz * dz > far2) continue;
        if (frustum && !frustum.intersectsSphere(_cs.set(_cs.center.copy(m.position), .8))) continue;
      }
      _p.copy(CHAIR_OFF).applyQuaternion(m.quaternion).add(m.position);
      m4.compose(_p, m.quaternion, s4.set(1, 1, 1));
      for (const im of chairIM) im.setMatrixAt(n, m4);
      n++;
    }
    for (const im of chairIM) { im.count = n; im.instanceMatrix.needsUpdate = true; }
  }
  updateInstancedProps();

  function dispose() {
    scene.remove(group);
    statics.forEach(b => physics.removeBody(b));
    props.forEach(p => physics.removeBody(p.body));
    disposables.forEach(d => d.dispose?.());
  }

  return { group, update, setPower, screensFace, lightsOff, props, fixtures, dispose, isPowered: () => power, statics, timeNow: () => state.time };
}

// -------------------------------------------------- props dinámicos
const propMats = {};
function propMat(k) {
  if (propMats[k]) return propMats[k];
  if (k === 'files') return propMats[k] = stdMat({ map: TX.labelTexture('EXPEDIENTES', '#c9a43a', '#2a1a0a'), roughness: .9 });
  if (k === 'box') return propMats[k] = stdMat({ map: TX.cardboardTexture(), roughness: .9 });
  if (k === 'crateB') return propMats[k] = stdMat({ color: 0x1f4fa8, roughness: .45 });
  if (k === 'crateR') return propMats[k] = stdMat({ color: 0xa82a1f, roughness: .45 });
  if (k === 'bin') return propMats[k] = stdMat({ color: 0x2b2f33, roughness: .6 });
}

function makeProp(p, physics, group, disposables) {
  const body = new CANNON.Body({ mass: 1, collisionFilterGroup: G.PROP, collisionFilterMask: G.WORLD | G.PLAYER | G.PROP | G.REMOTE | G.HAND | G.GORE,
    linearDamping: .05, angularDamping: .1, sleepSpeedLimit: .2, sleepTimeLimit: .6 });
  const mesh = new THREE.Group();
  const variant = p.k === 'box' ? ['box', 'crateB', 'crateR'][p.id % 3] : p.k;
  const mat = propMat(variant);
  const shape = (sx, sy, sz, x, y, z) => body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)), new CANNON.Vec3(x, y, z));
  const vis = (sx, sy, sz, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z); m.castShadow = Q.propShadows; m.receiveShadow = true; mesh.add(m);
    disposables.push(m.geometry);
  };
  const add = (sx, sy, sz, x, y, z) => { shape(sx, sy, sz, x, y, z); vis(sx, sy, sz, x, y, z); };
  if (p.k === 'chair') { // silla de oficina con ruedas (malla GLB instanciada)
    shape(.5, .1, .5, 0, 0, 0); shape(.46, .45, .08, 0, .33, -.24); shape(.07, .36, .07, 0, -.22, 0); shape(.62, .06, .62, 0, -.44, 0);
    body.mass = 7;
  } else if (p.k === 'box' && variant !== 'box') { // caja de plástico abierta (azul o roja)
    shape(.55, .32, .4, 0, 0, 0);
    vis(.55, .03, .4, 0, -.145, 0); vis(.55, .3, .025, 0, 0, .19); vis(.55, .3, .025, 0, 0, -.19); vis(.025, .3, .4, .27, 0, 0); vis(.025, .3, .4, -.27, 0, 0);
    body.mass = 2;
  }
  else if (p.k === 'box') { add(.5, .4, .42, 0, 0, 0); body.mass = 3; }
  else if (p.k === 'bin') { add(.34, .45, .34, 0, 0, 0); body.mass = 1.5; }
  else if (p.k === 'files') { add(.55, .36, .4, 0, 0, 0); body.mass = 4; }
  body.updateMassProperties();
  body.position.set(p.x, p.y, p.z);
  body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), p.r);
  physics.addBody(body);
  mesh.position.set(p.x, p.y, p.z); mesh.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
  if (p.k !== 'chair') group.add(mesh);
  const prop = { id: p.id, k: p.k, body, mesh, home: { x: p.x, y: p.y + .3, z: p.z, r: p.r }, owner: null, target: null, lastSent: 0 };
  body.prop = prop;
  return prop;
}

// une copias transformadas de varias geometrías en una sola (solo posición, normal y uv)
const WHITE = new THREE.Color(1, 1, 1);
function mergeStatic(items) {
  let nv = 0, ni = 0;
  for (const [g] of items) { const c = g.attributes.position.count; nv += c; ni += g.index ? g.index.count : c; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const hasCol = items.some(it => it[2]), col = hasCol ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const [g, m, color] of items) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, c = P.count;
    if (m) nm.getNormalMatrix(m);
    for (let i = 0; i < c; i++) {
      const o = (vo + i) * 3;
      v.fromBufferAttribute(P, i); if (m) v.applyMatrix4(m); pos[o] = v.x; pos[o + 1] = v.y; pos[o + 2] = v.z;
      if (N) { v.fromBufferAttribute(N, i); if (m) v.applyMatrix3(nm).normalize(); nor[o] = v.x; nor[o + 1] = v.y; nor[o + 2] = v.z; }
      if (col) { const cc = color || WHITE; col[o] = cc.r; col[o + 1] = cc.g; col[o + 2] = cc.b; }
      if (U) { uv[(vo + i) * 2] = U.getX(i); uv[(vo + i) * 2 + 1] = U.getY(i); }
    }
    if (g.index) { const I = g.index; for (let i = 0; i < I.count; i++) idx[io + i] = I.getX(i) + vo; io += I.count; }
    else { for (let i = 0; i < c; i++) idx[io + i] = vo + i; io += c; }
    vo += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
