// The renderer, the scene and the camera, kept at the window's size.
import * as THREE from "three";
import { config } from "./config.js";

export function createView(game) {
  const canvas = document.getElementById("view");
  game.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  game.renderer.shadowMap.enabled = true;
  game.scene = new THREE.Scene();
  game.scene.background = new THREE.Color(config.view.background);
  game.camera = new THREE.PerspectiveCamera(config.view.fov, 1, 0.1, 500);

  const sky = new THREE.HemisphereLight(0xffffff, 0x445566, config.view.skyLight);
  game.sun = new THREE.DirectionalLight(0xfff1dd, config.view.sunLight);
  game.sun.position.set(8, 16, 10);
  game.sun.castShadow = true;
  game.sun.shadow.mapSize.set(2048, 2048);
  const reach = config.view.shadowReach;
  Object.assign(game.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach });
  game.scene.add(sky, game.sun, game.sun.target);

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === 0 || h === 0) return;
    game.renderer.setPixelRatio(Math.min(window.devicePixelRatio, config.view.maxPixelRatio));
    game.renderer.setSize(w, h, false);
    game.camera.aspect = w / h;
    game.camera.updateProjectionMatrix();
  };
  window.addEventListener("resize", resize);
  resize();
}

/** Where a world point is on the page, in page pixels: [x, y]. For tests and close-ups. */
export function toScreen(game, x, y, z) {
  game.camera.updateMatrixWorld();
  const p = new THREE.Vector3(x, y, z).project(game.camera);
  const box = game.renderer.domElement.getBoundingClientRect();
  return [box.left + ((p.x + 1) / 2) * box.width, box.top + ((1 - p.y) / 2) * box.height];
}
