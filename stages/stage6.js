export default {
  name: "Puncak Surga Terlarang", intro: "Di puncak Gunung Tenraku, Hoshihana tumbuh di antara awan. Temui penjaga terakhir dan temukan kebenaran kutukan Aika!", winText: "Kutuhan terangkat! Hoshihana telah ditemukan.", setup(g) {
    g.sky("#FF9A9E", "#FECFEF"); g.fog("#fff0f5", 10, 200);
    g.lights({sun:"#ffccaa", sunIntensity: 1.2, ambient:"#e6d0c8", ambientIntensity: 0.4, sunDir:[0.5, 1, -0.5]});
    g.terrain({size: 160, height: 12, pbr: "rock", ridges: true, blend: {low:"#e0d0b0", high:"#c8a080", steep:"#806040"}});
    g.scatter("sakura", {count: 400, spacing: 3, area: {x:-120, z:-100, w:240, d:200}, scale:[0.6, 1.2]});
    g.scatter("crystal", {count: 150, spacing: 4, area: {x:-120, z:-100, w:240, d:200}, scale:[0.8, 1.5]});
    g.scatter("flower", {count: 300, spacing: 2.5, area: {x:-120, z:-100, w:240, d:200}, scale:[0.7, 1.3]});
    g.scatter("mushroom", {count: 80, spacing: 5, area: {x:-120, z:-100, w:240, d:200}, scale:[0.9, 1.6]});
    g.scatter("pillar", {count: 30, spacing: 6, area: {x:-120, z:-100, w:240, d:200}, scale:[1.0, 1.8]});
    g.scatter("fence", {count: 50, spacing: 7, area: {x:-120, z:-100, w:240, d:200}, scale:[0.9, 1.4]});
    g.scatter("crate", {count: 40, spacing: 6, area: {x:-120, z:-100, w:240, d:200}, scale:[0.8, 1.3]});
    g.water({x: -120, z: -100, w: 240, d: 200});
    g.weather("petals"); g.grade("warm"); g.bloom({strength: 0.6}); g.godrays({intensity: 0.9});
    g.lightShaft({x: -120, z: -100, radius: 3, length: 40, color: "#ffe6b0"});
    g.music("music_ambient-mountain.wav");
    g.enemy({x: -80, z: -50, tag: "oni1", hp: 200, damage: 15, speed: 3.5, look: "oni"});
    g.enemy({x: -70, z: -60, tag: "oni2", hp: 200, damage: 15, speed: 3.5, look: "oni"});
    g.enemy({x: -90, z: -40, tag: "mage1", hp: 180, damage: 12, speed: 2.5, look: "mage", ranged: true});
    g.enemy({x: -60, z: -70, tag: "mage2", hp: 180, damage: 12, speed: 2.5, look: "mage", ranged: true});
    g.hazard({type: "spikes", x: -40, z: -60, w: 3, d: 3});
    g.hazard({type: "wind", x: -10, z: -80, w: 8, d: 8, dir: [1, 0]});
    g.hazard({type: "pit", x: 40, z: -50, r: 2.5});
    g.hazard({type: "blade", x: 60, z: -90, axis: "x"});
    g.item({x: 100, z: -80, type: "heal"});
    g.item({x: 120, z: -40, type: "power"});
    g.platform({x: -50, z: -110, w: 6, d: 6, y: 1.5});
    g.box({x: -130, z: -90, w: 4, h: 2, d: 4, pbr: "stone"});
    g.enemy({x: 80, z: -10, tag: "boss", hp: 3000, damage: 40, speed: 4.5, look: "samurai", boss: "Emperur Langit"});
    g.createPlayer({x: 0, z: 0});
  }, update(g, dt) { if (g.player && !g.state.hasWon) { g.objective("Temui Emperur Langit di ujung jalan."); } },
};
