// Escena de muerte: el monstruo agarra a la víctima, la levanta y la despedaza miembro a miembro.
// Sirve para el jugador local (con cámara cinemática y susto) y para los demás jugadores (se ve en el mundo).
import * as THREE from 'three';
import { raycast3 } from '/shared/map.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export class DeathScene {
  constructor({ scene, map, gore, monster, character, local, audio: A, screenBlood, camera, myaw, onDone }) {
    this.scene = scene; this.map = map; this.gore = gore; this.monster = monster; this.local = local; this.A = A;
    this.screenBlood = screenBlood; this.camera = camera; this.onDone = onDone;
    this.t = 0; this.done = false; this.events = new Set();
    // víctima -> cadáver por trozos (todavía unido)
    this.corpse = gore.createCorpse(character);
    character.setVisible(false);
    const victim = this.corpse.pivot.clone();
    // el monstruo se coloca delante de la víctima, mirándola
    let fwd = monster && monster.pos.x > -50 ? victim.clone().sub(monster.pos).setY(0) : V(Math.sin(myaw || 0), 0, Math.cos(myaw || 0));
    if (fwd.lengthSq() < 1e-4) fwd = V(0, 0, 1);
    fwd.normalize();
    this.fwd = fwd;
    this.right = V(fwd.z, 0, -fwd.x);
    const mpos = victim.clone().addScaledVector(fwd, -1.35).setY(0);
    this.mpos = mpos;
    if (monster) {
      monster.placeStatic(mpos.x, 0, mpos.z, Math.atan2(fwd.x, fwd.z));
      monster.setVisible(true);
    }
    this.start = victim.clone();
    this.hold = mpos.clone().addScaledVector(fwd, 1.05).add(V(0, 1.3, 0));
    this.feed = { target: this.hold.clone(), biteAt: this.hold.clone().add(V(0, .5, 0)), bite: 0, pull: { 1: 0, '-1': 0 } };
    if (monster) monster.feed = this.feed;
    this.baseQuat = this.corpse.group.quaternion.clone();
    // luz roja de la escena
    this.light = new THREE.PointLight(0xff2a10, 0, 7, 1.6);
    scene.add(this.light);
    A.screech(local ? null : { x: victim.x, y: 1.6, z: victim.z }, local ? 1 : .8, 1.6);
    if (local) A.sting(.9);
    this.orbit = Math.atan2(this.right.x, this.right.z) + .6;
  }

  at(time, name, fn) { if (this.t >= time && !this.events.has(name)) { this.events.add(name); fn(); } }

  piecePos(k) { const p = this.corpse.pieces[k]; return p ? p.mesh.getWorldPosition(V()) : this.hold.clone(); }

  rip(k, vel, side) {
    const g = this.gore, A = this.A;
    const at = this.piecePos(k);
    const chunk = g.releasePiece(this.corpse, k, vel);
    if (!chunk) return;
    const ap = { x: at.x, y: at.y, z: at.z };
    A.gore('bone', ap, .9);
    A.splatter(ap, .8);
    setTimeout(() => { const b = chunk.body?.position || at; A.gore('squelch', { x: b.x, y: .2, z: b.z }, .7); }, 500 + Math.random() * 350);
    g.spray(at, vel.clone().normalize().negate().add(V(0, .5, 0)), 160, 8, .9, .045);
    this.kick = .35;
    if (side) this.feed.pull[side] = 0;
    if (this.camera) {
      const d = this.camera.position.distanceTo(at);
      if (this.local || d < 6) this.screenBlood.splat(this.local ? .3 : Math.max(.2, 1 - d / 6));
    }
  }

  update(dt) {
    if (this.done) return;
    this.t += dt;
    const t = this.t, f = this.feed, fwd = this.fwd, right = this.right;
    const G = this.corpse.group;
    // levantar a la víctima y sacudirla
    const lift = Math.min(1, t / .35);
    const pos = this.start.clone().lerp(this.hold, lift * lift * (3 - 2 * lift));
    this.kick = Math.max(0, (this.kick || 0) - dt * 2);
    const shake = .03 + this.kick * .25 + (f.bite > .5 ? .06 : 0);
    pos.add(V((Math.random() - .5) * shake, (Math.random() - .5) * shake, (Math.random() - .5) * shake));
    G.position.copy(pos);
    const sway = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(t * 11) * .08 + this.kick * .4 * Math.sin(t * 40), Math.sin(t * 3) * .2, Math.sin(t * 17) * .1));
    G.quaternion.copy(this.baseQuat).premultiply(sway);
    f.target.copy(pos);

    // guion del despiece
    const pull = (side, t0, t1) => { if (t > t0 && t < t1) f.pull[side] = (t - t0) / (t1 - t0); };
    pull(1, .9, 1.3); pull(-1, 1.6, 2.0);
    this.at(1.3, 'armL', () => this.rip('armL', right.clone().multiplyScalar(6).add(V(0, 4, 0)).addScaledVector(fwd, 2), 1));
    this.at(1.3, 'armL2', () => { if (!this.corpse.pieces.armL?.released) this.rip('armR', right.clone().multiplyScalar(6).add(V(0, 4, 0)), 1); });
    this.at(2.0, 'armR', () => this.rip('armR', right.clone().multiplyScalar(-6).add(V(0, 4.5, 0)).addScaledVector(fwd, 2), -1));
    this.at(2.0, 'armR2', () => { if (!this.corpse.pieces.armR?.released) this.rip('armL', right.clone().multiplyScalar(-6).add(V(0, 4, 0)), -1); });
    // mordisco a la cabeza
    this.at(2.4, 'bite', () => { const h = this.piecePos('head'); this.A.gore('bite', { x: h.x, y: h.y, z: h.z }, 1); });
    if (t > 2.35 && t < 2.95) {
      f.biteAt = this.piecePos('head');
      f.bite = Math.min(1, (t - 2.35) / .3);
    }
    this.at(2.75, 'head', () => {
      this.rip('head', fwd.clone().multiplyScalar(-1.5).add(V((Math.random() - .5) * 3, 7, 0)), 0);
      this.A.roar?.({ x: this.mpos.x, y: 1.8, z: this.mpos.z }, .7);
    });
    if (t > 2.95) { f.bite = Math.max(0, f.bite - dt * 3); f.biteAt = pos.clone().add(V(0, .3, 0)); }
    // piernas
    this.at(3.55, 'legs', () => {
      this.rip('legL', right.clone().multiplyScalar(3).add(V(0, -1, 0)).addScaledVector(fwd, 3), 0);
      this.rip('legR', right.clone().multiplyScalar(-3).add(V(0, -1, 0)).addScaledVector(fwd, 3), 0);
    });
    // lo parte por la mitad
    if (t > 4.0 && t < 4.35) { f.pull[1] = f.pull[-1] = (t - 4.0) / .35; }
    this.at(4.35, 'torso', () => {
      const c = pos.clone();
      this.gore.organs(c, fwd.clone());
      this.rip('torsoU', right.clone().multiplyScalar(4).add(V(0, 3, 0)), 1);
      this.rip('torsoL', right.clone().multiplyScalar(-3).add(V(0, 1.5, 0)), -1);
      this.gore.spray(c, V(0, 1, 0), 380, 9, 1.1, .05);
      this.gore.gib(c, 40, 7);
      this.gore.pool(V(c.x, 0, c.z), 2.8, 9);
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * 2.6;
        this.gore.decal(V(c.x + Math.cos(a) * r, .005, c.z + Math.sin(a) * r), V(0, 1, 0), .3 + Math.random() * 1.2);
      }
      this.A.splatter({ x: c.x, y: 1, z: c.z }, 1);
      this.A.gore('rip', { x: c.x, y: 1, z: c.z }, 1);
      setTimeout(() => this.A.gore('drop', { x: c.x, y: .3, z: c.z }, .6), 450);
      if (this.local) { this.screenBlood.splat(2.2); }
      this.gore.finishCorpse(this.corpse);
    });
    this.at(4.7, 'release', () => { if (this.monster) this.monster.feed = null; });
    // luz roja: muy fuerte en el susto inicial, luego pulsa
    this.light.position.copy(this.hold).add(V(0, .6, 0)).addScaledVector(fwd, .6);
    this.light.intensity = t < .95 ? 14 * (Math.random() < .7 ? 1 : .3) : 3 + Math.sin(t * 9) * 1.5;
    if (t > 5.6) { this.done = true; this.dispose(); this.onDone?.(); }
  }

  // cámara cinemática (solo jugador local). Devuelve true si la controla.
  cameraUpdate(camera, dt) {
    if (this.done || !this.local) return false;
    const t = this.t;
    this.corpse.group.visible = t >= .95;
    if (t < .95 && this.monster) {
      // SUSTO: primer plano de la cara del monstruo
      const face = this.monster.facePos;
      const toCam = this.fwd.clone().add(V(0, .12, 0)).normalize();
      const d = .9 - t * .45;
      camera.position.copy(face).addScaledVector(toCam, d).add(V((Math.random() - .5) * .06, (Math.random() - .5) * .06, 0));
      camera.lookAt(face.clone().add(V(0, -.05, 0)));
      camera.rotation.z += (Math.random() - .5) * .12;
      return true;
    }
    // cámara al lado de la víctima, mirando al monstruo por encima del cadáver, con un barrido lento
    const ang = .55 + Math.sin((t - .95) * .55) * .75;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const dirH = V(this.fwd.x * ca + this.right.x * sa, 0, this.fwd.z * ca + this.right.z * sa);
    const c = this.hold.clone().addScaledVector(this.fwd, -.35).add(V(0, -.1, 0));
    const r = 2.4 + Math.min(1, (t - .95) * .4) * .6;
    const dir = dirH.multiplyScalar(r).add(V(0, .75, 0)); const len = dir.length(); dir.divideScalar(len);
    const hit = this.map ? raycast3(this.map, c.x, c.y, c.z, dir.x, dir.y, dir.z, len) : null;
    camera.position.copy(c).addScaledVector(dir, hit ? Math.max(.6, hit.d - .25) : len);
    camera.lookAt(c);
    if (this.kick > 0) camera.position.add(V((Math.random() - .5), (Math.random() - .5), 0).multiplyScalar(this.kick * .2));
    return true;
  }

  dispose() { this.scene.remove(this.light); this.light.dispose?.(); if (this.monster && this.monster.feed === this.feed) this.monster.feed = null; }
}
