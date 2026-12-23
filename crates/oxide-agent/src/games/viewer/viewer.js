// The Assets view's 3D part (Phase 51b): shows one model turning, or two versions of one side
// by side at the same scale, and takes small pictures for the list. Oxide's preview server
// serves it beside an open game (`__oxide/viewer.html`), so it reads the game's files as the
// game does and has no more rights than the game. Messages: `src/gameframe/viewer.ts`.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const host = window.parent;
const origin = window.location.ancestorOrigins?.[0] ?? "*";
const say = (message) => host.postMessage({ source: "oxide-viewer", ...message }, origin);

/** Loads a model; files a `.gltf` names are looked for in `base`. */
async function load(url, base) {
  const loader = new GLTFLoader();
  if (base) loader.setResourcePath(base);
  try {
    return (await loader.loadAsync(url)).scene;
  } catch (e) {
    const why = String(e?.message ?? e);
    if (/draco|meshopt|ktx2/i.test(why)) {
      throw new Error("It is compressed in a way that can't be shown here.");
    }
    throw new Error("It can't be shown.");
  }
}

function free(object) {
  object.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [o.material].flat()) {
      if (!m) continue;
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      m.dispose();
    }
  });
}

/** A scene with light around a model, its size and its middle. */
function stage(object, ground) {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(3, 6, 5);
  const back = new THREE.DirectionalLight(0xffffff, 0.5);
  back.position.set(-4, 3, -5);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6d675e, 1.1), sun, back);
  const box = new THREE.Box3();
  if (object) {
    scene.add(object);
    box.setFromObject(object);
  }
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1e-4);
  if (ground) {
    // Squares of a metre (or 10 m, 10 cm, …) on the floor the game would put it on.
    const step = 10 ** Math.floor(Math.log10(radius * 2));
    const across = Math.ceil((radius * 2.4) / step) * 2;
    const grid = new THREE.GridHelper(across * step, across, 0x888888, 0x888888);
    grid.material.transparent = true;
    grid.material.opacity = 0.35;
    scene.add(grid);
    // On the floor, from the model's edge to where its front should be: +z.
    const from = new THREE.Vector3((box.min.x + box.max.x) / 2, 0, box.max.z);
    const length = radius * 0.6;
    const front = new THREE.Vector3(0, 0, 1);
    scene.add(new THREE.ArrowHelper(front, from, length, 0xd9733f, length * 0.4, length * 0.25));
  }
  return { scene, object, middle: box.getCenter(new THREE.Vector3()), radius };
}

const DIRECTION = new THREE.Vector3(0.75, 0.45, 1).normalize();

/** Puts a camera so that a ball of `radius` around `middle` fits, seen from `direction`. */
function frame(camera, middle, radius, direction = DIRECTION) {
  const across = Math.min(1, camera.aspect);
  const far = radius / Math.sin((camera.fov * Math.PI) / 360) / across;
  camera.near = far / 100;
  camera.far = far * 20;
  camera.position.copy(middle).addScaledVector(direction, far * 1.05);
  camera.lookAt(middle);
  camera.updateProjectionMatrix();
}

// ----- The big view -----

const canvas = document.getElementById("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setScissorTest(true);
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
const controls = new OrbitControls(camera, canvas);
controls.enablePan = false;
controls.autoRotateSpeed = 2;
const still = window.matchMedia("(prefers-reduced-motion: reduce)");
controls.addEventListener("start", () => (controls.autoRotate = false));

/** One stage, or two to compare. */
let stages = [];
let showing = 0;

async function show({ nonce, models, background }) {
  document.body.style.background = background ?? "";
  const mine = ++showing;
  const loaded = await Promise.allSettled(models.map((m) => load(m.url, m.base)));
  if (mine !== showing) {
    for (const l of loaded) if (l.status === "fulfilled") free(l.value);
    return;
  }
  for (const s of stages) if (s.object) free(s.object);
  stages = loaded.map((l) => stage(l.status === "fulfilled" ? l.value : null, true));
  // The same distance for both, so a difference in size shows.
  const radius = Math.max(...stages.map((s) => s.radius));
  resize();
  controls.target.set(0, 0, 0);
  frame(camera, controls.target, radius);
  controls.autoRotate = !still.matches;
  say({
    type: "shown",
    nonce,
    problems: loaded.map((l) => (l.status === "rejected" ? l.reason.message : null)),
  });
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w === 0 || h === 0) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, stages.length) / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

function draw() {
  requestAnimationFrame(draw);
  if (stages.length === 0) return;
  controls.update();
  const w = window.innerWidth / stages.length;
  stages.forEach((s, i) => {
    renderer.setViewport(i * w, 0, w, window.innerHeight);
    renderer.setScissor(i * w, 0, w, window.innerHeight);
    // The camera turns around 0, 0, 0; each model's middle is put there.
    s.scene.position.copy(s.middle).negate();
    renderer.render(s.scene, camera);
  });
}
requestAnimationFrame(draw);

// ----- Small pictures -----

let small = null;
let queue = Promise.resolve();

async function thumb({ nonce, key, url, base }) {
  let data = null;
  try {
    small ??= new THREE.WebGLRenderer({ antialias: true, alpha: true });
    small.setSize(192, 144, false);
    const s = stage(await load(url, base), false);
    const c = new THREE.PerspectiveCamera(35, 192 / 144, 0.1, 100);
    frame(c, s.middle, s.radius);
    small.render(s.scene, c);
    // Read at once: the canvas is empty after the browser has shown it.
    data = small.domElement.toDataURL("image/png");
    free(s.object);
  } catch {
    // The list shows an icon instead.
  }
  say({ type: "thumb", nonce, key, data });
}

// ----- Two views for the AI -----

/** Seen from its front, and from the side it passes when it walks to the right. */
const VIEWS = [
  { title: "FRONT: its face must be here", from: new THREE.Vector3(0, 0.12, 1) },
  { title: "SIDE: it walks this way \u2192", from: new THREE.Vector3(-1, 0.12, 0) },
];
const VIEW = 512;
const TITLE = 44;

/** A picture of both, so an AI sees at once when a model is the wrong way around. */
async function look({ nonce, url, base }) {
  let data = null;
  try {
    const s = stage(await load(url, base), true);
    const gl = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    gl.setSize(VIEW, VIEW, false);
    gl.setClearColor(0xe9e7e2);
    const sheet = document.createElement("canvas");
    sheet.width = VIEW * 2;
    sheet.height = VIEW + TITLE;
    const c = sheet.getContext("2d");
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, sheet.width, sheet.height);
    c.fillStyle = "#1c1b19";
    c.font = "600 22px system-ui, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    VIEWS.forEach(({ title, from }, i) => {
      frame(camera, s.middle, s.radius, from.normalize());
      gl.render(s.scene, camera);
      c.drawImage(gl.domElement, i * VIEW, TITLE);
      c.fillText(title, (i + 0.5) * VIEW, TITLE / 2);
    });
    c.fillRect(VIEW - 1, 0, 2, sheet.height);
    data = sheet.toDataURL("image/jpeg", 0.85);
    free(s.object);
    gl.dispose();
    gl.forceContextLoss();
  } catch {
    // The AI gets the numbers alone.
  }
  say({ type: "looked", nonce, data });
}

window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== host || m?.source !== "oxide-host") return;
  if (m.type === "show") void show(m);
  if (m.type === "look") void look(m);
  if (m.type === "thumb") queue = queue.then(() => thumb(m));
});
say({ type: "hello" });
