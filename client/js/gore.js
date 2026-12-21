// Gore: partículas de sangre con física simple, manchas en suelo/paredes/techo,
// desmembramiento con trozos físicos que sangran, vísceras y sangre en pantalla.
import * as THREE from 'three';
import { Q, stdMat } from './quality.js';
import * as CANNON from 'cannon-es';
import { WALL_H, tileOf } from '/shared/map.js';
import { bloodSplatTexture } from './textures.js';
import { G } from './world.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const MAXP = Q.particles, MAXD = Q.decals, MAXGIB = Q.gibs;

export class Gore {
  constructor(scene, physics, map) {
    this.scene = scene; this.physics = physics; this.map = map;
    // partículas
    this.pGeo = Q.lambert ? new THREE.OctahedronGeometry(1, 0) : new THREE.SphereGeometry(1, 5, 4);
    this.pMat = stdMat({ color: 0x5a0000, roughness: .75, emissive: 0x220000 });
    this.particles = new THREE.InstancedMesh(this.pGeo, this.pMat, MAXP);
    this.particles.frustumCulled = false;
    this.p = []; for (let i = 0; i < MAXP; i++) this.p.push({ alive: false, pos: V(), vel: V(), size: 0, life: 0 });
    this.pi = 0;
    // manchas
    const tex = bloodSplatTexture();
    this.dMat = stdMat({ color: 0x4a0000, alphaMap: tex, transparent: true, depthWrite: false, roughness: .12, metalness: .2,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.dMat, MAXD);
    this.decals.frustumCulled = false;
    this.decals.count = 0; this.di = 0; this.dTotal = 0;
    this.growing = [];
    // vísceras
    this.gMat = stdMat({ color: 0x5c0a0a, roughness: .35, emissive: 0x120000 });
    this.gibs = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), this.gMat, MAXGIB);
    this.gibs.frustumCulled = false;
    this.g = []; for (let i = 0; i < MAXGIB; i++) this.g.push({ alive: false, pos: V(), vel: V(), rot: new THREE.Euler(), size: 0, rest: false });
    this.gi = 0;
    this.particles.count = 0; this.gibs.count = 0;
    scene.add(this.particles, this.decals, this.gibs);
    this.chunks = [];
    this.emitters = [];
    this.fleshMat = stdMat({ color: 0x7a0808, roughness: .3, emissive: 0x220000 });
    this.skinMat = stdMat({ color: 0x77777a, roughness: .5 });
    this.boneMat = stdMat({ color: 0xe8dfc8, roughness: .5 });
    this.stumpGeo = new THREE.SphereGeometry(1, 10, 8);
    this.boneGeo = new THREE.CylinderGeometry(1, .8, 1, 6);
    this.corpses = [];
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = V();
  }

  spray(pos, dir, n = 40, speed = 6, spread = .6, size = .035) {
    for (let i = 0; i < n; i++) {
      const p = this.p[this.pi]; this.pi = (this.pi + 1) % MAXP;
      p.alive = true; p.pos.copy(pos);
      p.vel.copy(dir).add(V((Math.random() - .5) * spread * 2, (Math.random() - .5) * spread * 2, (Math.random() - .5) * spread * 2))
        .normalize().multiplyScalar(speed * (.3 + Math.random() * .9));
      p.size = size * (.5 + Math.random());
      p.life = 4;
    }
  }

  gib(pos, n = 20, speed = 7) {
    for (let i = 0; i < n; i++) {
      const g = this.g[this.gi]; this.gi = (this.gi + 1) % MAXGIB;
      g.alive = true; g.rest = false; g.pos.copy(pos);
      g.vel.set((Math.random() - .5) * 2, Math.random() * 1.3, (Math.random() - .5) * 2).normalize().multiplyScalar(speed * (.3 + Math.random()));
      g.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      g.size = .03 + Math.random() * .06;
    }
  }

  decal(pos, normal, size) {
    const i = this.di; this.di = (this.di + 1) % MAXD; this.dTotal++;
    this.decals.count = Math.min(MAXD, this.dTotal);
    this._q.setFromUnitVectors(V(0, 0, 1), normal);
    const spin = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.random() * Math.PI * 2);
    this._q.multiply(spin);
    const p = pos.clone().addScaledVector(normal, 0.004 + (this.dTotal % 50) * 0.0002);
    this._m.compose(p, this._q, this._s.set(size, size, 1));
    this.decals.setMatrixAt(i, this._m);
    this.decals.instanceMatrix.needsUpdate = true;
    return i;
  }

  pool(pos, maxSize, dur = 8) { // charco que crece
    const i = this.decal(V(pos.x, 0.005, pos.z), V(0, 1, 0), 0.2);
    this.growing.push({ i, pos: V(pos.x, 0.006, pos.z), size: .2, max: maxSize, rate: (maxSize - .2) / dur, q: this._q.clone() });
  }

  // ---------------------------------------------------------------- despiece del personaje
  // Hornea la malla con esqueleto en su pose actual y la separa en trozos (cabeza, torso, brazos, piernas).
  createCorpse(charMesh) {
    const baked = charMesh.bake();
    const pivot = baked.joints.waist.clone();
    const group = new THREE.Group(); group.position.copy(pivot);
    this.scene.add(group);
    // el cadáver conserva la ropa del personaje (misma textura), algo más oscuro y ensangrentado
    let mat = this.skinMat;
    if (charMesh.corpseMat) { mat = charMesh.corpseMat.clone(); mat.color = new THREE.Color(0xb89a94); }
    const corpse = { group, pieces: {}, bleeders: [], pivot, mat };
    for (const k of ['head', 'torsoU', 'torsoL', 'armL', 'armR', 'legL', 'legR']) {
      const b = baked[k]; if (!b) continue;
      const mesh = new THREE.Mesh(b.geometry, mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.position.copy(b.center).sub(pivot);
      group.add(mesh);
      corpse.pieces[k] = { k, mesh, joint: (b.joint || pivot).clone().sub(pivot), released: false, stumps: [] };
    }
    this.corpses.push(corpse);
    return corpse;
  }

  // muñón de carne con hueso asomando, pegado a un trozo (posición en coordenadas del grupo del trozo)
  addStump(piece, jointLocal, r) {
    const out = jointLocal.clone().sub(piece.mesh.position);
    const dir = out.lengthSq() > 1e-6 ? out.clone().normalize() : V(0, 1, 0);
    const g = new THREE.Group();
    const flesh = new THREE.Mesh(this.stumpGeo, this.fleshMat); flesh.scale.set(r, r * .45, r);
    const bone = new THREE.Mesh(this.boneGeo, this.boneMat); bone.scale.set(r * .35, r * 1.4, r * .35); bone.position.y = r * .5;
    g.add(flesh, bone);
    g.position.copy(out);
    g.quaternion.setFromUnitVectors(V(0, 1, 0), dir);
    piece.mesh.add(g);
    piece.stumps.push({ obj: g, dir, life: 5 + Math.random() * 2, r });
    return g;
  }

  // arranca un trozo del cadáver: pasa a ser un objeto físico que sangra
  releasePiece(corpse, k, vel, spin = 14) {
    const p = corpse.pieces[k];
    if (!p || p.released) return null;
    p.released = true;
    const parentK = { armL: 'torsoU', armR: 'torsoU', head: 'torsoU', legL: 'torsoL', legR: 'torsoL', torsoU: 'torsoL', torsoL: 'torsoU' }[k];
    const R = { armL: .075, armR: .075, legL: .1, legR: .1, head: .09, torsoU: .17, torsoL: .17 }[k];
    // muñones: en el trozo arrancado y en lo que queda
    this.addStump(p, p.joint, R);
    const parent = corpse.pieces[parentK];
    if (parent && !parent.released) this.addStump(parent, p.joint, R * 1.05);
    // de grupo -> mundo
    const wp = p.mesh.getWorldPosition(V()), wq = p.mesh.getWorldQuaternion(new THREE.Quaternion());
    const holder = new THREE.Group(); holder.position.copy(wp); holder.quaternion.copy(wq);
    p.mesh.position.set(0, 0, 0); p.mesh.quaternion.identity();
    holder.add(p.mesh); this.scene.add(holder);
    const bb = p.mesh.geometry.boundingBox, he = bb.getSize(V()).multiplyScalar(.42);
    he.x = Math.max(.05, he.x); he.y = Math.max(.05, he.y); he.z = Math.max(.05, he.z);
    const mass = k.startsWith('torso') ? 14 : k === 'head' ? 5 : 3;
    const body = new CANNON.Body({ mass, collisionFilterGroup: G.GORE, collisionFilterMask: G.WORLD | G.PROP | G.GORE | G.PLAYER | G.HAND,
      linearDamping: .1, angularDamping: .3, allowSleep: true, sleepSpeedLimit: .3 });
    body.addShape(new CANNON.Box(new CANNON.Vec3(he.x, he.y, he.z)));
    body.position.set(wp.x, Math.max(he.y, wp.y), wp.z);
    body.quaternion.set(wq.x, wq.y, wq.z, wq.w);
    body.velocity.set(vel.x, vel.y, vel.z);
    body.angularVelocity.set((Math.random() - .5) * spin, (Math.random() - .5) * spin, (Math.random() - .5) * spin);
    this.physics.addBody(body);
    const chunk = { mesh: holder, body, piece: p, bleed: 3.5 + Math.random() * 2.5, k };
    body.chunk = chunk;
    this.chunks.push(chunk);
    // chorro en la articulación
    const jw = corpse.group.localToWorld(p.joint.clone());
    const away = jw.clone().sub(corpse.group.position).normalize();
    this.spray(jw, away.add(V(0, .6, 0)), 110, 7, .7, .04);
    this.gib(jw, 6, 4);
    while (this.chunks.length > Q.chunks) { const ch = this.chunks.shift(); this.physics.removeBody(ch.body); this.scene.remove(ch.mesh); }
    return chunk;
  }

  // ¡MASACRE! (despiece instantáneo) charMesh = personaje; from = posición del monstruo
  massacre(charMesh, pose, from) {
    const corpse = this.createCorpse(charMesh);
    const c = corpse.pivot.clone();
    const away = c.clone().sub(from || c.clone().add(V(0, 0, -1))).setY(0).normalize();
    this.spray(c.clone().add(V(0, .3, 0)), away.clone().add(V(0, .9, 0)), 420, 9, 1.0, .04);
    this.spray(c.clone(), V(0, 1, 0), 200, 6, 1.2, .05);
    this.gib(c.clone(), 45, 8);
    this.pool(c, 2.6, 10);
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 2.4;
      this.decal(V(c.x + Math.cos(a) * r, .005, c.z + Math.sin(a) * r), V(0, 1, 0), .3 + Math.random() * 1.1);
    }
    for (const k of Object.keys(corpse.pieces)) {
      const sp = k.startsWith('torso') ? 3 : 7 + Math.random() * 5;
      const dir = away.clone().multiplyScalar(.8).add(V((Math.random() - .5) * 1.6, .7 + Math.random() * .9, (Math.random() - .5) * 1.6)).normalize();
      this.releasePiece(corpse, k, dir.multiplyScalar(sp), 20);
    }
    this.finishCorpse(corpse);
    return corpse;
  }
  finishCorpse(corpse) { this.scene.remove(corpse.group); this.corpses = this.corpses.filter(c => c !== corpse); }

  organs(at, dir) { // tripas colgando / saliendo despedidas
    this.gib(at, 18, 5);
    for (let i = 0; i < 3; i++) this.spray(at, dir.clone().add(V((Math.random() - .5), Math.random(), (Math.random() - .5))), 60, 5, .8, .05);
  }

  // sangrado de los muñones (en trozos sueltos o aún agarrados)
  bleedStumps(piece, dt, scale = 1) {
    for (const s of piece.stumps) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const wp = s.obj.getWorldPosition(V());
      const dir = V(0, 1, 0).applyQuaternion(s.obj.getWorldQuaternion(new THREE.Quaternion()));
      if (Math.random() < .6) this.spray(wp, dir, Math.ceil(2 * scale), (2.5 + s.life) * Math.min(1.2, scale), .3, .026);
    }
  }

  // golpe de impacto (agarrar un trozo, chocar…)
  splash(pos, amount = 30) { this.spray(pos, V(0, 1, 0), amount, 4, 1.2, .03); }

  update(dt) {
    const map = this.map;
    const m = this._m, q = this._q, s = this._s;
    // partículas (las vivas se copian juntas al principio: solo se dibujan esas)
    let np = 0;
    for (let i = 0; i < MAXP; i++) {
      const p = this.p[i];
      if (!p.alive) continue;
      const ox = p.pos.x, oz = p.pos.z;
      p.vel.y -= 18 * dt;
      p.vel.multiplyScalar(1 - dt * .4);
      p.pos.addScaledVector(p.vel, dt);
      p.life -= dt;
      let hit = null;
      if (p.pos.y <= 0.01) hit = [V(p.pos.x, 0.003, p.pos.z), V(0, 1, 0)];
      else if (p.pos.y >= WALL_H - .01) hit = [V(p.pos.x, WALL_H - .003, p.pos.z), V(0, -1, 0)];
      else {
        const tx0 = tileOf(ox), ty0 = tileOf(oz), tx1 = tileOf(p.pos.x), ty1 = tileOf(p.pos.z);
        if (tx1 !== tx0 && map.wallBetween(tx0, ty0, tx1, ty0)) { const wx = Math.max(tx0, tx1) * 3 - Math.sign(tx1 - tx0) * .1; hit = [V(wx, p.pos.y, p.pos.z), V(-Math.sign(tx1 - tx0), 0, 0)]; }
        else if (ty1 !== ty0 && map.wallBetween(tx1, ty0, tx1, ty1)) { const wz = Math.max(ty0, ty1) * 3 - Math.sign(ty1 - ty0) * .1; hit = [V(p.pos.x, p.pos.y, wz), V(0, 0, -Math.sign(ty1 - ty0))]; }
      }
      if (hit || p.life <= 0) {
        if (hit && (Math.random() < .35 || hit[1].y < 0.5)) {
          const big = p.size * (10 + Math.random() * 14) * (Math.min(1, p.vel.length() / 6) + .5);
          this.decal(hit[0], hit[1], big);
          if (hit[1].y < -0.5 && Math.random() < .3) this.spray(hit[0].clone().add(V(0, -.05, 0)), V(0, -1, 0), 1, .5, .05, .015); // goteo del techo
        }
        p.alive = false;
        continue;
      }
      m.compose(p.pos, q.identity(), s.set(p.size, p.size * (1 + Math.min(2, p.vel.length() * .15)), p.size));
      this.particles.setMatrixAt(np++, m);
    }
    if (np || this.particles.count) { this.particles.count = np; this.particles.instanceMatrix.needsUpdate = true; }
    // vísceras
    const e = this._e || (this._e = new THREE.Euler());
    let ng = 0, moving = false;
    for (let i = 0; i < MAXGIB; i++) {
      const g = this.g[i];
      if (!g.alive) continue;
      if (!g.rest) moving = true;
      if (!g.rest) {
        g.vel.y -= 18 * dt;
        g.pos.addScaledVector(g.vel, dt);
        g.rot.x += dt * 8; g.rot.y += dt * 6;
        if (g.pos.y < g.size * .6) {
          g.pos.y = g.size * .6;
          if (Math.abs(g.vel.y) > 2) this.decal(V(g.pos.x, .003, g.pos.z), V(0, 1, 0), .15 + Math.random() * .2);
          g.vel.y *= -.25; g.vel.x *= .5; g.vel.z *= .5;
          if (g.vel.length() < .4) g.rest = true;
        }
        const tx0 = tileOf(g.pos.x - g.vel.x * dt), ty0 = tileOf(g.pos.z - g.vel.z * dt);
        if (map.wallBetween(tx0, ty0, tileOf(g.pos.x), ty0)) { g.vel.x *= -.3; g.pos.x -= g.vel.x * dt * 2; }
        if (map.wallBetween(tx0, ty0, tx0, tileOf(g.pos.z))) { g.vel.z *= -.3; g.pos.z -= g.vel.z * dt * 2; }
      }
      q.setFromEuler(e.copy(g.rot));
      m.compose(g.pos, q, s.set(g.size, g.size * .7, g.size * 1.3));
      this.gibs.setMatrixAt(ng++, m);
    }
    if (moving || ng !== this.gibs.count) { this.gibs.count = ng; this.gibs.instanceMatrix.needsUpdate = true; }
    // charcos que crecen
    for (let i = this.growing.length - 1; i >= 0; i--) {
      const gr = this.growing[i];
      gr.size = Math.min(gr.max, gr.size + gr.rate * dt);
      m.compose(gr.pos, gr.q, s.set(gr.size, gr.size, 1));
      this.decals.setMatrixAt(gr.i, m);
      this.decals.instanceMatrix.needsUpdate = true;
      if (gr.size >= gr.max) this.growing.splice(i, 1);
    }
    // cadáveres aún agarrados
    for (const c of this.corpses) for (const p of Object.values(c.pieces)) if (!p.released) this.bleedStumps(p, dt, 1.1);
    // trozos
    for (const ch of this.chunks) {
      const b = ch.body;
      ch.mesh.position.set(b.position.x, b.position.y, b.position.z);
      ch.mesh.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      if (ch.bleed > 0) {
        ch.bleed -= dt;
        this.bleedStumps(ch.piece, dt, .7);
        const sp = b.velocity.length();
        if (ch.lastSplat === undefined) ch.lastSplat = 0;
        ch.lastSplat -= dt;
        if (b.position.y < .35 && sp > 1 && ch.lastSplat <= 0) { ch.lastSplat = .08; this.decal(V(b.position.x, .004, b.position.z), V(0, 1, 0), .25 + Math.random() * .3); }
      }
    }
  }

  dispose() {
    this.scene.remove(this.particles, this.decals, this.gibs);
    for (const ch of this.chunks) { this.physics.removeBody(ch.body); this.scene.remove(ch.mesh); }
    this.chunks = [];
    for (const c of this.corpses) this.scene.remove(c.group);
    this.corpses = [];
  }
}

// ---------------------------------------------------------- sangre en pantalla
export class ScreenBlood {
  constructor(canvas) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.drips = []; this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() { this.c.width = innerWidth / 2; this.c.height = innerHeight / 2; }
  splat(intensity = 1) {
    const { ctx, c } = this;
    const n = Math.floor(6 + intensity * 18);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * c.width, y = Math.random() * c.height * .8, r = (8 + Math.random() * 50) * (.5 + intensity);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(110,0,0,.95)'); g.addColorStop(.7, 'rgba(80,0,0,.85)'); g.addColorStop(1, 'rgba(60,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 6; k++) {
        const a = Math.random() * Math.PI * 2, d = r * (1 + Math.random());
        ctx.fillStyle = 'rgba(100,0,0,.9)'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 1 + Math.random() * r * .15, 0, Math.PI * 2); ctx.fill();
      }
      if (Math.random() < .7) this.drips.push({ x: x + (Math.random() - .5) * r, y, w: 2 + Math.random() * 5, v: 10 + Math.random() * 30, life: 2 + Math.random() * 3 });
    }
  }
  update(dt) {
    const { ctx, c } = this;
    for (const d of this.drips) {
      ctx.fillStyle = 'rgba(90,0,0,.9)';
      ctx.fillRect(d.x - d.w / 2, d.y, d.w, d.v * dt + 1);
      d.y += d.v * dt; d.v *= .995; d.life -= dt;
    }
    this.drips = this.drips.filter(d => d.life > 0 && d.y < c.height);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, dt * .6)})`;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.globalCompositeOperation = 'source-over';
  }
  clear() { this.ctx.clearRect(0, 0, this.c.width, this.c.height); this.drips = []; }
}
