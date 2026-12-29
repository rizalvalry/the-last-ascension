// AI Lab Game Studio engine - a small, tested runtime on top of Three.js.
// The local AI writes only game.js against the `g` API below; this file is shared by every generated game.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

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
const TOUCH = !!(matchMedia?.("(pointer: coarse)").matches || matchMedia?.("(any-pointer: coarse)").matches || navigator.maxTouchPoints > 0 || "ontouchstart" in window);
const touch = { lx: 0, ly: 0 };
const PAD_MAP = { 0: "Space", 1: "ShiftLeft", 2: "KeyE", 3: "KeyF", 5: "KeyQ", 7: "Mouse0", 6: "Mouse2", 9: "Escape", 8: "KeyR" };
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
};
function synth(name, vol = 0.18) {
  const seq = PRESETS[name] || PRESETS.click, c = ac();
  let t = c.currentTime;
  for (const [f, d, type] of seq) {
    const o = c.createOscillator(), gn = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(gn).connect(c.destination); o.start(t); o.stop(t + d + 0.02); t += d * 0.8;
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
let musicNode = null;

// ------------------------------------------------------------------ renderer and world
const renderer = new THREE.WebGLRenderer({ antialias: !TOUCH, preserveDrawingBuffer: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, TOUCH ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1000);
addEventListener("resize", () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a3020, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(30, 50, 20); sun.castShadow = true; sun.shadow.mapSize.set(TOUCH ? 1024 : 2048, TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 200 });
scene.add(sun, sun.target);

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
const isFoe = (e) => e.alive && e !== player && !e.data.projectile && !e.data.friend && (e.data.foe || (e.maxHp > 1 && !NOT_FOE.test(String(e.tag))));
const byTag = (t) => (t === "player" ? (player?.alive ? [player] : []) : t === "foe" ? entities.filter(isFoe) : entities.filter((e) => e.alive && tagIs(e, t)));
let groundY = 0, groundSize = 0;
class Entity {
  constructor(obj, o = {}) {
    this.obj = obj; this.tag = o.tag || "thing"; this.solid = o.solid ?? false; this.alive = true;
    this.vel = new THREE.Vector3(); this.data = { ...(o.data || {}) }; this.physics = !!o.physics; this.grounded = false;
    this.radius = o.radius ?? 0.5; this.halfH = o.halfH ?? 0.5; this.mixer = null; this.actions = {}; this.current = null;
    this.hp = o.hp ?? 1; this.maxHp = this.hp; this.ready = Promise.resolve(this);
    obj.userData.entity = this; scene.add(obj); entities.push(this);
  }
  get pos() { return this.obj.position; }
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
  playOnce(name, sec = 0.6) { if (this.play(name, 0.1)) this.data._animLock = elapsed + sec; }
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
function burst(at, o = {}) {
  const p = P(at), n = Math.min(o.count ?? 18, 80);
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color: color(o.color, 0xffd166), transparent: true }));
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

function makeApi(game) {
  const g = {
    THREE, scene, camera, renderer, state: {}, score: 0, get time() { return elapsed; }, get player() { return player; },
    sky(top = "#7cc4ff", bottom = "#e8f4ff") {
      const c = document.createElement("canvas"); c.width = 2; c.height = 256;
      const x = c.getContext("2d"), gr = x.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, top); gr.addColorStop(1, bottom); x.fillStyle = gr; x.fillRect(0, 0, 2, 256);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
    },
    fog(col = "#cfe6ff", near = 30, far = 160) { scene.fog = new THREE.Fog(color(col), near, far); },
    lights(o = {}) {
      if (isColor(o.sun)) sun.color = color(o.sun); if (o.sunIntensity != null) sun.intensity = num(o.sunIntensity, 2);
      if (isColor(o.ambient)) hemi.color = color(o.ambient); if (o.ambientIntensity != null) hemi.intensity = num(o.ambientIntensity, 1);
      if (o.sunDir) sun.position.copy(P(o.sunDir)).multiplyScalar(40);
    },
    pointLight(o = {}) { const l = new THREE.PointLight(color(o.color, 0xffaa55), o.intensity ?? 20, o.range ?? 15); l.position.set(o.x || 0, o.y ?? 3, o.z || 0); scene.add(l); return l; },
    ground(o = {}) {
      groundY = o.y ?? 0; groundSize = o.size ?? 200;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, groundSize), material({ color: o.color ?? "#5d8a4a", texture: o.texture, repeat: o.repeat ?? groundSize / 4 }));
      m.rotation.x = -Math.PI / 2; m.position.y = groundY; m.receiveShadow = true; scene.add(m); return m;
    },
    box(o = {}) { const w = o.w ?? 1, h = o.h ?? 1, d = o.d ?? 1; return shape(new THREE.BoxGeometry(w, h, d), { ...o, y: o.y ?? groundY + h / 2, radius: o.radius ?? Math.max(w, d) / 2 }, h / 2); },
    sphere(o = {}) { const r = o.r ?? 0.5; return shape(new THREE.SphereGeometry(r, 24, 16), { ...o, y: o.y ?? groundY + r, radius: r, solid: o.solid ?? false }, r); },
    cylinder(o = {}) { const r = o.r ?? 0.5, h = o.h ?? 1; return shape(new THREE.CylinderGeometry(r, o.r2 ?? r, h, 24), { ...o, y: o.y ?? groundY + h / 2, radius: r }, h / 2); },
    cone(o = {}) { const r = o.r ?? 0.5, h = o.h ?? 1; return shape(new THREE.ConeGeometry(r, h, 20), { ...o, y: o.y ?? groundY + h / 2, radius: r }, h / 2); },
    model(file, o = {}) {
      const holder = new THREE.Group(); place(holder, { ...o, y: o.y ?? groundY });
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
      let e;
      if (o.model) e = g.model(o.model, { height: o.height ?? 1.8, ...o, tag: "player" });
      else {
        const grp = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 1.0, 6, 12), material({ color: o.color ?? "#ffb703" }));
        body.position.y = 0.9; const eye = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.1), material({ color: "#222" }));
        eye.position.set(0, 1.35, 0.38); grp.add(body, eye); place(grp, { ...o, y: o.y ?? groundY });
        e = new Entity(grp, { tag: "player", radius: 0.45, halfH: 0.9 });
      }
      Object.assign(e, { physics: true, speed: o.speed ?? 6, runMul: o.run ?? 1.7, jumpPower: o.jump ?? 8, mode: o.mode || "third", tag: "player", solid: false });
      e.hp = o.hp ?? 3; e.maxHp = e.hp; e.lives = o.lives ?? 0; e.blocking = false;
      e.combat = o.combat !== false; e.atk = o.attack ?? 20;
      e.data._checkpoint = new THREE.Vector3(e.x, e.y, e.z);
      camState.dist = o.camDist ?? (e.mode === "top" ? 14 : 7); camState.yaw = o.rotY ?? 0;
      player = e; return e;
    },
    find(tag) { return byTag(tag); },
    first(tag) { return byTag(tag)[0] || null; },
    foes() { return entities.filter(isFoe); },
    enemy(o = {}) {
      const tag = o.tag || (o.boss ? "boss" : "enemy"), h = o.height ?? (o.boss ? 3 : 1.8);
      const e = o.model ? g.model(o.model, { ...o, height: h, tag, solid: false })
        : g.box({ w: o.w ?? (o.boss ? 1.6 : 0.9), h, d: o.d ?? (o.boss ? 1.6 : 0.9), color: o.color ?? (o.boss ? "#6a1b9a" : "#8b2e2e"), ...o, tag, solid: false });
      e.hp = e.maxHp = o.hp ?? (o.boss ? 300 : 40); e.data.foe = true;
      e.data.ai = { speed: o.speed ?? (o.boss ? 2.4 : 3), damage: o.damage ?? (o.boss ? 18 : 8), range: o.range ?? (o.boss ? 2.6 : 1.8),
                    cooldown: o.cooldown ?? (o.boss ? 1.8 : 1.6), windup: o.windup ?? (o.boss ? 0.55 : 0.4), sight: o.sight ?? (o.boss ? 30 : 16) };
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
      if (e?.data) e.data._ctl = elapsed;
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
    music(file, vol = 0.35) { loadAudio(file).then((b) => { if (musicNode) musicNode.stop(); const s = ac().createBufferSource(), gn = ac().createGain(); gn.gain.value = vol; s.buffer = b; s.loop = true; s.connect(gn).connect(ac().destination); s.start(); musicNode = s; }).catch(audioFail); },
    damage(e, n = 1) {
      if (!e?.alive || e.data._inv > elapsed) return false;
      if (e === player && e.blocking) { n = Math.ceil(n * 0.2); synth("block", 0.12); g.burst(e.pos.clone().setY(e.y + 1.2), { color: "#bfe6ff", count: 6, size: 0.07 }); }
      e.hp -= n; e.data._inv = elapsed + (e === player ? 0.6 : 0.12);
      popText(e, "-" + n, e === player ? "#ff6b81" : "#ffe08a");
      g.burst(e.pos.clone().setY(e.y + 1), { color: e === player ? "#ff4d6d" : "#ffffff", count: 10 });
      if (e === player) {
        g.shake(0.25, 0.25); if (!e.blocking) g.sound("hit"); bar("hp", e.hp / e.maxHp, "Nyawa", "#ff4d6d");
        if (e.hp <= 0) {
          if (e.lives > 0) { e.lives--; g.respawn(); g.bigText(`Bangkit lagi · sisa ${e.lives}`, 2); }
          else { e.playOnce("death", 5); g.lose(game.loseText || "Kamu kalah!"); }
        }
      } else {
        e.playOnce("hit", 0.3);
        if (e.hp <= 0) { g.burst(e.pos.clone().setY(e.y + 0.8), { count: 24 }); g.sound("explode"); e.remove(); game.onKill?.(g, e); }
      }
      return true;
    },
    heal(e, n) { if (!e?.alive) return 0; const before = e.hp; e.hp = Math.min(e.maxHp, e.hp + n); const got = Math.round(e.hp - before); if (got > 0) { popText(e, "+" + got, "#7dffa8"); synth("heal", 0.12); } if (e === player) bar("hp", e.hp / e.maxHp, "Nyawa", "#ff4d6d"); return got; },
    attack(from, o = {}) {
      const range = o.range ?? 2.2, arc = THREE.MathUtils.degToRad(o.arc ?? 110), tags = [...new Set([].concat(o.tag ?? [], from === player ? "foe" : o.tag ? [] : "player"))];
      const fy = from.obj.rotation.y, fx = Math.sin(fy), fz = Math.cos(fy), hits = [];
      slashFx(from, { range, arc: o.arc, color: o.color, heavy: o.heavy }); synth(o.heavy ? "heavy" : "slash", 0.14);
      if (from.mixer) from.playOnce(o.anim || "attack", o.heavy ? 0.8 : 0.5);
      for (const e of new Set(tags.flatMap(byTag))) {
        if (e === from) continue;
        const dx = e.x - from.x, dz = e.z - from.z, d = Math.hypot(dx, dz);
        if (d > range + e.radius) continue;
        if (d > 0.3 && Math.acos(THREE.MathUtils.clamp((dx * fx + dz * fz) / d, -1, 1)) > arc / 2) continue;
        if (g.damage(e, o.damage ?? 1)) { hits.push(e); if (o.knockback !== 0) g.knockback(e, from, o.knockback ?? (o.heavy ? 9 : 5)); }
      }
      if (hits.length) g.shake(o.heavy ? 0.22 : 0.1, 0.12);
      return hits;
    },
    areaAttack(from, o = {}) {
      const r = o.radius ?? 6, tags = [...new Set([].concat(o.tag ?? [], from === player ? "foe" : o.tag ? [] : "player"))], hits = [];
      ringFx(from, { radius: r, color: o.color }); g.burst(from.pos.clone().setY(from.y + 1), { color: o.color ?? "#4cc9ff", count: 40, speed: 9 });
      synth("power", 0.16); g.shake(0.4, 0.4); if (from.mixer) from.playOnce(o.anim || "attack", 0.8);
      for (const e of new Set(tags.flatMap(byTag)))
        if (e !== from && g.dist(from, e) <= r + e.radius && g.damage(e, o.damage ?? 3)) { hits.push(e); g.knockback(e, from, o.knockback ?? 10); }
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
      const target = o.target || player; if (!e?.alive || !target?.alive) return false;
      const range = o.range ?? 1.8;
      if (g.dist(e, target) > range + target.radius || (e.data._atkT || 0) > elapsed) return false;
      e.data._atkT = elapsed + (o.cooldown ?? 1.5); e.face(target); e.playOnce(o.anim || "attack", 0.7);
      const windup = o.windup ?? 0.35;
      g.burst(e.pos.clone().setY(e.y + (e.halfH || 0.9) * 1.6), { color: o.color ?? "#ff3b3b", count: 5, size: 0.08, speed: 1.5, life: windup });
      timers.push({ t: elapsed + windup, every: 0, fn: () => {
        if (!e.alive || !target.alive || g.dist(e, target) > range + target.radius + 0.6) return;
        slashFx(e, { range, color: o.color ?? "#ff5c5c" }); g.damage(target, o.damage ?? 1); if (o.knockback !== 0) g.knockback(target, e, o.knockback ?? 4);
      } });
      return true;
    },
    chase(e, target, speed, dt, o = {}) {
      const t = target || player; if (!e?.alive || !t?.alive || (e.data._slide || 0) > 0) return "busy";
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
    win(text) { text = (typeof text === "string" && text) || game.winText || "Kamu menang!"; if (over) return; over = true; synth("win"); finish(text, true); },
    lose(text) { text = (typeof text === "string" && text) || game.loseText || "Coba lagi!"; if (over) return; over = true; synth("lose"); finish(text, false); },
    random(a = 0, b = 1) { return a + Math.random() * (b - a); },
    pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; },
    clamp(v, a, b) { return Math.max(a, Math.min(b, v)); },
    log(...a) { GS.log.push(a.join(" ").slice(0, 200)); console.log("[game]", ...a); },
  };
  return g;
}
// ------------------------------------------------------------------ built-in combat systems
let foesSeen = 0, clearT = 0;
function playerCombat(g) {
  const p = player; if (!p?.alive || !p.combat || p.blocking) return;
  const cd = p.data;
  if (justPressed.has("Mouse0") && (cd._lt || 0) <= elapsed) { cd._lt = elapsed + 0.32; g.attack(p, { damage: p.atk, range: 2.4 }); }
  if (justPressed.has("KeyQ") && (cd._ht || 0) <= elapsed) { cd._ht = elapsed + 1.0; g.attack(p, { damage: Math.round(p.atk * 2.2), range: 2.9, arc: 140, heavy: true }); }
  if (justPressed.has("KeyE") && (cd._st || 0) <= elapsed) { cd._st = elapsed + 7; g.areaAttack(p, { damage: Math.round(p.atk * 1.6), radius: 5.5 }); }
  if (cd._st) bar("special", Math.min(1, 1 - Math.max(0, cd._st - elapsed) / 7), "Jurus (E)", "#4cc9ff");
}
function enemyAI(g, dt) {
  for (const e of entities) {
    if (!isFoe(e) || e.data.ai === false) continue;
    const boss = e.data.ai?.sight >= 30 || /boss/i.test(e.tag) || e.maxHp >= 200;
    if (boss && !bossTrack && !e.data._barShown) { e.data._barShown = true; g.bossBar(e, game.bossName || "Boss"); }
    const ai = e.data.ai || (e.data.ai = { speed: boss ? 2.4 : 2.8, damage: boss ? 16 : 8, range: boss ? 2.6 : 1.8, cooldown: boss ? 1.8 : 1.6, windup: boss ? 0.55 : 0.4, sight: boss ? 30 : 16, auto: true });
    if ((e.data._ctl || -9) < elapsed - 0.3) { const s = g.chase(e, player, ai.speed, dt, { sight: ai.sight, stop: Math.max(1.2, ai.range * 0.7) }); e.data._ctl = -9; void s; }
    g.enemyAttack(e, { damage: ai.damage, range: ai.range, cooldown: ai.cooldown, windup: ai.windup });
  }
}
function insideSolid(e) {
  for (const s of solids()) { if (s === e) continue; const b = s.box(); if (e.x > b.min.x - e.radius && e.x < b.max.x + e.radius && e.z > b.min.z - e.radius && e.z < b.max.z + e.radius && b.max.y > (e.y + 0.3)) return b; }
  return null;
}
function fixLayout() {
  const start = player ? player.pos.clone() : new THREE.Vector3(), half = groundSize ? groundSize / 2 - 2 : 1e9, notes = [];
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
    if (e.data._home) e.data._home.set(e.x, e.y, e.z);
  }
  if (player) { for (let i = 0; i < 6; i++) { const b = insideSolid(player); if (!b) break; player.x = b.max.x + player.radius + 0.6; } player.data._checkpoint.copy(player.pos); }
  if (notes.length) GS.log.push("layout: " + [...new Set(notes)].slice(0, 8).join("; "));
}
function autoWin(g, game) {
  const n = entities.filter(isFoe).length; foesSeen = Math.max(foesSeen, n);
  if (game.autoWin === false || over || !foesSeen || n) { clearT = 0; return; }
  if (!clearT) clearT = elapsed + 1.2; else if (elapsed >= clearT) g.win(game.winText || "Semua musuh dikalahkan!");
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
  const btns = [["Mouse0", "SERANG", 120, 70, 84], ["KeyQ", "BERAT", 210, 40], ["KeyE", "JURUS", 40, 150], ["Space", "LOMPAT", 30, 60], ["Mouse2", "TANGKIS", 125, 175, 0, true], ["ShiftLeft", "LARI", 215, 135, 0, "toggle"], ["KeyF", "ITEM", 300, 70], ["Escape", "II", 16, 0, 46, false, true]];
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
  GS.result = { won, text: String(text).slice(0, 160), time: +elapsed.toFixed(2) };
  const o = $("#gs-over"); o.querySelector("h1").textContent = text;
  o.querySelector("p").textContent = (won ? "Selamat! " : "") + (TOUCH ? "Ketuk layar untuk main lagi" : "Tekan R / tombol View di gamepad untuk main lagi");
  if (touchUi) touchUi.style.display = "none";
  o.style.display = "flex"; document.exitPointerLock?.();
}

// ------------------------------------------------------------------ physics and player control
function solids() { return entities.filter((e) => e.alive && e.solid && e !== player); }
function collide(e) {
  const r = e.radius, pb = new THREE.Box3(new THREE.Vector3(e.x - r, e.y, e.z - r), new THREE.Vector3(e.x + r, e.y + e.halfH * 2, e.z + r));
  for (const s of solids()) {
    const sb = s.box(); if (!pb.intersectsBox(sb)) continue;
    const ox = Math.min(pb.max.x - sb.min.x, sb.max.x - pb.min.x), oy = Math.min(pb.max.y - sb.min.y, sb.max.y - pb.min.y), oz = Math.min(pb.max.z - sb.min.z, sb.max.z - pb.min.z);
    if (oy <= ox && oy <= oz) {
      if (e.y + e.halfH > (sb.min.y + sb.max.y) / 2) { e.y = sb.max.y; if (e.vel.y < 0) e.vel.y = 0; e.grounded = true; }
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
  const run = !p.blocking && (keys.has("ShiftLeft") || keys.has("ShiftRight")) ? p.runMul : 1, sp = p.speed * run * (p.blocking ? 0.45 : 1);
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
      continue;
    }
    if (!e.physics) {
      if ((e.data._slide || 0) > 0) {
        e.data._slide -= dt; e.x += e.vel.x * dt; e.z += e.vel.z * dt;
        if (e.data._slide <= 0) e.vel.set(0, 0, 0);
        for (const s of solids()) if (s !== e && s.box().containsPoint(new THREE.Vector3(e.x, s.box().min.y + 0.01, e.z))) { e.x -= e.vel.x * dt; e.z -= e.vel.z * dt; e.vel.set(0, 0, 0); e.data._slide = 0; break; }
      }
      continue;
    }
    e.vel.y -= 22 * dt;
    e.x += e.vel.x * dt; e.z += e.vel.z * dt; e.y += e.vel.y * dt; e.grounded = false;
    if (e.y <= groundY && (!groundSize || (Math.abs(e.x) <= groundSize / 2 && Math.abs(e.z) <= groundSize / 2))) { e.y = groundY; e.vel.y = 0; e.grounded = true; }
    collide(e);
    if (e === player && e.y < groundY - 30) { e.data.fell = true; window.__gsGame?.onFall ? window.__gsGame.onFall(GS.api) : GS.api.damage(e, e.maxHp); }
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
  camera.position.lerp(want, 1 - Math.pow(0.0005, dt));
  if (shakeT > 0) { shakeT -= dt; camera.position.x += (Math.random() - 0.5) * shakeA; camera.position.y += (Math.random() - 0.5) * shakeA; }
  camera.lookAt(target);
  sun.position.set(p.x + 30, p.y + 50, p.z + 20); sun.target.position.copy(p.pos);
}

// ------------------------------------------------------------------ main loop
export function run(game) {
  window.__gsGame = game;
  const g = (GS.api = makeApi(game));
  document.title = game.title || "Game";
  $("#gs-title").textContent = game.title || "Game";
  $("#gs-intro").textContent = game.intro || "WASD/stik kiri bergerak · Spasi/A lompat · Shift/B lari · klik untuk mulai";
  try { g.sky(); game.setup?.(g); } catch (e) { report("setup: " + e.message); }
  if (!player) report("game.setup tidak membuat pemain - panggil g.createPlayer({...})");
  try { fixLayout(); } catch (e) { GS.log.push("layout: " + e.message); }
  if (TOUCH) { touchUi = setupTouch(); $("#gs-intro").textContent = (game.intro ? game.intro + " " : "") + "Kontrol: joystick kiri bergerak, geser layar memutar kamera, tombol kanan untuk menyerang."; }
  $("#gs-over").addEventListener("click", () => location.reload());
  if (player) bar("hp", 1, "Nyawa", "#ff4d6d");
  if (game.showScore !== false) hudLine("score", "Skor: 0");
  GS.state = g.state; GS.ready = true;
  // Playtest hook: fire every onTouch rule once with a real pair and run some update frames, collecting thrown errors.
  GS.fuzz = () => {
    const out = [], pairs = byTag;
    for (const c of contacts) {
      const a = pairs(c.tagA)[0], b = pairs(c.tagB).find((x) => x !== a);
      if (!a || !b) continue;
      try { c.fn(a, b); } catch (e) { out.push(`onTouch("${c.tagA}", "${c.tagB}"): ${e.message}`); }
    }
    over = false;
    for (let i = 0; i < 20; i++) { try { game.update?.(g, 0.016); } catch (e) { out.push("update setelah sentuhan: " + e.message); break; } }
    for (const t of [...timers]) { try { t.fn(g); } catch (e) { out.push("timer (g.every/g.after): " + e.message); break; } }
    return [...new Set(out)];
  };
  const start = () => {
    if (GS.started) return; GS.started = true; $("#gs-start").style.display = "none"; ac();
    if (touchUi) { touchUi.style.display = "block"; document.documentElement.requestFullscreen?.().catch?.(() => {}); }
    if (!TOUCH && player && (player.mode === "third" || player.mode === "first")) lockPointer();
    try { game.start?.(g); } catch (e) { report("start: " + e.message); }
  };
  $("#gs-start").addEventListener("click", start);
  addEventListener("keydown", (e) => { if (!GS.started && (e.code === "Enter" || e.code === "Space")) start(); });
  renderer.domElement.addEventListener("click", () => { if (GS.started && !over && player && (player.mode === "third" || player.mode === "first")) lockPointer(); });
  if (new URLSearchParams(location.search).has("autostart")) start();
  let last = performance.now();
  function simulate(dt) {
    elapsed += dt;
    try {
      controlPlayer(dt);
      playerCombat(g);
      game.update?.(g, dt);
      enemyAI(g, dt);
      stepPhysics(dt);
      checkContacts();
      for (const t of [...timers]) if (elapsed >= t.t) { t.fn(g); if (t.every) t.t += t.every; else timers.splice(timers.indexOf(t), 1); }
      autoWin(g, game);
    } catch (e) { report("update: " + e.message); over = true; }
  }
  // Playtest hook: generic gameplay checks for combat games (attack works, level reachable, beating all foes wins).
  GS.probe = () => {
    const out = []; if (!player || over) return out;
    const foes = entities.filter((e) => e.alive && e !== player && e.maxHp > 1 && !e.data.projectile);
    if (!foes.length) return out;
    const tags = [...new Set(foes.map((e) => e.tag))].join(", ");
    const start = (player.data._checkpoint || player.pos).clone();
    const far = foes.filter((e) => Math.hypot(e.x - start.x, e.z - start.z) > 90);
    if (far.length) out.push(`${far.length} enemies/boss are more than 90 m from the start (e.g. tag "${far[0].tag}" at x=${Math.round(far[0].x)}, z=${Math.round(far[0].z)}). Keep every enemy and the boss within 60 m of the player start, and never inside a solid box.`);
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
    if (target.alive && target.hp >= hp0) out.push(`Pressing attack (Mouse0, KeyE, KeyQ) right next to an enemy (tag "${target.tag}") does no damage. In update add e.g. if (g.pressed("Mouse0")) g.attack(g.player, {damage: 20, tag: [${[...new Set(foes.map((e) => JSON.stringify(e.tag)))].join(", ")}]}); - the tag list must contain the real enemy tags.`);
    if (!over) {
      for (const e of foes) if (e.alive) { e.data._inv = 0; g.damage(e, e.hp + 1); }
      for (let i = 0; i < 90 && !over; i++) simulate(1 / 60);
      if (!GS.result) out.push(`After every enemy (tags: ${tags}) is defeated the game is still not won. Fix the win check: g.first(tag) returns null once the boss is dead, so use if (!g.first("boss_tag")) g.win(...) or g.find(tag).length === 0.`);
      else if (!GS.result.won) out.push(`Defeating every enemy made the player LOSE ("${GS.result.text}"). Check the lose condition.`);
    }
    player.data._inv = inv;
    return out;
  };
  // Test hook: advance the game logic deterministically, independent of requestAnimationFrame.
  GS.step = (n = 1, dt = 1 / 60) => { for (let i = 0; i < n && GS.started && !over; i++) simulate(dt); GS.time = elapsed; GS.over = over; return elapsed; };
  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now(), dt = Math.min((now - last) / 1000, 0.05); last = now;
    pollPad();
    if (justPressed.has("KeyR") && over) location.reload();
    if (justPressed.has("Escape") && GS.started && !over) { paused = !paused; keys.delete("Escape"); $("#gs-pause").style.display = paused ? "flex" : "none"; }
    if (GS.started && !over && !paused) simulate(dt);
    for (const e of entities) if (e.mixer) e.mixer.update(dt);
    for (let i = particles.length - 1; i >= 0; i--) {
      const m = particles[i]; m.userData.life -= dt; m.userData.v.y -= 9 * dt; m.position.addScaledVector(m.userData.v, dt);
      m.material.opacity = m.userData.life / m.userData.max;
      if (m.userData.life <= 0) { scene.remove(m); m.material.dispose(); particles.splice(i, 1); }
    }
    for (let i = fades.length - 1; i >= 0; i--) {
      const f = fades[i]; f.life -= dt; const k = 1 - f.life / f.max;
      f.m.material.opacity = Math.max(0, f.life / f.max) * 0.9;
      if (f.grow) f.m.scale.setScalar(1 + k * (f.m.userData.target || 6));
      if (f.life <= 0) { scene.remove(f.m); f.m.geometry.dispose(); f.m.material.dispose(); fades.splice(i, 1); }
    }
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
    renderer.render(scene, camera);
    GS.frames++; GS.over = over; GS.paused = paused; GS.time = elapsed;
  }
  frame();
}
export { THREE };
