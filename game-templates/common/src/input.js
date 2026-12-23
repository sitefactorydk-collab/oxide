// Keyboard and mouse. Events only note what happened; systems read it in update().
import * as THREE from "three";

const held = new Set();
let pressed = new Set();
const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2();

/** The mouse: `down` while the left button is held, `clicked` for one update after a press. */
export const mouse = { x: 0, y: 0, down: false, clicked: false };

/** Is any of these keys held? Names as in `KeyboardEvent.code`: "KeyW", "ArrowUp", "Space". */
export const isDown = (...codes) => codes.some((c) => held.has(c));

/** Was any of these keys pressed since the last update? */
export const wasPressed = (...codes) => codes.some((c) => pressed.has(c));

/** Presses and lets go of a key, or holds one, as the player would: for commands and tests. */
export const press = (code) => void pressed.add(code);
export const hold = (code, on) => void (on ? held.add(code) : held.delete(code));

/** What the mouse points at, among `objects`: the nearest hit, or undefined. */
export function pick(game, objects) {
  const box = game.renderer.domElement.getBoundingClientRect();
  pointer.set(
    ((mouse.x - box.left) / box.width) * 2 - 1,
    1 - ((mouse.y - box.top) / box.height) * 2,
  );
  // Not left to the drawing: tests run without it.
  game.camera.updateMatrixWorld();
  for (const o of objects) o.updateWorldMatrix(true, true);
  ray.setFromCamera(pointer, game.camera);
  return ray.intersectObjects(objects, true)[0];
}

export function init(game) {
  const canvas = game.renderer.domElement;
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!e.repeat) pressed.add(e.code);
    held.add(e.code);
    if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
  });
  window.addEventListener("keyup", (e) => held.delete(e.code));
  window.addEventListener("pointermove", (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.down = mouse.clicked = true;
  });
  window.addEventListener("pointerup", () => (mouse.down = false));
  // Keys don't stay stuck when the window loses the focus.
  window.addEventListener("blur", () => {
    held.clear();
    mouse.down = false;
  });
}

/** Runs last: what was pressed counts for one update only. */
export function endUpdate() {
  pressed = new Set();
  mouse.clicked = false;
}
