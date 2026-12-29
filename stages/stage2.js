export default {
  name: "Hutan Kurotsuki", intro: "Masuklah ke Hutan Kurotsuki yang gelap dan berkabut. Hati-hati dengan ilusi dan makhluk buas di setiap sudut.", winText: "Jembatan telah runtuh! Benteng kini terlihat jelas. Lanjutkan perjalanan!",
  setup(g) {
    g.sky("#2C3E50", "#4A698F");
    g.fog("#1a2530", 10, 120);
    g.lights({sun: "#ffaa00", sunIntensity: 0.4, ambient: "#0f1419", ambientIntensity: 0.6, sunDir: [0.5, -1, -0.5]});
    g.terrain({size: 120, height: 6, pbr: "moss", ridges: true, blend: {low: "#1e3c28", high: "#2d4a38", steep: "#182b22"}});
    g.road({points: [[0,0], [0, -60]], width: 5, pbr: "cobble", edge: "lantern", every: 10});
    g.scatter("prefab", {count: 400, spacing: 3, area: {x: 0, z: -80, w: 120, d: 120}, scale: [0.6, 1.5]});
    g.scatter("prefab", {count: 60, spacing: 4, area: {x: 0, z: -30, w: 120, d: 120}, prefab: "bamboo", scale: [1.2, 1.8]});
    g.scatter("prefab", {count: 30, spacing: 5, area: {x: 0, z: -40, w: 60, d: 60}, prefab: "deadtree"});
    g.scatter("prefab", {count: 20, spacing: 8, area: {x: 0, z: -50, w: 40, d: 40}, prefab: "rock"});
    g.scatter("prefab", {count: 15, spacing: 10, area: {x: 0, z: -60, w: 30, d: 30}, prefab: "torch"});
    g.scatter("prefab", {count: 10, spacing: 12, area: {x: 0, z: -70, w: 20, d: 20}, prefab: "crate"});
    g.scatter("prefab", {count: 8, spacing: 15, area: {x: 0, z: -80, w: 15, d: 15}, prefab: "pipe"});
    g.water({x: -60, z: -90, w: 40, d: 30});
    g.lightShaft({x: -20, z: -80, radius: 3, length: 15, color: "#ffe6b0"});
    g.weather("rain");
    g.ambience("forest");
    g.grade("noir");
    g.bloom({strength: 0.4});
    g.godrays({intensity: 0.6});
    g.lensflare(true);

    g.hazard({type: "spikes", x: -2, z: -15, w: 3, d: 3});
    g.hazard({type: "blade", x: 2, z: -40, axis: "x"});
    g.hazard({type: "roller", from: [-5, -60], to: [5, -70]});
    g.hazard({type: "wind", x: 0, z: -85, w: 12, d: 12, dir: [0, 1]});

    g.item({x: -4, z: -35, type: "heal"});
    g.item({x: 4, z: -55, type: "stamina"});
    g.item({x: -8, z: -75, type: "power"});

    g.enemy({x: -10, z: -20, tag: "wolf1", hp: 60, damage: 10, speed: 4.5, look: "wolf"});
    g.enemy({x: -12, z: -35, tag: "wolf2", hp: 60, damage: 10, speed: 4.5, look: "wolf"});
    g.enemy({x: -8, z: -50, tag: "spirit1", hp: 90, damage: 15, speed: 3.5, look: "spirit", ranged: true});
    g.enemy({x: -6, z: -65, tag: "wolf3", hp: 60, damage: 10, speed: 4.5, look: "wolf"});
    g.enemy({x: -2, z: -75, tag: "spirit2", hp: 90, damage: 15, speed: 3.5, look: "spirit", ranged: true});
    g.enemy({x: 2, z: -85, tag: "wolf4", hp: 60, damage: 10, speed: 4.5, look: "wolf"});
    g.enemy({x: 5, z: -95, tag: "wolf5", hp: 60, damage: 10, speed: 4.5, look: "wolf"});
    g.enemy({x: 8, z: -105, tag: "wolf6", hp: 60, damage: 10, speed: 4.5, look: "wolf"});

    g.enemy({x: 0, z: -115, tag: "boss", hp: 1200, damage: 30, speed: 2.5, look: "golem", boss: "Penjaga Hutan Tua"});

    g.box({x: -60, z: -95, w: 40, h: 2, d: 10, pbr: "wood"});
    g.box({x: -60, z: -85, w: 40, h: 2, d: 10, pbr: "wood"});

    g.objective("Temukan jalan menuju jembatan rapuh di kejauhan.");
    g.bigText("HATI-HATI!", 3, {x: 0, z: -98});
    g.checkpoint({x: -60, z: -92});
    g.music("music_ambient-mountain.wav");
  },
  update(g, dt) {
    if (g.find("boss") && g.state.bossPhase === 1) {
      g.bigText("Fase 1: Pertahanan!", 5, {x: 0, z: -120});
    }
    if (g.find("boss") && g.state.bossPhase === 2) {
      g.bigText("Fase 2: Serang!", 5, {x: 0, z: -120});
    }
  },
};
