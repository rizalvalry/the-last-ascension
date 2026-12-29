// AI Lab Game Studio engine - a small, tested runtime on top of Three.js.
// The local AI writes only game.js against the `g` API below; this file is shared by every generated game.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { createFX, buildFigure, portraitColors } from "./fx.js";

const GS = (window.__gs = { frames: 0, errors: [], ready: false, started: false, state: null, log: [] });
const report = (msg) => { const m = String(msg).slice(0, 500); if (GS.errors.length < 50) GS.errors.push(m); showError(m); };
window.addEventListener("error", (e) => report(e.message + (e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : "")));
window.addEventListener("unhandledrejection", (e) => report("Promise: " + (e.reason?.message || e.reason)));

const $ = (s) => document.querySelector(s);
function showError(m) {
  let box = $("#gs-err");
  if (!box) { box = document.createElement("div"); box.id = "gs-err"; document.body.appendChild(box); }
  box.textContent = "⚠ " + m; box.style.display = "block";
}

// ------------------------------------------------------------------ input (keyboard, mouse, Ally gamepad)
const keys = new Set(), justPressed = new Set();
const mouse = { dx: 0, dy: 0, tdx: 0, tdy: 0, locked: false };
addEventListener("keydown", (e) => { if (!keys.has(e.code)) justPressed.add(e.code); keys.add(e.code); if (["Space", "ArrowUp", "ArrowDown"].includes(e.code)) e.preventDefault(); });
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
addEventListener("mousedown", (e) => { const c = "Mouse" + e.button; if (!keys.has(c)) justPressed.add(c); keys.add(c); });
addEventListener("mouseup", (e) => keys.delete("Mouse" + e.button));
addEventListener("contextmenu", (e) => e.preventDefault());
addEventListener("mousemove", (e) => { if (mouse.locked) { mouse.dx += e.movementX; mouse.dy += e.movementY; } });
document.addEventListener("pointerlockchange", () => (mouse.locked = !!document.pointerLockElement));
// Phones/tablets: primary pointer is coarse. Touch laptops / handheld PCs (fine pointer present) keep desktop controls + quality;
// their touch UI appears on the first real touch.
const MQ = (q) => !!globalThis.matchMedia?.(q).matches;
const TOUCH = QS0("touch") === "1" || (QS0("touch") !== "0" && (MQ("(pointer: coarse)") || (navigator.maxTouchPoints > 0 && !MQ("(any-pointer: fine)"))));
function QS0(k) { return new URLSearchParams(location.search).get(k); }
const touch = { lx: 0, ly: 0 };
const QS = new URLSearchParams(location.search);
const QUALITY = QS.get("q") || (TOUCH ? "low" : "high");
const PAD_MAP = { 0: "Space", 1: "ShiftLeft", 2: "KeyE", 3: "KeyF", 4: "KeyC", 5: "KeyQ", 7: "Mouse0", 6: "Mouse2", 9: "Escape", 8: "KeyR", 11: "KeyT" };
const padPrev = {};
const pad = { lx: 0, ly: 0, rx: 0, ry: 0 };
function pollPad() {
  const p = [...(navigator.getGamepads?.() || [])].find(Boolean);
  pad.lx = touch.lx; pad.ly = touch.ly; pad.rx = pad.ry = 0;
  if (!p) return;
  const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
  pad.lx = dz(p.axes[0] || 0) || touch.lx; pad.ly = dz(p.axes[1] || 0) || touch.ly; pad.rx = dz(p.axes[2] || 0); pad.ry = dz(p.axes[3] || 0);
  for (const [i, code] of Object.entries(PAD_MAP)) {
    const down = !!p.buttons[i]?.pressed;
    if (down && !padPrev[i]) { justPressed.add(code); keys.add(code); }
    if (!down && padPrev[i]) keys.delete(code);
    padPrev[i] = down;
  }
  const dpad = { 12: "ArrowUp", 13: "ArrowDown", 14: "ArrowLeft", 15: "ArrowRight" };
  for (const [i, code] of Object.entries(dpad)) {
    const down = !!p.buttons[i]?.pressed;
    if (down && !padPrev[i]) justPressed.add(code);
    down ? keys.add(code) : padPrev[i] && keys.delete(code);
    padPrev[i] = down;
  }
}

// ------------------------------------------------------------------ audio (synth presets + files)
let actx = null;
const audioBuf = {};
function ac() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); return actx; }
const PRESETS = {
  coin: [[880, 0.06, "square"], [1320, 0.12, "square"]], jump: [[300, 0.05, "square"], [600, 0.12, "triangle"]],
  hit: [[180, 0.12, "sawtooth"], [90, 0.18, "sawtooth"]], shoot: [[900, 0.04, "square"], [400, 0.08, "square"]],
  power: [[440, 0.08, "triangle"], [660, 0.08, "triangle"], [990, 0.16, "triangle"]],
  win: [[523, 0.12, "triangle"], [659, 0.12, "triangle"], [784, 0.12, "triangle"], [1047, 0.3, "triangle"]],
  lose: [[392, 0.18, "sawtooth"], [311, 0.18, "sawtooth"], [220, 0.4, "sawtooth"]], click: [[1200, 0.03, "square"]],
  explode: [[120, 0.1, "sawtooth"], [60, 0.35, "sawtooth"]],
  slash: [[1600, 0.03, "sawtooth"], [700, 0.07, "triangle"]], heavy: [[500, 0.05, "sawtooth"], [180, 0.16, "sawtooth"]],
  block: [[2400, 0.02, "square"], [1200, 0.08, "square"]], heal: [[523, 0.1, "sine"], [784, 0.18, "sine"]],
  parry: [[2800, 0.03, "square"], [1900, 0.05, "square"], [3400, 0.12, "triangle"]], step: [[110, 0.03, "triangle"]],
  dodge: [[500, 0.04, "sine"], [300, 0.08, "sine"]], combo: [[1900, 0.03, "sawtooth"], [900, 0.09, "triangle"]],
  break: [[260, 0.05, "square"], [140, 0.18, "sawtooth"]], thunder: [[80, 0.08, "sawtooth"], [50, 0.5, "sawtooth"]],
};
let listenerPos = null;
function synth(name, vol = 0.18, at = null) {
  const seq = PRESETS[name] || PRESETS.click, c = ac();
  let t = c.currentTime, out = c.destination;
  if (at && listenerPos) { // spatial audio: distance attenuation + stereo pan relative to the camera
    const d = Math.hypot(at.x - listenerPos.x, at.z - listenerPos.z); vol *= 1 / (1 + d * 0.08); if (vol < 0.004) return;
    const pan = c.createStereoPanner?.(); if (pan) { pan.pan.value = THREE.MathUtils.clamp(listenerPos.rightDot(at), -1, 1); pan.connect(c.destination); out = pan; }
  }
  for (const [f, d, type] of seq) {
    const o = c.createOscillator(), gn = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(gn).connect(out); o.start(t); o.stop(t + d + 0.02); t += d * 0.8;
  }
}
// Audio is optional: a missing file (404) is a real error, any other failure is retried and then only logged.
class AudioMissing extends Error {}
function loadAudio(file) {
  return (audioBuf[file] ||= (async () => {
    let last = "";
    for (let i = 0; i < 3; i++) {
      try {
        // Audio ships as <name>.gsa (octet-stream) so download managers such as IDM do not hijack .wav/.mp3/.ogg requests.
        let res = await fetch("assets/" + file + ".gsa", { cache: "no-store" });
        if (res.status === 404) res = await fetch("assets/" + file, { cache: "no-store" });
        if (res.status === 404) throw new AudioMissing("audio tidak ditemukan: " + file);
        const data = await res.arrayBuffer();
        if (res.ok && data.byteLength) return await ac().decodeAudioData(data);
        last = `status ${res.status}, ${data.byteLength} byte`;
      } catch (e) { if (e instanceof AudioMissing) throw e; last = e.message; }
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
    throw new Error(`audio ${file} gagal dimuat (${last})`);
  })().catch((e) => { delete audioBuf[file]; throw e; }));
}
const audioFail = (e) => { if (e instanceof AudioMissing) report(e.message); else { GS.log.push(e.message); console.warn("[audio]", e.message); } };
let musicNode = null, musicGain = null, musicLevel = 0.35, ambNode = null;

// ------------------------------------------------------------------ renderer and world
const renderer = new THREE.WebGLRenderer({ antialias: !TOUCH, preserveDrawingBuffer: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, TOUCH ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1000);
addEventListener("resize", () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); fx?.resize(); });
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a3020, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(30, 50, 20); sun.castShadow = true; sun.shadow.mapSize.set(TOUCH ? 1024 : 2048, TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 200 });
scene.add(sun, sun.target);
const fx = createFX({ renderer, scene, camera, sun, quality: QUALITY, report: (m) => report(m) });
GS.quality = QUALITY;

const lockPointer = () => { try { const r = renderer.domElement.requestPointerLock?.(); r?.catch?.(() => {}); } catch {} };
const gltf = new GLTFLoader();
const modelCache = {};
const texCache = {};
const texLoader = new THREE.TextureLoader();
// Accept an Entity, a THREE.Vector3, an [x,y,z] array or a plain {x,y,z} object wherever a position is expected.
function P(a) {
  if (!a) return new THREE.Vector3();
  if (a.isVector3) return a;
  if (a.pos?.isVector3) return a.pos;
  if (Array.isArray(a)) return new THREE.Vector3(+a[0] || 0, +a[1] || 0, +a[2] || 0);
  return new THREE.Vector3(+a.x || 0, +a.y || 0, +a.z || 0);
}
const num = (v, d) => (Array.isArray(v) ? +v[0] : +v) || d;
const isColor = (v) => typeof v === "string" || typeof v === "number";
function texture(file, repeat = 1) {
  repeat = num(repeat, 1);
  const key = file + "@" + repeat;
  if (!texCache[key]) {
    const t = texLoader.load("assets/" + file, undefined, undefined, () => report("tekstur tidak ditemukan: " + file));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.colorSpace = THREE.SRGBColorSpace;
    texCache[key] = t;
  }
  return texCache[key];
}
const color = (c, d = 0xcccccc) => new THREE.Color(isColor(c) ? c : d);
function material(o) {
  if (o.pbr) { const m = fx.pbr(o.pbr, { repeat: o.repeat ?? 1, tint: o.tint, grime: o.grime, scratches: o.scratches, wear: o.wear, color: o.color && o.tint == null ? undefined : undefined }); if (o.emissive) { m.emissive = color(o.emissive); m.emissiveIntensity = o.glow ?? 1.5; } return m; }
  const m = new THREE.MeshStandardMaterial({ color: color(o.color), roughness: o.roughness ?? 0.8, metalness: o.metalness ?? 0.05 });
  if (o.texture) m.map = texture(o.texture, o.repeat || 1);
  if (o.emissive) { m.emissive = color(o.emissive); m.emissiveIntensity = o.glow ?? 1; }
  if (o.opacity != null && o.opacity < 1) { m.transparent = true; m.opacity = o.opacity; }
  return m;
}

// ------------------------------------------------------------------ entities
const entities = [];
let player = null;
const NOT_FOE = /^(item|prop|tex|ground|crate|barrel|box|wall|rock|tree|checkpoint|coin|bullet|projectile|deco)/i;
const tagIs = (e, t) => t === "*" || e.tag === t || (typeof t === "string" && t.endsWith("*") && String(e.tag).startsWith(t.slice(0, -1)));
const isFoe = (e) => e.alive && e !== player && !e.data.projectile && !e.data.friend && !e.data.destructible && !e.data.hazard && (e.data.foe || (e.maxHp > 1 && !NOT_FOE.test(String(e.tag))));
const byTag = (t) => (t === "player" ? (player?.alive ? [player] : []) : t === "foe" ? entities.filter(isFoe) : t === "__breakable" ? entities.filter((e) => e.alive && e.data.destructible) : entities.filter((e) => e.alive && tagIs(e, t)));
let groundY = 0, groundSize = 0;
const groundAt = (x, z) => (fx.terrain ? fx.terrain.heightAt(x, z) : groundY);
class Entity {
  constructor(obj, o = {}) {
    this.obj = obj; this.tag = o.tag || "thing"; this.solid = o.solid ?? false; this.alive = true;
    this.vel = new THREE.Vector3(); this.data = { ...(o.data || {}) }; this.physics = !!o.physics; this.grounded = false;
    this.radius = o.radius ?? 0.5; this.halfH = o.halfH ?? 0.5; this.mixer = null; this.actions = {}; this.current = null;
    this.hp = o.hp ?? 1; this.maxHp = this.hp; this.ready = Promise.resolve(this);
    obj.userData.entity = this; scene.add(obj); entities.push(this);
  }
  get pos() { return this.obj.position; }
  get position() { return this.obj.position; } get rotation() { return this.obj.rotation; }
  get x() { return this.obj.position.x; } set x(v) { this.obj.position.x = v; }
  get y() { return this.obj.position.y; } set y(v) { this.obj.position.y = v; }
  get z() { return this.obj.position.z; } set z(v) { this.obj.position.z = v; }
  remove() { if (!this.alive) return; this.alive = false; scene.remove(this.obj); }
  play(name, fade = 0.25) {
    if (!this.mixer || !name) return false;
    const key = Object.keys(this.actions).find((k) => k.toLowerCase() === String(name).toLowerCase())
      || Object.keys(this.actions).find((k) => k.toLowerCase().includes(String(name).toLowerCase()));
    if (!key || this.current === key) return !!key;
    const next = this.actions[key];
    next.reset().fadeIn(fade).play();
    if (this.current) this.actions[this.current].fadeOut(fade);
    this.current = key; return true;
  }
  animations() { return Object.keys(this.actions); }
  playOnce(name, sec = 0.6) { this.rig?.trigger(name, sec); if (this.play(name, 0.1)) this.data._animLock = elapsed + sec; }
  box() {
    const b = new THREE.Box3().setFromObject(this.obj);
    return b.isEmpty() ? new THREE.Box3(this.pos.clone().subScalar(this.radius), this.pos.clone().addScalar(this.radius)) : b;
  }
  face(target) { const t = P(target); this.obj.rotation.y = Math.atan2(t.x - this.x, t.z - this.z); }
}
function place(obj, o) {
  obj.position.set(o.x || 0, o.y ?? 0, o.z || 0);
  if (o.rotY) obj.rotation.y = o.rotY;
  obj.traverse((c) => { if (c.isMesh) { c.castShadow = o.shadow ?? true; c.receiveShadow = true; } });
}
function shape(geo, o, halfH) {
  const mesh = new THREE.Mesh(geo, material(o));
  place(mesh, o);
  return new Entity(mesh, { solid: o.solid ?? true, ...o, halfH, radius: o.radius });
}

// ------------------------------------------------------------------ hud, overlays, particles
const hud = {}, bars = {};
function hudLine(id, text) {
  let el = hud[id];
  if (!el) { el = hud[id] = document.createElement("div"); el.className = "gs-line"; $("#gs-hud").appendChild(el); }
  if (text !== undefined) el.textContent = String(text).replace(/<[^>]*>/g, "");
  return el;
}
let bigTimer = null;
function bigText(text, sec = 2) {
  const el = $("#gs-big"); el.textContent = text; el.style.opacity = 1;
  clearTimeout(bigTimer); if (sec > 0) bigTimer = setTimeout(() => (el.style.opacity = 0), sec * 1000);
}
function bar(id, v, label = "", col = "#4ade80") {
  let el = bars[id];
  if (!el) { el = bars[id] = document.createElement("div"); el.className = "gs-bar"; el.innerHTML = "<span></span><i></i>"; $("#gs-bars").appendChild(el); }
  el.querySelector("span").textContent = label; const i = el.querySelector("i");
  i.style.width = Math.max(0, Math.min(1, v)) * 100 + "%"; i.style.background = col;
}
const particles = [];
const pGeo = new THREE.SphereGeometry(1, 6, 4);
const pPool = [];
function burst(at, o = {}) {
  const p = P(at), n = Math.min(Math.round((o.count ?? 18) * (QUALITY === "low" ? 0.6 : 1)), 80);
  for (let i = 0; i < n; i++) {
    const m = pPool.pop() || new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    m.material.color.set(color(o.color, 0xffd166)); m.material.opacity = 1;
    m.scale.setScalar(o.size ?? 0.12); m.position.copy(p);
    const s = o.speed ?? 5;
    m.userData.v = new THREE.Vector3((Math.random() - 0.5) * s, Math.random() * s, (Math.random() - 0.5) * s);
    m.userData.life = m.userData.max = o.life ?? 0.8; scene.add(m); particles.push(m);
  }
}
let shakeT = 0, shakeA = 0;
const fades = [];   // short-lived meshes: {m, life, max, grow}
function fadeMesh(m, life, grow = 0) { scene.add(m); fades.push({ m, life, max: life, grow }); }
function slashFx(from, o = {}) {
  const arc = THREE.MathUtils.degToRad(o.arc ?? 110), r = o.range ?? 2.2;
  const geo = new THREE.RingGeometry(r * 0.35, r, 24, 1, -arc / 2, arc);
  const mat = new THREE.MeshBasicMaterial({ color: color(o.color, 0xbfe6ff), transparent: true, opacity: 0.85, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, depthWrite: false });
  const m = new THREE.Mesh(geo, mat);
  m.rotation.order = "YXZ"; m.rotation.y = from.obj.rotation.y - Math.PI / 2; m.rotation.x = -Math.PI / 2;
  m.position.set(from.x, from.y + (from.halfH || 0.9) * 1.1, from.z);
  fadeMesh(m, o.heavy ? 0.28 : 0.18, 0);
}
function ringFx(at, o = {}) {
  const p = P(at), m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: color(o.color, 0x4cc9ff),
    transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(p.x, p.y + 0.15, p.z); m.userData.target = o.radius ?? 6;
  fadeMesh(m, 0.45, 1);
}
const popups = [];
function popText(at, text, col = "#fff") {
  const d = document.createElement("div"); d.className = "gs-pop"; d.textContent = text; d.style.color = col;
  document.body.appendChild(d); popups.push({ d, p: P(at).clone().setY(P(at).y + 2), life: 0.9 });
}
const cooldowns = {};
let bossTrack = null, touchUi = null;

// ------------------------------------------------------------------ timers, contacts, game state
let timers = [], contacts = [], touching = new Set();
let over = false, paused = false, elapsed = 0;
const camState = { yaw: 0, pitch: 0.35, dist: 7 };
const sunOffset = new THREE.Vector3(30, 50, 20), camRay = new THREE.Raycaster();

function makeApi(game) {
  const g = {
    THREE, scene, camera, renderer, state: {}, score: 0, get time() { return elapsed; }, get player() { return player; },
    sky(top = "#7cc4ff", bottom = "#e8f4ff") {
      const c = document.createElement("canvas"); c.width = 2; c.height = 256;
      const x = c.getContext("2d"), gr = x.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, top); gr.addColorStop(1, bottom); x.fillStyle = gr; x.fillRect(0, 0, 2, 256);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
    },
    fog(col = "#cfe6ff", near = 30, far = 160) { near = Math.max(8, num(near, 30)); far = Math.max(near + 50, num(far, 160)); scene.fog = new THREE.Fog(color(col), near, far); },
    lights(o = {}) {
      if (isColor(o.sun)) sun.color = color(o.sun); if (o.sunIntensity != null) sun.intensity = num(o.sunIntensity, 2);
      if (isColor(o.ambient)) hemi.color = color(o.ambient); if (o.ambientIntensity != null) hemi.intensity = num(o.ambientIntensity, 1);
      // Readability floor: keep the scene visible on phone screens even when a stage asks for night/darkness.
      const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      const sl = lum(sun.color) * sun.intensity; if (sl < 1.5) sun.intensity *= 1.5 / Math.max(sl, 0.05);
      if (lum(hemi.color) < 0.25) hemi.color.lerp(new THREE.Color(0x9fb0c8), 0.6);
      const hl = lum(hemi.color) * hemi.intensity; if (hl < 0.55) hemi.intensity *= 0.55 / Math.max(hl, 0.02);
      if (o.sunDir) { const v = P(o.sunDir).clone(); if (v.y < 0) v.negate(); if (v.lengthSq() < 1e-6) v.set(0.5, 1, 0.3); sunOffset.copy(v.normalize().multiplyScalar(60)); }
    },
    pointLight(o = {}) { const l = new THREE.PointLight(color(o.color, 0xffaa55), o.intensity ?? 20, o.range ?? 15); l.position.set(o.x || 0, o.y ?? 3, o.z || 0); scene.add(l); return l; },
    ground(o = {}) {
      groundY = o.y ?? 0; groundSize = o.size ?? 200;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, groundSize), material({ color: o.color ?? "#5d8a4a", texture: o.texture, repeat: o.repeat ?? groundSize / 4 }));
      m.rotation.x = -Math.PI / 2; m.position.y = groundY; m.receiveShadow = true; scene.add(m); return m;
    },
    box(o = {}) { const w = o.w ?? 1, h = o.h ?? 1, d = o.d ?? 1; return shape(new THREE.BoxGeometry(w, h, d), { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) + h / 2, radius: o.radius ?? Math.max(w, d) / 2 }, h / 2); },
    sphere(o = {}) { const r = o.r ?? 0.5; return shape(new THREE.SphereGeometry(r, 24, 16), { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) + r, radius: r, solid: o.solid ?? false }, r); },
    cylinder(o = {}) { const r = o.r ?? 0.5, h = o.h ?? 1; return shape(new THREE.CylinderGeometry(r, o.r2 ?? r, h, 24), { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) + h / 2, radius: r }, h / 2); },
    cone(o = {}) { const r = o.r ?? 0.5, h = o.h ?? 1; return shape(new THREE.ConeGeometry(r, h, 20), { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) + h / 2, radius: r }, h / 2); },
    model(file, o = {}) {
      const holder = new THREE.Group(); place(holder, { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) });
      const e = new Entity(holder, { solid: o.solid ?? false, ...o, radius: o.radius ?? 0.6, halfH: (o.height ?? 1.8) / 2 });
      e.ready = (modelCache[file] ||= gltf.loadAsync("assets/" + file)).then((res) => {
        const inst = res.animations?.length ? cloneSkinned(res.scene) : res.scene.clone(true);
        const box = new THREE.Box3().setFromObject(inst), size = box.getSize(new THREE.Vector3());
        const s = o.height ? o.height / (size.y || 1) : (o.scale ?? 1);
        inst.scale.setScalar(s);
        const b2 = new THREE.Box3().setFromObject(inst);
        inst.position.y -= b2.min.y; inst.position.x -= (b2.min.x + b2.max.x) / 2; inst.position.z -= (b2.min.z + b2.max.z) / 2;
        if (o.faceBack) inst.rotation.y = Math.PI;
        inst.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
        holder.add(inst);
        const sz = b2.getSize(new THREE.Vector3()); e.radius = o.radius ?? Math.max(0.3, Math.max(sz.x, sz.z) / 2); e.halfH = sz.y / 2;
        if (res.animations?.length) {
          e.mixer = new THREE.AnimationMixer(inst);
          for (const clip of res.animations) e.actions[clip.name] = e.mixer.clipAction(clip);
          e.play(o.anim || "idle") || e.play(res.animations[0].name);
        }
        return e;
      }).catch((err) => { report(`model gagal dimuat: ${file} (${err.message || err})`); return e; });
      return e;
    },
    createPlayer(o = {}) {
      let e; const ch = g.character;
      if (player?.alive) return player; // one player per stage
      if (!o.model && (ch || o.look)) {
        const c = ch || {};
        e = figureEntity({ look: c.look || o.look || "hero", weapon: c.weapon || o.weapon, hair: c.hair, outfit: c.outfit, accent: c.accent, skin: c.skin, hairStyle: c.hairStyle, cape: c.cape ?? true, aura: c.aura, portrait: c.portrait }, { ...o, tag: "player" });
        o = { ...o, hp: o.hp ?? c.hp ?? 120, speed: o.speed ?? c.speed ?? 6, attack: o.attack ?? c.attack ?? 20 };
      } else if (o.model) e = g.model(o.model, { height: o.height ?? 1.8, ...o, tag: "player" });
      else {
        const grp = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 1.0, 6, 12), material({ color: o.color ?? "#ffb703" }));
        body.position.y = 0.9; const eye = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.1), material({ color: "#222" }));
        eye.position.set(0, 1.35, 0.38); grp.add(body, eye); place(grp, { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) });
        e = new Entity(grp, { tag: "player", radius: 0.45, halfH: 0.9 });
      }
      Object.assign(e, { physics: true, speed: o.speed ?? 6, runMul: o.run ?? 1.7, jumpPower: o.jump ?? 8, mode: o.mode || "third", tag: "player", solid: false });
      e.hp = o.hp ?? 3; e.maxHp = e.hp; e.lives = o.lives ?? 0; e.blocking = false;
      e.combat = o.combat !== false; e.atk = o.attack ?? 20; e.special = o.special || ch?.special || "area"; e.stamina = e.maxStamina = o.stamina ?? ch?.stamina ?? 100;
      blob(e, 0.7);
      e.data._checkpoint = new THREE.Vector3(e.x, e.y, e.z);
      camState.dist = o.camDist ?? (e.mode === "top" ? 14 : 7); camState.yaw = o.rotY ?? 0;
      player = e; return e;
    },
    find(tag) { return byTag(tag); },
    first(tag) { return byTag(tag)[0] || null; },
    foes() { return entities.filter(isFoe); },
    boss(o = {}) { return g.enemy({ hp: 400, tag: "boss", ...o, boss: (typeof o.boss === "string" && o.boss) || o.name || "Boss" }); },
    enemy(o = {}) {
      const tag = o.tag || (o.boss ? "boss" : "enemy"), h = o.height ?? (o.boss ? 3 : 1.8);
      const look = o.look || (/wolf|serigala|hound|beast|anjing/i.test(tag) ? "wolf" : /spirit|roh|ghost|hantu|wisp/i.test(tag) ? "spirit" : /golem|giant|raksasa/i.test(tag) ? "golem" : /oni|demon|iblis/i.test(tag) ? "oni" : /ninja|assassin/i.test(tag) ? "ninja" : o.boss ? "samurai" : "bandit");
      const e = o.model ? g.model(o.model, { ...o, height: h, tag, solid: false })
        : figureEntity({ look, outfit: o.color ?? (o.boss ? "#4a1660" : look === "wolf" ? "#4b4038" : "#5a2b2b"), accent: o.accent ?? (o.boss ? "#d4af37" : "#2b2b2b"), hair: o.hair ?? "#111", eyes: o.eyes, aura: o.aura ?? (o.boss ? "#b44cff" : null), weapon: o.weapon, cape: !!o.boss, scale: o.scale ?? (o.boss ? 1.6 : 1) }, { ...o, tag, solid: false });
      blob(e, o.boss ? 1.4 : 0.6);
      e.hp = e.maxHp = o.hp ?? (o.boss ? 300 : 40); e.data.foe = true;
      e.data.ai = { speed: o.speed ?? (o.boss ? 2.4 : 3), damage: o.damage ?? (o.boss ? 18 : 8), range: o.range ?? (o.boss ? 2.6 : 1.8), boss: !!o.boss, ranged: !!o.ranged,
                    cooldown: o.cooldown ?? (o.boss ? 1.8 : 1.6), windup: o.windup ?? (o.boss ? 0.55 : 0.4), sight: o.sight ?? (o.boss ? 30 : 16), state: "idle", phase: 0, slam: o.boss };
      if (o.boss) g.bossBar(e, typeof o.boss === "string" ? o.boss : "Boss");
      return e;
    },
    winWhenCleared(text) { game.winText = text || game.winText; game.autoWin = true; },
    all() { return entities.filter((e) => e.alive); },
    dist(a, b) { const A = P(a), B = P(b), hasY = (v) => v && (v.isVector3 || v.pos || (Array.isArray(v) ? v.length > 2 : v.y != null));
      return Math.hypot(A.x - B.x, hasY(a) && hasY(b) ? A.y - B.y : 0, A.z - B.z); },
    near(a, b, d = 1.5) { return g.dist(a, b) <= d; },
    onTouch(tagA, tagB, fn) { contacts.push({ tagA, tagB, fn }); },
    moveToward(e, target, speed, dt) {
      if (e?.data && !engineMoving) e.data._ctl = elapsed;
      const t = P(target), dir = new THREE.Vector3(t.x - e.x, 0, t.z - e.z); const len = dir.length();
      if (len < 0.05) return true; dir.multiplyScalar(Math.min(speed * dt, len) / len); e.pos.add(dir); e.obj.rotation.y = Math.atan2(dir.x, dir.z); return false;
    },
    wander(e, speed, dt, radius = 10) {
      const d = e.data; if (!d._home) d._home = e.pos.clone();
      if (!d._goal || g.dist(e, d._goal) < 0.5) d._goal = new THREE.Vector3(d._home.x + (Math.random() - 0.5) * 2 * radius, e.y, d._home.z + (Math.random() - 0.5) * 2 * radius);
      g.moveToward(e, d._goal, speed, dt);
    },
    shoot(from, o = {}) {
      const dir = o.dir ? new THREE.Vector3(...o.dir).normalize() : new THREE.Vector3(Math.sin(from.obj.rotation.y), 0, Math.cos(from.obj.rotation.y));
      const b = g.sphere({ x: from.x + dir.x, y: from.y + (o.height ?? 1.2), z: from.z + dir.z, r: o.r ?? 0.15, color: o.color ?? "#ffef5a", emissive: o.color ?? "#ffef5a", tag: o.tag ?? "bullet", solid: false });
      b.vel.copy(dir.multiplyScalar(o.speed ?? 20)); b.data.life = o.life ?? 2; b.data.owner = from.tag; b.data.projectile = true; b.obj.children.forEach?.(() => {});
      b.obj.castShadow = false; return b;
    },
    after(sec, fn) { timers.push({ t: elapsed + sec, fn, every: 0 }); },
    every(sec, fn) { timers.push({ t: elapsed + sec, fn, every: sec }); },
    key(code) { return keys.has(code); },
    pressed(code) { return justPressed.has(code); },
    hud: hudLine, bigText, bar, burst,
    addScore(n = 1) { g.score += n; hudLine("score", `Skor: ${g.score}`); },
    shake(a = 0.3, sec = 0.3) { shakeA = a; shakeT = sec; },
    sound(name, vol) { try { if (PRESETS[name] || !name.includes(".")) return synth(name, vol); loadAudio(name).then((b) => { const s = ac().createBufferSource(), gn = ac().createGain(); gn.gain.value = vol ?? 0.6; s.buffer = b; s.connect(gn).connect(ac().destination); s.start(); }).catch(audioFail); } catch (e) { report("audio: " + e.message); } },
    music(file, vol = 0.35) { musicLevel = vol; loadAudio(file).then((b) => { if (musicNode) { try { musicNode.stop(); } catch {} } const s = ac().createBufferSource(), gn = ac().createGain(); gn.gain.value = vol; s.buffer = b; s.loop = true; s.connect(gn).connect(ac().destination); s.start(); musicNode = s; musicGain = gn; }).catch(audioFail); },
    // ---- world building (graphics module)
    terrain(o = {}) {
      const t = fx.makeTerrain(o, (size) => { const m = o.pbr ? fx.pbr(o.pbr, { repeat: (o.repeat ?? size / 6), tint: o.tint, scratches: false }) : material({ color: o.color ?? "#5d8a4a" }); return m; });
      groundSize = t.size; groundY = o.y ?? 0; return t;
    },
    road(o = {}) { const r = fx.road(o, () => fx.pbr(o.pbr || "cobble", { repeat: [1, 1], tint: o.tint, scratches: false })); if (r && o.cobbles !== false) fx.instance("cobble", fx.scatterPoints({ count: o.cobbles ?? Math.round(r.length * r.width * 1.2), along: 0, scale: [0.7, 1.3], clearStart: false }, r), { solid: false, shadow: false }); if (r && o.edge) fx.instance(o.edge, fx.linePoints(r, { every: o.every ?? 8, offset: o.edgeOffset ?? 1 }), {}); roads.push(r); return r; },
    scatter(name, o = {}) {
      if (typeof name === "object") { o = name; name = o.prefab || o.type || o.name || "rock"; }
      else if (!fx.prefabNames.includes(name) && (o.prefab || o.type)) name = o.prefab || o.type;
      const road = o.road === true ? roads[roads.length - 1] : o.road || (o.along != null ? roads[roads.length - 1] : null);
      const pts = fx.scatterPoints({ startX: player?.x ?? 0, startZ: player?.z ?? 0, ...o }, road || (roads.length ? roads[roads.length - 1] : null));
      return fx.instance(name, pts, o);
    },
    instances(name, points, o = {}) { return fx.instance(name, points.map((p) => (Array.isArray(p) ? { x: p[0], z: p[1], s: p[2] ?? 1, ry: p[3] ?? 0 } : p)), o); },
    prefabs() { return fx.prefabNames.slice(); },
    water(o = {}) { const m = fx.mirror(o); if (o.hurt) hazards.push({ type: "water", x: o.x ?? 0, z: o.z ?? 0, w: o.w ?? 20, d: o.d ?? 20, dmg: o.hurt }); return m; },
    mirror(o = {}) { return fx.mirror({ reflect: true, ...o }); },
    lightShaft(o = {}) { return fx.shaft(o); },
    dust(o = {}) { return fx.dust({ y: groundAt(o.x ?? 0, o.z ?? 0), ...o }); },
    weather(type = "rain", o = {}) { return fx.weather(type, o); },
    grade(o = {}) { fx.grade(typeof o === "string" ? { preset: o } : o); },
    bloom(o = {}) { fx.bloom(o); },
    godrays(o = {}) { fx.godrays(o); },
    dof(o = {}) { fx.dof(o); },
    lensflare(on = true) { fx.lensflare(on); },
    pbr(type, o = {}) { return fx.pbr(type, o); },
    heightAt(x, z) { return groundAt(x, z); },
    dayNight(o = {}) { dayCycle = { speed: o.speed ?? 0.01, t: o.start ?? 0.3 }; },
    ambience(type = "wind", vol = 0.12) { startAmbience(type, vol); },
    decal(at, type = "crack", size = 2) { decal(P(at), type, size); },
    hazard(o = {}) { return addHazard(o); },
    platform(o = {}) { return addHazard({ type: "platform", ...o }); },
    breakable(o = {}) {
      const kind = o.kind || "crate", e = kind === "barrel" ? g.cylinder({ r: 0.45, h: 1.1, pbr: "rust", ...o, solid: true }) : kind === "vase" ? g.cylinder({ r: 0.35, r2: 0.25, h: 0.9, color: "#8a5a3a", ...o, solid: true }) : g.box({ w: 1, h: 1, d: 1, pbr: "plank", ...o, solid: true });
      e.hp = e.maxHp = o.hp ?? 20; e.data.destructible = true; e.data.drop = o.drop; e.tag = o.tag || "breakable"; return e;
    },
    item(o = {}) {
      const type = o.type || "heal", col = { heal: "#ff4d6d", stamina: "#ffd23f", key: "#ffe08a", power: "#4cc9ff", coin: "#ffd166" }[type] || o.color || "#ffffff";
      const e = g.sphere({ x: o.x ?? 0, z: o.z ?? 0, y: (o.y ?? groundAt(o.x ?? 0, o.z ?? 0)) + 0.8, r: 0.32, color: col, emissive: col, glow: 2.5, tag: o.tag || "item_" + type, solid: false });
      e.data.item = { type, amount: o.amount ?? (type === "heal" ? 35 : type === "stamina" ? 60 : 1), name: o.name }; e.data.friend = true; return e;
    },
    interact(target, label, fn) { interactions.push({ e: target, label, fn, once: true }); },
    objective(text) { hudLine("objective", "Tujuan: " + text); },
    give(name, n = 1) { inventory[name] = (inventory[name] || 0) + n; showInventory(); },
    has(name, n = 1) { return (inventory[name] || 0) >= n; },
    take(name, n = 1) { if (!g.has(name, n)) return false; inventory[name] -= n; showInventory(); return true; },
    get character() { return selectedChar; },
    get stage() { return stageIndex + 1; },
    get stageCount() { return stageList.length; },
    get stats() { return { ...stats }; },
    damage(e, n = 1, from = null) {
      if (!e?.alive || e.data._inv > elapsed) return false;
      if (e === player && (e.data._dodge || 0) > elapsed) return false;
      if (e === player && e.blocking && elapsed - (e.data._blockStart || -9) < 0.28) { // parry window
        synth("parry", 0.2); popText(e, "PARRY!", "#7fe8ff"); hitStop = 0.12; g.burst(e.pos.clone().setY(e.y + 1.3), { color: "#bff4ff", count: 16, size: 0.08 });
        const src = from || attackerOf.get(e); if (src?.alive) { src.data._stun = elapsed + 1.3; src.rig?.trigger("hit", 0.3); popText(src, "Terpental!", "#7fe8ff"); }
        e.data._inv = elapsed + 0.3; return false;
      }
      if (e === player) n = Math.max(1, Math.round(n * difficulty()));
      if (e === player && e.blocking) { n = Math.ceil(n * 0.2); synth("block", 0.12); g.burst(e.pos.clone().setY(e.y + 1.2), { color: "#bfe6ff", count: 6, size: 0.07 }); }
      e.hp -= n; e.data._inv = elapsed + (e === player ? 0.6 : 0.12);
      popText(e, "-" + n, e === player ? "#ff6b81" : "#ffe08a");
      g.burst(e.pos.clone().setY(e.y + 1), { color: e === player ? "#ff4d6d" : "#ffffff", count: 10 });
      if (e === player) {
        g.shake(0.25, 0.25); if (!e.blocking) g.sound("hit"); bar("hp", e.hp / e.maxHp, "Nyawa", "#ff4d6d");
        if (e.hp <= 0) {
          if (e.lives > 0) { e.lives--; stats.deaths++; g.respawn(); g.bigText(`Bangkit lagi · sisa ${e.lives}`, 2); }
          else { e.playOnce("death", 5); stats.deaths++; g.lose(cur.loseText || game.loseText || "Kamu kalah!"); }
        }
      } else {
        e.playOnce("hit", 0.3); synth("hit", 0.08, e);
        if (e.hp <= 0) {
          if (e.data.destructible) { debris(e); synth("break", 0.16, e); if (e.data.drop) g.item({ x: e.x, z: e.z, type: e.data.drop }); }
          else { g.burst(e.pos.clone().setY(e.y + 0.8), { count: 24 }); synth("explode", 0.18, e); decal(e, "stain", 1.6); if (isFoe(e)) stats.kills++; }
          e.remove(); e.data._blob && (e.data._blob.visible = false); cur.onKill?.(g, e); if (cur !== game) game.onKill?.(g, e);
        }
      }
      return true;
    },
    heal(e, n) { if (!e?.alive) return 0; const before = e.hp; e.hp = Math.min(e.maxHp, e.hp + n); const got = Math.round(e.hp - before); if (got > 0) { popText(e, "+" + got, "#7dffa8"); synth("heal", 0.12); } if (e === player) bar("hp", e.hp / e.maxHp, "Nyawa", "#ff4d6d"); return got; },
    attack(from, o = {}) {
      const range = o.range ?? 2.2, arc = THREE.MathUtils.degToRad(o.arc ?? 110), tags = [...new Set([].concat(o.tag ?? [], from === player ? "foe" : o.tag ? [] : "player"))];
      if (from === player) autoAim(range + 1.5);
      const fy = from.obj.rotation.y, fx = Math.sin(fy), fz = Math.cos(fy), hits = [];
      if (from === player) tags.push("__breakable");
      slashFx(from, { range, arc: o.arc, color: o.color, heavy: o.heavy }); synth(o.heavy ? "heavy" : "slash", 0.14);
      if (from.mixer) from.playOnce(o.anim || "attack", o.heavy ? 0.8 : 0.5);
      for (const e of new Set(tags.flatMap(byTag))) {
        if (e === from) continue;
        const dx = e.x - from.x, dz = e.z - from.z, d = Math.hypot(dx, dz);
        if (d > range + e.radius) continue;
        if (d > 0.3 && Math.acos(THREE.MathUtils.clamp((dx * fx + dz * fz) / d, -1, 1)) > arc / 2) continue;
        if (g.damage(e, o.damage ?? 1, from)) { hits.push(e); if (o.knockback !== 0) g.knockback(e, from, o.knockback ?? (o.heavy ? 9 : 5)); }
      }
      if (hits.length) { g.shake(o.heavy ? 0.22 : 0.1, 0.12); hitStop = Math.max(hitStop, o.heavy ? 0.09 : 0.045); }
      if (o.heavy) decal({ x: from.x + fx * 1.6, z: from.z + fz * 1.6 }, "crack", 2.2);
      else if (hits.length && Math.random() < 0.5) decal({ x: from.x + fx * 1.3, z: from.z + fz * 1.3 }, "slash", 1.4, fy);
      return hits;
    },
    areaAttack(from, o = {}) {
      const r = o.radius ?? 6, tags = [...new Set([].concat(o.tag ?? [], from === player ? "foe" : o.tag ? [] : "player"))], hits = [];
      ringFx(from, { radius: r, color: o.color }); decal(from, "scorch", r * 0.9); if (from === player) tags.push("__breakable"); g.burst(from.pos.clone().setY(from.y + 1), { color: o.color ?? "#4cc9ff", count: 40, speed: 9 });
      synth("power", 0.16); g.shake(0.4, 0.4); if (from.mixer) from.playOnce(o.anim || "attack", 0.8);
      for (const e of new Set(tags.flatMap(byTag)))
        if (e !== from && g.dist(from, e) <= r + e.radius && g.damage(e, o.damage ?? 3, from)) { hits.push(e); g.knockback(e, from, o.knockback ?? 10); }
      return hits;
    },
    knockback(e, from, force = 5) {
      if (!e?.alive) return; const dx = e.x - P(from).x, dz = e.z - P(from).z, d = Math.hypot(dx, dz) || 1;
      e.vel.x = (dx / d) * force; e.vel.z = (dz / d) * force; e.data._slide = 0.25; if (e.physics) e.vel.y = Math.max(e.vel.y, force * 0.35);
    },
    dash(e, target, speed = 14, sec = 0.5) {
      const t = P(target), dx = t.x - e.x, dz = t.z - e.z, d = Math.hypot(dx, dz) || 1;
      e.vel.x = (dx / d) * speed; e.vel.z = (dz / d) * speed; e.obj.rotation.y = Math.atan2(dx, dz); e.data._slide = sec;
    },
    cooldown(name, sec) { if ((cooldowns[name] || 0) > elapsed) return false; cooldowns[name] = elapsed + sec; return true; },
    cooldownLeft(name) { return Math.max(0, (cooldowns[name] || 0) - elapsed); },
    enemyAttack(e, o = {}) {
      const target = o.target || player; if (!e?.alive || !target?.alive || (e.data._stun || 0) > elapsed) return false;
      const range = o.range ?? 1.8;
      if (g.dist(e, target) > range + target.radius || (e.data._atkT || 0) > elapsed) return false;
      e.data._atkT = elapsed + (o.cooldown ?? 1.5); e.face(target); e.playOnce(o.anim || "attack", 0.7);
      const windup = o.windup ?? 0.35;
      g.burst(e.pos.clone().setY(e.y + (e.halfH || 0.9) * 1.6), { color: o.color ?? "#ff3b3b", count: 5, size: 0.08, speed: 1.5, life: windup });
      timers.push({ t: elapsed + windup, every: 0, fn: () => {
        if (!e.alive || !target.alive || g.dist(e, target) > range + target.radius + 0.6) return;
        if ((e.data._stun || 0) > elapsed) return;
        slashFx(e, { range, color: o.color ?? "#ff5c5c" }); attackerOf.set(target, e); synth("slash", 0.1, e); g.damage(target, o.damage ?? 1, e); if (o.knockback !== 0) g.knockback(target, e, o.knockback ?? 4);
      } });
      return true;
    },
    chase(e, target, speed, dt, o = {}) {
      const t = target || player; if (!e?.alive || !t?.alive || (e.data._slide || 0) > 0 || (e.data._stun || 0) > elapsed) return "busy";
      const d = g.dist(e, t);
      if (d > (o.sight ?? 14)) { if (o.wander !== false) g.wander(e, speed * 0.4, dt, o.wanderRadius ?? 6); return "idle"; }
      if (d <= (o.stop ?? 1.5)) { e.face(t); if (e.mixer && !((e.data._animLock || 0) > elapsed)) e.play("idle"); return "near"; }
      g.moveToward(e, t, speed, dt); if (e.mixer && !((e.data._animLock || 0) > elapsed)) e.play(speed > 4 ? "run" : "walk") || e.play("walk") || e.play("run");
      return "chase";
    },
    phase(e, cuts = [0.66, 0.33]) { if (!e) return 0; const f = e.hp / (e.maxHp || 1); let i = 0; for (const c of cuts) if (f <= c) i++; return i; },
    bossBar(e, label = "Boss", col = "#b44cff") { if (e && e.obj) bossTrack = { e, label, col }; else report("g.bossBar: boss belum dibuat (simpan dulu di g.state)"); },
    checkpoint(at) { if (player) { player.data._checkpoint = P(at).clone(); g.bigText("Checkpoint", 1.5); synth("power", 0.1); } },
    respawn() {
      if (!player) return; const c = player.data._checkpoint; player.pos.set(c.x, c.y + 0.5, c.z); player.vel.set(0, 0, 0);
      player.hp = player.maxHp; player.data._inv = elapsed + 2; bar("hp", 1, "Nyawa", "#ff4d6d"); game.onRespawn?.(g);
    },
    popText,
    get blocking() { return !!player?.blocking; },
    get winText() { return game.winText; }, get loseText() { return game.loseText; },
    win(text) { text = (typeof text === "string" && text) || cur.winText || game.winText || "Kamu menang!"; if (over) return; if (stageList.length > 1 && stageIndex < stageList.length - 1) return stageClear(text); over = true; synth("win"); finish(stageList.length > 1 ? (game.winText || text) : text, true); },
    lose(text) { text = (typeof text === "string" && text) || cur.loseText || game.loseText || "Coba lagi!"; if (over) return; over = true; stageDeaths[stageIndex] = (stageDeaths[stageIndex] || 0) + 1; synth("lose"); finish(text, false); },
    random(a = 0, b = 1) { return a + Math.random() * (b - a); },
    pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; },
    clamp(v, a, b) { return Math.max(a, Math.min(b, v)); },
    log(...a) { GS.log.push(a.join(" ").slice(0, 200)); console.log("[game]", ...a); },
  };
  return g;
}
// ------------------------------------------------------------------ built-in gameplay systems (combat, AI, hazards, world feedback)
let foesSeen = 0, clearT = 0, hitStop = 0, cur = null, selectedChar = null, stageIndex = 0, stageList = [], dayCycle = null, lockTarget = null, inCombat = false, engineMoving = false;
const attackerOf = new WeakMap(), stats = { kills: 0, deaths: 0 }, stageDeaths = {}, roads = [], hazards = [], interactions = [], inventory = {}, decals = [], chunks = [];
const SPECIAL_CD = 7;
const difficulty = () => Math.max(0.6, 1 - (stageDeaths[stageIndex] || 0) * 0.12);
function figureEntity(look, o) {
  const { group, rig } = buildFigure(look); place(group, { ...o, y: o.y ?? groundAt(o.x || 0, o.z || 0) });
  const sc = look.scale ?? 1, e = new Entity(group, { tag: o.tag, solid: o.solid ?? false, radius: (look.look === "wolf" ? 0.6 : look.look === "golem" ? 0.7 : 0.45) * sc, halfH: rig.height * sc / 2, hp: o.hp, data: o.data });
  e.rig = rig;
  if (look.portrait) portraitColors("assets/" + look.portrait).then((c) => {
    if (!e.alive || !c.hair) return;
    const nf = buildFigure({ ...look, hair: look.hair || c.hair, outfit: look.outfit || c.outfit, accent: look.accent || c.accent });
    while (group.children.length) group.remove(group.children[0]);
    for (const ch of [...nf.group.children]) group.add(ch); e.rig = nf.rig;
  });
  return e;
}
const blobTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), gr = x.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, "rgba(0,0,0,0.55)"); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
function blob(e, r) { // contact shadow under characters
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 2; scene.add(m); e.data._blob = m;
}
const decalTex = {};
function decalTexture(type) {
  if (decalTex[type]) return decalTex[type];
  const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); x.translate(64, 64);
  if (type === "crack") { x.strokeStyle = "rgba(20,15,10,0.85)"; x.lineWidth = 3; for (let i = 0; i < 9; i++) { x.beginPath(); x.moveTo(0, 0); let px = 0, py = 0; const a = (i / 9) * Math.PI * 2; for (let k = 1; k < 6; k++) { px += Math.cos(a + (Math.random() - 0.5) * 0.8) * 11; py += Math.sin(a + (Math.random() - 0.5) * 0.8) * 11; x.lineTo(px, py); } x.lineWidth = 3.5 - i * 0.2; x.stroke(); } }
  else if (type === "slash") { x.rotate(0.3); x.fillStyle = "rgba(25,18,12,0.8)"; x.beginPath(); x.ellipse(0, 0, 60, 5, 0, 0, Math.PI * 2); x.fill(); x.fillStyle = "rgba(255,240,220,0.25)"; x.beginPath(); x.ellipse(0, -2, 52, 1.5, 0, 0, Math.PI * 2); x.fill(); }
  else if (type === "scorch") { const g2 = x.createRadialGradient(0, 0, 4, 0, 0, 62); g2.addColorStop(0, "rgba(10,8,6,0.9)"); g2.addColorStop(0.6, "rgba(30,20,12,0.6)"); g2.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = g2; x.fillRect(-64, -64, 128, 128); }
  else { const col = type === "mud" ? "70,50,30" : "90,10,14"; for (let i = 0; i < 14; i++) { x.fillStyle = `rgba(${col},${0.35 + Math.random() * 0.4})`; x.beginPath(); x.arc((Math.random() - 0.5) * 70, (Math.random() - 0.5) * 70, 6 + Math.random() * 20, 0, Math.PI * 2); x.fill(); } }
  return (decalTex[type] = new THREE.CanvasTexture(c));
}
function decal(at, type = "crack", size = 2, rot = Math.random() * 6.28) {
  if (!at) return; const p = P(at);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: decalTexture(type), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
  m.rotation.set(-Math.PI / 2, 0, rot); m.position.set(p.x, groundAt(p.x, p.z) + 0.04, p.z); m.renderOrder = 3; scene.add(m);
  decals.push({ m, life: 14 }); if (decals.length > (QUALITY === "low" ? 20 : 45)) { const d = decals.shift(); scene.remove(d.m); d.m.geometry.dispose(); d.m.material.dispose(); }
}
function debris(e) {
  const col = e.obj.material?.color?.clone?.() || new THREE.Color("#8a6a4a"), n = QUALITY === "low" ? 6 : 12;
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.18 + Math.random() * 0.2, 0.12 + Math.random() * 0.2, 0.15 + Math.random() * 0.2), new THREE.MeshStandardMaterial({ color: col, roughness: 0.9, transparent: true }));
    m.position.set(e.x, e.y + 0.5, e.z); m.castShadow = true; scene.add(m);
    chunks.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 7, 3 + Math.random() * 5, (Math.random() - 0.5) * 7), r: new THREE.Vector3(Math.random() * 8, Math.random() * 8, 0), life: 2.2 });
  }
}
function autoAim(range) {
  const p = player; if (!p) return;
  let t = lockTarget?.alive ? lockTarget : null;
  if (!t) { const fy = p.obj.rotation.y; let best = 1e9; for (const e of entities) { if (!(isFoe(e) || e.data.destructible)) continue; const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz); if (d > range) continue; const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(dx, dz) - fy), Math.cos(Math.atan2(dx, dz) - fy))); const score = d + ang * 2; if ((ang < 1.4 || d < 2) && score < best) { best = score; t = e; } } }
  if (t) p.obj.rotation.y = Math.atan2(t.x - p.x, t.z - p.z);
}
function toggleLock() {
  if (lockTarget?.alive) { lockTarget = null; popText(player, "Kunci lepas", "#cfd8ff"); return; }
  let best = null, bd = 22; for (const e of entities) if (isFoe(e)) { const d = GS.api.dist(player, e); if (d < bd) { bd = d; best = e; } }
  lockTarget = best; if (best) popText(best, "◎", "#ff6b6b");
}
// static colliders from instanced props (trees, rocks, walls) in a spatial hash grid
let colGrid = null, colCount = -1;
function staticCollide(e) {
  if (colCount !== fx.colliders.length) { colGrid = new Map(); colCount = fx.colliders.length; for (const c of fx.colliders) { const k = Math.floor(c.x / 4) + "," + Math.floor(c.z / 4); (colGrid.get(k) || colGrid.set(k, []).get(k)).push(c); } }
  if (!colCount) return;
  const gx = Math.floor(e.x / 4), gz = Math.floor(e.z / 4);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of colGrid.get(gx + i + "," + (gz + j)) || []) {
    if (e.y > c.y + c.h) continue; const dx = e.x - c.x, dz = e.z - c.z, d = Math.hypot(dx, dz), min = c.r + e.radius;
    if (d < min && d > 1e-4) { e.x = c.x + (dx / d) * min; e.z = c.z + (dz / d) * min; }
  }
}
// ---------------- hazards (stage obstacles)
const hzMat = {};
function hzMaterial(kind) {
  return (hzMat[kind] ||= kind === "metal" ? fx.pbr("scratched", {}) : kind === "rust" ? fx.pbr("rust", {}) : kind === "lava" ? fx.pbr("lava", { repeat: 2 }) : kind === "stone" ? fx.pbr("stone", {}) : kind === "wood" ? fx.pbr("plank", {}) : fx.pbr("rock", {}));
}
function inRect(h, p, pad = 0) { return Math.abs(p.x - h.x) < h.w / 2 + pad && Math.abs(p.z - h.z) < h.d / 2 + pad; }
function addHazard(o) {
  const g = GS.api, type = o.type || "spikes", x = o.x ?? 0, z = o.z ?? 0, y0 = groundAt(x, z), h = { type, x, z, y0, t: Math.random() * 3, objs: [], dmg: o.damage ?? 15, ...o };
  const add = (m) => { scene.add(m); h.objs.push(m); m.traverse?.((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); return m; };
  h.w = o.w ?? 3; h.d = o.d ?? 3; h.period = o.period ?? 2.6;
  if (type === "spikes") {
    const geo = new THREE.ConeGeometry(0.18, 0.9, 6), n = Math.max(2, Math.round(h.w / 0.6)) * Math.max(2, Math.round(h.d / 0.6)), im = new THREE.InstancedMesh(geo, hzMaterial("metal"), n), m4 = new THREE.Matrix4();
    let i = 0; for (let a = 0; a < Math.max(2, Math.round(h.w / 0.6)); a++) for (let b = 0; b < Math.max(2, Math.round(h.d / 0.6)); b++) im.setMatrixAt(i++, m4.makeTranslation(-h.w / 2 + (a + 0.5) * h.w / Math.max(2, Math.round(h.w / 0.6)), 0.45, -h.d / 2 + (b + 0.5) * h.d / Math.max(2, Math.round(h.d / 0.6))));
    const grp = new THREE.Group(); grp.add(im); grp.position.set(x, y0 - 0.95, z); add(grp); h.mesh = grp;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(h.w + 0.3, 0.08, h.d + 0.3), hzMaterial("rust")); plate.position.set(x, y0 + 0.04, z); add(plate);
  } else if (type === "fire") {
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 0.3, 12), hzMaterial("rust")); vent.position.set(x, y0 + 0.15, z); add(vent);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.6, 3, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0xff5a00, emissiveIntensity: 5, transparent: true, opacity: 0.85, depthWrite: false })); fl.position.set(x, y0 + 1.8, z); add(fl); h.mesh = fl;
    if (!fx.low) { h.light = new THREE.PointLight(0xff7a2a, 0, 9); h.light.position.set(x, y0 + 2, z); add(h.light); }
    h.w = h.d = 1.6;
  } else if (type === "blade") {
    const len = o.length ?? 4, pivot = new THREE.Group(); pivot.position.set(x, y0 + len + 1.2, z); add(pivot);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len, 6), hzMaterial("metal")); rod.position.y = -len / 2; pivot.add(rod);
    const blade = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.08, 24, 1, false, 0, Math.PI), new THREE.MeshStandardMaterial({ color: 0xcfd6dc, metalness: 1, roughness: 0.25, emissive: 0x551111, emissiveIntensity: 0.6 })); blade.rotation.x = Math.PI / 2; blade.position.y = -len; pivot.add(blade);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(o.axis === "z" ? 0.3 : 5, 0.3, o.axis === "z" ? 5 : 0.3), hzMaterial("wood")); beam.position.set(x, y0 + len + 1.3, z); add(beam);
    h.mesh = pivot; h.len = len; h.speed = o.speed ?? 1.7;
  } else if (type === "roller") {
    const r = o.r ?? 1.1, ball = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 2), hzMaterial("rock")); add(ball); h.mesh = ball; h.r = r;
    h.a = new THREE.Vector3(...(o.from ? [o.from[0], 0, o.from[1]] : [x - 10, 0, z])); h.b = new THREE.Vector3(...(o.to ? [o.to[0], 0, o.to[1]] : [x + 10, 0, z])); h.speed = o.speed ?? 6;
  } else if (type === "wind") {
    h.dir = new THREE.Vector3(o.dir?.[0] ?? 1, 0, o.dir?.[1] ?? 0).normalize(); h.force = o.force ?? 7; h.w = o.w ?? 8; h.d = o.d ?? 8;
    h.objs.push(fx.dust({ x, z, y: y0, r: Math.max(h.w, h.d) / 2, h: 4, count: 120, color: "#dfe9ff", size: 0.05 }));
  } else if (type === "lightning") {
    h.r = o.r ?? 12; h.every = o.every ?? 2.6; h.next = 1.5;
  } else if (type === "poison" || type === "lava") {
    h.r = o.r ?? 4;
    const m = type === "lava" ? new THREE.Mesh(new THREE.CircleGeometry(h.r, 32), hzMaterial("lava")) : new THREE.Mesh(new THREE.CircleGeometry(h.r, 32), new THREE.MeshBasicMaterial({ color: 0x6dff7a, transparent: true, opacity: 0.28, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, y0 + 0.05, z); add(m);
    if (type === "poison") h.objs.push(fx.dust({ x, z, y: y0, r: h.r, h: 2.5, count: 90, color: "#8dff9a", size: 0.09 }));
    h.dps = o.dps ?? (type === "lava" ? 25 : 8);
  } else if (type === "pit") {
    h.r = o.r ?? 2.5; const m = new THREE.Mesh(new THREE.CircleGeometry(h.r, 32), new THREE.MeshBasicMaterial({ color: 0x050505 })); m.rotation.x = -Math.PI / 2; m.position.set(x, y0 + 0.05, z); add(m);
    const rim = new THREE.Mesh(new THREE.RingGeometry(h.r, h.r + 0.4, 32), hzMaterial("stone")); rim.rotation.x = -Math.PI / 2; rim.position.set(x, y0 + 0.06, z); add(rim);
  } else if (type === "platform" || type === "crumble") {
    const e = g.box({ x, z, y: (o.y ?? y0 + 1) , w: h.w, h: o.h ?? 0.6, d: h.d, pbr: o.pbr || (type === "crumble" ? "stone" : "plank"), solid: true, tag: o.tag || type });
    e.data.hazard = true; h.e = e; h.home = e.pos.clone(); h.to = o.to ? new THREE.Vector3(o.to[0], o.to[2] ?? e.y, o.to[1]) : o.rise ? e.pos.clone().setY(e.y + o.rise) : null; h.speed = o.speed ?? 0.4;
  }
  hazards.push(h); return h;
}
function updateHazards(dt) {
  const g = GS.api, p = player;
  for (const h of hazards) {
    h.t += dt; const ph = (h.t % h.period) / h.period, hitP = p?.alive && !over;
    if (h.type === "spikes") { const up = ph > 0.55 && ph < 0.9, warn = ph > 0.42 && ph <= 0.55; h.mesh.position.y = h.y0 + (up ? 0 : warn ? -0.75 : -0.95); if (up && hitP && inRect(h, p) && p.y < h.y0 + 1) { g.damage(p, h.dmg); g.knockback(p, h, 6); } }
    else if (h.type === "fire") { const on = ph > 0.5; h.mesh.visible = on; h.mesh.scale.set(1, on ? 0.8 + Math.random() * 0.4 : 0.1, 1); if (h.light) h.light.intensity = on ? 30 + Math.random() * 20 : 0; if (on && hitP && Math.hypot(p.x - h.x, p.z - h.z) < 1.1 && p.y < h.y0 + 3) g.damage(p, h.dmg); if (on && Math.random() < 0.3) g.burst({ x: h.x, y: h.y0 + 2.8, z: h.z }, { color: "#ffb347", count: 2, size: 0.06, speed: 2, life: 0.5 }); }
    else if (h.type === "blade") { const a = Math.sin(h.t * h.speed) * 1.25; if (h.axis === "z") h.mesh.rotation.x = a; else h.mesh.rotation.z = a; const tip = new THREE.Vector3(0, -h.len, 0).applyEuler(h.mesh.rotation).add(h.mesh.position); if (hitP && Math.hypot(p.x - tip.x, p.z - tip.z) < 1.2 && Math.abs(p.y + 1 - tip.y) < 1.4) { g.damage(p, h.dmg); g.knockback(p, tip, 10); } }
    else if (h.type === "roller") { const k = (Math.sin(h.t * h.speed / h.a.distanceTo(h.b) * Math.PI) + 1) / 2; const pos = h.a.clone().lerp(h.b, k); h.mesh.position.set(pos.x, groundAt(pos.x, pos.z) + h.r, pos.z); h.mesh.rotation.x += dt * h.speed / h.r; if (hitP && Math.hypot(p.x - pos.x, p.z - pos.z) < h.r + p.radius && p.y < h.mesh.position.y + h.r) { g.damage(p, h.dmg); g.knockback(p, h.mesh.position, 11); } }
    else if (h.type === "wind") { if (hitP && inRect(h, p)) { p.x += h.dir.x * h.force * dt; p.z += h.dir.z * h.force * dt; } }
    else if (h.type === "lightning") { h.next -= dt; if (h.next <= 0 && hitP && Math.hypot(p.x - h.x, p.z - h.z) < h.r + 6) { h.next = h.every; const sx = p.x + (Math.random() - 0.5) * 3, sz = p.z + (Math.random() - 0.5) * 3, sy = groundAt(sx, sz); const ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.8, 32), new THREE.MeshBasicMaterial({ color: 0xff3355, transparent: true, side: THREE.DoubleSide, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.position.set(sx, sy + 0.1, sz); fadeMesh(ring, 0.9, 0); timers.push({ t: elapsed + 0.9, every: 0, fn: () => { const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 30, 6), new THREE.MeshBasicMaterial({ color: 0xcfe8ff, transparent: true })); bolt.position.set(sx, sy + 15, sz); fadeMesh(bolt, 0.25, 0); synth("thunder", 0.25, { x: sx, z: sz }); g.shake(0.4, 0.3); decal({ x: sx, z: sz }, "scorch", 2.4); if (player?.alive && Math.hypot(player.x - sx, player.z - sz) < 1.8) g.damage(player, h.dmg); } }); } }
    else if (h.type === "poison" || h.type === "lava") { if (hitP && Math.hypot(p.x - h.x, p.z - h.z) < h.r && p.y < h.y0 + 0.5) { h.tick = (h.tick || 0) - dt; if (h.tick <= 0) { h.tick = 0.5; const inv = p.data._inv; p.data._inv = 0; g.damage(p, Math.ceil(h.dps / 2)); p.data._inv = Math.min(inv || 0, elapsed + 0.1); } } }
    else if (h.type === "water") { if (hitP && inRect(h, p) && p.y < groundAt(p.x, p.z) + 0.3) { h.tick = (h.tick || 0) - dt; if (h.tick <= 0) { h.tick = 0.6; g.damage(p, h.dmg); } } }
    else if (h.type === "pit") { if (hitP && !p.data._inPit && Math.hypot(p.x - h.x, p.z - h.z) < h.r - 0.3 && p.y < h.y0 + 0.4) { p.data._inPit = true; p.vel.set(0, -2, 0); timers.push({ t: elapsed + 0.7, every: 0, fn: () => { p.data._inPit = false; if (!p.alive) return; g.damage(p, Math.ceil(p.maxHp * 0.2)); if (p.alive) g.respawn(); } }); } }
    else if (h.type === "platform" && h.e?.alive && h.to) { const k = (Math.sin(h.t * h.speed * Math.PI) + 1) / 2, np = h.home.clone().lerp(h.to, k); h.e.data.delta = np.clone().sub(h.e.pos); h.e.pos.copy(np); }
    else if (h.type === "crumble" && h.e) {
      if (player?.data._standOn === h.e) h.stand = (h.stand || 0) + dt; else if (!h.falling) h.stand = 0;
      if (h.stand > 0.25 && !h.falling) h.e.obj.position.x = h.home.x + (Math.random() - 0.5) * 0.08;
      if (h.stand > 0.8 && !h.falling) { h.falling = true; h.e.solid = false; h.fallT = 0; synth("break", 0.15, h.e); }
      if (h.falling) { h.fallT += dt; h.e.y -= dt * 9 * h.fallT; if (h.fallT > 4) { h.falling = false; h.stand = 0; h.e.pos.copy(h.home); h.e.solid = true; } }
    }
  }
}
// ---------------- interactions, pickups, inventory
function showInventory() { const t = Object.entries(inventory).filter(([, n]) => n > 0).map(([k, n]) => `${k} x${n}`).join(" · "); hudLine("inv", t ? "Barang: " + t : ""); }
function updateInteract() {
  const g = GS.api, p = player; if (!p?.alive) return;
  for (const e of entities) {
    const it = e.data.item; if (!it || !e.alive) continue;
    e.obj.rotation.y += 0.04; e.obj.position.y += Math.sin(elapsed * 3 + e.x) * 0.004;
    if (Math.hypot(e.x - p.x, e.z - p.z) < 1.3 && Math.abs(e.y - p.y - 0.8) < 2) {
      if (it.type === "heal") g.heal(p, it.amount); else if (it.type === "stamina") { p.stamina = Math.min(p.maxStamina, p.stamina + it.amount); popText(p, "+Stamina", "#ffd23f"); }
      else if (it.type === "power") { p.data._buffAtk = elapsed + 12; popText(p, "Serangan +50%", "#4cc9ff"); synth("power", 0.15); }
      else { g.give(it.name || it.type, it.amount); popText(p, "+" + (it.name || it.type), "#ffe08a"); synth("coin", 0.12); }
      e.remove(); cur.onPickup?.(g, it);
    }
  }
  let near = null; for (const it of interactions) if (it.e?.alive !== false && Math.hypot(P(it.e).x - p.x, P(it.e).z - p.z) < 2.4) { near = it; break; }
  hudLine("interact", near ? `[F / ITEM] ${near.label}` : "");
  if (near && justPressed.has("KeyF")) { try { near.fn(g, near.e); } catch (e) { report("interact: " + e.message); } if (near.once) interactions.splice(interactions.indexOf(near), 1); }
}
// ---------------- player combat: combo, heavy, special, dodge, parry, stamina, target lock
function playerCombat(g, dt = 1 / 60) {
  const p = player; if (!p?.alive || !p.combat) return;
  const d = p.data;
  if (elapsed > (d._stUse || 0) + 0.6) p.stamina = Math.min(p.maxStamina, p.stamina + 30 * dt);
  const use = (n) => { if (p.stamina < n) { if ((d._noSt || 0) < elapsed) { popText(p, "Stamina habis", "#ffd23f"); d._noSt = elapsed + 1; } return false; } p.stamina -= n; d._stUse = elapsed; return true; };
  if (keys.has("Mouse2") && !d._blkWas) d._blockStart = elapsed; d._blkWas = keys.has("Mouse2");
  if (justPressed.has("KeyT")) toggleLock();
  if (lockTarget && !lockTarget.alive) lockTarget = null;
  if (justPressed.has("KeyC") && (d._dg || 0) <= elapsed && use(25)) {
    d._dg = elapsed + 0.55; d._dodge = elapsed + 0.38; const v = Math.hypot(p.vel.x, p.vel.z) > 0.5 ? new THREE.Vector3(p.vel.x, 0, p.vel.z).normalize() : new THREE.Vector3(Math.sin(p.obj.rotation.y), 0, Math.cos(p.obj.rotation.y));
    g.dash(p, { x: p.x + v.x * 6, z: p.z + v.z * 6 }, 15, 0.32); synth("dodge", 0.12); g.burst(p.pos.clone().setY(p.y + 0.3), { color: "#cfe3ff", count: 8, size: 0.06, speed: 2 });
  }
  if (!p.blocking && (d._dodge || 0) <= elapsed) {
    const mul = (d._buffAtk || 0) > elapsed ? 1.5 : 1;
    if (justPressed.has("Mouse0") && (d._lt || 0) <= elapsed) {
      const chain = elapsed - (d._lastLight || -9) < 0.75 ? ((d._combo || 0) % 3) + 1 : 1; d._combo = chain; d._lastLight = elapsed; d._lastAtk = elapsed;
      d._lt = elapsed + (chain === 3 ? 0.42 : 0.24);
      g.attack(p, { damage: Math.round(p.atk * [1, 1.2, 1.7][chain - 1] * mul), range: chain === 3 ? 2.8 : 2.4, arc: chain === 2 ? 160 : 120, knockback: chain === 3 ? 8 : 3, color: selectedChar?.aura });
      if (chain === 3) { synth("combo", 0.16); popText(p, "COMBO x3", "#ffd166"); }
    }
    if (justPressed.has("KeyQ") && (d._ht || 0) <= elapsed && use(22)) { d._ht = elapsed + 0.9; d._lastAtk = elapsed; g.attack(p, { damage: Math.round(p.atk * 2.2 * mul), range: 2.9, arc: 150, heavy: true, color: selectedChar?.aura }); }
    if (justPressed.has("KeyE") && (d._st || 0) <= elapsed) { d._st = elapsed + SPECIAL_CD; d._lastAtk = elapsed; special(g, p, p.special, mul); }
  }
  bar("stamina", p.stamina / p.maxStamina, "Stamina", "#ffd23f");
  bar("special", d._st ? Math.min(1, 1 - Math.max(0, d._st - elapsed) / SPECIAL_CD) : 1, "Jurus (E)", "#4cc9ff");
}
function special(g, p, kind, mul) {
  const col = selectedChar?.aura || "#4cc9ff", dmg = Math.round(p.atk * 1.8 * mul), fwd = new THREE.Vector3(Math.sin(p.obj.rotation.y), 0, Math.cos(p.obj.rotation.y));
  autoAim(10); fwd.set(Math.sin(p.obj.rotation.y), 0, Math.cos(p.obj.rotation.y)); p.playOnce("attack", 0.6);
  if (kind === "wave") { // crescent wave travelling forward
    const m = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.12, 6, 24, Math.PI), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 5, transparent: true, opacity: 0.9 }));
    m.position.set(p.x + fwd.x, p.y + 1, p.z + fwd.z); m.rotation.set(Math.PI / 2, 0, -p.obj.rotation.y + Math.PI); scene.add(m); synth("heavy", 0.18);
    const hit = new Set(); let step = 0;
    const tick = () => { step++; m.position.addScaledVector(fwd, 1.2); for (const e of entities) if ((isFoe(e) || e.data.destructible) && !hit.has(e) && Math.hypot(e.x - m.position.x, e.z - m.position.z) < 1.8) { hit.add(e); g.damage(e, dmg, p); g.knockback(e, m.position, 7); } if (step < 14) timers.push({ t: elapsed + 0.035, every: 0, fn: tick }); else { scene.remove(m); m.geometry.dispose(); m.material.dispose(); } };
    tick();
  } else if (kind === "dash") {
    d2(); function d2() { p.data._dodge = elapsed + 0.45; g.dash(p, { x: p.x + fwd.x * 8, z: p.z + fwd.z * 8 }, 22, 0.36); synth("slash", 0.2); const hit = new Set(); let n = 0; const tick = () => { n++; for (const e of entities) if ((isFoe(e) || e.data.destructible) && !hit.has(e) && g.dist(e, p) < 2.2) { hit.add(e); g.damage(e, dmg, p); } g.burst(p.pos.clone().setY(p.y + 1), { color: col, count: 4, size: 0.08, speed: 1 }); if (n < 12) timers.push({ t: elapsed + 0.03, every: 0, fn: tick }); }; tick(); }
  } else if (kind === "heal") {
    g.heal(p, Math.round(p.maxHp * 0.35)); ringFx(p, { radius: 4, color: "#7dffa8" }); g.burst(p.pos.clone().setY(p.y + 1), { color: "#7dffa8", count: 30, speed: 4 });
    for (const e of entities) if (isFoe(e) && g.dist(e, p) < 4) g.knockback(e, p, 9);
  } else if (kind === "storm") {
    const targets = entities.filter((e) => isFoe(e) && g.dist(e, p) < 15).sort((a, b) => g.dist(a, p) - g.dist(b, p)).slice(0, 4);
    targets.forEach((e, i) => timers.push({ t: elapsed + 0.12 * i, every: 0, fn: () => { if (!e.alive) return; const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.25, 24, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(col) })); bolt.position.set(e.x, e.y + 12, e.z); fadeMesh(bolt, 0.22, 0); synth("thunder", 0.2, e); g.damage(e, dmg, p); decal(e, "scorch", 2); g.shake(0.2, 0.15); } }));
    if (!targets.length) g.areaAttack(p, { damage: dmg, radius: 5, color: col });
  } else g.areaAttack(p, { damage: dmg, radius: 5.5, color: col });
}
// ---------------- enemy AI: FSM (patrol / alert / chase / attack / flank / retreat / ranged / stun) + group slots + boss phases
function enemyAI(g, dt) {
  const pl = player; if (!pl?.alive) return;
  const foes = entities.filter((e) => isFoe(e) && e.data.ai !== false);
  const melee = foes.filter((e) => !e.data.ai?.ranged).map((e) => [e, g.dist(e, pl)]).sort((a, b) => a[1] - b[1]);
  const slots = new Set(melee.slice(0, 3).map((r) => r[0])), mulD = difficulty();
  let combat = false; engineMoving = true;
  try {
    for (const e of foes) {
      const isBoss = e.data.ai?.boss || /boss/i.test(e.tag) || e.maxHp >= 200;
      const ai = e.data.ai || (e.data.ai = { speed: isBoss ? 2.4 : 2.8, damage: isBoss ? 16 : 8, range: isBoss ? 2.6 : 1.8, cooldown: isBoss ? 1.8 : 1.6, windup: isBoss ? 0.55 : 0.4, sight: isBoss ? 30 : 16, boss: isBoss, slam: isBoss, state: "idle", phase: 0 });
      if (isBoss && !bossTrack && !e.data._barShown) { e.data._barShown = true; g.bossBar(e, cur.bossName || GAME?.bossName || "Boss"); }
      if ((e.data._stun || 0) > elapsed) { ai.state = "stun"; e.obj.rotation.z = Math.sin(elapsed * 20) * 0.05; continue; } else e.obj.rotation.z = 0;
      const d = g.dist(e, pl), controlled = (e.data._ctl || -9) >= elapsed - 0.3;
      if (d < ai.sight || (elapsed - (pl.data._lastAtk || -9) < 0.6 && d < ai.sight * 1.6) || e.hp < e.maxHp) ai.alert = true;
      if (ai.alert && d > ai.sight * 2.5) ai.alert = false;
      if (ai.alert && d < 20) combat = true;
      const atk = { damage: Math.round(ai.damage * (ai.mul || 1) * mulD), range: ai.range, cooldown: ai.cooldown, windup: ai.windup };
      if (isBoss) bossLogic(g, e, ai, d);
      if (controlled) { g.enemyAttack(e, atk); continue; }
      const sp = ai.speed * (ai.mul || 1);
      if (!ai.alert) { g.wander(e, sp * 0.35, dt, 6); ai.state = "patrol"; }
      else if (!isBoss && e.hp < e.maxHp * 0.25 && !ai.retreated) { ai.state = "retreat"; ai.rt = (ai.rt || 0) + dt; const away = { x: e.x * 2 - pl.x, z: e.z * 2 - pl.z }; g.moveToward(e, away, sp * 1.1, dt); if (ai.rt > 1.3) ai.retreated = true; }
      else if (ai.ranged) {
        ai.state = "ranged"; e.face(pl);
        if (d < 6) g.moveToward(e, { x: e.x * 2 - pl.x, z: e.z * 2 - pl.z }, sp, dt); else if (d > 12) g.moveToward(e, pl, sp, dt);
        if ((e.data._atkT || 0) <= elapsed && d < 16) { e.data._atkT = elapsed + ai.cooldown + 0.6; e.playOnce("attack", 0.5); g.burst(e.pos.clone().setY(e.y + 1.8), { color: "#ff5c8a", count: 5, size: 0.08, life: 0.4 }); timers.push({ t: elapsed + 0.45, every: 0, fn: () => { if (!e.alive || !player?.alive) return; e.face(player); const b = g.shoot(e, { color: "#ff5c8a", speed: 13, life: 2.2, tag: "enemy_shot" }); b.data.hurt = "player"; b.data.dmg = atk.damage; b.data.src = e; } }); }
      } else if (slots.has(e) || isBoss) { ai.state = d <= ai.range + 0.6 ? "attack" : "chase"; g.chase(e, pl, sp, dt, { sight: 999, stop: Math.max(1.1, ai.range * 0.75), wander: false }); g.enemyAttack(e, atk); }
      else { ai.state = "flank"; const ang = Math.atan2(e.x - pl.x, e.z - pl.z) + (e.data._side ||= Math.random() < 0.5 ? 0.5 : -0.5) * dt * 2; g.moveToward(e, { x: pl.x + Math.sin(ang) * 4.8, z: pl.z + Math.cos(ang) * 4.8 }, sp * 0.7, dt); e.face(pl); }
      staticCollide(e);
      for (const o of foes) if (o !== e) { const dx = e.x - o.x, dz = e.z - o.z, dd = Math.hypot(dx, dz), mn = e.radius + o.radius; if (dd < mn && dd > 1e-3) { e.x += (dx / dd) * (mn - dd) * 0.5; e.z += (dz / dd) * (mn - dd) * 0.5; } }
    }
  } finally { engineMoving = false; }
  inCombat = combat;
}
function bossLogic(g, e, ai, d) {
  const ph = g.phase(e, [0.66, 0.33]);
  if (ph > (ai.phase || 0)) {
    ai.phase = ph; ai.mul = 1 + ph * 0.25; g.bigText(`${bossTrack?.label || "Boss"} · Fase ${ph + 1}!`, 2); g.shake(0.5, 0.5); synth("power", 0.2);
    g.burst(e.pos.clone().setY(e.y + 1.5), { color: "#b44cff", count: 40, speed: 8 }); e.data._stun = 0;
    if (ph === 2 && !ai.summoned) { ai.summoned = true; for (let i = 0; i < 2; i++) { const a = Math.random() * 6.28; g.enemy({ x: e.x + Math.cos(a) * 4, z: e.z + Math.sin(a) * 4, tag: "minion", hp: 30, damage: 6, look: "bandit" }); } }
  }
  if (ai.slam && d < 7 && (e.data._slamT || 0) <= elapsed && (e.data._atkT || 0) <= elapsed + 0.5) {
    e.data._slamT = elapsed + Math.max(3.5, 7 - ai.phase * 1.5); const r = 4.5, at = e.pos.clone();
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.25, r, 40), new THREE.MeshBasicMaterial({ color: 0xff2244, transparent: true, side: THREE.DoubleSide, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.position.set(at.x, groundAt(at.x, at.z) + 0.1, at.z); fadeMesh(ring, 1.0, 0);
    e.playOnce("attack", 1.0);
    timers.push({ t: elapsed + 0.95, every: 0, fn: () => { if (!e.alive) return; ringFx(e, { radius: r, color: "#ff4466" }); g.shake(0.6, 0.4); decal(e, "crack", r * 1.2); synth("explode", 0.22, e); if (player?.alive && Math.hypot(player.x - e.x, player.z - e.z) < r + 0.2) { attackerOf.set(player, e); g.damage(player, Math.round(ai.damage * 1.5 * (ai.mul || 1) * difficulty()), e); g.knockback(player, e, 12); } } });
  }
}
// ---------------- ambience, day-night, adaptive quality
function startAmbience(type, vol) {
  try {
    const c = ac(); if (ambNode) { try { ambNode.stop(); } catch {} }
    const buf = c.createBuffer(1, c.sampleRate * 3, c.sampleRate), d = buf.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = type === "rain" ? w * 0.5 : last * 3.5; }
    const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type === "rain" ? "highpass" : "lowpass"; f.frequency.value = { wind: 500, forest: 900, cave: 220, rain: 1800, fire: 700 }[type] || 600;
    const gn = c.createGain(); gn.gain.value = vol; const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.15; lg.gain.value = vol * 0.5; lfo.connect(lg).connect(gn.gain); lfo.start();
    src.connect(f).connect(gn).connect(c.destination); src.start(); ambNode = src;
  } catch (e) { GS.log.push("ambience: " + e.message); }
}
function updateDayNight(dt) {
  if (!dayCycle) return; dayCycle.t = (dayCycle.t + dayCycle.speed * dt) % 1; const a = dayCycle.t * Math.PI * 2, h = Math.sin(a);
  sunOffset.set(Math.cos(a) * 60, Math.max(-10, h * 60), 25);
  sun.intensity = Math.max(0.05, h) * 2.4; sun.color.setHSL(0.09 + Math.max(0, h) * 0.04, 0.8, 0.55 + Math.max(0, h) * 0.3); hemi.intensity = 0.25 + Math.max(0, h) * 0.9;
}
let qLevel = 0, slowT = 0, fpsEma = 60;
function adaptiveQuality(dt) {
  fpsEma += (1 / Math.max(dt, 1e-3) - fpsEma) * 0.05; GS.fps = Math.round(fpsEma);
  if (!GS.started || QS.has("q")) return;
  slowT = fpsEma < 28 ? slowT + dt : Math.max(0, slowT - dt * 0.5);
  if (slowT > 3 && qLevel < 4) {
    qLevel++; slowT = 0;
    if (qLevel === 1) renderer.setPixelRatio(Math.max(0.6, renderer.getPixelRatio() * 0.8));
    if (qLevel === 2) { fx.godrays(false); fx.dof(false); renderer.shadowMap.enabled = false; }
    if (qLevel === 3) fx.bloom(false);
    if (qLevel === 4) renderer.setPixelRatio(0.6);
    fx.composer.setPixelRatio(renderer.getPixelRatio()); fx.resize(); GS.log.push("kualitas diturunkan ke level " + qLevel + " (fps " + GS.fps + ")");
  }
}
function insideSolid(e) {
  for (const s of solids()) { if (s === e) continue; const b = s.box(); if (e.x > b.min.x - e.radius && e.x < b.max.x + e.radius && e.z > b.min.z - e.radius && e.z < b.max.z + e.radius && b.max.y > (e.y + 0.3)) return b; }
  return null;
}
function fixLayout() {
  const start = player ? player.pos.clone() : new THREE.Vector3(), gs2 = fx.terrain ? fx.terrain.size : groundSize, half = gs2 ? gs2 / 2 - 2 : 1e9, notes = [];
  for (const e of entities) {
    if (!e.alive || e === player || e.solid || e.data.projectile) continue;
    if (isFoe(e) && Math.hypot(e.x - start.x, e.z - start.z) > 70) {
      const a = Math.atan2(e.z - start.z, e.x - start.x), d = 22 + Math.random() * 30;
      e.x = start.x + Math.cos(a) * d; e.z = start.z + Math.sin(a) * d; notes.push(`${e.tag} dipindah ke ${Math.round(d)} m dari start`);
    }
    e.x = THREE.MathUtils.clamp(e.x, -half, half); e.z = THREE.MathUtils.clamp(e.z, -half, half);
    for (let i = 0; i < 6; i++) {
      const b = insideSolid(e); if (!b) break;
      const opts = [[b.min.x - e.radius - 0.6, e.z], [b.max.x + e.radius + 0.6, e.z], [e.x, b.min.z - e.radius - 0.6], [e.x, b.max.z + e.radius + 0.6]];
      const [x, z] = opts.sort((p, q) => Math.hypot(p[0] - start.x, p[1] - start.z) - Math.hypot(q[0] - start.x, q[1] - start.z))[0];
      e.x = x; e.z = z; if (i === 0) notes.push(`${e.tag} dikeluarkan dari dalam objek padat`);
    }
    if (e.rig || isFoe(e)) e.y = groundAt(e.x, e.z);
    if (e.data._home) e.data._home.set(e.x, e.y, e.z);
  }
  if (player) { for (let i = 0; i < 6; i++) { const b = insideSolid(player); if (!b) break; player.x = b.max.x + player.radius + 0.6; } player.data._checkpoint.copy(player.pos); }
  if (notes.length) GS.log.push("layout: " + [...new Set(notes)].slice(0, 8).join("; "));
}
function autoWin(g) {
  const n = entities.filter(isFoe).length; foesSeen = Math.max(foesSeen, n);
  if (cur.autoWin === false || (cur !== GAME && GAME.autoWin === false && cur.autoWin == null) || over || !foesSeen || n) { clearT = 0; return; }
  if (!clearT) clearT = elapsed + 1.2; else if (elapsed >= clearT) g.win(cur.winText || "Semua musuh dikalahkan!");
}
function setupTouch() {
  document.body.classList.add("gs-touch");
  const minDim = Math.min(screen.width || innerWidth, screen.height || innerHeight), phone = minDim < 600;
  const k = Math.min(1.5, Math.max(0.85, Math.min(innerWidth, innerHeight) / 400)), px = (v) => Math.round(v * k) + "px";
  if (!phone) document.body.classList.add("gs-tablet");
  const st = document.createElement("style");
  st.textContent = `#gs-touch{position:fixed;inset:0;pointer-events:none;z-index:4;display:none;touch-action:none;user-select:none;-webkit-user-select:none}
  #gs-stick{position:absolute;left:4vw;bottom:6vh;width:150px;height:150px;border-radius:50%;background:#ffffff18;border:2px solid #ffffff40;pointer-events:auto;touch-action:none}
  #gs-knob{position:absolute;left:45px;top:45px;width:60px;height:60px;border-radius:50%;background:#ffffff70}
  .gs-tb{position:absolute;width:68px;height:68px;border-radius:50%;background:#0007;border:2px solid #ffffff60;color:#fff;font:700 12px system-ui;display:flex;align-items:center;justify-content:center;pointer-events:auto;touch-action:none;text-align:center}
  .gs-tb.on{background:#ffb703aa}
  #gs-rot{display:none;position:fixed;inset:0;z-index:20;background:#0b1020f0;align-items:center;justify-content:center;font:700 20px system-ui;text-align:center;padding:30px}
  @media (orientation:portrait){body.gs-touch:not(.gs-tablet) #gs-rot{display:flex}}
  body.gs-touch #gs-bars{width:170px} body.gs-touch #gs-hud{font-size:14px} body.gs-touch .gs-panel h1{font-size:30px} body.gs-touch .gs-panel p{font-size:14px}`;
  document.head.append(st);
  const rot = document.createElement("div"); rot.id = "gs-rot"; rot.textContent = "Putar HP ke posisi mendatar (landscape) untuk bermain"; document.body.append(rot);
  const ui = document.createElement("div"); ui.id = "gs-touch";
  ui.innerHTML = '<div id="gs-stick"><div id="gs-knob"></div></div>';
  const btns = [["Mouse0", "SERANG", 120, 70, 84], ["KeyQ", "BERAT", 210, 40], ["KeyE", "JURUS", 40, 150], ["Space", "LOMPAT", 30, 60], ["Mouse2", "TANGKIS", 125, 175, 0, true], ["KeyC", "HINDAR", 215, 135], ["KeyF", "ITEM", 300, 70], ["KeyT", "KUNCI", 300, 160, 56], ["Escape", "II", 16, 0, 46, false, true]];
  for (const [code, label, right, bottom, size, hold, top] of btns) {
    const b = document.createElement("div"); b.className = "gs-tb"; b.textContent = label;
    b.style.width = b.style.height = px(size || 68); b.style.fontSize = px(12);
    b.style.right = px(right); if (top) b.style.top = "14px", b.style.right = "50%"; else b.style.bottom = px(bottom);
    const down = (ev) => { ev.preventDefault(); if (hold === "toggle") { const on = !keys.has(code); on ? keys.add(code) : keys.delete(code); b.classList.toggle("on", on); return; } justPressed.add(code); keys.add(code); b.classList.add("on"); };
    const up = (ev) => { ev.preventDefault(); if (hold === "toggle") return; keys.delete(code); b.classList.remove("on"); };
    b.addEventListener("pointerdown", down); b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up); b.addEventListener("pointerleave", up);
    ui.append(b);
  }
  document.body.append(ui);
  const stick = ui.querySelector("#gs-stick"), knob = ui.querySelector("#gs-knob"); let sid = null;
  stick.style.width = stick.style.height = px(150); knob.style.width = knob.style.height = px(60); knob.style.left = knob.style.top = px(45);
  const moveStick = (ev) => { const r = stick.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (ev.clientX - cx) / (60 * k), dy = (ev.clientY - cy) / (60 * k); const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
    touch.lx = Math.abs(dx) < 0.12 ? 0 : dx; touch.ly = Math.abs(dy) < 0.12 ? 0 : dy; knob.style.transform = `translate(${dx * 45 * k}px,${dy * 45 * k}px)`; };
  stick.addEventListener("pointerdown", (ev) => { ev.preventDefault(); sid = ev.pointerId; stick.setPointerCapture(sid); moveStick(ev); });
  stick.addEventListener("pointermove", (ev) => { if (ev.pointerId === sid) moveStick(ev); });
  const endStick = (ev) => { if (ev.pointerId !== sid) return; sid = null; touch.lx = touch.ly = 0; knob.style.transform = ""; };
  stick.addEventListener("pointerup", endStick); stick.addEventListener("pointercancel", endStick);
  const cv = renderer.domElement; cv.style.touchAction = "none"; const drag = {};
  cv.addEventListener("pointerdown", (ev) => { if (ev.pointerType !== "mouse") drag[ev.pointerId] = [ev.clientX, ev.clientY]; });
  cv.addEventListener("pointermove", (ev) => { const d = drag[ev.pointerId]; if (!d) return; mouse.tdx += ev.clientX - d[0]; mouse.tdy += ev.clientY - d[1]; d[0] = ev.clientX; d[1] = ev.clientY; });
  const endDrag = (ev) => delete drag[ev.pointerId]; cv.addEventListener("pointerup", endDrag); cv.addEventListener("pointercancel", endDrag);
  for (const el of [ui, cv]) el.addEventListener("touchstart", (ev) => ev.preventDefault(), { passive: false });
  $("#gs-pause p").textContent = "Ketuk layar untuk lanjut";
  $("#gs-pause").addEventListener("click", () => { paused = false; $("#gs-pause").style.display = "none"; });
  return ui;
}
function finish(text, won) {
  GS.result = { won, text: String(text).slice(0, 160), time: +elapsed.toFixed(2), stage: stageIndex + 1 };
  if (touchUi) touchUi.style.display = "none"; document.exitPointerLock?.();
  if (stageList.length > 1 || GAME?.characters?.length) {
    if (won) showStart(text, `Semua ${stageList.length} stage selesai! Terima kasih sudah bermain.`, "Main lagi", () => location.reload(), [["Pilih stage", showStages, true]]);
    else showStart(text, `Stage ${stageIndex + 1} · musuh dikalahkan: ${stats.kills}`, "Coba lagi", () => loadAndIntro(stageIndex), [["Pilih stage", showStages, true]]);
    return;
  }
  const o = $("#gs-over"); o.querySelector("h1").textContent = text;
  o.querySelector("p").textContent = (won ? "Selamat! " : "") + (TOUCH ? "Ketuk layar untuk main lagi" : "Tekan R / tombol View di gamepad untuk main lagi");
  o.style.display = "flex";
}

// ------------------------------------------------------------------ physics and player control
function solids() { return entities.filter((e) => e.alive && e.solid && e !== player); }
function collide(e) {
  const r = e.radius, pb = new THREE.Box3(new THREE.Vector3(e.x - r, e.y, e.z - r), new THREE.Vector3(e.x + r, e.y + e.halfH * 2, e.z + r));
  for (const s of solids()) {
    const sb = s.box(); if (!pb.intersectsBox(sb)) continue;
    const ox = Math.min(pb.max.x - sb.min.x, sb.max.x - pb.min.x), oy = Math.min(pb.max.y - sb.min.y, sb.max.y - pb.min.y), oz = Math.min(pb.max.z - sb.min.z, sb.max.z - pb.min.z);
    if (oy <= ox && oy <= oz) {
      if (e.y + e.halfH > (sb.min.y + sb.max.y) / 2) { e.y = sb.max.y; if (e.vel.y < 0) e.vel.y = 0; e.grounded = true; e.data._standOn = s; }
      else { e.y = sb.min.y - e.halfH * 2; if (e.vel.y > 0) e.vel.y = 0; }
    } else if (ox < oz) e.x += e.x < (sb.min.x + sb.max.x) / 2 ? -ox : ox;
    else e.z += e.z < (sb.min.z + sb.max.z) / 2 ? -oz : oz;
    pb.set(new THREE.Vector3(e.x - r, e.y, e.z - r), new THREE.Vector3(e.x + r, e.y + e.halfH * 2, e.z + r));
  }
}
function controlPlayer(dt) {
  const p = player; if (!p?.alive) return;
  const look = (mouse.locked ? 1 : 0);
  camState.yaw -= (mouse.dx * 0.0025 * look) + pad.rx * 2.5 * dt; camState.pitch = THREE.MathUtils.clamp(camState.pitch + (mouse.dy * 0.002 * look) + pad.ry * 1.5 * dt, -0.2, 1.2);
  camState.yaw -= mouse.tdx * 0.006; camState.pitch = THREE.MathUtils.clamp(camState.pitch + mouse.tdy * 0.004, -0.2, 1.2);
  mouse.dx = mouse.dy = mouse.tdx = mouse.tdy = 0;
  let ix = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) + pad.lx;
  let iz = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) - pad.ly;
  if (p.mode === "side") iz = 0;
  const len = Math.hypot(ix, iz); if (len > 1) { ix /= len; iz /= len; }
  p.blocking = keys.has("Mouse2");
  const wantRun = (keys.has("ShiftLeft") || keys.has("ShiftRight") || (TOUCH && Math.hypot(touch.lx, touch.ly) > 0.92)) && len > 0.1;
  const canRun = !p.combat || (p.stamina ?? 100) > 4;
  if (wantRun && canRun && p.combat && !p.blocking) { p.stamina -= 9 * dt; p.data._stUse = elapsed; }
  const run = !p.blocking && wantRun && canRun ? p.runMul : 1, sp = p.speed * run * (p.blocking ? 0.45 : 1);
  if (lockTarget?.alive && (p.mode === "third")) { const want = Math.atan2(lockTarget.x - p.x, lockTarget.z - p.z); let dy = want - camState.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); camState.yaw += dy * Math.min(1, dt * 6); }
  let mx = ix, mz = iz;
  if (p.mode === "third" || p.mode === "first") {
    const sy = Math.sin(camState.yaw), cy = Math.cos(camState.yaw);   // forward = (sy, cy), right = (-cy, sy)
    mx = sy * iz - cy * ix; mz = cy * iz + sy * ix;
  } else if (p.mode === "top") { mx = ix; mz = -iz; }
  else if (p.mode === "side") { mx = ix; mz = 0; }
  if ((p.data._slide || 0) > 0) p.data._slide -= dt; else { p.vel.x = mx * sp; p.vel.z = mz * sp; }
  if ((mx || mz) && p.mode !== "first") {
    const want = Math.atan2(p.vel.x, p.vel.z);
    let d = want - p.obj.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    p.obj.rotation.y += d * (1 - Math.pow(0.0005, dt));
  }
  if (p.mode === "first") p.obj.rotation.y = camState.yaw;
  if (justPressed.has("Space") && p.grounded) { p.vel.y = p.jumpPower; p.grounded = false; synth("jump", 0.08); }
  if (p.mixer && p.blocking && !((p.data._animLock || 0) > elapsed)) p.play("block") || p.play("idle");
  else if (p.mixer && !((p.data._animLock || 0) > elapsed)) p.play(!p.grounded ? "jump" : len > 0.1 ? (run > 1 ? "run" : "walk") : "idle") || (len > 0.1 ? p.play("run") || p.play("walk") : p.play("idle"));
}
function stepPhysics(dt) {
  for (const e of entities) {
    if (!e.alive) continue;
    if (e.data.projectile) {
      e.pos.addScaledVector(e.vel, dt); e.data.life -= dt;
      if (e.data.life <= 0) { e.remove(); continue; }
      for (const s of solids()) if (s.box().containsPoint(e.pos)) { burst(e.pos, { count: 6, size: 0.06 }); e.remove(); break; }
      if (e.alive && e.pos.y < groundAt(e.x, e.z)) { burst(e.pos, { count: 4, size: 0.05 }); e.remove(); continue; }
      if (e.alive && e.data.hurt === "player" && player?.alive && Math.hypot(e.x - player.x, e.z - player.z) < player.radius + 0.35 && Math.abs(e.y - player.y - 1) < 1.2) { attackerOf.set(player, e.data.src); GS.api.damage(player, e.data.dmg ?? 8, e.data.src); e.remove(); }
      continue;
    }
    if (!e.physics) {
      if ((e.data._slide || 0) > 0) {
        e.data._slide -= dt; e.x += e.vel.x * dt; e.z += e.vel.z * dt;
        if (e.data._slide <= 0) e.vel.set(0, 0, 0);
        for (const s of solids()) if (s !== e && s.box().containsPoint(new THREE.Vector3(e.x, s.box().min.y + 0.01, e.z))) { e.x -= e.vel.x * dt; e.z -= e.vel.z * dt; e.vel.set(0, 0, 0); e.data._slide = 0; break; }
      }
      if ((e.rig || e.data.foe || isFoe(e)) && !e.data.fly && !e.solid) { const gy2 = groundAt(e.x, e.z); e.y += (gy2 - e.y) * Math.min(1, dt * 12); if (e.rig?.float) e.y = gy2; }
      continue;
    }
    const so = e.data._standOn; if (so?.alive && so.data.delta) { e.x += so.data.delta.x; e.y += so.data.delta.y; e.z += so.data.delta.z; } e.data._standOn = null;
    e.vel.y -= 22 * dt;
    e.x += e.vel.x * dt; e.z += e.vel.z * dt; e.y += e.vel.y * dt; e.grounded = false;
    const gy = groundAt(e.x, e.z), gsz = fx.terrain ? fx.terrain.size : groundSize;
    if (e.y <= gy && !e.data._inPit && (!gsz || (Math.abs(e.x) <= gsz / 2 && Math.abs(e.z) <= gsz / 2))) { e.y = gy; e.vel.y = 0; e.grounded = true; }
    collide(e); staticCollide(e);
    if (e === player && e.y < gy - 30) { e.data.fell = true; window.__gsGame?.onFall ? window.__gsGame.onFall(GS.api) : GS.api.damage(e, e.maxHp); }
  }
}
function checkContacts() {
  const now = new Set();
  for (const c of contacts) {
    const A = byTag(c.tagA), B = byTag(c.tagB);
    for (const a of A) for (const b of B) {
      if (a === b) continue;
      const dx = a.x - b.x, dz = a.z - b.z, dy = (a.y + a.halfH) - (b.y + b.halfH);
      const hit = Math.hypot(dx, dz) < a.radius + b.radius && Math.abs(dy) < a.halfH + b.halfH;
      if (!hit) continue;
      const key = c.tagA + c.tagB + entities.indexOf(a) + ":" + entities.indexOf(b); now.add(key);
      if (!touching.has(key)) c.fn(a, b);
    }
  }
  touching = now;
}
function updateCamera(dt) {
  const p = player; if (!p) return;
  const target = new THREE.Vector3(p.x, p.y + (p.halfH || 0.9) * 1.6, p.z);
  let want;
  if (p.mode === "top") want = new THREE.Vector3(p.x, p.y + camState.dist, p.z + camState.dist * 0.6);
  else if (p.mode === "side") want = new THREE.Vector3(p.x, p.y + 3, p.z + camState.dist * 1.6);
  else if (p.mode === "first") { camera.position.copy(target); camera.rotation.set(-camState.pitch + 0.35, camState.yaw + Math.PI, 0, "YXZ"); return; }
  else want = new THREE.Vector3(p.x - Math.sin(camState.yaw) * camState.dist * Math.cos(camState.pitch), p.y + 1.5 + Math.sin(camState.pitch) * camState.dist, p.z - Math.cos(camState.yaw) * camState.dist * Math.cos(camState.pitch));
  if (p.mode === "third" && want) { // camera collision: never inside terrain or solid objects
    const dir = want.clone().sub(target), full = dir.length(); dir.normalize(); camRay.set(target, dir); camRay.far = full;
    const objs = solids().filter((s) => Math.abs(s.x - p.x) < 25 && Math.abs(s.z - p.z) < 25 && s !== lockTarget).map((s) => s.obj);
    const hit = objs.length ? camRay.intersectObjects(objs, true)[0] : null; if (hit) want.copy(target).addScaledVector(dir, Math.max(1.2, hit.distance - 0.35));
    want.y = Math.max(want.y, groundAt(want.x, want.z) + 0.6);
    if (fx.terrain) for (let k = 0.15; k < 0.95; k += 0.1) { // keep line of sight over hills
      const px = target.x + (want.x - target.x) * k, pz = target.z + (want.z - target.z) * k, py = target.y + (want.y - target.y) * k, gh = groundAt(px, pz) + 0.5;
      if (gh > py) want.y += (gh - py) / Math.max(0.2, k);
    }
  }
  camera.position.lerp(want, 1 - Math.pow(0.0005, dt));
  if (shakeT > 0) { shakeT -= dt; camera.position.x += (Math.random() - 0.5) * shakeA; camera.position.y += (Math.random() - 0.5) * shakeA; }
  camera.lookAt(target);
  sun.position.copy(p.pos).add(sunOffset); sun.target.position.copy(p.pos);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  listenerPos = { x: camera.position.x, z: camera.position.z, rightDot: (at) => { const dx = at.x - camera.position.x, dz = at.z - camera.position.z, l = Math.hypot(dx, dz) || 1; return (dx * right.x + dz * right.z) / l; } };
  fx.setFocus?.(camera.position.distanceTo(target));
}

// ------------------------------------------------------------------ menus: character select, stage select, stage clear
let GAME = null, menu = null, unlocked = 1;
function menuCss() {
  if ($("#gs-menu-css")) return;
  const st = document.createElement("style"); st.id = "gs-menu-css";
  st.textContent = `.gs-cards{display:flex;gap:14px;flex-wrap:wrap;justify-content:center;max-width:1100px;margin-top:14px;max-height:68vh;overflow:auto;padding:6px}
  .gs-card{width:min(30vw,230px);min-width:150px;background:#111a2ecc;border:2px solid #ffffff25;border-radius:14px;overflow:hidden;cursor:pointer;text-align:left;transition:transform .15s,border-color .15s}
  .gs-card.sel,.gs-card:hover{border-color:#ffb703;transform:translateY(-3px)} .gs-card.lock{opacity:.45;cursor:not-allowed}
  .gs-card img,.gs-card .art{width:100%;aspect-ratio:3/4;object-fit:cover;display:block;background:linear-gradient(160deg,#2a3a6a,#120a22)}
  .gs-card.stage img,.gs-card.stage .art{aspect-ratio:16/9}
  .gs-card b{display:block;padding:8px 10px 2px;font-size:16px} .gs-card small{display:block;padding:0 10px 8px;opacity:.8;font-size:12px;line-height:1.4}
  .gs-stat{display:flex;align-items:center;gap:6px;padding:0 10px 4px;font-size:11px;opacity:.9} .gs-stat i{flex:1;height:5px;background:#ffffff22;border-radius:3px;overflow:hidden} .gs-stat i u{display:block;height:100%;background:#ffb703}
  .gs-row{display:flex;gap:12px;flex-wrap:wrap;justify-content:center} .gs-panel .gs-row button{margin-top:14px}
  .gs-panel button.alt{background:#2b3a67;color:#fff}
  @media (max-height:560px){.gs-panel h1{font-size:22px;margin:4px 0}.gs-panel p{font-size:12px;margin:2px 0}.gs-cards{margin-top:6px;gap:8px;max-height:72vh}
    .gs-card{width:min(22vw,165px);min-width:110px}.gs-card img,.gs-card .art{aspect-ratio:auto;height:24vh}.gs-card.stage img,.gs-card.stage .art{height:18vh}
    .gs-card b{font-size:13px;padding:4px 8px 0}.gs-card small{display:none}.gs-stat{padding:0 8px 2px;font-size:10px}.gs-panel .gs-row button{margin-top:6px}}`;
  document.head.append(st);
}
function panel(id) {
  let el = document.getElementById(id);
  if (!el) { el = document.createElement("div"); el.id = id; el.className = "gs-panel"; el.style.display = "none"; el.style.zIndex = 8; document.body.append(el); }
  return el;
}
function hidePanels() { for (const id of ["gs-start", "gs-select", "gs-stages", "gs-clear", "gs-over", "gs-pause"]) { const el = document.getElementById(id); if (el) el.style.display = "none"; } menu = null; }
function showMenu(id, title, sub, items, onPick, opts = {}) {
  menuCss(); hidePanels(); const el = panel(id);
  el.innerHTML = `<h1></h1><p></p><div class="gs-cards"></div>${opts.back ? '<div class="gs-row"><button class="alt">Kembali</button></div>' : ""}`;
  el.querySelector("h1").textContent = title; el.querySelector("p").textContent = sub || "";
  const wrap = el.querySelector(".gs-cards");
  items.forEach((it, i) => {
    const c = document.createElement("div"); c.className = "gs-card" + (opts.stage ? " stage" : "") + (it.locked ? " lock" : "");
    const img = it.img ? Object.assign(document.createElement("img"), { src: "assets/" + it.img, alt: "" }) : Object.assign(document.createElement("div"), { className: "art" });
    img.onerror = () => img.replaceWith(Object.assign(document.createElement("div"), { className: "art" }));
    const b = document.createElement("b"); b.textContent = (it.locked ? "🔒 " : "") + it.name; const sm = document.createElement("small"); sm.textContent = it.desc || "";
    c.append(img, b);
    for (const [k, v] of it.stats || []) { const r = document.createElement("div"); r.className = "gs-stat"; r.innerHTML = `<span></span><i><u></u></i>`; r.querySelector("span").textContent = k; r.querySelector("u").style.width = Math.round(Math.max(0.05, Math.min(1, v)) * 100) + "%"; c.append(r); }
    c.append(sm);
    c.addEventListener("click", () => { if (!it.locked) { synth("click"); onPick(i); } });
    wrap.append(c);
  });
  if (opts.back) el.querySelector("button.alt").addEventListener("click", opts.back);
  el.style.display = "flex"; menu = { el, items, idx: Math.max(0, items.findIndex((x) => !x.locked)), onPick, back: opts.back }; markMenu();
}
function markMenu() { if (!menu) return; [...menu.el.querySelectorAll(".gs-card")].forEach((c, i) => c.classList.toggle("sel", i === menu.idx)); }
function menuInput() {
  if (!menu) return;
  const n = menu.items.length, mv = (d) => { for (let k = 0; k < n; k++) { menu.idx = (menu.idx + d + n) % n; if (!menu.items[menu.idx].locked) break; } markMenu(); };
  if (justPressed.has("ArrowRight") || justPressed.has("KeyD")) mv(1);
  if (justPressed.has("ArrowLeft") || justPressed.has("KeyA")) mv(-1);
  if (justPressed.has("Enter") || justPressed.has("Space")) { const m = menu; if (!m.items[m.idx].locked) { synth("click"); m.onPick(m.idx); } }
  if ((justPressed.has("Escape") || justPressed.has("ShiftLeft")) && menu?.back) menu.back();
}
function showStart(title, text, btn, fn, extra = []) {
  hidePanels(); const el = $("#gs-start"); el.innerHTML = `<h1></h1><p></p><div class="gs-row"></div>`;
  el.querySelector("h1").textContent = title; el.querySelector("p").textContent = text || "";
  const row = el.querySelector(".gs-row");
  for (const [label, f, alt] of [[btn, fn], ...extra]) { const b = document.createElement("button"); b.textContent = label; if (alt) b.className = "alt"; b.addEventListener("click", (ev) => { ev.stopPropagation(); synth("click"); f(); }); row.append(b); }
  el.style.display = "flex"; menu = { el, items: [{}], idx: 0, onPick: fn };
}

// ------------------------------------------------------------------ world reset + stage flow
function clearWorld() {
  for (const e of entities) { scene.remove(e.obj); if (e.data._blob) scene.remove(e.data._blob); }
  entities.length = 0; player = null; contacts.length = 0; timers.length = 0; touching.clear();
  for (const h of hazards) for (const o of h.objs || []) scene.remove(o); hazards.length = 0;
  for (const d of decals) scene.remove(d.m); decals.length = 0; for (const c of chunks) scene.remove(c.m); chunks.length = 0;
  for (const m of particles) scene.remove(m); particles.length = 0; for (const f of fades) scene.remove(f.m); fades.length = 0;
  for (const u of popups) u.d.remove(); popups.length = 0; interactions.length = 0; roads.length = 0;
  bossTrack = null; for (const k in bars) { bars[k].remove(); delete bars[k]; } for (const k in hud) { hud[k].remove(); delete hud[k]; }
  for (const k in cooldowns) delete cooldowns[k]; for (const k in inventory) delete inventory[k];
  fx.clear(); scene.fog = null; sun.color.set(0xffffff); sun.intensity = 2.2; hemi.color.set(0xbfd8ff); hemi.intensity = 1.1; sunOffset.set(30, 50, 20);
  foesSeen = 0; clearT = 0; lockTarget = null; dayCycle = null; hitStop = 0; elapsed = 0; over = false; paused = false; GS.result = null; groundY = 0; groundSize = 0;
  stats.kills = 0; colCount = -1; renderer.shadowMap.enabled = true;
  if (GS.api) { GS.api.state = {}; GS.api.score = 0; GS.state = GS.api.state; }
}
async function loadStages(game) {
  if (Array.isArray(game.stages) && game.stages.length) return game.stages;
  const n = Math.min(12, +game.stageCount || 0);
  if (n > 0) {
    const list = await Promise.all([...Array(n)].map((_, i) => import(`./stages/stage${i + 1}.js`).then((m) => m.default).catch((e) => { report(`stage ${i + 1} gagal dimuat: ${e.message}`); return null; })));
    const info = Array.isArray(game.stageInfo) ? game.stageInfo : [];
    list.forEach((s, i) => { if (s && info[i]) for (const k of ["name", "summary", "art"]) if (s[k] == null && info[i][k] != null) s[k] = info[i][k]; });
    return list;
  }
  return [game];
}
const multi = () => stageList.length > 1;
async function enterStage(i) {
  const g = GS.api; clearWorld(); stageIndex = i; cur = stageList[i] || GAME; GS.ready = false; GS.started = false; GS.stage = i + 1;
  try { g.sky(); cur.setup?.(g); } catch (e) { report(`${multi() ? "stage " + (i + 1) + " " : ""}setup: ${e.message}`); }
  if (!player) { if (GAME.characters?.length || multi()) g.createPlayer({ x: 0, z: 0 }); else report("game.setup tidak membuat pemain - panggil g.createPlayer({...})"); }
  try { fixLayout(); } catch (e) { GS.log.push("layout: " + e.message); }
  if (player) bar("hp", player.hp / player.maxHp, "Nyawa", "#ff4d6d");
  if ((cur.showScore ?? GAME.showScore) !== false) hudLine("score", "Skor: 0");
  if (multi()) hudLine("stage", `Stage ${i + 1}/${stageList.length} · ${cur.name || ""}`);
  GS.state = g.state; GS.ready = true;
  await Promise.race([Promise.all(entities.map((e) => e.ready)), new Promise((r) => setTimeout(r, 4000))]);
}
function beginPlay() {
  hidePanels(); GS.started = true; ac();
  if (touchUi) { touchUi.style.display = "block"; document.documentElement.requestFullscreen?.().catch?.(() => {}); }
  if (!TOUCH && player && (player.mode === "third" || player.mode === "first")) lockPointer();
  try { if (!GAME._started) { GAME._started = true; if (cur !== GAME) GAME.start?.(GS.api); } cur.start?.(GS.api); } catch (e) { report("start: " + e.message); }
  if (cur.music && cur !== GAME) GS.api.music(cur.music);
}
function stageIntro(i) {
  const s = stageList[i] || GAME;
  showStart(multi() ? `Stage ${i + 1} · ${s.name || ""}` : GAME.title || "Game", s.intro || GAME.intro || "", "Mulai", beginPlay, multi() ? [["Pilih stage", showStages, true]] : []);
}
function showChars(next) {
  const chars = GAME.characters || [];
  const mx = (k) => Math.max(1, ...chars.map((c) => +c[k] || 0));
  showMenu("gs-select", "Pilih Karakter", TOUCH ? "Ketuk karakter untuk memilih" : "Klik / panah + Enter untuk memilih",
    chars.map((c) => ({ name: c.name || c.id, desc: [c.role, c.desc, c.specialName ? "Jurus: " + c.specialName : ""].filter(Boolean).join(" · "), img: c.portrait, stats: [["Nyawa", (c.hp || 100) / mx("hp")], ["Serangan", (c.attack || 20) / mx("attack")], ["Kecepatan", (c.speed || 6) / mx("speed")]] })),
    (i) => { selectedChar = { ...chars[i], index: i }; next(); }, { back: () => showTitle() });
}
function showStages() {
  if (!multi()) { loadAndIntro(0); return; }
  if (QS.has("unlock")) unlocked = stageList.length;
  showMenu("gs-stages", "Pilih Stage", selectedChar ? `Karakter: ${selectedChar.name}` : "", stageList.map((s, i) => ({ name: `${i + 1}. ${s?.name || "Stage " + (i + 1)}`, desc: s?.summary || s?.intro || "", img: s?.art, locked: i >= unlocked || !s })), (i) => loadAndIntro(i), { stage: true, back: () => (GAME.characters?.length ? showChars(showStages) : showTitle()) });
}
async function loadAndIntro(i) { hidePanels(); showStart("Memuat…", stageList[i]?.name || "", "…", () => {}); await enterStage(i); stageIntro(i); }
function showTitle() {
  showStart(GAME.title || "Game", (GAME.intro || "") + (TOUCH ? " Kontrol: joystick kiri bergerak, geser layar memutar kamera, tombol kanan untuk bertarung." : " WASD bergerak · klik kiri tebas (3x = combo) · Q berat · E jurus · klik kanan tangkis (tepat waktu = parry) · C menghindar · T kunci target · F interaksi."),
    "Mulai", () => (GAME.characters?.length ? showChars(showStages) : showStages()));
}
function stageClear(text) {
  over = true; synth("win"); unlocked = Math.max(unlocked, stageIndex + 2);
  GS.result = { won: true, stageClear: true, stage: stageIndex + 1, text: String(text).slice(0, 160), time: +elapsed.toFixed(2) };
  if (touchUi) touchUi.style.display = "none"; document.exitPointerLock?.();
  const nextI = stageIndex + 1;
  showStart(text, `Stage ${stageIndex + 1} selesai · musuh dikalahkan: ${stats.kills} · waktu ${Math.round(elapsed)} detik`, `Lanjut: Stage ${nextI + 1}`, () => loadAndIntro(nextI), [["Pilih stage", showStages, true]]);
}

// ------------------------------------------------------------------ main loop
export async function run(game) {
  GAME = game; cur = game; window.__gsGame = game;
  const g = (GS.api = makeApi(game));
  document.title = game.title || "Game";
  if (TOUCH) touchUi = setupTouch();
  else addEventListener("touchstart", () => { if (!touchUi) { touchUi = setupTouch(); if (GS.started && !over) touchUi.style.display = "block"; } }, { once: true, passive: true });
  stageList = await loadStages(game);
  // Playtest hook: fire every onTouch rule once with a real pair and run some update frames, collecting thrown errors.
  GS.fuzz = () => {
    const out = [], pairs = byTag;
    for (const c of contacts) {
      const a = pairs(c.tagA)[0], b = pairs(c.tagB).find((x) => x !== a);
      if (!a || !b) continue;
      try { c.fn(a, b); } catch (e) { out.push(`onTouch("${c.tagA}", "${c.tagB}"): ${e.message}`); }
    }
    over = false;
    for (let i = 0; i < 20; i++) { try { cur.update?.(g, 0.016); } catch (e) { out.push("update setelah sentuhan: " + e.message); break; } }
    for (const t of [...timers]) { try { t.fn(g); } catch (e) { out.push("timer (g.every/g.after): " + e.message); break; } }
    return [...new Set(out)];
  };
  renderer.domElement.addEventListener("click", () => { if (GS.started && !over && !TOUCH && player && (player.mode === "third" || player.mode === "first")) lockPointer(); });
  const over$ = $("#gs-over");
  function simulate(dt) {
    elapsed += dt;
    try {
      controlPlayer(dt);
      playerCombat(g, dt);
      cur.update?.(g, dt);
      enemyAI(g, dt);
      updateHazards(dt);
      stepPhysics(dt);
      checkContacts();
      updateInteract();
      for (const t of [...timers]) if (elapsed >= t.t) { t.fn(g); if (t.every) t.t += t.every; else timers.splice(timers.indexOf(t), 1); }
      autoWin(g);
    } catch (e) { report("update: " + e.message); over = true; }
  }
  GS.simulate = simulate;
  // Playtest hook: generic gameplay checks for combat games (attack works, level reachable, beating all foes wins).
  GS.probe = () => {
    const out = []; if (!player || over) return out;
    const foes = entities.filter((e) => isFoe(e));
    if (!foes.length) return out;
    const tags = [...new Set(foes.map((e) => e.tag))].join(", ");
    const start = (player.data._checkpoint || player.pos).clone();
    const inv = player.data._inv; player.data._inv = elapsed + 999;
    const target = foes.slice().sort((a, b) => g.dist(player, a) - g.dist(player, b))[0], hp0 = target.hp;
    const back = new THREE.Vector3(target.x - start.x, 0, target.z - start.z); if (back.lengthSq() < 0.01) back.set(0, 0, 1); back.normalize();
    player.pos.set(target.x - back.x * (target.radius + 1.0), target.y, target.z - back.z * (target.radius + 1.0));
    player.obj.rotation.y = Math.atan2(back.x, back.z); target.data._inv = 0;
    for (const code of ["Mouse0", "KeyE", "KeyQ"]) {
      if (!target.alive || target.hp < hp0) break;
      justPressed.add(code); keys.add(code); simulate(1 / 60); justPressed.delete(code); keys.delete(code);
      for (let i = 0; i < 20 && !over; i++) simulate(1 / 60);
      player.obj.rotation.y = Math.atan2(target.x - player.x, target.z - player.z); target.data._inv = 0;
    }
    if (target.alive && target.hp >= hp0) out.push(`Attacking right next to an enemy (tag "${target.tag}") does no damage. Do not override the built-in attacks; create enemies with g.enemy({...}).`);
    if (!over) {
      for (const e of foes) if (e.alive) { e.data._inv = 0; g.damage(e, e.hp + 1); }
      for (let i = 0; i < 120 && !over; i++) simulate(1 / 60);
      if (!GS.result) out.push(`After every enemy (tags: ${tags}) is defeated the stage is still not won. Remove autoWin:false or call g.win(text) when the goal is reached.`);
      else if (!GS.result.won) out.push(`Defeating every enemy made the player LOSE ("${GS.result.text}"). Check the lose condition.`);
    }
    player.data._inv = inv;
    return out;
  };
  GS.step = (n = 1, dt = 1 / 60) => { for (let i = 0; i < n && GS.started && !over; i++) simulate(dt); GS.time = elapsed; GS.over = over; return elapsed; };
  GS.enterStage = async (n) => { await enterStage(n - 1); beginPlay(); };
  over$.addEventListener("click", (ev) => { if (ev.target === over$ && !multi()) location.reload(); });
  // autostart (tests / direct links): ?autostart&stage=N&char=I
  if (QS.has("autostart")) {
    const chars = game.characters || []; selectedChar = chars.length ? { ...chars[+QS.get("char") || 0] || chars[0], index: +QS.get("char") || 0 } : null;
    await enterStage(Math.max(0, Math.min(stageList.length - 1, (+QS.get("stage") || 1) - 1))); beginPlay();
  } else showTitle();
  let last = performance.now(), acc = 0, stepT = 0;
  const STEP = 1 / 60;
  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now(), dt = Math.min((now - last) / 1000, 0.1); last = now;
    pollPad(); menuInput();
    if (justPressed.has("KeyR") && over && !multi()) location.reload();
    if (justPressed.has("Escape") && GS.started && !over) { paused = !paused; $("#gs-pause").style.display = paused ? "flex" : "none"; }
    if (GS.started && !over && !paused) {
      acc += dt; let n = 0;
      while (acc >= STEP && n < 5) { if (hitStop > 0) hitStop -= STEP; else simulate(STEP); acc -= STEP; n++; }
      if (n === 5) acc = 0;
      if (player?.alive && player.grounded && Math.hypot(player.vel.x, player.vel.z) > 1.5) { stepT -= dt; if (stepT <= 0) { stepT = keys.has("ShiftLeft") ? 0.27 : 0.38; synth("step", 0.035); } }
    }
    updateDayNight(dt); adaptiveQuality(dt);
    if (musicGain) { const tgt = musicLevel * (inCombat ? 1.3 : 0.75); musicGain.gain.value += (tgt - musicGain.gain.value) * Math.min(1, dt * 1.5); }
    for (const e of entities) {
      if (e.mixer) e.mixer.update(dt);
      if (e.rig && e.alive) { const lp = e.data._lp || (e.data._lp = e.pos.clone()); const sp = Math.hypot(e.x - lp.x, e.z - lp.z) / Math.max(dt, 1e-3); lp.copy(e.pos); e.rig.block = !!e.blocking; e.rig.update(dt, paused || over ? 0 : sp, e.physics ? e.grounded : true); }
      const b = e.data._blob; if (b && e.alive) { const gy = groundAt(e.x, e.z), hgt = Math.max(0, e.y - gy); b.position.set(e.x, gy + 0.05, e.z); b.material.opacity = Math.max(0, 1 - hgt * 0.25); b.visible = true; }
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const m = particles[i]; m.userData.life -= dt; m.userData.v.y -= 9 * dt; m.position.addScaledVector(m.userData.v, dt);
      m.material.opacity = m.userData.life / m.userData.max;
      if (m.userData.life <= 0) { scene.remove(m); particles.splice(i, 1); if (pPool.length < 300) pPool.push(m); else m.material.dispose(); }
    }
    for (let i = fades.length - 1; i >= 0; i--) {
      const f = fades[i]; f.life -= dt; const k = 1 - f.life / f.max;
      f.m.material.opacity = Math.max(0, f.life / f.max) * 0.9;
      if (f.grow) f.m.scale.setScalar(1 + k * (f.m.userData.target || 6));
      if (f.life <= 0) { scene.remove(f.m); f.m.geometry.dispose(); f.m.material.dispose(); fades.splice(i, 1); }
    }
    for (let i = decals.length - 1; i >= 0; i--) { const d = decals[i]; d.life -= dt; if (d.life < 2) d.m.material.opacity = Math.max(0, d.life / 2); if (d.life <= 0) { scene.remove(d.m); d.m.geometry.dispose(); d.m.material.dispose(); decals.splice(i, 1); } }
    for (let i = chunks.length - 1; i >= 0; i--) { const c = chunks[i]; c.life -= dt; c.v.y -= 15 * dt; c.m.position.addScaledVector(c.v, dt); c.m.rotation.x += c.r.x * dt; c.m.rotation.y += c.r.y * dt; const gy = groundAt(c.m.position.x, c.m.position.z); if (c.m.position.y < gy + 0.08) { c.m.position.y = gy + 0.08; c.v.multiplyScalar(0.5); c.v.y = Math.abs(c.v.y) * 0.3; c.r.multiplyScalar(0.6); } if (c.life < 0.6) c.m.material.opacity = c.life / 0.6; if (c.life <= 0) { scene.remove(c.m); c.m.geometry.dispose(); c.m.material.dispose(); chunks.splice(i, 1); } }
    if (bossTrack) {
      const b = bossTrack;
      if (b.e?.alive) bar("boss", b.e.hp / (b.e.maxHp || 1), b.label, b.col);
      else { bars.boss?.remove(); delete bars.boss; bossTrack = null; }
    }
    updateCamera(dt);
    for (let i = popups.length - 1; i >= 0; i--) {
      const u = popups[i]; u.life -= dt; u.p.y += dt * 1.2;
      const v = u.p.clone().project(camera);
      u.d.style.transform = `translate(${(v.x * 0.5 + 0.5) * innerWidth}px, ${(-v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%,-50%)`;
      u.d.style.opacity = Math.min(1, u.life * 2); u.d.style.display = v.z < 1 ? "" : "none";
      if (u.life <= 0) { u.d.remove(); popups.splice(i, 1); }
    }
    justPressed.clear();
    fx.render(dt, performance.now() / 1000);
    GS.frames++; GS.over = over; GS.paused = paused; GS.time = elapsed;
  }
  frame();
}
export { THREE };
