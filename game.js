export default {
  title: "THE LAST ASCENSION: FUJI FINAL BATTLE",
  intro: "Akira harus mencapai puncak untuk menyelamatkan Yuna, menghadapi pasukan Raja Ryujin.",
  winText: "Raja Ryujin telah dikalahkan. Pintu terbuka!",
  loseText: "HP Akira habis. Game Over.",
  setup(g) {
    g.sky("#1a2b3c", "#0f0f15");
    g.fog("#1a2b3c", 10, 80);
    g.ground({size: 60, color: "#2e2e2e", texture:"ground_stone.svg", repeat:true});
    g.lights({sun: true, sunIntensity: 0.8, ambient: 0.3, ambientIntensity: 0.5, sunDir:[-1, -1, -1]});

    g.createPlayer({x: 0, z: 0, mode: "third", speed: 8, hp: 150, model: "player_akira.glb", height: 2.0});

    // Items
    for(let i=0; i<3; i++) g.box({x: -15 + (i*14), z: -15 + (i*14), w: 0.8, h: 0.8, color: "#ff4d4d", tag: "item_potion", hp: 0});
    for(let i=0; i<2; i++) g.sphere({x: -10 + (i*15), z: 15 + (i*15), r: 0.5, color: "#4dff88", tag: "item_energy", hp: 0});

    // Enemies
    for(let i=0; i<5; i++) g.enemy({x: -20 + (i*6), z: -20 + (i*6), tag: "minion", hp: 30, model: "enemy_wolf.glb", color: "#8a6d4c", speed: 3.5});
    for(let i=0; i<8; i++) g.enemy({x: -15 + (i*5), z: 20 + (i*5), tag: "minion", hp: 60, model: "enemy_samurai.glb", color: "#3a3a3a", speed: 4.0});
    
    // Boss (Fixed: using g.enemy with proper params)
    g.enemy({x: 0, z: 22, tag: "boss", hp: 500, model: "enemy_samurai.glb", height: 3.5, boss: "Raja Ryujin", damage: 18});

    // HUD
    g.hud("health", "HP: 150");
    g.hud("objective", "Kalahkan semua musuh!");
    
    // Touch for items
    g.onTouch("player", "item_potion", (a,b) => { if(a.hp>0 && b.hp<=0) g.heal(a, 40); b.remove(); g.sound("heal"); });
    g.onTouch("player", "item_energy", (a,b) => { if(a.hp>0 && b.hp<=0) g.cooldown("dragon", 10); b.remove(); g.sound("power"); });
  },
  start(g) {
    g.music("music_ambient-mountain.wav");
  },
  update(g, dt) {
    const player = g.player;
    if (!player.alive) return;

    // Display Player HP in Update (as requested)
    g.hud("health", "HP: " + Math.ceil(player.hp));

    // Boss health bar is handled automatically by engine if boss tag exists, 
    // but we can add a specific hud line if needed. The prompt asked to remove manual win/lose checks.
  }
};
