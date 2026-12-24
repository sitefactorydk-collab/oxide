// The player: walks with the keys or to where the mouse points, and strikes.
import * as THREE from "three";
import { note } from "oxide-game";
import { config } from "../config.js";
import { isDown, mouse, pick, wasPressed } from "../input.js";
import { standsFor } from "../scene.js";
import { hurt } from "./enemies.js";
import { move } from "./map.js";

const { radius, speed, color, strike } = config.player;
/** How long the blade shows after a strike. */
const SWING = 0.15;

function body() {
  const group = new THREE.Group();
  const coat = new THREE.MeshStandardMaterial({ color });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(radius, 0.8, 4, 12), coat);
  torso.position.y = 0.85;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.4), coat);
  nose.position.set(0, 1.2, radius);
  const blade = new THREE.Mesh(
    new THREE.RingGeometry(0.5, strike.reach, 20, 1, Math.PI / 2 - strike.arc / 2, strike.arc),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    }),
  );
  blade.name = "blade";
  // The ring lies flat in front of the player, who looks along +z.
  blade.rotation.x = Math.PI / 2;
  blade.position.y = 0.8;
  blade.visible = false;
  group.add(torso, nose, blade);
  torso.castShadow = nose.castShadow = true;
  return group;
}

export function init(game) {
  const mesh = body();
  standsFor(mesh, game.starts.player.entity);
  game.scene.add(mesh);
  game.player = { id: "player", mesh };
  reset(game);
}

export function reset(game) {
  const { x, z } = game.starts.player;
  Object.assign(game.player, {
    x,
    z,
    facing: 0,
    life: config.player.life,
    target: null,
    strikeIn: 0,
    swing: 0,
  });
}

/** Hits every enemy in front of the player and within reach. */
export function swing(game) {
  const p = game.player;
  p.strikeIn = strike.every;
  p.swing = SWING;
  for (const e of [...game.enemies]) {
    const dx = e.x - p.x;
    const dz = e.z - p.z;
    const distance = Math.hypot(dx, dz);
    const reach = strike.reach + config.enemy.radius;
    if (distance > reach * 2) continue;
    let off = Math.atan2(dx, dz) - p.facing;
    off = Math.atan2(Math.sin(off), Math.cos(off));
    // Every decision is noted with its reason, so "why didn't this hit?" can be looked up.
    const missed =
      distance > reach ? "too far" : Math.abs(off) > strike.arc / 2 ? "not in front" : "";
    note("strike", {
      target: e.id,
      hit: !missed,
      because: missed || "in reach",
      distance,
      reach,
      off,
    });
    if (!missed) hurt(game, e, strike.damage, dx, dz);
  }
}

export function update(game, dt) {
  const p = game.player;
  p.strikeIn = Math.max(0, p.strikeIn - dt);
  p.swing = Math.max(0, p.swing - dt);

  if (game.phase === "playing") {
    let dx = Number(isDown("KeyD", "ArrowRight")) - Number(isDown("KeyA", "ArrowLeft"));
    let dz = Number(isDown("KeyS", "ArrowDown")) - Number(isDown("KeyW", "ArrowUp"));
    if (dx || dz) {
      p.target = null;
    } else {
      if (mouse.down || mouse.clicked) {
        const hit = pick(game, [game.floor]);
        if (hit) p.target = { x: hit.point.x, z: hit.point.z };
      }
      if (p.target) {
        dx = p.target.x - p.x;
        dz = p.target.z - p.z;
      }
    }
    const far = Math.hypot(dx, dz);
    const step = p.target ? Math.min(speed * dt, far) : speed * dt;
    if (far > 0.05) {
      p.facing = Math.atan2(dx, dz);
      const moved = move(p, (dx / far) * step, (dz / far) * step, radius);
      // A wall is in the way: stop instead of pushing against it for ever.
      if (!moved && p.target) {
        // Not while the mouse is held: that asks for a new walk each step.
        if (!mouse.down) note("blocked", { who: p.id, x: p.x, z: p.z, to: { ...p.target } });
        p.target = null;
      }
    } else {
      p.target = null;
    }
    if (wasPressed("Space") && p.strikeIn === 0) swing(game);
  }

  p.mesh.position.set(p.x, 0, p.z);
  p.mesh.rotation.y = p.facing;
  p.mesh.rotation.z = p.life > 0 ? 0 : Math.PI / 2;
  p.mesh.getObjectByName("blade").visible = p.swing > 0;
}
