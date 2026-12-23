// The player: runs and jumps on Rapier's character controller.
import * as THREE from "three";
import { note } from "oxide-game";
import { config } from "../config.js";
import { isDown, wasPressed } from "../input.js";
import { standsFor } from "../scene.js";
import { onStep } from "./physics.js";

const c = config.player;
let controller;

export function init(game) {
  const { RAPIER, world } = game;
  const mesh = new THREE.Group();
  const coat = new THREE.MeshStandardMaterial({ color: c.color });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(c.radius, c.halfHeight * 2, 4, 12), coat);
  // Its front is +z, as a model's from Blender is.
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.35), coat);
  nose.position.set(0, 0.35, c.radius);
  torso.castShadow = nose.castShadow = true;
  mesh.add(torso, nose);
  standsFor(mesh, game.start.entity);
  game.scene.add(mesh);

  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(c.halfHeight, c.radius), body);
  controller = world.createCharacterController(0.02);
  controller.enableSnapToGround(0.2);
  controller.setMaxSlopeClimbAngle(Math.PI / 4);
  game.player = { id: "player", mesh, body, collider };
  place(game, game.start.x, game.start.y);
  onStep((dt) => step(game, dt));
}

/** Puts the player's middle at x, y, standing still. */
export function place(game, x, y) {
  Object.assign(game.player, {
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: false,
    coyote: 0,
    buffer: 0,
  });
  game.player.body.setTranslation({ x, y, z: 0 }, true);
  // The collider follows its body at the next step; the controller reads it before that.
  game.player.collider.setTranslation({ x, y, z: 0 });
}

const towards = (from, to, by) => (from < to ? Math.min(from + by, to) : Math.max(from - by, to));

function step(game, dt) {
  const p = game.player;
  const run =
    game.phase === "playing"
      ? Number(isDown("KeyD", "ArrowRight")) - Number(isDown("KeyA", "ArrowLeft"))
      : 0;
  if (run) p.facing = run;
  p.vx = towards(p.vx, run * c.speed, (p.grounded ? c.grip : c.airGrip) * dt);

  p.coyote = p.grounded ? c.coyote : Math.max(0, p.coyote - dt);
  p.buffer = Math.max(0, p.buffer - dt);
  if (p.buffer > 0 && p.coyote > 0) {
    p.vy = c.jump;
    note("jump", { x: p.x, y: p.y, vx: p.vx });
    p.buffer = p.coyote = 0;
  }
  p.vy = Math.max(p.vy - c.gravity * dt, -c.maxFall);

  const want = { x: p.vx * dt, y: p.vy * dt, z: 0 };
  // Rising must not be pulled back to the ground.
  if (p.vy > 0) controller.disableSnapToGround();
  else controller.enableSnapToGround(0.2);
  controller.computeColliderMovement(p.collider, want);
  const got = controller.computedMovement();
  p.grounded = p.vy <= 0 && controller.computedGrounded();
  p.x += got.x;
  p.y += got.y;
  // A wall or a ceiling takes the speed away.
  if (Math.abs(got.x) < Math.abs(want.x) * 0.5) p.vx = 0;
  if (p.grounded || (p.vy > 0 && got.y < want.y * 0.5)) p.vy = 0;
  p.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: 0 });
}

export function update(game) {
  const p = game.player;
  if (game.phase === "playing" && wasPressed("Space", "KeyW", "ArrowUp")) p.buffer = c.buffer;
  p.mesh.position.set(p.x, p.y, 0);
  // From its front, +z, to +x or -x.
  p.mesh.rotation.y = (p.facing * Math.PI) / 2;
}
