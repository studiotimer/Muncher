"use strict";

const TILE = 24;
const COLS = MAZE_ROWS[0].length;
const ROWS = MAZE_ROWS.length;
const WIDTH = COLS * TILE;
const HEIGHT = ROWS * TILE;

const RIGHT = 0;
const DOWN = 1;
const LEFT = 2;
const UP = 3;
const VX = [1, 0, -1, 0];
const VY = [0, 1, 0, -1];
const OPP = [LEFT, UP, RIGHT, DOWN];
const ANGLE = [0, Math.PI / 2, Math.PI, -Math.PI / 2];

const PHASES = [
  ["scatter", 9],
  ["chase", 18],
  ["scatter", 6],
  ["chase", 26],
  ["scatter", 5],
  ["chase", 9999],
];

const KEY_DIR = {
  ArrowRight: RIGHT,
  KeyD: RIGHT,
  ArrowDown: DOWN,
  KeyS: DOWN,
  ArrowLeft: LEFT,
  KeyA: LEFT,
  ArrowUp: UP,
  KeyW: UP,
};

const BEST_KEY = "muncher-neon-best";
const TURN_BUFFER_SECONDS = 0.30;
const DIFFICULTY_KEY = "muncher-difficulty";
const DIFFICULTIES = Object.freeze({
  easy: { label: "Easy", lives: 4, ghostSpeed: 0.85, powerTime: 1.35, releaseScale: 1.4, sightDelay: 1.25, planTime: 4.0, detour: 0.24, flee: 0.15, description: "4 lives · slower opponents · longer power-ups · later pursuit" },
  normal: { label: "Normal", lives: 3, ghostSpeed: 1, powerTime: 1, releaseScale: 1, sightDelay: 0.62, planTime: 2.7, detour: 0.07, flee: 0.65, description: "Balanced chase · 3 lives" },
  hard: { label: "Hard", lives: 2, ghostSpeed: 1.13, powerTime: 0.75, releaseScale: 0.8, sightDelay: 0.24, planTime: 1.5, detour: 0, flee: 0.9, description: "2 lives · faster opponents · shorter power-ups · earlier pursuit" },
});
const MUTE_KEY = "muncher-muted";
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d", { alpha: false });
const scoreEl = document.getElementById("score");
const bestEl = document.getElementById("best");
const bestLabelEl = document.getElementById("best-label");
const newRunEl = document.getElementById("new-run");
const difficultySelect = document.getElementById("difficulty");
const difficultyDesc = document.getElementById("difficulty-desc");
const levelEl = document.getElementById("level");
const livesEl = document.getElementById("lives");
const overlay = document.getElementById("overlay");
const titleEl = document.getElementById("title");
const blurbEl = document.getElementById("blurb");
const playBtn = document.getElementById("play");
const muteBtn = document.getElementById("mute");
const stage = document.getElementById("stage");
const statusEl = document.getElementById("status");

let grid = [];
let pelletsLeft = 0;
let pelletsEaten = 0;
let score = 0;
let best = 0;
let difficulty = "normal";
let lives = 3;
let level = 1;
let extraAwarded = false;
let state = "menu";
let phase = "scatter";
let phaseIndex = 0;
let phaseLeft = PHASES[0][1];
let frightLeft = 0;
let frightChain = 0;
let readyLeft = 0;
let deathT = 0;
let winLeft = 0;
let anim = 0;
let fruit = null;
let fruitSpawned = false;
let floaters = [];
let lifeTime = 0;
let lifePelletsStart = 0;
let dotFlip = 0;
let muted = false;
let bestDirty = false;
let lastBestFlush = 0;
const heldInputs = new Map();
let turnBuffer = 0;

const door = findCells("-")[0];
const homes = findCells("H");
const OPPONENT_ROLES = ["Tracker", "Gatekeeper", "Harvester", "Scout"];
// The maze geometry stays fixed within each sector. Cache distance fields by
// destination, so AI decisions need only a few lookups at corridor centers.
let NAV = buildNavigation();
const routeCache = new Map();

const player = {
  kind: "player",
  x: 0,
  y: 0,
  dir: LEFT,
  nextDir: null,
  acc: 0,
  moving: false,
};

const ghosts = [
  makeGhost(0, "#ff5d73", { c: 17, r: 1 }, homes[1]),
  makeGhost(1, "#ff8ec9", { c: 1, r: 1 }, homes[0]),
  makeGhost(2, "#5ee0ff", { c: 17, r: 22 }, homes[2]),
  makeGhost(3, "#ffb020", { c: 1, r: 22 }, homes[1]),
];

function makeGhost(id, color, scatter, home) {
  return {
    kind: "ghost",
    id,
    color,
    scatter,
    home,
    role: OPPONENT_ROLES[id],
    plan: -1,
    planUntil: 0,
    seen: -1,
    nextSight: 0,
    planMode: null,
    x: 0,
    y: 0,
    dir: LEFT,
    acc: 0,
    mode: "house",
    releaseDots: [0, 12, 30, 55][id],
    releaseTime: [0, 4, 9, 14][id],
    penTimer: 0,
  };
}

function findCells(ch) {
  const cells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (MAZE_ROWS[r][c] === ch) cells.push({ c, r });
    }
  }
  return cells;
}

function pad(n) {
  return String(n).padStart(4, "0");
}

function setStatus(text) {
  statusEl.textContent = text;
}

function loadSetting(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}

function saveSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function bestKey() {
  // New movement and release balance gets a separate record table.
  return `${BEST_KEY}-${difficulty}`;
}

function setDifficulty(next) {
  if (state !== "menu" && state !== "over") return;
  if (!Object.prototype.hasOwnProperty.call(DIFFICULTIES, next)) next = "normal";
  flushBest();
  difficulty = next;
  difficultySelect.value = difficulty;
  difficultyDesc.textContent = DIFFICULTIES[difficulty].description;
  best = Math.max(0, Number(loadSetting(bestKey(), "0")) || 0);
  bestDirty = false;
  saveSetting(DIFFICULTY_KEY, difficulty);
  if (state === "menu") {
    lives = DIFFICULTIES[difficulty].lives;
    renderLives();
  }
  hud();
}

function hud() {
  scoreEl.textContent = pad(score);
  bestEl.textContent = pad(best);
  bestLabelEl.textContent = `Best · ${DIFFICULTIES[difficulty].label}`;
  levelEl.textContent = String(level);
}

function renderLives() {
  livesEl.replaceChildren();
  for (let i = 0; i < lives; i++) {
    const pip = document.createElement("span");
    pip.className = "life";
    livesEl.appendChild(pip);
  }
}

function showOverlay(title, blurb, button) {
  titleEl.textContent = title;
  blurbEl.textContent = blurb;
  playBtn.textContent = button;
  newRunEl.hidden = state !== "menu" && state !== "over";
  overlay.hidden = false;
  stage.classList.add("dim");
}

function hideOverlay() {
  overlay.hidden = true;
  stage.classList.remove("dim");
}

const A2 = 110;
const C3 = 130.81;
const D3 = 146.83;
const E3 = 164.81;
const A3 = 220;
const C4 = 261.63;
const D4 = 293.66;
const E4 = 329.63;
const G4 = 392;
const A4 = 440;
const C5 = 523.25;
const D5 = 587.33;
const E5 = 659.25;
const G5 = 783.99;
const B5 = 987.77;
const C6 = 1046.5;
const E6 = 1318.51;
const E2 = 82.41;
const F2 = 87.31;
const G2 = 98;
const B2 = 123.47;
const F3 = 174.61;
const G3 = 196;
const B3 = 246.94;
const F4 = 349.23;
const B4 = 493.88;
const F5 = 698.46;
const A5 = 880;

const audio = {
  ctx: null,
  master: null,
  music: null,
  sfx: null,
  noise: null,
  mode: "off",
  nextNote: 0,
  step: 0,
  pad: [],
};

function arrange(bpm, parts) {
  const length = parts[0].seq.length;
  const steps = Array.from({ length }, () => []);
  for (const part of parts) {
    if (part.seq.length !== length) throw new Error(`Soundtrack part length ${part.seq.length}, expected ${length}`);
    part.seq.forEach((token, index) => {
      if (token == null) return;
      if (token === "k") {
        steps[index].push({ kick: true });
        return;
      }
      if (token === "h") {
        steps[index].push({ hat: true });
        return;
      }
      const notes = Array.isArray(token) ? token : [token];
      for (const freq of notes) {
        steps[index].push({
          f: freq,
          d: part.d,
          v: part.v,
          type: part.type,
          filter: part.filter,
          harm: part.harm || 0,
        });
      }
    });
  }
  return { bpm, steps };
}

function every(length, test, mark) {
  return Array.from({ length }, (_, index) => (test(index) ? mark : null));
}

const MUSIC = {
  menu: arrange(96, [
    { seq: [A2, null, E2, null, A2, null, C3, E3, F2, null, C3, null, E2, null, A2, E2], d: 0.32, v: 0.1, type: "sine" },
    { seq: [A4, C5, E5, D5, C5, E5, A5, G5, E5, C5, D5, E5, C5, B4, A4, E4], d: 0.28, v: 0.07, type: "triangle", filter: 2200, harm: 0.2 },
    { seq: [[A3, C4, E4], null, null, null, null, null, null, null, [F3, A3, C4], null, null, null, [E3, G3, B3], null, null, null], d: 0.22, v: 0.035, type: "sine" },
    { seq: every(16, (index) => index % 4 === 0, "k"), d: 0, v: 0, type: "sine" },
    { seq: every(16, (index) => index % 2 === 1, "h"), d: 0, v: 0, type: "sine" },
  ]),
  ready: arrange(108, [
    { seq: [A2, null, E2, null, A2, C3, E3, A2], d: 0.24, v: 0.11, type: "sine" },
    { seq: [A4, C5, E5, A5, G5, E5, D5, E5], d: 0.22, v: 0.075, type: "triangle", filter: 2400, harm: 0.18 },
    { seq: every(8, (index) => index % 4 === 0, "k"), d: 0, v: 0, type: "sine" },
    { seq: every(8, (index) => index % 2 === 1, "h"), d: 0, v: 0, type: "sine" },
  ]),
  cruise: arrange(108, [
    {
      seq: [A2, null, A2, C3, E2, null, A2, E2, G2, null, G2, B2, D3, null, G2, D3, F2, null, F2, A2, C3, null, F2, C3, E2, null, E2, G2, B2, null, E2, B2],
      d: 0.26, v: 0.11, type: "sine",
    },
    {
      seq: [E5, D5, C5, E5, D5, C5, A4, C5, B4, D5, G5, E5, D5, B4, G4, B4, C5, A4, F4, A4, C5, E5, D5, C5, B4, E5, D5, B4, C5, B4, A4, E4],
      d: 0.24, v: 0.072, type: "triangle", filter: 2400, harm: 0.16,
    },
    {
      seq: [[A3, C4, E4], null, null, null, null, null, null, null, [G3, B3, D4], null, null, null, null, null, null, null, [F3, A3, C4], null, null, null, null, null, null, null, [E3, G3, B3], null, null, null, null, null, null, null],
      d: 0.34, v: 0.032, type: "sine",
    },
    { seq: every(32, (index) => index % 4 === 0, "k"), d: 0, v: 0, type: "sine" },
    { seq: every(32, (index) => index % 2 === 1, "h"), d: 0, v: 0, type: "sine" },
  ]),
  hunt: arrange(132, [
    {
      seq: [A2, C3, E3, A2, C3, E3, A2, G2, G2, B2, D3, G2, B2, D3, G2, F2, F2, A2, C3, F2, A2, C3, F2, E2, E2, G2, B2, E2, G2, B2, E2, A2],
      d: 0.16, v: 0.12, type: "sine",
    },
    {
      seq: [E5, G5, E5, null, D5, E5, C5, D5, B4, D5, G5, D5, B4, null, G4, B4, A4, C5, F4, A4, C5, E5, C5, null, B4, E5, G5, E5, D5, B4, E5, null],
      d: 0.14, v: 0.078, type: "triangle", filter: 2600, harm: 0.14,
    },
    {
      seq: [[A3, E4], null, [C4, E4], null, [A3, E4], null, [C4, G4], null, [G3, D4], null, [B3, D4], null, [G3, D4], null, [B3, F4], null, [F3, C4], null, [A3, C4], null, [F3, C4], null, [A3, E4], null, [E3, B3], null, [G3, B3], null, [E3, B3], null, [G3, D4], null],
      d: 0.12, v: 0.03, type: "sine",
    },
    { seq: every(32, (index) => index % 2 === 0, "k"), d: 0, v: 0, type: "sine" },
    { seq: every(32, (index) => index % 2 === 1, "h"), d: 0, v: 0, type: "sine" },
  ]),
  power: arrange(112, [
    {
      seq: [C3, null, G2, null, C3, E3, G3, C3, F2, null, C3, null, F3, A3, C4, F3, G2, null, D3, null, G3, B3, D4, G2, C3, E3, G3, C4, E3, null, G2, C3],
      d: 0.2, v: 0.11, type: "sine",
    },
    {
      seq: [E5, G5, C6, G5, E5, D5, C5, D5, F5, A5, C6, A5, G5, F5, E5, C5, D5, G5, B5, G5, F5, E5, D5, B4, C5, E5, G5, E5, D5, C5, G4, C5],
      d: 0.18, v: 0.074, type: "triangle", filter: 2800, harm: 0.28,
    },
    {
      seq: [[C4, E4, G4], null, null, null, null, null, null, null, [F3, A3, C4], null, null, null, null, null, null, null, [G3, B3, D4], null, null, null, null, null, null, null, [C4, E4, G4], null, null, null, null, null, null, null],
      d: 0.28, v: 0.034, type: "sine", harm: 0.2,
    },
    { seq: every(32, (index) => index % 4 === 0 || index % 8 === 6, "k"), d: 0, v: 0, type: "sine" },
    { seq: every(32, (index) => index % 2 === 1, "h"), d: 0, v: 0, type: "sine" },
  ]),
};

function unlockAudio() {
  if(typeof AudioContext==="undefined")return;
  ensureAudio();
  if (audio.ctx.state === "suspended") audio.ctx.resume();
}

function makeReverb(ctx) {
  const seconds = 1.35;
  const length = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      const taper = (1 - i / length) ** 2.4;
      data[i] = (Math.random() * 2 - 1) * taper;
    }
  }
  return impulse;
}

function ensureAudio() {
  if (audio.ctx) return;
  const ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = muted?0:0.95;
  const dry = ctx.createGain();
  dry.gain.value = 0.82;
  const wet = ctx.createGain();
  wet.gain.value = 0.28;
  const reverb = ctx.createConvolver();
  reverb.buffer = makeReverb(ctx);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 18;
  comp.ratio.value = 2.8;
  comp.attack.value = 0.008;
  comp.release.value = 0.22;
  master.connect(dry);
  master.connect(reverb);
  reverb.connect(wet);
  dry.connect(comp);
  wet.connect(comp);
  comp.connect(ctx.destination);

  const music = ctx.createGain();
  music.gain.value = 0.0001;
  const sfx = ctx.createGain();
  sfx.gain.value = 0.9;
  music.connect(master);
  sfx.connect(master);

  const noiseLen = Math.floor(ctx.sampleRate * 0.08);
  const noise = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const noiseData = noise.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) noiseData[i] = Math.random() * 2 - 1;

  audio.ctx = ctx;
  audio.master = master;
  audio.music = music;
  audio.sfx = sfx;
  audio.noise = noise;
}

function voice({ freq, dur = 0.2, type = "sine", vol = 0.05, dest, slide, delay = 0, attack = 0.014, filter, harm = 0, when }) {
  if (!audio.ctx || muted) return;
  const ctx = audio.ctx;
  const start = when ?? ctx.currentTime + delay;
  const gain = ctx.createGain();
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), start + dur);

  if (filter) {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.setValueAtTime(filter, start);
    lowpass.Q.value = 0.55;
    osc.connect(lowpass);
    lowpass.connect(gain);
  } else {
    osc.connect(gain);
  }

  if (harm > 0) {
    const overtone = ctx.createOscillator();
    const overGain = ctx.createGain();
    overtone.type = "sine";
    overtone.frequency.setValueAtTime(freq * 2, start);
    overGain.gain.value = harm;
    overtone.connect(overGain);
    overGain.connect(gain);
    overtone.start(start);
    overtone.stop(start + dur + 0.03);
  }

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  if(!dest && ctx.createStereoPanner){
    const pan=ctx.createStereoPanner();
    pan.pan.value=(player.x/WIDTH-.5)*1.25;
    gain.connect(pan);pan.connect(audio.sfx);
  }else gain.connect(dest || audio.sfx);
  osc.start(start);
  osc.stop(start + dur + 0.03);
}

function drumKick(when) {
  voice({ freq: 164, dur: 0.13, slide: 48, type: "sine", vol: 0.16, dest: audio.music, when, attack: 0.002 });
}

function noiseTick(when, vol) {
  if (!audio.ctx || muted) return;
  const src = audio.ctx.createBufferSource();
  src.buffer = audio.noise;
  const filter = audio.ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 1800;
  const gain = audio.ctx.createGain();
  gain.gain.setValueAtTime(vol, when);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(audio.music);
  src.start(when);
  src.stop(when + 0.05);
}

function stopPad() {
  if (!audio.ctx) {
    audio.pad = [];
    return;
  }
  const now = audio.ctx.currentTime;
  for (const node of audio.pad) {
    node.gain.gain.cancelScheduledValues(now);
    node.gain.gain.setValueAtTime(Math.max(0.0001, node.gain.gain.value), now);
    node.gain.gain.linearRampToValueAtTime(0.0001, now + 0.18);
    node.osc.stop(now + 0.22);
  }
  audio.pad = [];
}

function desiredMusic() {
  if (muted || !audio.ctx) return "off";
  if (state === "menu" || state === "over") return "menu";
  if (state === "pause-play" || state === "pause-ready") return "hold";
  if (state === "die") return "dead";
  if (state === "win" || state === "kit") return "clear";
  if (state === "ready") return "ready";
  if (frightLeft > 0) return "power";
  if (phase === "chase") return "hunt";
  return "cruise";
}

function setMusicMode(mode) {
  if (audio.mode === mode) return;
  audio.mode = mode;
  audio.step = 0;
  audio.nextNote = audio.ctx.currentTime + 0.03;
  const now = audio.ctx.currentTime;
  const gain = audio.music.gain;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(Math.max(0.0001, gain.value), now);
  const quiet = mode === "off" || mode === "hold" || mode === "dead";
  gain.linearRampToValueAtTime(quiet ? 0.0001 : 0.95, now + 0.2);
  stopPad();
}

function tickMusic() {
  if (!audio.ctx) return;
  const mode = desiredMusic();
  if (mode !== audio.mode) setMusicMode(mode);
  const pattern = MUSIC[mode];
  if (!pattern) return;
  if (audio.nextNote < audio.ctx.currentTime - 0.05) audio.nextNote = audio.ctx.currentTime + 0.03;
  const tempo = pattern.bpm * (mode === "hunt" ? Math.min(1.12, 1 + (level - 1) * 0.025) : 1);
  const stepDur = 60 / tempo / 2;
  const horizon = audio.ctx.currentTime + 0.5;
  while (audio.nextNote < horizon) {
    const events = pattern.steps[audio.step % pattern.steps.length];
    if (events) {
      for (const event of events) {
        if (event.kick) drumKick(audio.nextNote);
        else if (event.hat) noiseTick(audio.nextNote, 0.02);
        else {
          voice({
            freq: event.f,
            dur: event.d,
            type: event.type,
            vol: event.v,
            filter: event.filter,
            harm: event.harm || 0,
            dest: audio.music,
            when: audio.nextNote,
            attack: 0.012,
          });
        }
      }
    }
    audio.step += 1;
    audio.nextNote += stepDur;
  }
}

function munch() {
  dotFlip ^= 1;
  voice({
    freq: (dotFlip ? D5 : G4)*(1+.1*(multi()-1)),
    dur: 0.09,
    type: "triangle",
    vol: 0.055,
    filter: 1500,
    attack: 0.004,
  });
}

function powerSting() {
  [C5, E5, G5, C6].forEach((freq, index) => {
    voice({ freq, dur: 0.42, type: "sine", vol: 0.06, harm: 0.3, delay: index * 0.045 });
  });
}

function deathSting() {
  [E5, C5, G4, E4, C4].forEach((freq, index) => {
    voice({ freq, dur: 0.34, slide: freq * 0.82, type: "sine", vol: 0.07, delay: index * 0.15, attack: 0.02 });
  });
}

function clearSting() {
  [C5, E5, G5, C6, E6].forEach((freq, index) => {
    voice({ freq, dur: 0.48, type: "sine", vol: 0.065, harm: 0.38, delay: index * 0.09 });
  });
}

function chompSting(chain) {
  const root = [C5, E5, G5, C6][Math.min(chain, 3)];
  voice({ freq: root, dur: 0.22, type: "sine", vol: 0.07, harm: 0.45, attack: 0.005 });
  voice({ freq: root * 1.5, dur: 0.28, type: "triangle", vol: 0.04, delay: 0.04 });
}

function fruitSting() {
  [349.23, A4, C5, E5, G5].forEach((freq, index) => {
    voice({ freq, dur: 0.5, type: "triangle", vol: 0.05, harm: 0.16, delay: index * 0.042 });
  });
}

function extraLifeSting() {
  [C5, E5, G5, C6].forEach((freq, index) => {
    voice({ freq, dur: 0.36, type: "sine", vol: 0.07, harm: 0.4, delay: index * 0.08 });
  });
}

function startSting() {
  [A4, C5, E5, A4 * 2].forEach((freq, index) => {
    voice({ freq, dur: 0.34, type: "sine", vol: 0.06, harm: 0.25, delay: index * 0.1 });
  });
}

function flushBest() {
  if (!bestDirty) return;
  bestDirty = false;
  saveSetting(bestKey(), String(best));
}

function setMuted(next) {
  muted = next;
  if(audio.master)audio.master.gain.setTargetAtTime(muted?0:.95,audio.ctx.currentTime,.012);
  muteBtn.textContent = muted ? "Sound off" : "Sound on";
  muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
  saveSetting(MUTE_KEY, muted ? "1" : "0");
  if (!muted && audio.ctx && audio.ctx.state === "suspended") audio.ctx.resume();
  tickMusic();
}

function resetGrid() {
  MAZE_ROWS=CIRCUITS[(level-1)%CIRCUITS.length];
  skin=sectors[(level-1)%sectors.length];
  document.body?.style.setProperty("--lit",skin[1]);
  NAV=buildNavigation();
  routeCache.clear();
  backdrop=null;
  grid = MAZE_ROWS.map((row) => row.split(""));
  pelletsLeft = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (grid[r][c] === "." || grid[r][c] === "o") pelletsLeft++;
    }
  }
  total=pelletsLeft;
  pelletsEaten = 0;
  fruit = null;
  fruitSpawned = false;
}

function cellCenter(c, r) {
  return { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
}

function placeActors() {
  chain=chainTime=dashTime=warning=0;
  charge=24;
  sparks=[];trail=[];
  const start = cellCenter(9, 22);
  player.x = start.x;
  player.y = start.y;
  player.dir = LEFT;
  clearInput();
  lifeTime = 0;
  lifePelletsStart = pelletsEaten;
  player.acc = 0;
  player.moving = false;
  const outside = cellCenter(door.c, door.r - 1);
  ghosts.forEach((ghost, index) => {
    const spot = index === 0 ? outside : cellCenter(ghost.home.c, ghost.home.r);
    ghost.x = spot.x;
    ghost.y = spot.y;
    ghost.acc = 0;
    ghost.penTimer = 0;
    resetOpponentPlan(ghost);
    if (index === 0) {
      ghost.mode = phase;
      ghost.dir = LEFT;
    } else {
      ghost.mode = "house";
      ghost.dir = index % 2 === 0 ? RIGHT : LEFT;
    }
  });
}

function addScore(points) {
  score += points;
  if (!extraAwarded && score >= 10000) {
    extraAwarded = true;
    lives += 1;
    renderLives();
    extraLifeSting();
    setStatus("Extra life");
  }
  if (score > best) {
    best = score;
    bestDirty = true;
  }
  hud();
}

function atCenter(actor) {
  return mod(actor.x, TILE) === TILE / 2 && mod(actor.y, TILE) === TILE / 2;
}

function tileOf(actor) {
  return {
    c: mod(Math.round((actor.x - TILE / 2) / TILE), COLS),
    r: Math.round((actor.y - TILE / 2) / TILE),
  };
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function passable(c, r, actor) {
  if (r < 0 || r >= ROWS) return false;
  c = mod(c, COLS);
  const tile = grid[r][c];
  if (tile === "#" || tile === " " || tile == null) return false;
  if (tile === "-" || tile === "H") {
    if (!actor || actor.kind !== "ghost") return false;
    return actor.mode === "house" || actor.mode === "leave" || actor.mode === "eyes";
  }
  if (actor && actor.kind === "ghost" && actor.mode === "house") return false;
  return true;
}

function canStep(actor, dir) {
  const { c, r } = tileOf(actor);
  return passable(c + VX[dir], r + VY[dir], actor);
}

function canLeave(ghost) {
  // Only active play counts. After losing a life, allow time to find a route again.
  const scale = DIFFICULTIES[difficulty].releaseScale;
  return ghost.penTimer <= 0 && (pelletsEaten - lifePelletsStart >= Math.ceil(ghost.releaseDots * scale) ||
    lifeTime >= ghost.releaseTime * scale);
}

function speedOf(actor) {
  const mul = Math.min(1.35, 1 + (level - 1) * 0.05);
  if (actor.kind === "player") return 2.65 * mul * (dashTime>0?1.8:1);
  if (actor.mode === "eyes") return 3.7;
  if (actor.mode === "frightened") return 1.45;
  if (actor.mode === "house") return 1.25;
  return 2.25 * mul * DIFFICULTIES[difficulty].ghostSpeed;
}

function latestHeldDir() {
  let latest = null;
  for (const dir of heldInputs.values()) latest = dir;
  return latest;
}

function clearInput() {
  heldInputs.clear();
  player.nextDir = null;
  turnBuffer = 0;
}

function queuedTurn() {
  return turnBuffer > 0 && player.nextDir != null ? player.nextDir : latestHeldDir();
}

function applyPlayerTurn() {
  const dir = queuedTurn();
  if (dir == null) return;
  // Reverse at any pixel. Every other turn happens on its actual tile center;
  // input never moves the actor or grants free travel distance.
  if (dir !== player.dir && dir !== OPP[player.dir] &&
      !(atCenter(player) && canStep(player, dir))) return;
  player.dir = dir;
  player.nextDir = null;
  turnBuffer = 0;
}

function nudge(actor) {
  if (actor.kind === "player") applyPlayerTurn();
  if (atCenter(actor)) {
    onCenter(actor);
    if (!canStep(actor, actor.dir)) return false;
  }
  actor.x += VX[actor.dir];
  actor.y += VY[actor.dir];
  if (actor.x < 0) actor.x += WIDTH;
  if (actor.x >= WIDTH) actor.x -= WIDTH;
  return true;
}

function stepActor(actor, dt) {
  actor.acc += speedOf(actor) * Math.min(dt, 0.05) * 60;
  let moved = false;
  let guard = 0;
  while (actor.acc >= 1 && guard++ < 8) {
    if (!nudge(actor)) {
      actor.acc = 0;
      break;
    }
    actor.acc -= 1;
    moved = true;
  }
  return moved;
}

function onCenter(actor) {
  if (actor.kind === "player") {
    return;
  }
  steerGhost(actor);
}

function steerGhost(ghost) {
  const { c, r } = tileOf(ghost);
  if (ghost.mode === "house") {
    if (canLeave(ghost)) {
      if (c !== door.c) ghost.dir = c < door.c ? RIGHT : LEFT;
      else {
        ghost.mode = "leave";
        ghost.dir = UP;
      }
      return;
    }
    if (!canStep(ghost, ghost.dir)) ghost.dir = OPP[ghost.dir];
    return;
  }

  if (ghost.mode === "leave") {
    const tile = grid[r][c];
    if (tile !== "H" && tile !== "-" && r < door.r) ghost.mode = phase;
    else {
      if (c < door.c) ghost.dir = RIGHT;
      else if (c > door.c) ghost.dir = LEFT;
      else ghost.dir = UP;
      if (!canStep(ghost, ghost.dir)) ghost.dir = OPP[ghost.dir];
      return;
    }
  }

  if (ghost.mode === "eyes") {
    if (grid[r][c] === "H") {
      ghost.mode = "house";
      ghost.penTimer = 0.9;
      ghost.dir = LEFT;
      return;
    }
    if (c === door.c && (r === door.r || r === door.r - 1)) {
      ghost.dir = DOWN;
      return;
    }
  }

  const all = [RIGHT, DOWN, LEFT, UP].filter(dir => canStep(ghost, dir));
  const forward = all.filter(dir => dir !== OPP[ghost.dir]);
  const options = ghost.mode === "eyes" ? all : (forward.length ? forward : all);
  if (!options.length) return;
  if (ghost.mode === "frightened") {
    ghost.planMode = null;
    const here = navCell(tileOf(player));
    const distances = distanceField(here);
    const flee = Math.random() < DIFFICULTIES[difficulty].flee;
    ghost.dir = flee && distances
      ? rankRoutes(ghost, options, distances, true)[0]
      : options[Math.floor(Math.random() * options.length)];
    return;
  }

  if (ghost.mode === "eyes") {
    ghost.planMode = null;
    const field = distanceField(navCell({ c: door.c, r: door.r - 1 }));
    ghost.dir = rankRoutes(ghost, options, field)[0];
    return;
  }

  const target = opponentTarget(ghost);
  const ranked = rankRoutes(ghost, options, distanceField(target));
  // Lower difficulty sometimes chooses a legal, non-optimal route.
  // Do not roll on straight corridors or alter the returning-eye route.
  ghost.dir = ranked.length > 1 && Math.random() < DIFFICULTIES[difficulty].detour
    ? ranked[1 + Math.floor(Math.random() * (ranked.length - 1))]
    : ranked[0];
}

function navCell({ c, r }) {
  return r < 0 || r >= ROWS ? -1 : r * COLS + mod(c, COLS);
}

function cellFromNav(id) {
  return { c: id % COLS, r: Math.floor(id / COLS) };
}

function buildNavigation() {
  const n = ROWS * COLS;
  const links = Array(n).fill(null);
  const floor = id => id >= 0 && id < n && ".o+".includes(MAZE_ROWS[Math.floor(id / COLS)][id % COLS]);
  const cells = [];
  for (let id = 0; id < n; id++) {
    if (!floor(id)) continue;
    cells.push(id);
    const { c, r } = cellFromNav(id);
    links[id] = [RIGHT, DOWN, LEFT, UP].map(dir => navCell({c: c + VX[dir], r: r + VY[dir]})).filter(floor);
  }
  return { links, cells, junctions: cells.filter(id => links[id].length >= 3) };
}

function distanceField(target) {
  if (!NAV.links[target]) return null;
  if (routeCache.has(target)) return routeCache.get(target);
  const field = new Int16Array(ROWS * COLS).fill(-1);
  const queue = [target];
  field[target] = 0;
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const neighbor of NAV.links[id]) {
      if (field[neighbor] >= 0) continue;
      field[neighbor] = field[id] + 1;
      queue.push(neighbor);
    }
  }
  routeCache.set(target, field);
  return field;
}

function pathLength(field, id) {
  const distance = field?.[id];
  return distance >= 0 ? distance : Infinity;
}

function rankRoutes(ghost, options, field, flee = false) {
  const {c,r} = tileOf(ghost);
  const rank = dir => {
    const distance = pathLength(field, navCell({ c:c+VX[dir], r:r+VY[dir] }));
    return distance === Infinity ? Infinity : (flee ? -distance : distance);
  };
  return options.slice().sort((a,b) => {
    const av=rank(a), bv=rank(b);
    return av === bv ? (a+ghost.id)%4-(b+ghost.id)%4 : av-bv;
  });
}

function resetOpponentPlan(ghost) {
  ghost.plan = -1;
  ghost.planUntil = 0;
  ghost.seen = -1;
  ghost.nextSight = 0;
  ghost.planMode = null;
}

function observedPlayer(ghost) {
  if (ghost.seen < 0 || lifeTime >= ghost.nextSight) {
    ghost.seen = navCell(tileOf(player));
    ghost.nextSight = lifeTime + DIFFICULTIES[difficulty].sightDelay;
  }
  return ghost.seen;
}

function pelletDensity(id) {
  const field = distanceField(id);
  let count = 0;
  for (const cell of NAV.cells) {
    const d = field[cell];
    if (d < 0 || d > 4) continue;
    const {c,r} = cellFromNav(cell);
    if (grid[r][c] === "." || grid[r][c] === "o") count++;
  }
  return count;
}

function opponentTarget(ghost) {
  if (ghost.planMode !== ghost.mode) {
    resetOpponentPlan(ghost);
    ghost.planMode = ghost.mode;
  }
  if (ghost.mode !== "chase") return navCell(ghost.scatter);
  const seen = observedPlayer(ghost);
  if (ghost.id === 0) return seen;
  const me = navCell(tileOf(ghost));
  if (ghost.plan >= 0 && ghost.plan !== me && lifeTime < ghost.planUntil) return ghost.plan;

  const fromMe = distanceField(me);
  const fromPlayer = distanceField(seen);
  const otherFields = ghosts.filter(g => g !== ghost && isDangerous(g))
    .map(g => distanceField(navCell(tileOf(g)))).filter(Boolean);
  // Replan only after arrival or a timeout. Distinct roles use real corridor
  // distances, not straight-line projections through walls.
  let best = -1;
  let bestScore = -Infinity;
  for (const id of NAV.junctions) {
    if (id === me || id === seen) continue;
    const d = pathLength(fromMe,id);
    const p = pathLength(fromPlayer,id);
    if (!Number.isFinite(d) || !Number.isFinite(p)) continue;
    const occupied = ghosts.some(g => g !== ghost && g.mode === "chase" && g.plan === id);
    const spread = Math.min(12, ...otherFields.map(f => pathLength(f,id)));
    let value;
    if (ghost.id === 1) {
      // Gatekeeper: circulate through nearby intersections ahead of pursuit.
      value = -Math.abs(p - 5) * 2.5 - d * 0.6;
    } else if (ghost.id === 2) {
      // Harvester: guard the areas with the densest remaining collectibles.
      value = pelletDensity(id) * 1.5 - d * 0.45 - p * 0.08;
    } else {
      // Scout: cover routes that the rest of the group is neglecting.
      value = spread * 1.5 - Math.abs(p - 9) * 0.75 - d * 0.35;
    }
    if (occupied) value -= 12;
    if (id === ghost.plan) value -= 3;
    if (value > bestScore) { bestScore=value;best=id; }
  }
  ghost.plan = best >= 0 ? best : seen;
  ghost.planUntil = lifeTime + DIFFICULTIES[difficulty].planTime + ghost.id * .17;
  return ghost.plan;
}

function queueDir(dir) {
  if (state !== "play" && state !== "ready") return;
  player.nextDir = dir;
  turnBuffer = TURN_BUFFER_SECONDS;
  if (state === "play") applyPlayerTurn();
}

function pressDir(dir, source = dir) {
  if (state !== "play" && state !== "ready") return;
  // Auto-repeat and duplicate bindings must not steal priority from a newer key.
  if (heldInputs.has(source)) return;
  heldInputs.set(source, dir);
  queueDir(dir);
}

function releaseDir(dir, source = dir) {
  if (!heldInputs.has(source)) return;
  const wasLatest = [...heldInputs.keys()].at(-1) === source;
  heldInputs.delete(source);
  const remaining = latestHeldDir();
  if (wasLatest && remaining != null && remaining !== dir) queueDir(remaining);
}

function eatAt(actor) {
  const base = tileOf(actor);
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = base.r + dr;
      const c = mod(base.c + dc, COLS);
      if (r < 0 || r >= ROWS) continue;
      const tile = grid[r][c];
      if (tile !== "." && tile !== "o") continue;
      const center = cellCenter(c, r);
      if (dist(actor.x, actor.y, center.x, center.y) > 10) continue;
      grid[r][c] = "+";
      pelletsLeft--;
      pelletsEaten++;
      const before=multi();
      chain++;longest=Math.max(chain,longest);chainTime=kit===3?2.45:1.65;charge=Math.min(24,charge+1);
      burst(center.x,center.y,tile==="o"?skin[1]:"#ffcf6f",tile==="o"?24:3);
      if(multi()>before){
        floaters.push({x:center.x,y:center.y-14,text:"×"+multi(),life:.8});
        voice({freq:440,slide:440+multi()*154,dur:.23,vol:.08});
      }
      if (tile === "o") {
        addScore(50*multi());
        frighten();
        powerSting();
      } else {
        addScore(10*multi());
        munch();
      }
      if (pelletsLeft <= 0) {
        state = "win";
        addScore(500*multi());
        winLeft = 1.7;
        setStatus(`Level ${level} cleared`);
        clearSting();
        flushBest();
        return;
      }
    }
  }
}

function frighten() {
  frightLeft = Math.max(2.4, 6 - (level - 1) * 0.35) * DIFFICULTIES[difficulty].powerTime+(kit===2?2:0);
  frightChain = 0;
  for (const ghost of ghosts) {
    if (ghost.mode === "chase" || ghost.mode === "scatter" || ghost.mode === "frightened") {
      ghost.mode = "frightened";
      resetOpponentPlan(ghost);
      ghost.dir = OPP[ghost.dir];
    } else if (ghost.mode === "leave") {
      const { c, r } = tileOf(ghost);
      const tile = grid[r][c];
      if (tile !== "H" && tile !== "-") {
        ghost.mode = "frightened";
        resetOpponentPlan(ghost);
        ghost.dir = OPP[ghost.dir];
      }
    }
  }
}

function isDangerous(ghost) {
  if (ghost.mode === "chase" || ghost.mode === "scatter") return true;
  if (ghost.mode !== "leave") return false;
  const { c, r } = tileOf(ghost);
  const tile = grid[r][c];
  return tile !== "H" && tile !== "-";
}

function catchGhosts() {
  const touching = ghosts.filter((ghost) => dist(player.x, player.y, ghost.x, ghost.y) <= TILE * 0.62);
  if (!dashTime && touching.some(isDangerous)) {
    burst(player.x,player.y,"#ff8153",44);
    chain=chainTime=0;
    state = "die";
    deathT = 0;
    deathSting();
    return;
  }
  for (const ghost of touching) {
    if (ghost.mode !== "frightened") continue;
    const points = 200 * 2 ** frightChain;
    frightChain++;
    addScore(points);
    ghost.mode = "eyes";
    resetOpponentPlan(ghost);
    floaters.push({ x: ghost.x, y: ghost.y, text: String(points), life: 1 });
    burst(ghost.x,ghost.y,ghost.color,18);
    chompSting(frightChain - 1);
  }
}

function eatFruit() {
  if (!fruit) return;
  const center = cellCenter(fruit.c, fruit.r);
  if (dist(player.x, player.y, center.x, center.y) > 12) return;
  const points = [100, 300, 500, 700, 1000][Math.min(level - 1, 4)];
  addScore(points);
  floaters.push({ x: center.x, y: center.y, text: String(points), life: 1 });
  fruit = null;
  charge=24;
  burst(center.x,center.y,"#ff5899",28);
  fruitSting();
}

function dist(ax, ay, bx, by) {
  let dx = ax - bx;
  if (dx > WIDTH / 2) dx -= WIDTH;
  if (dx < -WIDTH / 2) dx += WIDTH;
  return Math.hypot(dx, ay - by);
}

function advancePhase() {
  phaseIndex = Math.min(phaseIndex + 1, PHASES.length - 1);
  phase = PHASES[phaseIndex][0];
  phaseLeft = PHASES[phaseIndex][1];
  for (const ghost of ghosts) {
    if (ghost.mode === "chase" || ghost.mode === "scatter") {
      ghost.mode = phase;
      resetOpponentPlan(ghost);
      ghost.dir = OPP[ghost.dir];
    }
  }
}

function updatePlay(dt) {
  lifeTime += dt;
  if (frightLeft > 0) {
    frightLeft -= dt;
    if (frightLeft <= 0) {
      frightLeft = 0;
      frightChain = 0;
      for (const ghost of ghosts) {
        if (ghost.mode === "frightened") ghost.mode = phase;
      }
    }
  } else {
    phaseLeft -= dt;
    if (phaseLeft <= 0) advancePhase();
  }

  for (const ghost of ghosts) {
    if (ghost.penTimer > 0) ghost.penTimer -= dt;
  }

  player.moving = stepActor(player, dt);
  turnBuffer = Math.max(0, turnBuffer - dt);
  if (turnBuffer === 0) player.nextDir = null;
  if (state !== "play") return;
  eatAt(player);
  if (state !== "play") return;

  if (!fruitSpawned && pelletsEaten >= 70) {
    fruitSpawned = true;
    fruit = { c: 9, r: 20, t: 9 };
  }
  if (fruit) {
    fruit.t -= dt;
    if (fruit.t <= 0) fruit = null;
    else eatFruit();
  }

  for (const ghost of ghosts) stepActor(ghost, dt);
  if (state !== "play") return;
  catchGhosts();

  for (const floater of floaters) {
    floater.life -= dt;
    floater.y -= 18 * dt;
  }
  floaters = floaters.filter((floater) => floater.life > 0);
}

function finishDeath() {
  lives -= 1;
  renderLives();
  flushBest();
  if (lives <= 0) {
    state = "over";
    showOverlay("Game over", `Score ${pad(score)} · Sector ${level} · Best chain ${longest}`, "Play again");
    setStatus(`Game over. Score ${score}.`);
    return;
  }
  phase = "scatter";
  phaseIndex = 0;
  phaseLeft = PHASES[0][1];
  frightLeft = 0;
  frightChain = 0;
  placeActors();
  state = "ready";
  readyLeft = 1.6;
  setStatus("Ready");
}

let kit=0, longest=0;
function chooseKit(){
  state="kit";
  clearInput();
  showOverlay("Gear up", "Choose one upgrade for "+sectors[level%4][0]+".", "");
  ui("eyebrow").textContent="Sector "+level+" cleared · +"+500*multi();
  ui("kits").hidden=false;
  playBtn.hidden=true;
  setStatus("Pick your next sector upgrade with 1, 2 or 3.");
}
function equip(n){
  if(state!=="kit")return;
  kit=n;
  ui("kits").hidden=true;
  playBtn.hidden=false;
  ui("eyebrow").textContent="Neon run";
  hideOverlay();
  nextLevel();
  voice({freq:300,slide:800,dur:.32,vol:.09});
}
function nextLevel() {
  floaters=[];
  level += 1;
  phase = "scatter";
  phaseIndex = 0;
  phaseLeft = PHASES[0][1];
  frightLeft = 0;
  frightChain = 0;
  resetGrid();
  placeActors();
  state = "ready";
  readyLeft = 1.7;
  hud();
  flushBest();
  setStatus(`Level ${level}`);
}

function update(dt) {
  effects(dt);
  if (state === "ready") {
    readyLeft -= dt;
    if (readyLeft <= 0) {
      state = "play";
      setStatus(`Level ${level}`);
    }
    return;
  }
  if (state === "die") {
    deathT += dt / 1.05;
    if (deathT >= 1) finishDeath();
    return;
  }
  if (state === "win") {
    winLeft -= dt;
    if (winLeft <= 0) chooseKit();
    return;
  }
  if (state === "play") updatePlay(dt);
  if (state === "menu") player.moving = true;
}

const sectors = [
  ["Ion Harbor","#55e9ff","#294dbe","#131f52"],
  ["Jade Relay","#6effba","#007d80","#103440"],
  ["Orchid Rift","#e89bff","#883aca","#321554"],
  ["Solar Forge","#ffaf67","#dc395c","#501935"]
];
let skin=sectors[0], backdrop=null, total=0, chain=0, chainTime=0, charge=24, dashTime=0, sparks=[], trail=[], warning=0;
const ui=id=>document.getElementById(id);
function meter(id,ratio){ui(id).style.width=Math.max(0,Math.min(100,100*ratio))+"%"}
function multi(){return Math.min(kit===3?7:5,1+Math.floor(chain/8))}
function syncPanel(){
  ui("sector").textContent=skin[0];
  ui("kit").textContent=["","Slipstream","Reactor","Overclock"][kit];
  ui("remaining").textContent=pelletsLeft+" sparks left";
  meter("progress",1-pelletsLeft/Math.max(1,total));
  meter("charge",charge/24);
  ui("dash").textContent=dashTime>0?"Phasing":charge>=24?"Dash ready":charge+" / 24";
  ui("dash").disabled=state!=="play"||charge<24||dashTime>0;
  ui("combo").textContent="×"+multi();
  ui("pause").textContent=state.startsWith("pause")?"Resume":"Pause";
  ui("pause").disabled=!["ready","play","pause-play","pause-ready"].includes(state);
  ui("power").textContent=frightLeft>0?"Surge "+frightLeft.toFixed(1)+"s":chain?chain+" in a row":"8 sparks per boost";
  meter("chainbar",chainTime/(kit===3?2.45:1.65));
}
function burst(x,y,color,count=10){
  if(reduceMotion)return;
  for(let i=0;i<count;i++){
    const a=Math.random()*6.283,v=20+Math.random()*75;
    sparks.push({x,y,color,vx:Math.cos(a)*v,vy:Math.sin(a)*v,t:.18+Math.random()*.26});
  }
  if(sparks.length>120)sparks.splice(0,sparks.length-120);
}
function dash(){
  if(state!=="play"||charge<24||dashTime>0)return;
  charge=0;dashTime=kit===1?.9:.56;
  burst(player.x,player.y,skin[1],22);
  voice({freq:120,slide:940,type:"sawtooth",filter:1300,dur:.28,vol:.065,attack:.01});
  voice({freq:280,slide:52,dur:.42,vol:.13});
  syncPanel();
}
function effects(dt){
  if(state.startsWith("pause"))return;
  for(const p of sparks){p.x+=p.vx*dt;p.y+=p.vy*dt;p.t-=dt}
  sparks=sparks.filter(p=>p.t>0);
  for(const p of trail)p.t-=dt;
  trail=trail.filter(p=>p.t>0);
  if(state!=="play")return;
  if(!reduceMotion&&player.moving)trail.push({x:player.x,y:player.y,t:dashTime>0?.24:.12,color:dashTime>0?skin[1]:"#ff9935"});
  dashTime=Math.max(0,dashTime-dt);
  chainTime=Math.max(0,chainTime-dt);
  if(!chainTime)chain=0;
  warning-=dt;
  if(warning<=0&&frightLeft<=0&&!dashTime&&ghosts.some(g=>isDangerous(g)&&dist(g.x,g.y,player.x,player.y)<62)){
    warning=.62;
    voice({freq:100,slide:58,dur:.2,vol:.105});
    voice({freq:86,slide:54,dur:.16,vol:.07,delay:.14});
  }
}
function disc(c,x,y,r,color){
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
}
function box(c,x,y,w,h,r,color){
  c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;c.fill();
}
function path(c,pts,color){
  c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle=color;c.fill();
}
function ring(c,x,y,r,color,width=1){
  c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.stroke()
}
function paintCircuit(c){
  const [,lit,edge,body]=skin;
  c.fillStyle="#050a1c";c.fillRect(0,0,WIDTH,HEIGHT);
  for(let i=0;i<450;i++)disc(c,(i*83.73)%WIDTH,(i*i*3.71)%HEIGHT,.5,"#8bbaff44");
  // Layered, joined rails keep corridor edges clear at intersections.
  const wall=(x,y)=>MAZE_ROWS[y]?.[x]==="#";
  function traces(size,color,offset){
    c.beginPath();c.lineWidth=size;c.lineCap="round";c.strokeStyle=color;
    for(let r=0;r<ROWS;r++)for(let col=0;col<COLS;col++){
      if(!wall(col,r))continue;
      const x=12+col*24,y=12+r*24+offset;
      c.moveTo(x,y);c.lineTo(x+.05,y);
      if(wall(col+1,r)){c.moveTo(x,y);c.lineTo(x+24,y)}
      if(wall(col,r+1)){c.moveTo(x,y);c.lineTo(x,y+24)}
      if(wall(col+1,r)&&wall(col,r+1)&&wall(col+1,r+1)){c.fillStyle=color;c.fillRect(x,y,24,24)}
    }c.stroke();
  }
  traces(23,"#000318",2);traces(21,edge,1);traces(19,lit,-.5);traces(17,body,0);traces(13,"#0a1029",1);
  traces(1.2,edge+"66",0);
  for(let r=0;r<ROWS;r++)for(let col=0;col<COLS;col++){
    if(wall(col,r)&&(col*3+r*5)%7===0)disc(c,12+col*TILE,12+r*TILE,1.7,lit+"88");
  }
  const d=cellCenter(door.c,door.r);
  box(c,d.x-11,d.y-2,22,4,2,"#ff6395");
  for(const x of [3,WIDTH-3])for(let j=-1;j<2;j++)box(c,x-1,13.5*TILE+j*7-2,2,4,1,lit);
}
function drawMaze(){
  if(!backdrop){
    backdrop=document.createElement("canvas");backdrop.width=WIDTH*2;backdrop.height=HEIGHT*2;
    const c=backdrop.getContext("2d");c.scale(2,2);paintCircuit(c);
  }
  ctx.drawImage(backdrop,0,0,WIDTH,HEIGHT);
  for(const id of NAV.cells){
    const {c,r}=cellFromNav(id),x=c*TILE+12,y=r*TILE+12,t=grid[r][c];
    if(t==="."){
      disc(ctx,x,y,4,"#ffb64625");disc(ctx,x,y,2.3,"#ffd981");disc(ctx,x-.5,y-.5,1.2,"#fffce0");
    } else if(t==="o"){
      const pulse=reduceMotion?0:Math.sin(anim*5);
      ring(ctx,x,y,9+pulse,skin[1],1.4);disc(ctx,x,y,7,skin[1]+"55");
      path(ctx,[[x,y-7],[x+5,y],[x,y+7],[x-5,y]],"#eaffff");
    }
  }
  if(fruit){
    const {x,y}=cellCenter(fruit.c,fruit.r);
    ring(ctx,x,y,11,"#ff5497");path(ctx,[[x-9,y-4],[x-4,y-9],[x+4,y-9],[x+9,y-4],[x,y+9]],"#ff4480");
    path(ctx,[[x-5,y-4],[x,y-8],[x+3,y-4],[x,y+4]],"#ffd5eb");
    ctx.fillStyle="white";ctx.textAlign="center";ctx.font="bold 9px monospace";ctx.fillText(Math.ceil(fruit.t)+"s",x,y-13);
  }
}
function wrapped(x,y,fn){
  ctx.save();ctx.translate(x,y);fn();ctx.restore();
  if(x<16||x>WIDTH-16){ctx.save();ctx.translate(x+(x<16?WIDTH:-WIDTH),y);fn();ctx.restore()}
}
function drawPilot(){
  if(state==="die"&&deathT>.8)return;
  wrapped(player.x,player.y,()=>{
    const k=state==="die"?Math.max(.01,1-deathT):1;
    ctx.scale(k,k);
    if(dashTime>0||frightLeft>0)ring(ctx,0,0,13,dashTime?skin[1]:"#ffc354",2);
    const dx=VX[player.dir]*2,dy=VY[player.dir]*2;
    const bounce=reduceMotion||!player.moving?0:Math.sin(anim*20);
    ctx.translate(0,bounce);
    disc(ctx,0,1,11,"#ff9b243b");
    path(ctx,[[-10,-2],[-11,-12],[-3,-7],[3,-7],[11,-12],[10,-2],[9,5],[0,11],[-9,5]],"#ff8628");
    path(ctx,[[-8,-4],[-8,-9],[-4,-5],[4,-5],[8,-9],[8,-4],[10,1],[0,8],[-10,1]],"#ffca52");
    path(ctx,[[-10,1],[-3,3],[0,1],[3,3],[10,1],[0,10]],"#fff4cc");
    box(ctx,-8+dx*.5,-5+dy*.6,16,8,4,"#23182f");
    for(const x of [-4,4])box(ctx,x-1+dx*.7,-3+dy*.6,2.4,4,1,"#f9ffff");
    disc(ctx,0,5,1.6,"#392035");
  });
}
function drawBot(g){
  if(state==="die")return;
  wrapped(g.x,g.y,()=>{
    const scared=g.mode==="frightened",color=scared?"#82caff":g.color;
    if(g.mode==="eyes"){ring(ctx,0,0,5,color,2);disc(ctx,0,0,2,"white");return}
    if(!reduceMotion)ctx.translate(0,Math.sin(anim*6+g.id)*.8);
    disc(ctx,0,0,12,color+"25");
    const shell=[
      [[-11,1],[-6,-9],[6,-9],[11,1],[5,9],[-5,9]],
      [[0,-12],[11,0],[0,12],[-11,0]],
      [[-11,-8],[11,-8],[9,8],[4,10],[-4,10],[-9,8]],
      [[-11,-4],[-5,-4],[0,-12],[5,-4],[11,-4],[7,9],[-7,9]]
    ];
    path(ctx,shell[g.id],color);
    box(ctx,-8,-4,16,9,4,"#10142e");
    disc(ctx,VX[g.dir]*3,VY[g.dir]*2,3.1,scared?"#fff":color);
    disc(ctx,VX[g.dir]*3-.7,VY[g.dir]*2-.7,1.4,"white");
    if(scared)ring(ctx,0,0,12,frightLeft<1.8?"#ffcf57":"#93eaff",1.4);
  });
}
function draw(){
  drawMaze();
  for(const p of trail)disc(ctx,p.x,p.y,Math.min(8,p.t*44),p.color+"66");
  ghosts.forEach(drawBot);drawPilot();
  for(const p of sparks){ctx.globalAlpha=Math.min(1,p.t*5);disc(ctx,p.x,p.y,1.7,p.color)}
  ctx.globalAlpha=1;ctx.textAlign="center";
  for(const f of floaters){
    ctx.font="900 13px system-ui";ctx.lineWidth=3;ctx.strokeStyle="#03091a";
    const x=Math.max(32,Math.min(WIDTH-32,f.x));
    ctx.strokeText(f.text,x,f.y);ctx.fillStyle="#fff6c5";ctx.fillText(f.text,x,f.y)
  }
  if(state==="ready"||state==="win"){
    box(ctx,86,252,284,65,14,"#090e24f5");ctx.fillStyle=skin[1];ctx.font="900 20px system-ui";
    ctx.fillText(state==="win"?"SECTOR CLEAR":skin[0].toUpperCase(),228,279);
    ctx.font="bold 12px monospace";ctx.fillStyle="white";
    ctx.fillText(state==="win"?"NEXT  /  "+sectors[level%4][0].toUpperCase():"GET READY  •  "+Math.ceil(readyLeft),228,300)
  }
}
function fit(){
  const narrow=window.matchMedia("(max-width:800px), (pointer:coarse) and (orientation:portrait)").matches;
  const scale=Math.min((window.innerWidth*(narrow?1:.55)-(narrow?14:26))/WIDTH,(window.innerHeight-(narrow?195:36))/HEIGHT);
  const w=Math.max(230,Math.floor(WIDTH*scale)),h=Math.round(w*HEIGHT/WIDTH);
  const dpr=Math.min(2,window.devicePixelRatio||1);
  canvas.style.width=w+"px";canvas.style.height=h+"px";canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  ctx.setTransform(canvas.width/WIDTH,0,0,canvas.height/HEIGHT,0,0);
}
function startGame() {
  kit=longest=0;
  score = 0;
  lives = DIFFICULTIES[difficulty].lives;
  level = 1;
  extraAwarded = false;
  phase = "scatter";
  phaseIndex = 0;
  phaseLeft = PHASES[0][1];
  frightLeft = 0;
  frightChain = 0;
  floaters = [];
  resetGrid();
  placeActors();
  state = "ready";
  readyLeft = 1.7;
  deathT = 0;
  hideOverlay();
  hud();
  renderLives();
  startSting();
  setStatus("Ready");
}

function togglePause() {
  if (state === "play" || state === "ready") {
    state = state === "play" ? "pause-play" : "pause-ready";
    clearInput();
    showOverlay("Paused", "The maze is holding still.", "Resume");
    setStatus("Paused");
    flushBest();
    return;
  }
  if (state === "pause-play" || state === "pause-ready") resume();
}

function resume() {
  state = state === "pause-ready" ? "ready" : "play";
  hideOverlay();
  setStatus(state === "ready" ? "Ready" : `Level ${level}`);
}

function onKeyDown(event) {
  if(state==="kit" && /^Digit[123]$/.test(event.code) && !event.repeat){
    event.preventDefault();equip(Number(event.code.slice(-1)));return;
  }
  // Let native controls handle keyboard input while focused.
  if (event.target === difficultySelect) return;
  if ((event.code === "Enter" || event.code === "Space") &&
      event.target && typeof event.target.closest === "function" && event.target.closest("button")) return;
  if (event.code==="Space" && state==="play"){
    event.preventDefault();if(!event.repeat)dash();return;
  }
  if (event.repeat) {
    if (KEY_DIR[event.code] != null) event.preventDefault();
    return;
  }
  if (KEY_DIR[event.code] != null) {
    event.preventDefault();
    unlockAudio();
    if (state === "menu" || state === "over") startGame();
    if (state === "pause-play" || state === "pause-ready") return;
    pressDir(KEY_DIR[event.code], event.code);
    return;
  }
  if (event.code === "Enter" || event.code === "Space") {
    event.preventDefault();
    unlockAudio();
    if (state === "menu" || state === "over") startGame();
    else if (state === "pause-play" || state === "pause-ready") resume();
    else if (state === "ready") readyLeft = 0;
    return;
  }
  if (event.code === "KeyP" || event.code === "Escape") {
    event.preventDefault();
    if (state !== "menu" && state !== "over" && state !== "die" && state !== "win") togglePause();
    return;
  }
  if (event.code === "KeyM") setMuted(!muted);
}

function onKeyUp(event) {
  if (KEY_DIR[event.code] != null) releaseDir(KEY_DIR[event.code], event.code);
}

function bindDpad() {
  for (const button of document.querySelectorAll("#dpad button")) {
    const dir = Number(button.dataset.dir);
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      unlockAudio();
      if (state === "menu" || state === "over") startGame();
      pressDir(dir, button);
    });
    const release = () => releaseDir(dir, button);
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("pointerleave", release);
  }
}

let swipe = null;
canvas.addEventListener("pointercancel", () => { swipe = null; });
canvas.addEventListener("pointerdown", (event) => {
  swipe = { x: event.clientX, y: event.clientY };
});
canvas.addEventListener("pointerup", (event) => {
  if (!swipe) return;
  const dx = event.clientX - swipe.x;
  const dy = event.clientY - swipe.y;
  swipe = null;
  if (Math.hypot(dx, dy) < 24) return;
  unlockAudio();
  if (state === "menu" || state === "over") startGame();
  queueDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? RIGHT : LEFT) : dy > 0 ? DOWN : UP);
});

difficultySelect.addEventListener("change", () => setDifficulty(difficultySelect.value));

for(const n of [1,2,3])ui("kit"+n).addEventListener("click",()=>equip(n));
ui("dash").addEventListener("click",()=>{dash();ui("dash").blur?.()});
ui("pause").addEventListener("click",()=>{togglePause();ui("pause").blur?.()});
playBtn.addEventListener("click", () => {
  unlockAudio();
  if (state === "pause-play" || state === "pause-ready") resume();
  else startGame();
});
muteBtn.addEventListener("click", () => {
  unlockAudio();
  setMuted(!muted);
  muteBtn.blur?.();
});
window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("resize", fit);
bindDpad();

setDifficulty(loadSetting(DIFFICULTY_KEY, "normal"));
setMuted(loadSetting(MUTE_KEY, "0") === "1");
resetGrid();
placeActors();
fit();
hud();
renderLives();
showOverlay("Muncher", "Collect every gold spark. Chain them for up to 5× points. Crystals let you hunt the bots. Dash through danger.", "Start run");
setStatus("Muncher. Press Play.");

syncPanel();
let panelTime=0;
let last = performance.now();
let simLag = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (!state.startsWith("pause")) anim += dt;
  simLag += dt;
  let steps = 0;
  while (simLag >= 1 / 60 && steps < 3) {
    update(1 / 60);
    simLag -= 1 / 60;
    steps += 1;
  }
  // Keep sub-step remainder so 30/60/144 Hz displays share the same simulation pace.
  tickMusic();
  if (bestDirty && now - lastBestFlush > 2500) {
    lastBestFlush = now;
    flushBest();
  }
  if(now>=panelTime){syncPanel();panelTime=now+65}
  draw();
  requestAnimationFrame(frame);
}
window.addEventListener("pagehide", flushBest);
function suspendInput() {
  swipe = null;
  clearInput();
  if (state === "play" || state === "ready") togglePause();
}
window.addEventListener("blur", suspendInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    suspendInput();
    flushBest();
  }
});
requestAnimationFrame(frame);
