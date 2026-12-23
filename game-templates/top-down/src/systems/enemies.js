// Enemies: they stand still until they see the player, then chase and bite.
import * as THREE from "three";
import { note } from "oxide-game";
import { config } from "../config.js";
import { standsFor } from "../scene.js";
import { clearLine, move } from "./map.js";

const { radius, speed, life, sight, color, bite } = config.enemy;
const shape = new THREE.ConeGeometry(radius, 1.4, 10);

export function init(game) {
  reset(game);
}

export function reset(game) {
  for (const e of game.enemies) remove(game, e);
  game.enemies = game.starts.enemies.map(({ x, z, entity }) => {
    const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color }));
    mesh.castShadow = true;
    standsFor(mesh, entity);
    game.scene.add(mesh);
    return { id: entity.id, x, z, life, biteIn: 0, chasing: false, mesh };
  });
}

function remove(game, e) {
  game.scene.remove(e.mesh);
  e.mesh.material.dispose();
}

/** Takes life from an enemy and pushes it along dx, dz. */
export function hurt(game, e, damage, dx, dz) {
  e.life -= damage;
  e.chasing = true;
  const far = Math.hypot(dx, dz) || 1;
  const { push } = config.player.strike;
  move(e, (dx / far) * push, (dz / far) * push, radius);
  if (e.life <= 0) {
    note("death", { of: e.id });
    remove(game, e);
    game.enemies = game.enemies.filter((x) => x !== e);
  }
}

export function update(game, dt) {
  const p = game.player;
  for (const e of game.enemies) {
    const dx = p.x - e.x;
    const dz = p.z - e.z;
    const far = Math.hypot(dx, dz) || 1;
    e.biteIn = Math.max(0, e.biteIn - dt);
    if (game.phase === "playing") {
      if (!e.chasing && far < sight && clearLine(e, p)) e.chasing = true;
      if (e.chasing && far > bite.reach * 0.9) {
        move(e, (dx / far) * speed * dt, (dz / far) * speed * dt, radius);
      }
      if (far <= bite.reach && e.biteIn === 0) {
        e.biteIn = bite.every;
        p.life = Math.max(0, p.life - bite.damage);
        note("bite", { by: e.id, damage: bite.damage, lifeLeft: p.life });
      }
      // Enemies don't stand inside each other.
      for (const o of game.enemies) {
        const ox = e.x - o.x;
        const oz = e.z - o.z;
        const gap = Math.hypot(ox, oz);
        if (o !== e && gap > 0 && gap < radius * 2) {
          const push = (radius * 2 - gap) / 2 / gap;
          move(e, ox * push, oz * push, radius);
        }
      }
    }
    const hop = e.chasing ? Math.abs(Math.sin(game.time * 9)) * 0.15 : 0;
    e.mesh.position.set(e.x, 0.7 + hop, e.z);
    // The front is +z: it looks at the player it chases.
    if (e.chasing) e.mesh.rotation.y = Math.atan2(dx, dz);
  }
}
