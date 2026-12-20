// Ember Canyon Rescue — a golden-hour water-bomber flight game.
// Fly a twin-prop tanker down a desert canyon at sunset: skim the river to
// scoop a full tank, climb over the mesas, line up on a wildfire and drop.
// Eight fires, four minutes, one very warm canyon. Pure canvas, no assets,
// no network: every mesa, flame and gauge below is drawn from code.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720, HORIZON = 318;

const params = new URLSearchParams(location.search);
const shot = params.get('shot');
let seed = Number(params.get('seed') || 7) >>> 0;
function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function rr(a, b) { return a + rand() * (b - a); }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

const FIRE_COUNT = 8;
const TIME_LIMIT = 240;

const game = {
  screen: 'title', // title | play | pause | results
  t: 0, dist: 0, x: 0, alt: 210, speed: 118, bank: 0, pitch: 0,
  throttle: 0.62, water: 0, score: 0, hull: 100, timeLeft: TIME_LIMIT,
  fires: [], spires: [], drops: [], particles: [], birds: [],
  message: '', messageT: 0, shake: 0, scooping: false, mouseSteer: false,
  mouseX: 0, mouseY: 0, muted: false, dropsUsed: 0, scoops: 0, bestCombo: 0,
  wind: 0, finished: false,
};

function riverX(d) { return Math.sin(d * 0.00055) * 0.55 + Math.sin(d * 0.0017 + 1.3) * 0.22; }

function reset() {
  seed = Number(params.get('seed') || 7) >>> 0;
  game.t = 0; game.dist = 0; game.x = riverX(0); game.alt = 210;
  game.speed = 118; game.bank = 0; game.pitch = 0; game.throttle = 0.62;
  game.water = 0; game.score = 0; game.hull = 100; game.timeLeft = TIME_LIMIT;
  game.drops = []; game.particles = []; game.message = ''; game.messageT = 0;
  game.shake = 0; game.dropsUsed = 0; game.scoops = 0; game.bestCombo = 0;
  game.finished = false;
  game.fires = [];
  for (let i = 0; i < FIRE_COUNT; i++) {
    const d = 2600 + i * 3400 + rr(-500, 500);
    const side = i % 2 === 0 ? 1 : -1;
    game.fires.push({
      dist: d, x: clamp(riverX(d) + side * rr(0.55, 1.05), -1.5, 1.5),
      intensity: rr(0.75, 1), out: false, smokeSeed: rr(0, 100), hitFlash: 0,
    });
  }
  game.spires = [];
  for (let i = 0; i < 46; i++) {
    const d = 900 + i * 640 + rr(-220, 220);
    game.spires.push({ dist: d, x: clamp(riverX(d) + (rand() < 0.5 ? -1 : 1) * rr(0.8, 1.7), -2, 2), h: rr(120, 330), w: rr(0.16, 0.34) });
  }
  game.birds = [];
  for (let i = 0; i < 14; i++) game.birds.push({ d: rr(300, 9000), x: rr(-1.6, 1.6), alt: rr(240, 430), ph: rr(0, 9) });
}

function say(msg) { game.message = msg; game.messageT = 3.2; statusEl.textContent = msg; }
function firesOut() { return game.fires.filter(f => f.out).length; }

// ---------- audio: synthesised engine, wind, water and radio blips ----------
let audio = null, engineOsc = null, engineGain = null, windGain = null;
function initAudio() {
  if (audio || shot) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audio.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 82;
    const lp = audio.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    engineGain = audio.createGain(); engineGain.gain.value = 0.0;
    engineOsc.connect(lp).connect(engineGain).connect(audio.destination); engineOsc.start();
    const buf = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    const src = audio.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = audio.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900;
    windGain = audio.createGain(); windGain.gain.value = 0.0;
    src.connect(bp).connect(windGain).connect(audio.destination); src.start();
  } catch (e) { audio = null; }
}
function blip(freq, dur, type = 'sine', vol = 0.12) {
  if (!audio || game.muted) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
  o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
}
function splashSound() {
  if (!audio || game.muted) return;
  blip(320, 0.5, 'triangle', 0.16); setTimeout(() => blip(540, 0.4, 'sine', 0.1), 90);
}

// ---------- input ----------
const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  initAudio();
  if (game.screen === 'title' && (e.code === 'Enter' || e.code === 'Space')) startPlay();
  else if (game.screen === 'results' && (e.code === 'Enter' || e.code === 'KeyR')) { reset(); startPlay(); }
  else if (game.screen === 'play' && e.code === 'KeyP') game.screen = 'pause';
  else if (game.screen === 'pause' && (e.code === 'KeyP' || e.code === 'Enter')) game.screen = 'play';
  else if (e.code === 'KeyM') { game.muted = !game.muted; say(game.muted ? 'Sound off' : 'Sound on'); }
  else if (game.screen === 'play' && e.code === 'Space') dropWater();
  else if (game.screen === 'play' && e.code === 'KeyR') { reset(); startPlay(); }
});
addEventListener('keyup', e => { keys[e.code] = false; });
canvas.addEventListener('pointermove', e => {
  const r = canvas.getBoundingClientRect();
  game.mouseX = ((e.clientX - r.left) / r.width) * 2 - 1;
  game.mouseY = ((e.clientY - r.top) / r.height) * 2 - 1;
});
canvas.addEventListener('pointerdown', () => {
  initAudio();
  if (game.screen === 'title' || game.screen === 'results') { reset(); startPlay(); }
  else if (game.screen === 'play') { game.mouseSteer = !game.mouseSteer; say(game.mouseSteer ? 'Mouse steering on — click again for keys' : 'Keyboard steering'); }
});
function startPlay() {
  game.screen = 'play';
  say('Skim the river low to scoop a full tank, then SPACE to drop on a fire.');
}

function dropWater() {
  if (game.water < 15) { say('Tank nearly empty — skim the river to scoop first'); blip(180, 0.2, 'square', 0.06); return; }
  const amount = game.water;
  game.water = 0; game.dropsUsed++;
  game.drops.push({ dist: game.dist + 60, x: game.x, alt: game.alt, amount, vy: 0 });
  say('Water away!');
  splashSound();
}

// ---------- simulation ----------
function step(dt) {
  game.t += dt;
  if (game.messageT > 0) game.messageT -= dt;
  game.wind = Math.sin(game.t * 0.35) * 0.5 + Math.sin(game.t * 0.11 + 2) * 0.5;
  if (game.screen !== 'play') { updateParticles(dt); return; }

  const left = keys.ArrowLeft || keys.KeyA, right = keys.ArrowRight || keys.KeyD;
  const up = keys.ArrowUp || keys.KeyW, down = keys.ArrowDown || keys.KeyS;
  let bankTarget = (right ? 0.85 : 0) - (left ? 0.85 : 0);
  let pitchTarget = (up ? 0.7 : 0) - (down ? 0.7 : 0);
  if (game.mouseSteer) { bankTarget = clamp(game.mouseX * 1.1, -0.9, 0.9); pitchTarget = clamp(-game.mouseY * 0.9, -0.75, 0.75); }
  game.bank = lerp(game.bank, bankTarget, 1 - Math.exp(-dt * 4.2));
  game.pitch = lerp(game.pitch, pitchTarget, 1 - Math.exp(-dt * 3.6));
  if (keys.ShiftLeft || keys.ShiftRight) game.throttle = clamp(game.throttle + dt * 0.55, 0.15, 1);
  if (keys.ControlLeft || keys.ControlRight) game.throttle = clamp(game.throttle - dt * 0.55, 0.15, 1);

  const targetSpeed = 62 + game.throttle * 128 - game.pitch * 26 - (game.water / 100) * 9;
  game.speed = lerp(game.speed, targetSpeed, 1 - Math.exp(-dt * 0.9));
  game.alt = clamp(game.alt + game.pitch * 92 * dt - Math.abs(game.bank) * 9 * dt, 26, 460);
  game.x = clamp(game.x + (game.bank * 0.62 + game.wind * 0.018) * dt * (game.speed / 110), -1.85, 1.85);
  game.dist += game.speed * dt * 2.35;
  game.timeLeft -= dt;

  // Scooping: low over the river with the probes down.
  const overRiver = Math.abs(game.x - riverX(game.dist)) < 0.34;
  game.scooping = overRiver && game.alt < 86 && game.water < 100;
  if (game.scooping) {
    const before = game.water;
    game.water = clamp(game.water + dt * 46, 0, 100);
    game.speed -= dt * 7; game.shake = Math.max(game.shake, 0.25);
    for (let i = 0; i < 3; i++) spawnParticle(game.dist - 30, game.x + rr(-0.08, 0.08), 8, 'spray');
    if (before < 100 && game.water >= 100) { game.scoops++; say('Tank full — climb and find a fire'); blip(880, 0.25, 'sine', 0.12); }
  }
  if (game.alt <= 27 && !overRiver) { // scraping the canyon floor
    game.hull -= dt * 16; game.shake = Math.max(game.shake, 0.7);
    if (Math.random() < dt * 2) say('Too low over the rocks — climb!');
  }

  // Rock spires: clipping one hurts.
  for (const s of game.spires) {
    const dz = s.dist - game.dist;
    if (dz > -30 && dz < 30 && Math.abs(s.x - game.x) < s.w && game.alt < s.h) {
      game.hull -= dt * 55; game.shake = 1;
      say('Rock strike! Hull ' + Math.max(0, Math.round(game.hull)) + '%');
      blip(90, 0.4, 'sawtooth', 0.18);
    }
  }

  // Falling water.
  for (const d of game.drops) {
    d.vy += dt * 260; d.alt -= d.vy * dt; d.dist += game.speed * dt * 1.55;
    for (let i = 0; i < 2; i++) spawnParticle(d.dist, d.x + rr(-0.05, 0.05), d.alt, 'drop');
    if (d.alt <= 0 && !d.landed) {
      d.landed = true;
      let soaked = 0;
      for (const f of game.fires) {
        if (f.out) continue;
        const dd = Math.hypot((f.dist - d.dist) / 520, (f.x - d.x) / 0.42);
        if (dd < 1.5) {
          const power = (d.amount / 100) * (1.5 - dd) * 1.55;
          f.intensity -= power; f.hitFlash = 1; soaked++;
          for (let i = 0; i < 26; i++) spawnParticle(f.dist + rr(-160, 160), f.x + rr(-0.2, 0.2), rr(4, 60), 'steam');
          if (f.intensity <= 0) {
            f.out = true; f.intensity = 0;
            const bonus = 400 + Math.round(game.timeLeft) * 2;
            game.score += bonus;
            say('Fire out! +' + bonus + '  (' + firesOut() + '/' + FIRE_COUNT + ' fires)');
            blip(660, 0.3); setTimeout(() => blip(990, 0.4), 140);
          } else {
            game.score += Math.round(power * 220);
            say('Good hit — that fire is down to ' + Math.round(f.intensity * 100) + '%');
          }
        }
      }
      if (!soaked) say('Splashdown missed the flames — lead the target less');
      for (let i = 0; i < 30; i++) spawnParticle(d.dist + rr(-140, 140), d.x + rr(-0.22, 0.22), rr(2, 36), 'spray');
      splashSound();
    }
  }
  game.drops = game.drops.filter(d => !d.landed);

  for (const f of game.fires) if (f.hitFlash > 0) f.hitFlash -= dt * 1.4;
  game.score += dt * (game.scooping ? 2 : 0);
  updateParticles(dt);
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 2.2);

  if (audio && engineGain) {
    const on = game.muted ? 0 : 1;
    engineOsc.frequency.value = 58 + game.throttle * 66;
    engineGain.gain.value = on * (0.028 + game.throttle * 0.035);
    windGain.gain.value = on * clamp((game.speed - 70) / 2600, 0, 0.05);
  }

  if (firesOut() === FIRE_COUNT) endGame(true);
  else if (game.timeLeft <= 0) endGame(false);
  else if (game.hull <= 0) endGame(false);
}

function endGame(won) {
  if (game.finished) return;
  game.finished = true; game.screen = 'results';
  if (won) game.score += Math.round(game.hull) * 5;
  say(won ? 'All fires out. The canyon can breathe again.' : 'Shift over — ' + firesOut() + ' of ' + FIRE_COUNT + ' fires out.');
}

function spawnParticle(dist, x, alt, kind) {
  if (game.particles.length > 900) return;
  game.particles.push({ dist, x, alt, kind, life: rr(0.5, 1.3), vx: rr(-0.05, 0.05), va: rr(6, 34) });
}
function updateParticles(dt) {
  for (const p of game.particles) {
    p.life -= dt; p.x += p.vx * dt; p.alt += p.va * dt;
    if (p.kind === 'drop') p.alt -= dt * 130;
  }
  game.particles = game.particles.filter(p => p.life > 0);
}

// Projection: world (dist ahead, lateral x, altitude) -> screen.
function project(dist, x, alt) {
  const dz = dist - game.dist;
  const scale = 980 / (dz + 240);
  return {
    dz, scale,
    sx: W / 2 + (x - game.x) * 560 * scale - game.bank * 46 * Math.min(1, scale),
    sy: HORIZON + (game.alt - alt + 66) * scale,
  };
}

// ---------- rendering ----------
function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, HORIZON + 90);
  g.addColorStop(0, '#2b1b4d'); g.addColorStop(0.42, '#7c2d5e');
  g.addColorStop(0.72, '#d95d43'); g.addColorStop(1, '#ffb45e');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, HORIZON + 90);
  // sun, low over the canyon mouth
  const sunX = W * 0.68 - game.x * 60, sunY = HORIZON - 96;
  const sg = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 190);
  sg.addColorStop(0, 'rgba(255,236,180,0.95)'); sg.addColorStop(0.18, 'rgba(255,190,100,0.75)');
  sg.addColorStop(1, 'rgba(255,140,70,0)');
  ctx.fillStyle = sg; ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.fillStyle = '#ffe9b8'; ctx.beginPath(); ctx.arc(sunX, sunY, 34, 0, 7); ctx.fill();
  // early stars up top
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 70; i++) {
    const sx = ((i * 173.3) % W), sy = ((i * 97.7) % 150);
    ctx.globalAlpha = 0.25 + 0.55 * Math.abs(Math.sin(game.t * 0.7 + i));
    ctx.fillRect(sx, sy, 2, 2);
  }
  ctx.globalAlpha = 1;
  // banded sunset clouds
  for (let i = 0; i < 9; i++) {
    const cy = 52 + i * 30, drift = ((game.dist * 0.012 * (1 + i * 0.12) + i * 340) % (W + 520)) - 260;
    ctx.fillStyle = i % 2 ? 'rgba(90,34,84,0.55)' : 'rgba(255,150,110,0.42)';
    ctx.beginPath(); ctx.ellipse(W - drift, cy, 190 - i * 9, 11 + (i % 3) * 4, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(W - drift + 130, cy + 9, 120, 8, 0, 0, 7); ctx.fill();
  }
}

function mesaLayer(parallax, baseY, amp, colour, offset) {
  ctx.fillStyle = colour; ctx.beginPath(); ctx.moveTo(0, HORIZON + 60);
  const stepPx = 92;
  for (let sx = -stepPx; sx <= W + stepPx; sx += stepPx) {
    const n = Math.sin((sx + game.dist * parallax + offset) * 0.011) + Math.sin((sx + offset) * 0.004) * 0.7;
    const top = baseY - Math.abs(n) * amp;
    ctx.lineTo(sx, top); ctx.lineTo(sx + stepPx * 0.55, top); ctx.lineTo(sx + stepPx * 0.72, top + amp * 0.34);
  }
  ctx.lineTo(W, HORIZON + 60); ctx.closePath(); ctx.fill();
}

function drawTerrain() {
  mesaLayer(0.05, HORIZON - 66, 58, '#5b2748', 400);
  mesaLayer(0.13, HORIZON - 30, 74, '#7a2f3d', 1400);
  // canyon floor: perspective bands rushing underneath
  const floor = ctx.createLinearGradient(0, HORIZON, 0, H);
  floor.addColorStop(0, '#a24a35'); floor.addColorStop(0.5, '#8a3a2e'); floor.addColorStop(1, '#5e2730');
  ctx.fillStyle = floor; ctx.fillRect(0, HORIZON, W, H - HORIZON);
  for (let i = 0; i < 26; i++) {
    const dz = Math.pow(i / 26, 2.1) * 4200 + ((game.dist * 1.0) % 165);
    const p = project(game.dist + dz, game.x, 0);
    ctx.strokeStyle = i % 2 ? 'rgba(255,170,110,0.20)' : 'rgba(60,18,28,0.28)';
    ctx.lineWidth = Math.max(1, p.scale * 7);
    ctx.beginPath(); ctx.moveTo(0, p.sy); ctx.lineTo(W, p.sy); ctx.stroke();
  }
  // the river: a bright winding ribbon to scoop from
  for (let i = 30; i >= 0; i--) {
    const dz0 = Math.pow(i / 30, 1.9) * 4600, dz1 = Math.pow((i + 1) / 30, 1.9) * 4600;
    const a = project(game.dist + dz0, riverX(game.dist + dz0), 0);
    const b = project(game.dist + dz1, riverX(game.dist + dz1), 0);
    ctx.strokeStyle = '#2e7f9e';
    ctx.lineWidth = Math.max(1.5, a.scale * 54);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(b.sx, b.sy); ctx.lineTo(a.sx, a.sy); ctx.stroke();
    ctx.strokeStyle = 'rgba(168,224,242,0.55)';
    ctx.lineWidth = Math.max(1, a.scale * 16);
    ctx.beginPath(); ctx.moveTo(b.sx, b.sy); ctx.lineTo(a.sx, a.sy); ctx.stroke();
  }
  // canyon walls left and right
  for (const side of [-1, 1]) {
    ctx.fillStyle = side < 0 ? 'rgba(74,26,40,0.92)' : 'rgba(92,32,42,0.92)';
    ctx.beginPath();
    ctx.moveTo(side < 0 ? 0 : W, H);
    for (let i = 0; i <= 14; i++) {
      const dz = Math.pow(i / 14, 1.8) * 4200;
      const p = project(game.dist + dz, riverX(game.dist + dz) + side * 2.35, 300 - i * 7);
      ctx.lineTo(clamp(p.sx, -80, W + 80), clamp(p.sy, HORIZON - 150, H));
    }
    ctx.lineTo(side < 0 ? 0 : W, HORIZON - 60); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,176,102,0.5)'; ctx.lineWidth = 3; ctx.stroke();
  }
  // scrub, rocks and cacti whipping past
  for (let i = 0; i < 90; i++) {
    const d = Math.floor(game.dist / 130) * 130 + i * 130;
    const h1 = Math.sin(d * 12.9898) * 43758.5453, frac = h1 - Math.floor(h1);
    const x = riverX(d) + (frac < 0.5 ? -1 : 1) * (0.5 + frac * 1.5);
    const p = project(d, x, 0);
    if (p.dz < 20 || p.dz > 3800 || p.sy > H + 30) continue;
    const s = p.scale;
    ctx.fillStyle = frac > 0.72 ? '#3f6b3a' : '#6e3428';
    ctx.beginPath(); ctx.ellipse(p.sx, p.sy, Math.max(1, 15 * s), Math.max(1, 7 * s), 0, 0, 7); ctx.fill();
    if (frac > 0.82 && s > 0.16) { // saguaro
      ctx.strokeStyle = '#2f5d33'; ctx.lineWidth = Math.max(1.5, 5 * s); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.sx, p.sy); ctx.lineTo(p.sx, p.sy - 52 * s);
      ctx.moveTo(p.sx, p.sy - 30 * s); ctx.lineTo(p.sx - 14 * s, p.sy - 30 * s); ctx.lineTo(p.sx - 14 * s, p.sy - 44 * s);
      ctx.moveTo(p.sx, p.sy - 38 * s); ctx.lineTo(p.sx + 14 * s, p.sy - 38 * s); ctx.lineTo(p.sx + 14 * s, p.sy - 54 * s);
      ctx.stroke();
    }
  }
}

function drawSpires() {
  const sorted = [...game.spires].sort((a, b) => b.dist - a.dist);
  for (const s of sorted) {
    const base = project(s.dist, s.x, 0), top = project(s.dist, s.x, s.h);
    if (base.dz < 30 || base.dz > 4200) continue;
    const w = Math.max(2, s.w * 560 * base.scale);
    ctx.fillStyle = '#7c3340';
    ctx.beginPath();
    ctx.moveTo(base.sx - w, base.sy); ctx.lineTo(top.sx - w * 0.28, top.sy);
    ctx.lineTo(top.sx + w * 0.3, top.sy + 4); ctx.lineTo(base.sx + w, base.sy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,178,110,0.55)';
    ctx.beginPath(); ctx.moveTo(top.sx - w * 0.28, top.sy); ctx.lineTo(top.sx + w * 0.3, top.sy + 4);
    ctx.lineTo(base.sx + w * 0.25, base.sy); ctx.lineTo(base.sx - w * 0.1, base.sy); ctx.closePath(); ctx.fill();
  }
}

function drawFires() {
  const sorted = [...game.fires].sort((a, b) => b.dist - a.dist);
  for (const f of sorted) {
    const p = project(f.dist, f.x, 0);
    if (p.dz < -500 || p.dz > 5200) continue;
    const s = clamp(p.scale, 0.04, 2.4);
    // scorched patch
    ctx.fillStyle = f.out ? 'rgba(40,30,34,0.85)' : 'rgba(52,22,22,0.9)';
    ctx.beginPath(); ctx.ellipse(p.sx, p.sy, 150 * s, 34 * s, 0, 0, 7); ctx.fill();
    if (f.out) {
      ctx.fillStyle = 'rgba(200,210,215,0.5)';
      for (let i = 0; i < 4; i++) {
        const yy = p.sy - (30 + i * 34) * s - Math.sin(game.t + i) * 4 * s;
        ctx.beginPath(); ctx.ellipse(p.sx + Math.sin(game.t * 0.6 + i * 2) * 16 * s, yy, (26 + i * 12) * s, 12 * s, 0, 0, 7); ctx.fill();
      }
      continue;
    }
    // smoke column leaning with the wind
    for (let i = 0; i < 9; i++) {
      const rise = i / 9;
      const yy = p.sy - rise * 430 * s;
      const xx = p.sx + game.wind * rise * 150 * s + Math.sin(game.t * 0.9 + f.smokeSeed + i * 1.7) * 18 * s;
      ctx.fillStyle = 'rgba(' + (58 + i * 9) + ',' + (44 + i * 7) + ',' + (52 + i * 7) + ',' + (0.62 - rise * 0.34) + ')';
      ctx.beginPath(); ctx.ellipse(xx, yy, (34 + rise * 88) * s * f.intensity, (22 + rise * 40) * s, 0, 0, 7); ctx.fill();
    }
    // flames
    for (let i = 0; i < 16; i++) {
      const fx = p.sx + Math.sin(i * 12.3 + f.smokeSeed) * 105 * s;
      const flick = 0.75 + 0.45 * Math.sin(game.t * 11 + i * 2.4);
      const fh = (58 + (i % 5) * 17) * s * f.intensity * flick;
      const grad = ctx.createLinearGradient(0, p.sy, 0, p.sy - fh);
      grad.addColorStop(0, '#ff5a1f'); grad.addColorStop(0.55, '#ff9a2e'); grad.addColorStop(1, '#ffe08a');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(fx - 17 * s, p.sy);
      ctx.quadraticCurveTo(fx - 4 * s, p.sy - fh * 0.6, fx + game.wind * 22 * s, p.sy - fh);
      ctx.quadraticCurveTo(fx + 8 * s, p.sy - fh * 0.55, fx + 17 * s, p.sy);
      ctx.closePath(); ctx.fill();
    }
    if (f.hitFlash > 0) {
      ctx.fillStyle = 'rgba(190,230,255,' + clamp(f.hitFlash, 0, 1) * 0.45 + ')';
      ctx.beginPath(); ctx.ellipse(p.sx, p.sy - 40 * s, 170 * s, 80 * s, 0, 0, 7); ctx.fill();
    }
    // target marker + range for the nearest burning fire
    const nearest = game.fires.filter(o => !o.out && o.dist > game.dist - 400).sort((a, b) => a.dist - b.dist)[0];
    if (nearest === f && game.screen === 'play') {
      const my = p.sy - 300 * s - 46;
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(p.sx, my, 17, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.sx, my + 17); ctx.lineTo(p.sx, my + 34); ctx.stroke();
      ctx.fillStyle = '#ffd166'; ctx.font = 'bold 15px system-ui'; ctx.textAlign = 'center';
      ctx.fillText('FIRE ' + Math.max(0, Math.round((f.dist - game.dist) / 10)) + ' m', p.sx, my - 26);
    }
  }
}

function drawDropsAndParticles() {
  for (const d of game.drops) {
    const p = project(d.dist, d.x, d.alt);
    const s = clamp(p.scale, 0.1, 2);
    ctx.fillStyle = 'rgba(150,215,255,0.85)';
    ctx.beginPath(); ctx.ellipse(p.sx, p.sy, 38 * s, 58 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(230,248,255,0.9)';
    ctx.beginPath(); ctx.ellipse(p.sx - 9 * s, p.sy - 16 * s, 15 * s, 28 * s, 0.2, 0, 7); ctx.fill();
  }
  for (const p of game.particles) {
    const q = project(p.dist, p.x, p.alt);
    if (q.dz < 0 || q.dz > 3600) continue;
    const s = clamp(q.scale, 0.05, 1.6);
    ctx.fillStyle = p.kind === 'steam' ? 'rgba(225,235,240,0.55)' : 'rgba(170,225,255,0.75)';
    ctx.beginPath(); ctx.arc(q.sx, q.sy, Math.max(1, (p.kind === 'steam' ? 17 : 7) * s), 0, 7); ctx.fill();
  }
  // birds riding the evening thermals
  ctx.strokeStyle = 'rgba(40,18,34,0.85)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
  for (const b of game.birds) {
    const p = project(game.dist + ((b.d - game.dist) % 9000 + 9000) % 9000, b.x, b.alt);
    if (p.dz < 200 || p.dz > 4200) continue;
    const flap = Math.sin(game.t * 7 + b.ph) * 7 * p.scale;
    ctx.beginPath();
    ctx.moveTo(p.sx - 17 * p.scale, p.sy + flap); ctx.quadraticCurveTo(p.sx, p.sy - 5 * p.scale, p.sx + 17 * p.scale, p.sy + flap);
    ctx.stroke();
  }
}

function drawPlane() {
  const px = W / 2 + game.bank * 26;
  const py = 452 - game.pitch * 44 + Math.sin(game.t * 2.1) * 3;
  ctx.save();
  ctx.translate(px + (game.shake ? rr(-1, 1) * game.shake * 5 : 0), py);
  ctx.rotate(game.bank * 0.42);
  // shadow of the wings on the glow below is implied by a soft dark wash
  ctx.fillStyle = 'rgba(30,10,20,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 66, 215, 17, 0, 0, 7); ctx.fill();
  // tail fin and stabilisers
  ctx.fillStyle = '#c73e2e';
  ctx.beginPath(); ctx.moveTo(-13, -6); ctx.lineTo(0, -74); ctx.lineTo(15, -6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8e3d8';
  ctx.beginPath(); ctx.moveTo(-72, 8); ctx.lineTo(72, 8); ctx.lineTo(52, 24); ctx.lineTo(-52, 24); ctx.closePath(); ctx.fill();
  // main wing, sunset-lit
  const wing = ctx.createLinearGradient(-260, 0, 260, 0);
  wing.addColorStop(0, '#8f2f2c'); wing.addColorStop(0.5, '#f2e7d5'); wing.addColorStop(1, '#8f2f2c');
  ctx.fillStyle = wing;
  ctx.beginPath();
  ctx.moveTo(-262, 26); ctx.lineTo(-58, -8); ctx.lineTo(58, -8); ctx.lineTo(262, 26);
  ctx.lineTo(238, 46); ctx.lineTo(48, 22); ctx.lineTo(-48, 22); ctx.lineTo(-238, 46);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c73e2e';
  ctx.fillRect(-262, 24, 42, 15); ctx.fillRect(220, 24, 42, 15);
  // engine nacelles with spinning props
  for (const ex of [-132, 132]) {
    ctx.fillStyle = '#3c3f4a';
    ctx.beginPath(); ctx.ellipse(ex, 16, 27, 19, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#22242e';
    ctx.beginPath(); ctx.ellipse(ex, 10, 15, 12, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(240,240,235,0.55)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    const a = game.t * 46 + ex;
    ctx.beginPath();
    ctx.moveTo(ex + Math.cos(a) * 40, 8 + Math.sin(a) * 40);
    ctx.lineTo(ex - Math.cos(a) * 40, 8 - Math.sin(a) * 40);
    ctx.stroke();
    ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(ex, 8, 6, 0, 7); ctx.fill();
  }
  // fuselage with the water tank belly
  const body = ctx.createLinearGradient(0, -34, 0, 58);
  body.addColorStop(0, '#fdf6e9'); body.addColorStop(0.55, '#e8dcc4'); body.addColorStop(1, '#b5533c');
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.ellipse(0, 10, 34, 60, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#c73e2e';
  ctx.beginPath(); ctx.ellipse(0, 40, 30, 28, 0, 0, Math.PI); ctx.fill();
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 15px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('RESCUE 7', 0, 34);
  // cockpit glass catching the sunset
  const glass = ctx.createLinearGradient(-30, -42, 30, -6);
  glass.addColorStop(0, '#ffe3a3'); glass.addColorStop(0.5, '#7fb6c9'); glass.addColorStop(1, '#2c4a63');
  ctx.fillStyle = glass;
  ctx.beginPath(); ctx.ellipse(0, -24, 31, 19, 0, Math.PI, 0); ctx.fill();
  ctx.strokeStyle = 'rgba(40,30,40,0.7)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, -43); ctx.lineTo(0, -24); ctx.stroke();
  // nav lights
  ctx.fillStyle = '#ff4d4d'; ctx.beginPath(); ctx.arc(-258, 32, 5, 0, 7); ctx.fill();
  ctx.fillStyle = '#51ff8a'; ctx.beginPath(); ctx.arc(258, 32, 5, 0, 7); ctx.fill();
  if (Math.sin(game.t * 5) > 0.4) { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, -70, 4.5, 0, 7); ctx.fill(); }
  // scoop probes + spray when skimming
  if (game.scooping) {
    ctx.strokeStyle = '#dfe9ee'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-16, 52); ctx.lineTo(-22, 84); ctx.moveTo(16, 52); ctx.lineTo(22, 84); ctx.stroke();
    ctx.fillStyle = 'rgba(190,235,255,0.8)';
    for (let i = 0; i < 22; i++) {
      ctx.beginPath();
      ctx.arc(rr(-90, 90), 78 + rr(0, 42), rr(2, 6), 0, 7); ctx.fill();
    }
  }
  ctx.restore();
}

function gauge(x, y, w, h, label, value, frac, colour) {
  ctx.fillStyle = 'rgba(16,14,26,0.82)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.55)'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.fillStyle = '#ffb45e'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(label, x + 10, y + 17);
  ctx.fillStyle = '#fff6e6'; ctx.font = 'bold 21px system-ui';
  ctx.fillText(value, x + 10, y + 42);
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(x + 10, y + h - 13, w - 20, 6);
  ctx.fillStyle = colour; ctx.fillRect(x + 10, y + h - 13, (w - 20) * clamp(frac, 0, 1), 6);
}

function drawHUD() {
  const heading = Math.round((352 + game.bank * 38 + Math.sin(game.dist * 0.0004) * 24 + 360) % 360);
  // compass strip
  ctx.fillStyle = 'rgba(16,14,26,0.78)';
  ctx.beginPath(); ctx.roundRect(W / 2 - 215, 14, 430, 40, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.stroke();
  ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center';
  const base = Math.round(heading / 30) * 30;
  for (let d = -90; d <= 90; d += 30) {
    const hd = ((base + d) % 360 + 360) % 360;
    const x = W / 2 + (base + d - heading) * 2.2;
    if (x < W / 2 - 205 || x > W / 2 + 205) continue;
    ctx.fillStyle = hd % 90 === 0 ? '#ffd166' : 'rgba(255,246,230,0.75)';
    const label = hd === 0 ? 'N' : hd === 90 ? 'E' : hd === 180 ? 'S' : hd === 270 ? 'W' : String(hd / 10).padStart(2, '0');
    ctx.fillText(label, x, 40);
    ctx.fillRect(x - 1, 46, 2, 6);
  }
  ctx.fillStyle = '#ff8c42';
  ctx.beginPath(); ctx.moveTo(W / 2 - 8, 12); ctx.lineTo(W / 2 + 8, 12); ctx.lineTo(W / 2, 24); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff6e6'; ctx.font = 'bold 15px system-ui'; ctx.textAlign = 'left';
  ctx.fillText('HDG ' + String(heading).padStart(3, '0') + '°', W / 2 + 232, 40);

  const mins = Math.max(0, Math.floor(game.timeLeft / 60)), secs = Math.max(0, Math.floor(game.timeLeft % 60));
  gauge(18, H - 104, 138, 86, 'ALTITUDE', Math.round(game.alt * 3.28) + ' ft', game.alt / 460, '#ffd166');
  gauge(168, H - 104, 138, 86, 'AIRSPEED', Math.round(game.speed) + ' kt', game.speed / 200, '#7fd4c1');
  gauge(W - 318, H - 104, 138, 86, 'WATER TANK', Math.round(game.water) + ' %', game.water / 100, '#54c8ff');
  gauge(W - 168, H - 104, 150, 86, 'FIRES OUT', firesOut() + ' / ' + FIRE_COUNT, firesOut() / FIRE_COUNT, '#ff8c42');

  // artificial horizon
  ctx.save();
  ctx.beginPath(); ctx.arc(92, 108, 52, 0, 7); ctx.clip();
  ctx.translate(92, 108); ctx.rotate(-game.bank * 0.55); ctx.translate(0, game.pitch * 26);
  ctx.fillStyle = '#3d6e9e'; ctx.fillRect(-70, -80, 140, 80);
  ctx.fillStyle = '#8a4a2e'; ctx.fillRect(-70, 0, 140, 80);
  ctx.strokeStyle = '#fff6e6'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-70, 0); ctx.lineTo(70, 0); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,209,102,0.8)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(92, 108, 52, 0, 7); ctx.stroke();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(62, 108); ctx.lineTo(84, 108); ctx.lineTo(92, 116); ctx.lineTo(100, 108); ctx.lineTo(122, 108); ctx.stroke();

  // route minimap: river, fires, you
  const mx = W - 196, my = 66, mw = 178, mh = 196;
  ctx.fillStyle = 'rgba(16,14,26,0.82)';
  ctx.beginPath(); ctx.roundRect(mx, my, mw, mh, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.fillStyle = '#ffb45e'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'left';
  ctx.fillText('CANYON ROUTE', mx + 10, my + 18);
  const span = 30000;
  ctx.strokeStyle = '#3f8ea6'; ctx.lineWidth = 4; ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const d = (i / 40) * span;
    const x = mx + mw / 2 + riverX(d) * 44, y = my + mh - 14 - (i / 40) * (mh - 44);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
  for (const f of game.fires) {
    const x = mx + mw / 2 + f.x * 44, y = my + mh - 14 - (f.dist / span) * (mh - 44);
    ctx.fillStyle = f.out ? '#7fd4c1' : (Math.sin(game.t * 6) > 0 ? '#ff5a1f' : '#ffb45e');
    ctx.beginPath(); ctx.arc(x, y, f.out ? 4 : 6, 0, 7); ctx.fill();
  }
  const py = my + mh - 14 - clamp(game.dist / span, 0, 1) * (mh - 44);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(mx + mw / 2 + game.x * 44, py - 9);
  ctx.lineTo(mx + mw / 2 + game.x * 44 - 7, py + 7); ctx.lineTo(mx + mw / 2 + game.x * 44 + 7, py + 7);
  ctx.closePath(); ctx.fill();

  // score / time / hull / wind
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(16,14,26,0.82)';
  ctx.beginPath(); ctx.roundRect(18, 176, 196, 92, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.stroke();
  ctx.fillStyle = '#fff6e6'; ctx.font = 'bold 22px system-ui';
  ctx.fillText('SCORE ' + Math.round(game.score), 32, 206);
  ctx.font = 'bold 17px system-ui';
  ctx.fillStyle = game.timeLeft < 30 ? '#ff6b5e' : '#ffd166';
  ctx.fillText('TIME ' + mins + ':' + String(secs).padStart(2, '0'), 32, 232);
  ctx.fillStyle = game.hull < 35 ? '#ff6b5e' : '#7fd4c1';
  ctx.fillText('HULL ' + Math.max(0, Math.round(game.hull)) + '%', 32, 256);
  ctx.fillStyle = '#fff6e6'; ctx.font = '13px system-ui';
  ctx.fillText('Wind ' + (game.wind >= 0 ? '→ ' : '← ') + Math.abs(Math.round(game.wind * 14)) + ' kt', mx + 10, my + mh + 20);

  // scoop / drop prompt
  const overRiver = Math.abs(game.x - riverX(game.dist)) < 0.34;
  ctx.textAlign = 'center';
  if (game.screen === 'play' && game.water < 100 && overRiver && game.alt >= 86) {
    ctx.fillStyle = 'rgba(16,14,26,0.8)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 215, 66, 430, 34, 9); ctx.fill();
    ctx.fillStyle = '#54c8ff'; ctx.font = 'bold 16px system-ui';
    ctx.fillText('▼  RIVER BELOW — DESCEND TO SCOOP  ▼', W / 2, 88);
  } else if (game.screen === 'play' && game.water >= 90) {
    ctx.fillStyle = 'rgba(16,14,26,0.8)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 215, 66, 430, 34, 9); ctx.fill();
    ctx.fillStyle = '#ffd166'; ctx.font = 'bold 16px system-ui';
    ctx.fillText('TANK FULL — SPACE TO DROP ON A FIRE', W / 2, 88);
  }
  if (game.messageT > 0 && game.message) {
    ctx.globalAlpha = clamp(game.messageT, 0, 1);
    ctx.fillStyle = 'rgba(16,14,26,0.85)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 330, H - 158, 660, 40, 10); ctx.fill();
    ctx.fillStyle = '#fff6e6'; ctx.font = 'bold 17px system-ui';
    ctx.fillText(game.message, W / 2, H - 132);
    ctx.globalAlpha = 1;
  }
  if (game.alt < 70 && !overRiver && game.screen === 'play') {
    ctx.fillStyle = Math.sin(game.t * 9) > 0 ? '#ff6b5e' : '#ffd166';
    ctx.font = 'bold 20px system-ui';
    ctx.fillText('⚠ TERRAIN — CLIMB ⚠', W / 2, 132);
  }
}

function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(18,12,28,0.86)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,180,94,0.75)'; ctx.lineWidth = 2; ctx.stroke();
}
function drawTitle() {
  panel(W / 2 - 390, 92, 780, 430);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffb45e'; ctx.font = 'bold 19px system-ui';
  ctx.fillText('GOLDEN HOUR · DESERT CANYON · EIGHT WILDFIRES', W / 2, 142);
  ctx.fillStyle = '#fff6e6'; ctx.font = '900 64px system-ui';
  ctx.fillText('EMBER CANYON', W / 2, 208);
  ctx.fillStyle = '#ff8c42';
  ctx.fillText('RESCUE', W / 2, 272);
  ctx.fillStyle = '#f3e2c8'; ctx.font = '19px system-ui';
  ctx.fillText('Skim the river to scoop a full tank, climb over the mesas,', W / 2, 318);
  ctx.fillText('and drop your water squarely on the flames before dark.', W / 2, 346);
  ctx.font = '16px system-ui'; ctx.fillStyle = '#d9c8ae';
  ctx.fillText('← → / A D  bank      ↑ ↓ / W S  climb & dive      Shift / Ctrl  throttle', W / 2, 392);
  ctx.fillText('SPACE  drop water      Click  mouse steering      P pause      M sound', W / 2, 420);
  ctx.fillStyle = Math.sin(game.t * 3.4) > -0.2 ? '#ffd166' : '#b98a4a';
  ctx.font = 'bold 23px system-ui';
  ctx.fillText('Press ENTER to take off', W / 2, 478);
}
function drawResults() {
  panel(W / 2 - 340, 110, 680, 420);
  const out = firesOut(), won = out === FIRE_COUNT;
  ctx.textAlign = 'center';
  ctx.fillStyle = won ? '#7fd4c1' : '#ffb45e'; ctx.font = '900 46px system-ui';
  ctx.fillText(won ? 'CANYON SAVED' : 'SHIFT OVER', W / 2, 182);
  ctx.fillStyle = '#fff6e6'; ctx.font = '20px system-ui';
  ctx.fillText(out + ' of ' + FIRE_COUNT + ' fires extinguished · ' + game.dropsUsed + ' drops · ' + game.scoops + ' full scoops', W / 2, 228);
  const grade = won && game.hull > 80 ? 'S — Canyon Legend' : out >= 6 ? 'A — Ace Tanker Pilot' : out >= 4 ? 'B — Steady Hand' : out >= 2 ? 'C — Smoke Chaser' : 'D — The canyon wins this round';
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 27px system-ui';
  ctx.fillText('Grade  ' + grade, W / 2, 282);
  ctx.fillStyle = '#fff6e6'; ctx.font = 'bold 34px system-ui';
  ctx.fillText('SCORE  ' + Math.round(game.score), W / 2, 340);
  ctx.font = '17px system-ui'; ctx.fillStyle = '#d9c8ae';
  ctx.fillText('Hull ' + Math.max(0, Math.round(game.hull)) + '% · Time left ' + Math.max(0, Math.round(game.timeLeft)) + 's', W / 2, 382);
  ctx.fillStyle = Math.sin(game.t * 3.4) > -0.2 ? '#ffd166' : '#b98a4a';
  ctx.font = 'bold 21px system-ui';
  ctx.fillText('Press ENTER to fly again', W / 2, 452);
}
function drawPause() {
  panel(W / 2 - 220, 250, 440, 180);
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff6e6'; ctx.font = '900 42px system-ui';
  ctx.fillText('PAUSED', W / 2, 330);
  ctx.font = '17px system-ui'; ctx.fillStyle = '#d9c8ae';
  ctx.fillText('P or ENTER to resume · R to restart', W / 2, 378);
}

function render() {
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  drawSky();
  drawTerrain();
  drawSpires();
  drawFires();
  drawDropsAndParticles();
  drawPlane();
  // warm vignette
  const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(26,6,18,0.42)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  if (game.screen === 'title') drawTitle();
  else {
    drawHUD();
    if (game.screen === 'pause') drawPause();
    if (game.screen === 'results') drawResults();
  }
}

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
}
addEventListener('resize', resize);
resize();

// Screenshot staging: ?shot=title|flight|drop|results plays the real rules
// forward with a simple autopilot so each frame is a genuine game state.
function stageShot(name) {
  reset();
  if (name === 'title') { game.screen = 'title'; game.dist = 1500; game.alt = 240; game.water = 65; return; }
  game.screen = 'play';
  const target = name === 'results' ? 999999 : name === 'drop' ? 2350 : 1750;
  for (let i = 0; i < 60 * 400 && game.dist < target; i++) {
    const fire = game.fires.find(f => !f.out && f.dist > game.dist - 300);
    const wantX = game.water < 90 && (!fire || fire.dist - game.dist > 1500) ? riverX(game.dist + 500) : (fire ? fire.x : riverX(game.dist));
    keys.ArrowLeft = game.x > wantX + 0.07;
    keys.ArrowRight = game.x < wantX - 0.07;
    const wantAlt = game.water < 90 && (!fire || fire.dist - game.dist > 1500) ? 58 : 235;
    keys.ArrowUp = game.alt < wantAlt - 12;
    keys.ArrowDown = game.alt > wantAlt + 12;
    if (fire && game.water > 60 && fire.dist - game.dist < 620 && fire.dist - game.dist > 380 && Math.abs(fire.x - game.x) < 0.3) dropWater();
    step(1 / 60);
    if (name === 'results' && game.screen === 'results') break;
    if (name === 'results' && firesOut() >= 6) { game.timeLeft = 0.01; }
  }
  keys.ArrowLeft = keys.ArrowRight = keys.ArrowUp = keys.ArrowDown = false;
  if (name === 'drop') {
    // one dramatic frame: tank just released over the first fire
    const fire = game.fires.find(f => !f.out) || game.fires[0];
    game.dist = fire.dist - 760; game.x = fire.x - 0.12; game.alt = 238; game.bank = 0.34;
    game.water = 0; game.drops = [{ dist: fire.dist - 330, x: fire.x - 0.05, alt: 128, amount: 96, vy: 60 }];
    game.message = 'Water away!'; game.messageT = 3;
    for (let i = 0; i < 40; i++) spawnParticle(fire.dist - 330 + rr(-90, 90), fire.x + rr(-0.14, 0.14), rr(70, 190), 'drop');
  }
  if (name === 'flight') {
    const fire = game.fires.find(f => !f.out) || game.fires[0];
    game.dist = fire.dist - 1550; game.x = fire.x - 0.55; game.alt = 252;
    game.bank = -0.34; game.water = 100; game.score = 0;
    game.message = 'Tank full — lining up on the first fire'; game.messageT = 3;
  }
  if (name === 'results' && game.screen !== 'results') { game.timeLeft = 0; endGame(firesOut() === FIRE_COUNT); }
}

reset();
if (shot) stageShot(shot);

let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!shot) step(dt);
  else { game.t += dt; updateParticles(dt); if (game.messageT > 0) game.messageT -= dt * 0.2; }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
