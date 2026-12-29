// AI Lab Game Studio - graphics module: post-processing (bloom, god rays, colour grading), procedural PBR materials,
// terrain, GPU instancing, roads, planar reflection, light shafts and procedural characters. Used by engine.js.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { FXAAPass } from "three/addons/postprocessing/FXAAPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { Lensflare, LensflareElement } from "three/addons/objects/Lensflare.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// ------------------------------------------------------------------ deterministic noise (tileable value noise + fbm)
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
const fade = (t) => t * t * (3 - 2 * t);
function vnoise(x, y, s = 1, period = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const w = (v) => (period ? ((v % period) + period) % period : v);
  const a = hash(w(xi), w(yi), s), b = hash(w(xi + 1), w(yi), s), c = hash(w(xi), w(yi + 1), s), d = hash(w(xi + 1), w(yi + 1), s);
  const u = fade(xf), v = fade(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct = 4, s = 1, period = 0) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { sum += amp * vnoise(x * f, y * f, s + i * 17, period ? period * f : 0); norm += amp; amp *= 0.5; f *= 2; }
  return sum / norm;
}
let dotTex = null;
function dot() { if (dotTex) return dotTex; const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d"), g = x.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.5, "rgba(255,255,255,0.6)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 32, 32); return (dotTex = new THREE.CanvasTexture(c)); }
export const noise2 = (x, z, seed = 1) => fbm(x, z, 4, seed);

// ------------------------------------------------------------------ procedural PBR textures
const PBR_TYPES = ["brick", "rust", "metal", "scratched", "stone", "cobble", "wood", "plank", "concrete", "tile", "moss", "grass", "dirt", "sand", "snow", "rock", "lava", "marble", "roof", "bark", "ice", "crystal"];
const pbrCache = {};
function rgb(hex) { const c = new THREE.Color(hex); return [c.r * 255, c.g * 255, c.b * 255]; }
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Each generator returns per-pixel {h: height 0..1, c: [r,g,b], r: roughness 0..1, m: metalness 0..1, e: emissive 0..1}
function generator(type, tint) {
  const P = 8; // noise period in cells -> seamless tiling
  const T = tint ? rgb(tint) : null;
  const tinted = (c) => (T ? mix(c, [c[0] * T[0] / 160, c[1] * T[1] / 160, c[2] * T[2] / 160], 0.65) : c);
  switch (type) {
    case "brick": return (u, v) => {
      const rows = 8, cols = 4, y = v * rows, row = Math.floor(y), x = u * cols + (row % 2) * 0.5, col = Math.floor(x);
      const fx = x - col, fy = y - row, mortar = Math.min(fx, 1 - fx) * 4 < 0.12 * 4 || Math.min(fy, 1 - fy) < 0.07;
      const n = fbm(u * P * 4, v * P * 4, 3, 3, P * 4), id = hash(((col % cols) + cols) % cols, row, 9);
      if (mortar) return { h: 0.15 + n * 0.1, c: tinted(mix([150, 145, 135], [110, 105, 98], n)), r: 0.95, m: 0 };
      const base = mix([150, 62, 45], [105, 45, 35], id), dirt = fbm(u * P, v * P, 4, 5, P);
      return { h: 0.75 + n * 0.25, c: tinted(mix(base, [70, 55, 45], clamp01(dirt - 0.45) * 1.4)), r: 0.82 + n * 0.15, m: 0 };
    };
    case "rust": return (u, v) => {
      const n = fbm(u * P, v * P, 5, 7, P), spots = clamp01((n - 0.42) * 4), fine = fbm(u * P * 8, v * P * 8, 2, 8, P * 8);
      const metal = mix([120, 122, 126], [150, 152, 156], fine), rust = mix([140, 60, 22], [95, 40, 18], fine);
      return { h: 0.5 + spots * 0.3 * fine, c: tinted(mix(metal, rust, spots)), r: 0.35 + spots * 0.6, m: 0.9 * (1 - spots) };
    };
    case "metal": case "scratched": return (u, v) => {
      const fine = fbm(u * P * 16, v * P * 2, 2, 11, P * 16), n = fbm(u * P, v * P, 3, 12, P);
      return { h: 0.5, c: tinted(mix([140, 143, 148], [175, 178, 182], fine * 0.6 + n * 0.4)), r: 0.25 + n * 0.25, m: 0.95 };
    };
    case "stone": case "rock": return (u, v) => {
      const n = fbm(u * P, v * P, 6, 13, P), crack = Math.abs(fbm(u * P * 2, v * P * 2, 3, 14, P * 2) - 0.5) < 0.02;
      const c = mix([95, 92, 88], [150, 146, 140], n);
      return { h: crack ? 0.1 : n, c: tinted(crack ? [60, 58, 55] : c), r: 0.88, m: 0 };
    };
    case "cobble": return (u, v) => {
      const s = 6, x = u * s, y = v * s; let d1 = 9, d2 = 9, id = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const cx = Math.floor(x) + i, cy = Math.floor(y) + j, wx = ((cx % s) + s) % s, wy = ((cy % s) + s) % s;
        const px = cx + 0.15 + hash(wx, wy, 21) * 0.7, py = cy + 0.15 + hash(wx, wy, 22) * 0.7, d = Math.hypot(x - px, y - py);
        if (d < d1) { d2 = d1; d1 = d; id = hash(wx, wy, 23); } else if (d < d2) d2 = d;
      }
      const edge = clamp01((d2 - d1) * 3), n = fbm(u * P * 4, v * P * 4, 3, 24, P * 4);
      return { h: edge * 0.8 + n * 0.2, c: tinted(edge < 0.15 ? [55, 50, 45] : mix([105, 100, 95], [150, 140, 130], id * 0.7 + n * 0.3)), r: 0.85, m: 0 };
    };
    case "wood": case "plank": case "bark": return (u, v) => {
      const planks = type === "plank" ? 5 : 1, pid = Math.floor(u * planks), pu = u * planks - pid;
      const ring = Math.sin((v * 6 + fbm(u * P, v * P * 0.5, 3, 31 + pid, P) * 3) * Math.PI * (type === "bark" ? 2 : 6)) * 0.5 + 0.5;
      const gap = type === "plank" && (pu < 0.03 || pu > 0.97);
      const base = type === "bark" ? mix([60, 42, 30], [95, 70, 50], ring) : mix([120, 80, 45], [165, 115, 70], ring * 0.7 + hash(pid, 1, 33) * 0.3);
      return { h: gap ? 0 : type === "bark" ? ring : 0.6 + ring * 0.1, c: tinted(gap ? [40, 28, 20] : base), r: 0.7, m: 0 };
    };
    case "concrete": return (u, v) => {
      const n = fbm(u * P * 2, v * P * 2, 5, 41, P * 2), pit = hash(Math.floor(u * 256), Math.floor(v * 256), 42) > 0.985;
      return { h: pit ? 0.2 : 0.5 + n * 0.1, c: tinted(mix([125, 125, 122], [165, 163, 158], n)), r: 0.92, m: 0 };
    };
    case "tile": case "marble": return (u, v) => {
      const s = type === "tile" ? 4 : 1, fx = (u * s) % 1, fy = (v * s) % 1, grout = type === "tile" && (Math.min(fx, 1 - fx) < 0.03 || Math.min(fy, 1 - fy) < 0.03);
      const vein = Math.abs(Math.sin((u + fbm(u * P, v * P, 5, 51, P) * 1.5) * Math.PI * 6));
      return { h: grout ? 0.2 : 0.7, c: tinted(grout ? [90, 88, 85] : mix([225, 222, 215], [170, 168, 165], (1 - vein) * 0.5)), r: grout ? 0.9 : 0.15, m: 0 };
    };
    case "roof": return (u, v) => {
      const rows = 10, y = v * rows, row = Math.floor(y), fy = y - row, x = u * 8 + (row % 2) * 0.5, fx = x - Math.floor(x);
      const n = fbm(u * P * 2, v * P * 2, 3, 61, P * 2);
      return { h: fy * 0.8 + Math.sin(fx * Math.PI) * 0.2, c: tinted(mix([60, 62, 70], [95, 97, 105], n * 0.6 + fy * 0.4)), r: 0.6, m: 0.1 };
    };
    case "lava": return (u, v) => {
      const n = fbm(u * P, v * P, 5, 71, P), hot = clamp01((0.5 - Math.abs(n - 0.5)) * 6 - 2.2);
      return { h: 1 - hot, c: mix([35, 25, 22], [255, 120, 20], hot), r: 0.9 - hot * 0.5, m: 0, e: hot };
    };
    case "ice": case "crystal": return (u, v) => {
      const n = fbm(u * P, v * P, 4, 81, P), crack = Math.abs(fbm(u * P * 3, v * P * 3, 2, 82, P * 3) - 0.5) < 0.015;
      return { h: crack ? 0.3 : 0.6 + n * 0.2, c: tinted(crack ? [235, 245, 255] : mix([150, 200, 235], [205, 235, 250], n)), r: 0.08 + n * 0.1, m: 0.1, e: type === "crystal" ? n * 0.4 : 0 };
    };
    default: { // moss, grass, dirt, sand, snow
      const pal = { moss: [[45, 70, 30], [95, 120, 50]], grass: [[50, 85, 35], [110, 150, 60]], dirt: [[80, 60, 42], [125, 98, 70]], sand: [[190, 170, 125], [225, 205, 160]], snow: [[215, 222, 232], [250, 252, 255]] }[type] || [[90, 90, 90], [150, 150, 150]];
      return (u, v) => {
        const n = fbm(u * P, v * P, 5, 91, P), fine = fbm(u * P * 8, v * P * 8, 2, 92, P * 8);
        return { h: n * 0.6 + fine * 0.4, c: tinted(mix(pal[0], pal[1], n * 0.6 + fine * 0.4)), r: type === "snow" ? 0.6 : 0.95, m: 0 };
      };
    }
  }
}

function makePBR(type, o, size) {
  const gen = generator(PBR_TYPES.includes(type) ? type : "stone", o.tint);
  const N = size, H = new Float32Array(N * N);
  const cv = (n) => { const c = document.createElement("canvas"); c.width = c.height = n; return c; };
  const cA = cv(N), cR = cv(N), cN = cv(N), cE = cv(N);
  const A = cA.getContext("2d").createImageData(N, N), R = cR.getContext("2d").createImageData(N, N), E = cE.getContext("2d").createImageData(N, N);
  let anyE = false;
  // wear: scratches (baret) and grime, seamless thanks to wrapped coordinates
  const scratches = [];
  const nScr = o.scratches === false ? 0 : o.scratches === true || o.scratches == null ? (["metal", "scratched", "rust"].includes(type) ? 140 : 40) : +o.scratches;
  for (let i = 0; i < nScr; i++) { const a = hash(i, 1, 101) * Math.PI, len = 0.05 + hash(i, 2, 102) * 0.25; scratches.push([hash(i, 3, 103), hash(i, 4, 104), Math.cos(a) * len, Math.sin(a) * len, 0.6 + hash(i, 5, 105) * 1.4]); }
  const scr = new Float32Array(N * N);
  for (const [x0, y0, dx, dy, w] of scratches) {
    const steps = Math.ceil(Math.hypot(dx, dy) * N * 1.5);
    for (let s = 0; s <= steps; s++) { const t = s / steps, x = (((x0 + dx * t) % 1) + 1) % 1, y = (((y0 + dy * t) % 1) + 1) % 1; const px = Math.floor(x * N), py = Math.floor(y * N); scr[py * N + px] = Math.max(scr[py * N + px], w * (1 - Math.abs(t - 0.5))); }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, p = gen(x / N, y / N), s = scr[i] * (o.wear ?? 1);
    const grime = o.grime ? clamp01(fbm(x / N * 6, y / N * 6, 4, 111, 6) - 0.5) * o.grime : 0;
    H[i] = p.h - s * 0.25;
    let c = p.c; if (s) c = mix(c, ["metal", "scratched", "rust"].includes(type) ? [215, 218, 222] : mix(c, [235, 230, 220], 0.5), Math.min(1, s * 0.7));
    if (grime) c = mix(c, [40, 35, 30], grime);
    A.data.set([c[0], c[1], c[2], 255], i * 4);
    const r = clamp01(p.r + (s ? -0.25 * s : 0) + grime * 0.2) * 255, m = clamp01(p.m) * 255;
    R.data.set([0, r, m, 255], i * 4); // three.js: roughness = G, metalness = B
    const e = (p.e || 0) * 255; if (e > 2) anyE = true; E.data.set([c[0] * e / 255, c[1] * e / 255, c[2] * e / 255, 255], i * 4);
  }
  const Nm = cN.getContext("2d").createImageData(N, N), k = (o.bump ?? 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const h = (xx, yy) => H[((yy + N) % N) * N + ((xx + N) % N)];
    const dx = (h(x + 1, y) - h(x - 1, y)) * k, dy = (h(x, y + 1) - h(x, y - 1)) * k, l = Math.hypot(dx, dy, 1);
    Nm.data.set([(-dx / l * 0.5 + 0.5) * 255, (dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255], (y * N + x) * 4);
  }
  cA.getContext("2d").putImageData(A, 0, 0); cR.getContext("2d").putImageData(R, 0, 0); cN.getContext("2d").putImageData(Nm, 0, 0); cE.getContext("2d").putImageData(E, 0, 0);
  const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  return { map: tex(cA, true), normalMap: tex(cN), roughnessMap: tex(cR), metalnessMap: tex(cR), emissiveMap: anyE ? tex(cE, true) : null };
}

// ------------------------------------------------------------------ main factory
export function createFX({ renderer, scene, camera, sun, quality, report }) {
  const low = quality === "low";
  const fx = { quality, low, updaters: [], world: [], colliders: [] };
  const track = (o) => { fx.world.push(o); return o; };

  // ---------------- PBR materials
  fx.pbr = (type, o = {}) => {
    const size = low ? 256 : 512, key = [type, o.tint || "", o.scratches ?? "", o.wear ?? "", o.grime ?? "", size].join("|");
    const maps = (pbrCache[key] ||= makePBR(type, o, size));
    const rep = Array.isArray(o.repeat) ? o.repeat : [o.repeat ?? 1, o.repeat ?? 1];
    const clone = (t) => { if (!t) return null; const c = t.clone(); c.repeat.set(rep[0], rep[1]); c.needsUpdate = true; return c; };
    const m = new THREE.MeshStandardMaterial({ map: clone(maps.map), normalMap: clone(maps.normalMap), roughnessMap: clone(maps.roughnessMap), metalnessMap: clone(maps.metalnessMap), roughness: 1, metalness: 1, normalScale: new THREE.Vector2(o.normal ?? 1.2, o.normal ?? 1.2) });
    if (maps.emissiveMap) { m.emissiveMap = clone(maps.emissiveMap); m.emissive = new THREE.Color(0xffffff); m.emissiveIntensity = o.glow ?? 2.5; }
    if (o.color) m.color = new THREE.Color(o.color);
    return m;
  };
  fx.pbrTypes = PBR_TYPES;

  // ---------------- terrain (hills + flattened zones for start, arenas and roads)
  fx.terrain = null;
  fx.makeTerrain = (o, materialFn) => {
    const size = o.size ?? 200, hgt = o.height ?? 8, freq = 1 / (o.scale ?? 40), seed = o.seed ?? 7, seg = Math.min(low ? 120 : 200, Math.round(size / (low ? 2 : 1.4)));
    const flats = [{ x: o.flatX ?? 0, z: o.flatZ ?? 0, r: o.flatRadius ?? 14 }], paths = [];
    const raw = (x, z) => {
      let h = (fbm(x * freq + 100, z * freq + 100, 5, seed) - 0.45) * 2 * hgt;
      if (o.ridges) h += Math.abs(fbm(x * freq * 0.5, z * freq * 0.5, 3, seed + 5) - 0.5) * hgt * 1.5;
      if (o.bowl) h += Math.pow(Math.hypot(x, z) / (size / 2), 2) * o.bowl;
      return h;
    };
    const flatW = (x, z) => {
      let w = 0;
      for (const f of flats) { const d = Math.hypot(x - f.x, z - f.z); w = Math.max(w, d < f.r ? 1 : d < f.r * 1.8 ? 1 - (d - f.r) / (f.r * 0.8) : 0); }
      for (const p of paths) { const d = p.dist(x, z); w = Math.max(w, d < p.w ? 1 : d < p.w * 2.2 ? 1 - (d - p.w) / (p.w * 1.2) : 0); }
      return fade(w);
    };
    const pathH = (x, z) => { let best = null, bd = 1e9; for (const p of paths) { const d = p.dist(x, z); if (d < bd) { bd = d; best = p; } } return best ? best.h(x, z) : null; };
    const heightAt = (x, z) => {
      const base = (o.y ?? 0), w = flatW(x, z), r = raw(x, z);
      if (!w) return base + r;
      const ph = pathH(x, z), target = ph != null && paths.some((p) => p.dist(x, z) < p.w * 2.2) ? ph : 0;
      return base + r * (1 - w) + target * w;
    };
    const geo = new THREE.PlaneGeometry(size, size, seg, seg); geo.rotateX(-Math.PI / 2);
    const bl = o.blend || {}, cLow = new THREE.Color(bl.low || "#ffffff"), cHigh = new THREE.Color(bl.high || bl.low || "#ffffff"), cSteep = new THREE.Color(bl.steep || "#8a8580"), cPath = new THREE.Color(bl.path || "#ffffff");
    // blend colours tint an albedo texture, so very dark tints turn the ground black: lift them, keep the hue
    for (const c of [cLow, cHigh, cSteep, cPath]) { const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; if (l < 0.3) c.multiplyScalar(0.3 / Math.max(l, 0.01)); }
    const colors = new Float32Array(geo.attributes.position.count * 3); geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const rebuild = () => {
      const pos = geo.attributes.position, nrm = () => geo.attributes.normal, c = new THREE.Color();
      for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
      pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere();
      // terrain blending (height + slope + paths) and cheap ambient occlusion from local concavity
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), y = pos.getY(i), ny = nrm().getY(i);
        const hk = clamp01((y - (o.y ?? 0)) / Math.max(1, hgt * 1.2) * 0.5 + 0.5), steep = clamp01((0.92 - ny) * 5);
        c.copy(cLow).lerp(cHigh, hk).lerp(cSteep, steep);
        if (paths.some((p) => p.dist(x, z) < p.w + 0.5)) c.lerp(cPath, 0.6);
        const around = (heightAt(x + 2, z) + heightAt(x - 2, z) + heightAt(x, z + 2) + heightAt(x, z - 2)) / 4;
        const ao = 1 - clamp01((around - y) * 0.35) * 0.55; c.multiplyScalar(ao);
        colors.set([c.r, c.g, c.b], i * 3);
      }
      geo.attributes.color.needsUpdate = true;
    };
    rebuild();
    const mesh = new THREE.Mesh(geo, materialFn(size)); mesh.material.vertexColors = true; mesh.receiveShadow = true; scene.add(track(mesh));
    fx.terrain = { size, heightAt, rebuild, flats, paths, mesh };
    return fx.terrain;
  };
  fx.heightAt = (x, z, fallback = 0) => (fx.terrain ? fx.terrain.heightAt(x, z) : fallback);

  // ---------------- curves / roads
  function curveFrom(points) {
    const v = points.map((p) => new THREE.Vector3(p[0] ?? p.x, 0, p[1] ?? p.z));
    return v.length > 1 ? new THREE.CatmullRomCurve3(v, false, "catmullrom", 0.3) : null;
  }
  function distToCurve(samples) {
    return (x, z) => { let d = 1e9; for (let i = 0; i < samples.length - 1; i++) { const a = samples[i], b = samples[i + 1], abx = b.x - a.x, abz = b.z - a.z, t = clamp01(((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1)); d = Math.min(d, Math.hypot(x - a.x - abx * t, z - a.z - abz * t)); } return d; };
  }
  fx.road = (o, materialFn) => {
    const curve = curveFrom(o.points || [[0, 0], [0, -60]]); if (!curve) return null;
    const w = o.width ?? 6, len = curve.getLength(), n = Math.max(8, Math.ceil(len / 1.5)), samples = curve.getSpacedPoints(n);
    const dist = distToCurve(samples);
    if (fx.terrain) {
      const baseRaw = samples.map((p) => fx.terrain.heightAt(p.x, p.z));
      const smooth = baseRaw.map((_, i) => { let s = 0, c = 0; for (let k = -4; k <= 4; k++) { const j = i + k; if (j >= 0 && j < baseRaw.length) { s += baseRaw[j]; c++; } } return s / c; });
      const hAt = (x, z) => { let bi = 0, bd = 1e9; for (let i = 0; i < samples.length; i++) { const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2; if (d < bd) { bd = d; bi = i; } } return smooth[bi]; };
      fx.terrain.paths.push({ dist, w: w / 2 + 0.5, h: hAt }); fx.terrain.rebuild();
    }
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const p = samples[i], t = curve.getTangentAt(Math.min(1, i / n)), nx = -t.z, nz = t.x;
      for (const s of [-1, 1]) { const x = p.x + nx * s * w / 2, z = p.z + nz * s * w / 2; pos.push(x, fx.heightAt(x, z) + 0.06, z); uv.push(s < 0 ? 0 : 1, (i / n) * len / w); }
      if (i < n) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, materialFn()); mesh.receiveShadow = true; scene.add(track(mesh));
    return { curve, samples, length: len, width: w, dist, mesh };
  };

  // ---------------- procedural prefabs for instancing
  const geoCache = {};
  const G = (key, make) => (geoCache[key] ||= make());
  function rockGeo(seed = 1) {
    return G("rock" + seed, () => { const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(p, i); const k = 0.75 + fbm(v.x * 1.7 + seed, v.y * 1.7 + v.z, 3, seed) * 0.55; p.setXYZ(i, v.x * k, v.y * k * 0.7, v.z * k); } g.computeVertexNormals(); return g; });
  }
  const at = (geo, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) => { const g = geo.clone(); g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(sx, sy, sz))); return g; };
  // prefab: list of parts {geo, mat:{pbr|color|emissive}}, radius for collision, base scale
  const PREFABS = {
    rock: () => ({ parts: [{ geo: rockGeo(1), mat: { pbr: "rock" } }], radius: 1 }),
    boulder: () => ({ parts: [{ geo: at(rockGeo(2), 0, 0.6, 0, 2.2, 2, 2.2), mat: { pbr: "rock" } }], radius: 2 }),
    pine: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.15, 0.25, 2, 6), 0, 1, 0), mat: { pbr: "bark" } }, { geo: mergeGeometries([at(new THREE.ConeGeometry(1.4, 2.6, 7), 0, 2.6, 0), at(new THREE.ConeGeometry(1.05, 2.2, 7), 0, 3.8, 0), at(new THREE.ConeGeometry(0.7, 1.8, 7), 0, 4.9, 0)]), mat: { color: "#2f5a35", rough: 0.9 } }], radius: 0.5 }),
    tree: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.2, 0.3, 2.4, 6), 0, 1.2, 0), mat: { pbr: "bark" } }, { geo: mergeGeometries([at(new THREE.IcosahedronGeometry(1.5, 1), 0, 3.3, 0), at(new THREE.IcosahedronGeometry(1.1, 1), 0.8, 2.8, 0.3), at(new THREE.IcosahedronGeometry(1, 1), -0.7, 3, -0.4)]), mat: { color: "#3f7a3a", rough: 0.9 } }], radius: 0.5 }),
    sakura: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.18, 0.3, 2.2, 6), 0, 1.1, 0, 1, 1, 1, 0.1), mat: { pbr: "bark" } }, { geo: mergeGeometries([at(new THREE.IcosahedronGeometry(1.5, 1), 0, 3.1, 0), at(new THREE.IcosahedronGeometry(1.1, 1), 1, 2.7, 0.4), at(new THREE.IcosahedronGeometry(1, 1), -0.9, 2.9, -0.3)]), mat: { color: "#f4a6c6", rough: 0.8, emissive: "#ff9cc8", glow: 0.15 } }], radius: 0.5 }),
    deadtree: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.CylinderGeometry(0.1, 0.28, 3.2, 5), 0, 1.6, 0), at(new THREE.CylinderGeometry(0.04, 0.1, 1.4, 4), 0.45, 2.6, 0, 1, 1, 1, 0, -0.8), at(new THREE.CylinderGeometry(0.04, 0.09, 1.2, 4), -0.4, 2.2, 0, 1, 1, 1, 0, 0.9)]), mat: { pbr: "bark", tint: "#a89a8a" } }], radius: 0.35 }),
    bamboo: () => ({ parts: [
      { geo: mergeGeometries([0, 1, 2].flatMap((i) => [0, 1, 2, 3, 4].map((k) => at(new THREE.CylinderGeometry(0.065, 0.075, 1.5, 6), Math.cos(i * 2.1) * 0.35, 0.75 + k * 1.55, Math.sin(i * 2.1) * 0.35)))), mat: { color: "#7aa64a", rough: 0.45 } },
      { geo: mergeGeometries([0, 1, 2].flatMap((i) => [0, 1, 2, 3, 4, 5].map((k) => at(new THREE.ConeGeometry(0.09, 1.1, 3), Math.cos(i * 2.1) * 0.35 + Math.cos(k) * 0.45, 5.4 + (k % 3) * 0.7, Math.sin(i * 2.1) * 0.35 + Math.sin(k) * 0.45, 1, 1, 1, Math.sin(k * 1.7) * 1.1, Math.cos(k * 1.3) * 1.1)))), mat: { color: "#5c9a3e", rough: 0.8 } }], radius: 0.5 }),
    grass: () => ({ parts: [{ geo: mergeGeometries([0, 1, 2, 3, 4].map((i) => at(new THREE.ConeGeometry(0.05, 0.6, 3), Math.cos(i * 1.3) * 0.15, 0.3, Math.sin(i * 1.7) * 0.15, 1, 1, 1, (hash(i, 1, 3) - 0.5) * 0.5, (hash(i, 2, 3) - 0.5) * 0.5))), mat: { color: "#5f9a40", rough: 1 } }], radius: 0, noShadow: true }),
    flower: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 3), 0, 0.25, 0), mat: { color: "#4a7a30" } }, { geo: at(new THREE.IcosahedronGeometry(0.09, 0), 0, 0.52, 0), mat: { color: "#ffd1f0", emissive: "#ff7ad1", glow: 1.6 } }], radius: 0, noShadow: true }),
    lantern: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.BoxGeometry(0.5, 0.15, 0.5), 0, 0.08, 0), at(new THREE.CylinderGeometry(0.1, 0.12, 0.9, 6), 0, 0.6, 0), at(new THREE.ConeGeometry(0.5, 0.35, 4), 0, 1.6, 0, 1, 1, 1)]), mat: { pbr: "stone" } }, { geo: at(new THREE.BoxGeometry(0.36, 0.36, 0.36), 0, 1.25, 0), mat: { color: "#ffcf7a", emissive: "#ffb347", glow: 4 } }], radius: 0.35 }),
    torch: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.05, 0.07, 1.6, 5), 0, 0.8, 0), mat: { pbr: "wood" } }, { geo: at(new THREE.ConeGeometry(0.14, 0.4, 6), 0, 1.75, 0), mat: { color: "#ff9a3c", emissive: "#ff6a00", glow: 6 } }], radius: 0.2 }),
    pillar: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.BoxGeometry(1.2, 0.3, 1.2), 0, 0.15, 0), at(new THREE.CylinderGeometry(0.4, 0.45, 4, 10), 0, 2.3, 0), at(new THREE.BoxGeometry(1.1, 0.3, 1.1), 0, 4.45, 0)]), mat: { pbr: "marble" } }], radius: 0.6 }),
    ruin: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.BoxGeometry(3, 2.2, 0.6), 0, 1.1, 0), at(new THREE.BoxGeometry(1.2, 1, 0.6), -0.9, 2.7, 0)]), mat: { pbr: "brick", grime: 0.8 } }], radius: 1.5 }),
    wall: () => ({ parts: [{ geo: at(new THREE.BoxGeometry(4, 3, 0.8), 0, 1.5, 0), mat: { pbr: "brick", grime: 0.5 } }], radius: 2 }),
    crate: () => ({ parts: [{ geo: at(new THREE.BoxGeometry(1, 1, 1), 0, 0.5, 0), mat: { pbr: "plank" } }], radius: 0.6 }),
    barrel: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.45, 0.45, 1.1, 12), 0, 0.55, 0), mat: { pbr: "rust" } }], radius: 0.5 }),
    pipe: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.3, 0.3, 4, 10), 0, 0.3, 0, 1, 1, 1, Math.PI / 2), mat: { pbr: "rust" } }], radius: 0.4 }),
    fence: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.BoxGeometry(0.15, 1.2, 0.15), -1, 0.6, 0), at(new THREE.BoxGeometry(0.15, 1.2, 0.15), 1, 0.6, 0), at(new THREE.BoxGeometry(2.2, 0.12, 0.08), 0, 0.9, 0), at(new THREE.BoxGeometry(2.2, 0.12, 0.08), 0, 0.45, 0)]), mat: { pbr: "wood" } }], radius: 0.3 }),
    torii: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.CylinderGeometry(0.25, 0.3, 5, 10), -2, 2.5, 0), at(new THREE.CylinderGeometry(0.25, 0.3, 5, 10), 2, 2.5, 0), at(new THREE.BoxGeometry(6, 0.4, 0.5), 0, 5.1, 0), at(new THREE.BoxGeometry(5, 0.3, 0.4), 0, 4.2, 0)]), mat: { color: "#c0302a", rough: 0.5 } }], radius: 0.4 }),
    house: () => ({ parts: [{ geo: at(new THREE.BoxGeometry(5, 3, 4), 0, 1.5, 0), mat: { pbr: "plank", tint: "#c9a77a" } }, { geo: at(new THREE.ConeGeometry(4.2, 2.2, 4), 0, 4.1, 0, 1, 1, 0.8), mat: { pbr: "roof" } }], radius: 2.6 }),
    crystal: () => ({ parts: [{ geo: mergeGeometries([at(new THREE.OctahedronGeometry(0.5, 0), 0, 0.8, 0, 0.6, 1.6, 0.6), at(new THREE.OctahedronGeometry(0.35, 0), 0.35, 0.5, 0.1, 0.5, 1.2, 0.5, 0, -0.4)]), mat: { color: "#7fd4ff", emissive: "#3fb8ff", glow: 3, rough: 0.1 } }], radius: 0.4 }),
    mushroom: () => ({ parts: [{ geo: at(new THREE.CylinderGeometry(0.06, 0.09, 0.5, 6), 0, 0.25, 0), mat: { color: "#e8e0d0" } }, { geo: at(new THREE.SphereGeometry(0.25, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.48, 0), mat: { color: "#7a5cff", emissive: "#a06bff", glow: 2.5 } }], radius: 0, noShadow: true }),
    spike: () => ({ parts: [{ geo: at(new THREE.ConeGeometry(0.25, 1.2, 6), 0, 0.6, 0), mat: { pbr: "scratched" } }], radius: 0.3 }),
    cobble: () => ({ parts: [{ geo: at(rockGeo(3), 0, 0, 0, 0.32, 0.12, 0.28), mat: { pbr: "stone" } }], radius: 0, noShadow: true }),
    snowrock: () => ({ parts: [{ geo: rockGeo(4), mat: { pbr: "snow" } }], radius: 1 }),
  };
  fx.prefabNames = Object.keys(PREFABS);
  const prefabCache = {};
  const matCache = {};
  function partMaterial(m) {
    const key = JSON.stringify(m); if (matCache[key]) return matCache[key];
    let mat;
    if (m.pbr) mat = fx.pbr(m.pbr, { tint: m.tint, grime: m.grime, repeat: 1, color: m.color });
    else mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(m.color || "#888"), roughness: m.rough ?? 0.8, metalness: m.metal ?? 0 });
    if (m.emissive) { mat.emissive = new THREE.Color(m.emissive); mat.emissiveIntensity = m.glow ?? 2; }
    return (matCache[key] = mat);
  }
  const PREFAB_ALIAS = { stone: "rock", stones: "rock", trees: "tree", sakuratree: "sakura", cherry: "sakura", lamp: "lantern", column: "pillar", ruins: "ruin", crystals: "crystal", bush: "grass", pine_tree: "pine", dead_tree: "deadtree", gate: "torii", hut: "house", box: "crate", ice: "snowrock" };
  fx.prefab = (name) => { name = PREFABS[name] ? name : PREFAB_ALIAS[String(name).toLowerCase()] || "rock"; return (prefabCache[name] ||= PREFABS[name]()); };

  // GPU instancing: returns {count, meshes}. points: [{x,z,s,ry}]
  fx.instance = (name, points, o = {}) => {
    const pf = fx.prefab(name), meshes = [], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const col = o.color ? new THREE.Color(o.color) : null;
    for (const part of pf.parts) {
      let mat = partMaterial(o.pbr && part.mat.pbr ? { ...part.mat, pbr: o.pbr } : part.mat);
      if (col && !part.mat.emissive) { mat = mat.clone(); mat.color = col; }
      const im = new THREE.InstancedMesh(part.geo, mat, points.length);
      points.forEach((p, i) => { e.set(p.rx || 0, p.ry || 0, p.rz || 0); q.setFromEuler(e); sc.setScalar(p.s || 1); if (p.sy) sc.y *= p.sy; v.set(p.x, p.y ?? fx.heightAt(p.x, p.z), p.z); m4.compose(v, q, sc); im.setMatrixAt(i, m4); });
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      im.castShadow = !pf.noShadow && !low && o.shadow !== false; im.receiveShadow = true;
      scene.add(track(im)); meshes.push(im);
    }
    if (o.solid ?? pf.radius >= 0.3) for (const p of points) if (pf.radius) fx.colliders.push({ x: p.x, z: p.z, r: pf.radius * (p.s || 1) * 0.9, y: p.y ?? fx.heightAt(p.x, p.z), h: 3 * (p.s || 1) });
    return { count: points.length, meshes };
  };

  // scatter points in an area / ring / along a road edge, with spacing and exclusion zones
  fx.scatterPoints = (o, road) => {
    const want = Math.round((o.count ?? 200) * (low ? (o.lowFactor ?? 0.5) : 1)), out = [], minD = o.spacing ?? 0, cell = Math.max(minD, 0.5), grid = new Map();
    let area = o.area || { x: 0, z: 0, w: o.size ?? 120, d: o.size ?? 120 };
    if (fx.terrain) { // area is centre-based; accept corner-based input too, then clip to the terrain
      const H = fx.terrain.size / 2 - 1, w = Math.abs(area.w ?? 60), d = Math.abs(area.d ?? 60), x = area.x ?? 0, z = area.z ?? 0;
      const ov = (cx, cz) => Math.max(0, Math.min(cx + w / 2, H) - Math.max(cx - w / 2, -H)) * Math.max(0, Math.min(cz + d / 2, H) - Math.max(cz - d / 2, -H));
      const [cx, cz] = ov(x + w / 2, z + d / 2) > ov(x, z) * 1.2 ? [x + w / 2, z + d / 2] : [x, z];
      const x0 = Math.max(cx - w / 2, -H), x1 = Math.min(cx + w / 2, H), z0 = Math.max(cz - d / 2, -H), z1 = Math.min(cz + d / 2, H);
      area = x1 - x0 > 2 && z1 - z0 > 2 ? { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 } : { x: 0, z: 0, w: 2 * H, d: 2 * H };
    }
    const avoid = (o.avoid || []).map((a) => (Array.isArray(a) ? { x: a[0], z: a[1], r: a[2] ?? 6 } : a));
    if (o.clearStart !== false) avoid.push({ x: o.startX ?? 0, z: o.startZ ?? 0, r: o.clearRadius ?? 7 });
    const ok = (x, z) => {
      for (const a of avoid) if (Math.hypot(x - a.x, z - a.z) < a.r) return false;
      if (road && o.along == null && road.dist(x, z) < road.width / 2 + (o.roadGap ?? 1.5)) return false;
      if (fx.terrain && Math.abs(x) > fx.terrain.size / 2 - 1 || fx.terrain && Math.abs(z) > fx.terrain.size / 2 - 1) return false;
      if (minD) { const gx = Math.floor(x / cell), gz = Math.floor(z / cell); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of grid.get(gx + i + "," + (gz + j)) || []) if (Math.hypot(p.x - x, p.z - z) < minD) return false; }
      return true;
    };
    const add = (x, z) => { const s = (o.scale ? (Array.isArray(o.scale) ? o.scale[0] + Math.random() * (o.scale[1] - o.scale[0]) : o.scale) : 0.8 + Math.random() * 0.5); const p = { x, z, s, ry: Math.random() * Math.PI * 2 }; out.push(p); if (minD) { const k = Math.floor(x / cell) + "," + Math.floor(z / cell); (grid.get(k) || grid.set(k, []).get(k)).push(p); } };
    let tries = want * 12;
    while (out.length < want && tries-- > 0) {
      let x, z;
      if (road && o.along != null) { // along the road: o.along = distance from the centre line (0 = on the road surface)
        const t = Math.random(), p = road.curve.getPointAt(t), tg = road.curve.getTangentAt(t), side = o.along === 0 ? (Math.random() - 0.5) * road.width * 0.9 : (Math.random() < 0.5 ? -1 : 1) * (o.along + Math.random() * (o.band ?? 3));
        x = p.x - tg.z * side; z = p.z + tg.x * side;
      } else if (o.ring) { const a = Math.random() * Math.PI * 2, r = o.ring[0] + Math.random() * (o.ring[1] - o.ring[0]); x = (o.cx ?? 0) + Math.cos(a) * r; z = (o.cz ?? 0) + Math.sin(a) * r; }
      else { x = area.x + (Math.random() - 0.5) * area.w; z = area.z + (Math.random() - 0.5) * area.d; }
      if (ok(x, z)) add(x, z);
    }
    return out;
  };
  // evenly spaced along a road edge (lantern rows, fences)
  fx.linePoints = (road, o) => {
    const out = [], step = o.every ?? 8, n = Math.floor(road.length / step);
    for (let i = 0; i <= n; i++) { const t = i / Math.max(1, n), p = road.curve.getPointAt(t), tg = road.curve.getTangentAt(t); for (const s of o.sides ?? [-1, 1]) { const off = (road.width / 2 + (o.offset ?? 1)) * s; out.push({ x: p.x - tg.z * off, z: p.z + tg.x * off, s: o.scale ?? 1, ry: Math.atan2(tg.x, tg.z) + (o.face ? Math.PI / 2 : 0) }); } }
    return out;
  };

  // ---------------- planar reflection (water / wet floor / mirror)
  fx.mirror = (o) => {
    const w = o.w ?? 20, d = o.d ?? 20, y = o.y ?? fx.heightAt(o.x ?? 0, o.z ?? 0) + 0.05;
    let mesh;
    if (!low && o.reflect !== false) {
      mesh = new Reflector(new THREE.PlaneGeometry(w, d), { clipBias: 0.003, textureWidth: Math.round(innerWidth * 0.5), textureHeight: Math.round(innerHeight * 0.5), color: new THREE.Color(o.color ?? "#7f8fa6") });
      const base = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: o.color ?? "#1d2733", transparent: true, opacity: o.tintOpacity ?? 0.35, roughness: 0.2, metalness: 0.5, depthWrite: false }));
      base.rotation.x = -Math.PI / 2; base.position.set(o.x ?? 0, y + 0.01, o.z ?? 0); scene.add(track(base));
    } else {
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: o.color ?? "#2a3a4a", roughness: 0.05, metalness: 0.9, transparent: true, opacity: 0.85 }));
    }
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(o.x ?? 0, y, o.z ?? 0); scene.add(track(mesh));
    return mesh;
  };

  // ---------------- volumetric light shafts (cheap, mobile friendly) + floating dust
  const shaftMat = (col, intensity) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(col) }, uI: { value: intensity }, uT: { value: 0 } },
    vertexShader: "varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }",
    fragmentShader: "uniform vec3 uColor; uniform float uI; uniform float uT; varying vec2 vUv; varying vec3 vN; varying vec3 vV; float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);} void main(){ float edge=pow(abs(dot(vN,vV)),1.6); float along=pow(vUv.y,1.3); float flick=0.85+0.15*sin(uT*1.3+vUv.x*12.0)+0.08*h(floor(vUv*vec2(40.0,10.0))+floor(uT*3.0)); gl_FragColor=vec4(uColor*uI*edge*along*flick,1.0); }",
  });
  fx.shaft = (o) => {
    const r = o.radius ?? 2.5, len = o.length ?? 14, geo = new THREE.CylinderGeometry(r * (o.top ?? 0.35), r, len, 24, 1, true);
    const m = shaftMat(o.color ?? "#ffe6b0", o.intensity ?? 0.35), mesh = new THREE.Mesh(geo, m);
    const baseY = fx.heightAt(o.x ?? 0, o.z ?? 0);
    mesh.position.set(o.x ?? 0, baseY + len / 2, o.z ?? 0); mesh.rotation.z = o.tilt ?? 0.25; mesh.rotation.y = o.rotY ?? 0;
    mesh.renderOrder = 5; scene.add(track(mesh)); fx.updaters.push((dt, t) => (m.uniforms.uT.value = t));
    if (o.dust !== false) fx.dust({ x: o.x ?? 0, z: o.z ?? 0, y: baseY, r, h: len * 0.8, count: low ? 60 : 160, color: o.color });
    return mesh;
  };
  fx.dust = (o) => {
    const n = o.count ?? 150, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * (o.r ?? 3); pos.set([(o.x ?? 0) + Math.cos(a) * rr, (o.y ?? 0) + Math.random() * (o.h ?? 8), (o.z ?? 0) + Math.sin(a) * rr], i * 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: o.color ?? "#ffe9c4", size: o.size ?? 0.06, map: dot(), transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(track(pts)); const base = pos.slice();
    fx.updaters.push((dt, t) => { const p = geo.attributes.position; for (let i = 0; i < n; i++) { p.array[i * 3] = base[i * 3] + Math.sin(t * 0.3 + i) * 0.25; p.array[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.2 + i * 1.7) * 0.4; } p.needsUpdate = true; });
    return pts;
  };
  // weather: rain / snow / petals / embers around the camera
  fx.weather = (type = "rain", o = {}) => {
    const n = Math.round((o.count ?? (type === "rain" ? 2500 : 1200)) * (low ? 0.4 : 1)), box = o.box ?? 40, pos = new Float32Array(n * 3), spd = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos.set([(Math.random() - 0.5) * box, Math.random() * 25, (Math.random() - 0.5) * box], i * 3); spd[i] = 0.7 + Math.random() * 0.6; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const cfg = { rain: ["#9fb8d6", 0.05, 22, 0.55], snow: ["#ffffff", 0.09, 2, 0.9], petals: ["#ffb7d5", 0.09, 1.6, 0.95], embers: ["#ff8a3c", 0.08, -2.5, 1], ash: ["#8a8a8a", 0.07, 1.2, 0.7] }[type] || ["#fff", 0.07, 3, 0.8];
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: o.color ?? cfg[0], size: cfg[1], map: dot(), transparent: true, opacity: cfg[3], depthWrite: false, blending: type === "embers" ? THREE.AdditiveBlending : THREE.NormalBlending }));
    pts.frustumCulled = false; scene.add(track(pts));
    fx.updaters.push((dt, t) => { const p = geo.attributes.position.array, c = camera.position; for (let i = 0; i < n; i++) { let y = p[i * 3 + 1] - cfg[2] * spd[i] * dt; let x = p[i * 3] + (type === "rain" ? 0 : Math.sin(t + i) * 0.6 * dt) + (o.wind ?? 0) * dt; if (y < -2) y += 27; if (y > 25) y -= 27; p[i * 3] = x; p[i * 3 + 1] = y; } pts.position.set(c.x, c.y - 8, c.z); geo.attributes.position.needsUpdate = true; });
    return pts;
  };

  // ---------------- post-processing: bloom + god rays + colour grading (film look)
  const W = () => innerWidth, H = () => innerHeight;
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(W() * (low ? 0.25 : 0.5), H() * (low ? 0.25 : 0.5)), 0.7, 0.45, 0.82);
  composer.addPass(bloom);
  // god rays: occlusion pass at quarter resolution + radial blur, added on top (desktop/high quality)
  const occTarget = new THREE.WebGLRenderTarget(Math.round(W() / 4), Math.round(H() / 4));
  const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
  const blackMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
  const godPass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, tOcc: { value: occTarget.texture }, uSun: { value: new THREE.Vector2(0.5, 0.8) }, uI: { value: 0 }, uColor: { value: new THREE.Color("#ffd9a0") } },
    vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader: "uniform sampler2D tDiffuse; uniform sampler2D tOcc; uniform vec2 uSun; uniform float uI; uniform vec3 uColor; varying vec2 vUv; void main(){ vec4 base=texture2D(tDiffuse,vUv); if(uI<=0.0){gl_FragColor=base;return;} vec2 d=(vUv-uSun)/48.0; vec2 c=vUv; float acc=0.0, w=1.0; for(int i=0;i<48;i++){ c-=d; acc+=texture2D(tOcc,c).r*w; w*=0.965; } gl_FragColor=vec4(base.rgb+uColor*acc*uI/48.0*2.2,base.a); }",
  });
  godPass.enabled = false; composer.addPass(godPass);
  const dof = new BokehPass(scene, camera, { focus: 8, aperture: 0.0006, maxblur: 0.006 }); dof.enabled = false; composer.addPass(dof);
  composer.addPass(new OutputPass());
  const GRADES = {
    film: { exposure: 1.0, contrast: 1.12, saturation: 0.92, lift: [0.02, 0.025, 0.04], gain: [1.04, 1.0, 0.95], vignette: 0.35, grain: 0.04 },
    tealorange: { exposure: 1.02, contrast: 1.15, saturation: 1.05, lift: [0.0, 0.03, 0.05], gain: [1.08, 1.0, 0.88], vignette: 0.4, grain: 0.035, split: 0.35 },
    warm: { exposure: 1.05, contrast: 1.06, saturation: 1.05, lift: [0.03, 0.015, 0.0], gain: [1.08, 1.02, 0.9], vignette: 0.3, grain: 0.03 },
    cold: { exposure: 0.98, contrast: 1.1, saturation: 0.85, lift: [0.0, 0.02, 0.06], gain: [0.92, 1.0, 1.08], vignette: 0.38, grain: 0.03 },
    noir: { exposure: 1.0, contrast: 1.3, saturation: 0.05, lift: [0.01, 0.01, 0.01], gain: [1, 1, 1], vignette: 0.55, grain: 0.07 },
    dream: { exposure: 1.08, contrast: 0.95, saturation: 1.1, lift: [0.05, 0.03, 0.06], gain: [1.03, 0.98, 1.05], vignette: 0.25, grain: 0.02 },
    horror: { exposure: 0.92, contrast: 1.25, saturation: 0.6, lift: [0.0, 0.03, 0.0], gain: [0.95, 1.05, 0.9], vignette: 0.6, grain: 0.06 },
    neutral: { exposure: 1, contrast: 1, saturation: 1, lift: [0, 0, 0], gain: [1, 1, 1], vignette: 0, grain: 0 },
  };
  const gradePass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uCA: { value: 0 }, uDist: { value: 0 }, uExp: { value: 1 }, uCon: { value: 1 }, uSat: { value: 1 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uVig: { value: 0.3 }, uGrain: { value: 0.03 }, uSplit: { value: 0 }, uBars: { value: 0 }, uT: { value: 0 } },
    vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uExp,uCon,uSat,uVig,uGrain,uSplit,uBars,uT,uCA,uDist; uniform vec3 uLift,uGain; varying vec2 vUv;
      float rnd(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      void main(){ vec2 q0=vUv-0.5; vec2 uv=vUv+q0*dot(q0,q0)*uDist; vec2 ca=q0*uCA;
        vec3 c=vec3(texture2D(tDiffuse,uv+ca).r, texture2D(tDiffuse,uv).g, texture2D(tDiffuse,uv-ca).b)*uExp;
        c=(c-0.5)*uCon+0.5; float l=dot(c,vec3(0.2126,0.7152,0.0722)); c=mix(vec3(l),c,uSat);
        c=c*uGain+uLift*(1.0-c);
        if(uSplit>0.0){ c=mix(c, c*vec3(0.85,1.0,1.12), (1.0-l)*uSplit); c=mix(c, c*vec3(1.12,1.0,0.86), l*uSplit); }
        vec2 q=vUv-0.5; c*=1.0-uVig*smoothstep(0.25,0.85,length(q*vec2(1.25,1.0)));
        c+=(rnd(vUv*vec2(1920.0,1080.0)+uT)-0.5)*uGrain;
        if(uBars>0.0 && (vUv.y<uBars || vUv.y>1.0-uBars)) c=vec3(0.0);
        gl_FragColor=vec4(clamp(c,0.0,1.0),1.0); }`,
  });
  composer.addPass(gradePass);
  const fxaa = new FXAAPass(); fxaa.enabled = low; composer.addPass(fxaa);
  fx.composer = composer;
  fx.dof = (o = {}) => { if (low || o === false) { dof.enabled = false; return; } dof.enabled = true; dof.uniforms.aperture.value = o.aperture ?? 0.0006; dof.uniforms.maxblur.value = o.maxblur ?? 0.006; fx._dofAuto = o.focus == null; if (o.focus != null) dof.uniforms.focus.value = o.focus; };
  fx.setFocus = (d) => { if (dof.enabled && fx._dofAuto) dof.uniforms.focus.value += (d - dof.uniforms.focus.value) * 0.1; };
  // lens flare on the sun (high quality only)
  const flareTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.3, "rgba(255,230,180,0.5)"); g.addColorStop(1, "rgba(255,200,120,0)"); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const flare = new Lensflare(); flare.addElement(new LensflareElement(flareTex, 380, 0, new THREE.Color(1, 0.95, 0.8))); for (const [sz, d] of [[60, 0.4], [90, 0.6], [50, 0.8], [120, 1]]) flare.addElement(new LensflareElement(flareTex, sz, d, new THREE.Color(1, 0.85, 0.6)));
  const flareLight = new THREE.Object3D(); flareLight.add(flare); flareLight.visible = false; scene.add(flareLight);
  fx.lensflare = (on = true) => { flareLight.visible = !low && on !== false; };
  fx.grade = (o = {}) => {
    const p = { ...GRADES.film, ...(GRADES[o.preset] || {}), ...o }, u = gradePass.uniforms;
    u.uExp.value = p.exposure; u.uCon.value = p.contrast; u.uSat.value = p.saturation; u.uLift.value.set(...p.lift); u.uGain.value.set(...p.gain);
    u.uCA.value = low ? 0 : (p.aberration ?? 0.0015); u.uDist.value = p.distortion ?? 0.04; u.uVig.value = p.vignette; u.uGrain.value = low ? p.grain * 0.5 : p.grain; u.uSplit.value = p.split || 0; u.uBars.value = p.bars ? (p.bars === true ? 0.08 : p.bars) : 0;
    gradePass.enabled = o.preset !== "off";
  };
  fx.grade({ preset: "film" });
  fx.bloom = (o = {}) => { if (o === false) { bloom.enabled = false; return; } bloom.enabled = true; bloom.strength = o.strength ?? 0.7; bloom.radius = o.radius ?? 0.45; bloom.threshold = o.threshold ?? 0.82; };
  fx.godrays = (o = {}) => { if (low || o === false) { godPass.enabled = false; return; } godPass.enabled = true; godPass.uniforms.uI.value = o.intensity ?? 0.9; if (o.color) godPass.uniforms.uColor.value.set(o.color); };
  fx.resize = () => { composer.setSize(W(), H()); fxaa.setSize?.(W() * renderer.getPixelRatio(), H() * renderer.getPixelRatio()); bloom.setSize(W() * (low ? 0.25 : 0.5), H() * (low ? 0.25 : 0.5)); occTarget.setSize(Math.round(W() / 4), Math.round(H() / 4)); };
  addEventListener("resize", fx.resize);
  const tmpV = new THREE.Vector3();
  fx.render = (dt, t) => {
    if (flareLight.visible) flareLight.position.copy(sun.position).sub(sun.target.position).normalize().multiplyScalar(400).add(camera.position);
    for (const u of fx.updaters) u(dt, t);
    gradePass.uniforms.uT.value = t % 10;
    if (godPass.enabled) {
      const sunPos = tmpV.copy(sun.position).sub(sun.target.position).normalize().multiplyScalar(300).add(camera.position);
      sunDisc.position.copy(sunPos);
      const sp = sunPos.clone().project(camera), facing = sp.z < 1 && Math.abs(sp.x) < 1.6 && Math.abs(sp.y) < 1.6;
      godPass.uniforms.uSun.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
      if (facing) {
        const bg = scene.background, fog = scene.fog; scene.background = null; scene.fog = null; scene.overrideMaterial = blackMat; scene.add(sunDisc);
        renderer.setRenderTarget(occTarget); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, camera); renderer.setRenderTarget(null);
        scene.remove(sunDisc); scene.overrideMaterial = null; scene.background = bg; scene.fog = fog;
      } else { renderer.setRenderTarget(occTarget); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.setRenderTarget(null); }
    }
    composer.render(dt);
  };
  // reset per stage
  fx.clear = () => {
    for (const o of fx.world) { scene.remove(o); if (o.isInstancedMesh) o.dispose(); else if (o.geometry && !Object.values(geoCache).includes(o.geometry)) o.geometry.dispose(); if (o.getRenderTarget) o.getRenderTarget().dispose(); }
    fx.world.length = 0; fx.updaters.length = 0; fx.colliders.length = 0; fx.terrain = null; godPass.enabled = false; dof.enabled = false; flareLight.visible = false; fx.grade({ preset: "film" }); fx.bloom({});
  };
  return fx;
}

// ------------------------------------------------------------------ procedural characters (portrait + 3D body)
// Samples dominant colours from a portrait image (hair from the top band, outfit from the middle band).
export function portraitColors(url) {
  return new Promise((res) => {
    const img = new Image(); img.onload = () => {
      try {
        const c = document.createElement("canvas"), n = 48; c.width = c.height = n; const x = c.getContext("2d"); x.drawImage(img, 0, 0, n, n);
        const d = x.getImageData(0, 0, n, n).data;
        const band = (y0, y1, x0 = 0.25, x1 = 0.75) => { const bins = {}; for (let y = Math.floor(y0 * n); y < y1 * n; y++) for (let xx = Math.floor(x0 * n); xx < x1 * n; xx++) { const i = (y * n + xx) * 4, r = d[i], g = d[i + 1], b = d[i + 2], k = (r >> 5) + "," + (g >> 5) + "," + (b >> 5); (bins[k] ||= { n: 0, r: 0, g: 0, b: 0 }); const o = bins[k]; o.n++; o.r += r; o.g += g; o.b += b; } const best = Object.values(bins).sort((a, b) => b.n - a.n)[0]; return best ? `rgb(${Math.round(best.r / best.n)},${Math.round(best.g / best.n)},${Math.round(best.b / best.n)})` : null; };
        res({ hair: band(0.05, 0.25), outfit: band(0.55, 0.85), accent: band(0.4, 0.55, 0.1, 0.4) });
      } catch { res({}); }
    };
    img.onerror = () => res({}); img.src = url;
  });
}
const BODY = { renji: 1, hero: 1 };
// Builds a stylised low-poly figure. look: hero|ninja|samurai|oni|monk|mage|wolf|spirit|golem|bandit. Returns {group, rig}.
export function buildFigure(o = {}) {
  const LOOK_ALIAS = { ghost: "spirit", yurei: "spirit", phantom: "spirit", demon: "oni", ogre: "oni", beast: "wolf", dog: "wolf", fox: "wolf", warrior: "samurai", soldier: "samurai", guard: "samurai", knight: "samurai", assassin: "ninja", thief: "bandit", wizard: "mage", priest: "monk", shaman: "mage", stone: "golem", giant: "golem", swordsman: "hero" };
  const look = LOOK_ALIAS[String(o.look || "").toLowerCase()] || o.look || "hero", grp = new THREE.Group(), body = new THREE.Group(); grp.add(body);
  const M = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness: 0.65, metalness: 0.05, ...extra });
  const skin = M(o.skin || "#f1c9a5"), outfit = M(o.outfit || "#2b3a67"), hair = M(o.hair || "#1d1d24"), accent = M(o.accent || "#c0392b"), dark = M("#1a1a1f");
  const glowMat = (c, gl = 3) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), emissive: new THREE.Color(c), emissiveIntensity: gl, roughness: 0.3 });
  const part = (geo, mat, x, y, z, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const rig = { t: 0, attackT: 0, attackDur: 0.4, hitT: 0, look, body, limbs: {} };
  if (look === "wolf") {
    part(new THREE.BoxGeometry(0.55, 0.5, 1.3), outfit, 0, 0.75, 0);
    const head = part(new THREE.BoxGeometry(0.42, 0.4, 0.55), outfit, 0, 0.95, 0.8);
    part(new THREE.ConeGeometry(0.08, 0.2, 4), outfit, 0.13, 1.22, 0.75); part(new THREE.ConeGeometry(0.08, 0.2, 4), outfit, -0.13, 1.22, 0.75);
    part(new THREE.SphereGeometry(0.05, 6, 4), glowMat(o.eyes || "#ffdd55"), 0.11, 1.0, 1.08); part(new THREE.SphereGeometry(0.05, 6, 4), glowMat(o.eyes || "#ffdd55"), -0.11, 1.0, 1.08);
    const leg = (x, z) => { const p = new THREE.Group(); p.position.set(x, 0.55, z); body.add(p); part(new THREE.BoxGeometry(0.14, 0.55, 0.14), dark, 0, -0.27, 0, p); return p; };
    rig.limbs = { fl: leg(0.18, 0.45), fr: leg(-0.18, 0.45), bl: leg(0.18, -0.45), br: leg(-0.18, -0.45), head };
    part(new THREE.ConeGeometry(0.1, 0.6, 5), outfit, 0, 0.85, -0.85).rotation.x = -1.1;
    rig.height = 1.3;
  } else if (look === "spirit") {
    const core = part(new THREE.IcosahedronGeometry(0.45, 1), glowMat(o.outfit || "#7fd4ff", 2.5), 0, 1.4, 0);
    for (let i = 0; i < 3; i++) part(new THREE.TorusGeometry(0.7 + i * 0.12, 0.025, 6, 32), glowMat(o.accent || "#b48cff", 2), 0, 1.4, 0).rotation.set(i, i * 1.3, 0);
    rig.limbs = { core }; rig.float = true; rig.height = 2;
  } else {
    const big = look === "golem" || look === "oni" ? 1.35 : 1, w = (look === "golem" ? 0.75 : 0.5) * big;
    const hips = new THREE.Group(); hips.position.y = 0.95 * big; body.add(hips);
    const torso = part(new THREE.BoxGeometry(w, 0.65 * big, 0.3 * big), look === "golem" ? M("#6f6a66") : outfit, 0, 0.38 * big, 0, hips);
    part(new THREE.BoxGeometry(w * 1.04, 0.1, 0.32 * big), accent, 0, 0.06 * big, 0, hips); // belt
    const head = part(new THREE.SphereGeometry(0.2 * big, 16, 12), look === "golem" ? M("#77716b") : look === "oni" ? M("#b23a3a") : skin, 0, 0.88 * big, 0, hips);
    if (look !== "golem") {
      const hairCap = part(new THREE.SphereGeometry(0.215 * big, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 0.9 * big, -0.01, hips);
      if (o.hairStyle === "long") part(new THREE.BoxGeometry(0.36 * big, 0.5 * big, 0.12), hair, 0, 0.62 * big, -0.16, hips);
      if (o.hairStyle === "spiky") for (let i = 0; i < 5; i++) part(new THREE.ConeGeometry(0.06, 0.25, 4), hair, (i - 2) * 0.07, 1.08 * big, -0.05, hips).rotation.z = (i - 2) * 0.35;
      if (o.hairStyle === "tail") part(new THREE.ConeGeometry(0.07, 0.45, 6), hair, 0, 0.8 * big, -0.25, hips).rotation.x = 2.5;
      void hairCap;
    }
    part(new THREE.SphereGeometry(0.03, 6, 4), look === "oni" || look === "golem" ? glowMat(o.eyes || "#ff3b3b") : dark, 0.07 * big, 0.9 * big, 0.18 * big, hips);
    part(new THREE.SphereGeometry(0.03, 6, 4), look === "oni" || look === "golem" ? glowMat(o.eyes || "#ff3b3b") : dark, -0.07 * big, 0.9 * big, 0.18 * big, hips);
    if (look === "oni") { part(new THREE.ConeGeometry(0.05, 0.22, 6), M("#f2e6c9"), 0.1, 1.12 * big, 0, hips).rotation.z = -0.3; part(new THREE.ConeGeometry(0.05, 0.22, 6), M("#f2e6c9"), -0.1, 1.12 * big, 0, hips).rotation.z = 0.3; }
    if (look === "samurai") { part(new THREE.BoxGeometry(w * 1.5, 0.12, 0.38), accent, 0, 0.66, 0, hips); part(new THREE.ConeGeometry(0.26, 0.15, 8), dark, 0, 1.1, 0, hips); }
    if (look === "ninja") part(new THREE.BoxGeometry(0.42, 0.12, 0.42), dark, 0, 0.86, 0.02, hips);
    if (look === "mage" || look === "monk") part(new THREE.ConeGeometry(0.42, 0.9, 10), outfit, 0, -0.25, 0, hips); // robe skirt
    if (o.cape) { const cape = part(new THREE.BoxGeometry(w * 0.95, 0.85 * big, 0.04), accent, 0, 0.25 * big, -0.18 * big, hips); rig.limbs.cape = cape; }
    const limb = (x, y, len, mat, thick, parent) => { const p = new THREE.Group(); p.position.set(x, y, 0); parent.add(p); part(new THREE.BoxGeometry(thick, len, thick), mat, 0, -len / 2, 0, p); return p; };
    const armL = limb(w / 2 + 0.07 * big, 0.66 * big, 0.62 * big, look === "golem" ? M("#6f6a66") : outfit, 0.13 * big, hips), armR = limb(-w / 2 - 0.07 * big, 0.66 * big, 0.62 * big, look === "golem" ? M("#6f6a66") : outfit, 0.13 * big, hips);
    const legL = limb(0.13 * big, 0, 0.92 * big, dark, 0.16 * big, hips), legR = limb(-0.13 * big, 0, 0.92 * big, dark, 0.16 * big, hips);
    // weapon in the right hand
    const wp = new THREE.Group(); wp.position.set(0, -0.6 * big, 0.05); armR.add(wp);
    const weapon = o.weapon || (look === "mage" ? "staff" : look === "golem" || look === "wolf" ? "none" : "katana");
    if (weapon === "katana" || weapon === "sword") { part(new THREE.BoxGeometry(0.04, 0.2, 0.04), dark, 0, 0, 0, wp); part(new THREE.BoxGeometry(0.03, 0.95, 0.06), new THREE.MeshStandardMaterial({ color: 0xdde6ee, metalness: 1, roughness: 0.2, emissive: new THREE.Color(o.aura || "#000000"), emissiveIntensity: o.aura ? 1.5 : 0 }), 0, 0, 0.55, wp).rotation.x = Math.PI / 2; }
    if (weapon === "staff") { part(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 6), M("#6b4a2b"), 0, 0.3, 0, wp); part(new THREE.IcosahedronGeometry(0.12, 1), glowMat(o.aura || "#7fd4ff", 4), 0, 1.15, 0, wp); }
    if (weapon === "dagger") part(new THREE.BoxGeometry(0.03, 0.4, 0.05), new THREE.MeshStandardMaterial({ color: 0xcfd8df, metalness: 1, roughness: 0.25 }), 0, 0, 0.22, wp).rotation.x = Math.PI / 2;
    if (weapon === "club") part(new THREE.CylinderGeometry(0.08, 0.14, 1.1, 6), M("#4a3a2a"), 0, 0, 0.5, wp).rotation.x = Math.PI / 2;
    if (o.aura) { const halo = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(o.aura), transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })); halo.rotation.x = -Math.PI / 2; halo.position.y = 0.04; grp.add(halo); rig.limbs.halo = halo; }
    rig.limbs = { ...rig.limbs, hips, torso, head, armL, armR, legL, legR, wp };
    rig.height = 1.95 * big;
  }
  if (o.scale) grp.scale.setScalar(o.scale);
  rig.update = (dt, speed, grounded) => {
    rig.t += dt; const L = rig.limbs, s = Math.min(1, speed / 6), ph = rig.t * (5 + speed * 1.2);
    if (rig.attackT > 0) rig.attackT -= dt; if (rig.hitT > 0) rig.hitT -= dt;
    if (look === "wolf") { const a = Math.sin(ph) * 0.7 * s; L.fl.rotation.x = a; L.br.rotation.x = a; L.fr.rotation.x = -a; L.bl.rotation.x = -a; body.position.y = Math.abs(Math.sin(ph)) * 0.05 * s; if (rig.attackT > 0) L.head.position.z = 0.8 + Math.sin((1 - rig.attackT / rig.attackDur) * Math.PI) * 0.35; return; }
    if (look === "spirit") { L.core.position.y = 1.4 + Math.sin(rig.t * 2) * 0.15; L.core.rotation.y += dt; body.children.forEach((c, i) => { if (c !== L.core) c.rotation.y += dt * (0.5 + i * 0.3); }); if (rig.attackT > 0) L.core.scale.setScalar(1 + Math.sin((1 - rig.attackT / rig.attackDur) * Math.PI) * 0.5); else L.core.scale.setScalar(1); return; }
    const sw = Math.sin(ph) * 0.8 * s;
    L.legL.rotation.x = sw; L.legR.rotation.x = -sw; L.armL.rotation.x = -sw * 0.8;
    L.hips.position.y = (rig.height / 1.95) * 0.95 + Math.abs(Math.cos(ph)) * 0.06 * s; L.hips.rotation.y = Math.sin(ph) * 0.08 * s;
    if (!grounded) { L.legL.rotation.x = -0.6; L.legR.rotation.x = 0.3; L.armL.rotation.x = -1.2; }
    if (rig.attackT > 0) { const k = 1 - rig.attackT / rig.attackDur; L.armR.rotation.x = -2.6 + k * 3.4; L.armR.rotation.z = -0.4 + k * 0.6; L.hips.rotation.y = -0.5 + k * 1.0; L.torso.rotation.y = 0; }
    else if (rig.block) { L.armR.rotation.x = -1.4; L.armR.rotation.z = 0.9; L.armL.rotation.x = -1.3; }
    else { L.armR.rotation.x = sw * 0.8 - 0.25; L.armR.rotation.z = 0; L.armL.rotation.x = -sw * 0.8; }
    if (rig.hitT > 0) L.hips.rotation.x = -0.3 * (rig.hitT / 0.25); else L.hips.rotation.x = 0;
    if (L.cape) L.cape.rotation.x = 0.15 + s * 0.5 + Math.sin(rig.t * 6) * 0.05;
    if (L.halo) L.halo.material.opacity = 0.35 + Math.sin(rig.t * 3) * 0.15;
  };
  rig.trigger = (name, sec) => { if (/attack|slash|heavy/.test(name)) { rig.attackDur = Math.max(0.25, Math.min(0.7, sec)); rig.attackT = rig.attackDur; } else if (/hit/.test(name)) rig.hitT = 0.25; };
  void BODY;
  return { group: grp, rig };
}
