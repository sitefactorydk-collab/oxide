// The map: a grid of tiles drawn with letters, and what may stand where.
import * as THREE from "three";
import { config } from "../config.js";

// # wall, . floor, P the player's start, e an enemy
const ROWS = [
  "################",
  "#......#.......#",
  "#.P....#....e..#",
  "#......#.......#",
  "#..........##..#",
  "#..##......#...#",
  "#...#..........#",
  "#...#....e.....#",
  "#..........#...#",
  "####..######.e.#",
  "#..............#",
  "#....e.........#",
  "################",
];

const { tile } = config.map;
const width = ROWS[0].length * tile;
const depth = ROWS.length * tile;

/** The middle of a tile in the world; the map's middle is at 0, 0. */
const center = (col, row) => ({
  x: (col + 0.5) * tile - width / 2,
  z: (row + 0.5) * tile - depth / 2,
});

const isWall = (x, z) => {
  const row = ROWS[Math.floor((z + depth / 2) / tile)];
  return (row?.[Math.floor((x + width / 2) / tile)] ?? "#") === "#";
};

/** Whether something round can't stand here. */
export const blocked = (x, z, radius) =>
  isWall(x - radius, z - radius) ||
  isWall(x + radius, z - radius) ||
  isWall(x - radius, z + radius) ||
  isWall(x + radius, z + radius);

/** Moves a body, sliding along walls. Returns whether it got anywhere. */
export function move(body, dx, dz, radius) {
  const { x, z } = body;
  if (!blocked(body.x + dx, body.z, radius)) body.x += dx;
  if (!blocked(body.x, body.z + dz, radius)) body.z += dz;
  return Math.hypot(body.x - x, body.z - z) > 1e-4;
}

/** Whether no wall stands between two points. */
export function clearLine(a, b) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (tile / 4));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isWall(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
  }
  return true;
}

export function init(game) {
  const walls = [];
  game.starts = { player: center(1, 1), enemies: [] };
  ROWS.forEach((row, r) =>
    [...row].forEach((mark, c) => {
      const at = center(c, r);
      if (mark === "#") walls.push(at);
      if (mark === "P") game.starts.player = at;
      if (mark === "e") game.starts.enemies.push(at);
    }),
  );

  game.floor = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ color: config.map.floor }),
  );
  game.floor.rotation.x = -Math.PI / 2;
  game.floor.receiveShadow = true;

  const { wallHeight, wall } = config.map;
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(tile, wallHeight, tile),
    new THREE.MeshStandardMaterial({ color: wall }),
    walls.length,
  );
  const place = new THREE.Matrix4();
  walls.forEach((at, i) => mesh.setMatrixAt(i, place.makeTranslation(at.x, wallHeight / 2, at.z)));
  mesh.castShadow = mesh.receiveShadow = true;
  game.scene.add(game.floor, mesh);
}
