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

const BEST_KEY = "muncher-assets-best";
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

// Original Neon Run score. Render three phase-aligned stems once, then let
// the audio device clock play them. No per-frame note scheduling or reverb.
const audio = {
  ctx:null, master:null, music:null, sfx:null, mode:"off",
  buffers:null, stems:[], effects:new Set(), offset:0, started:0,
};
const SCORE_BPM=128;
const SCORE_RATE=22050;
const STEP=60/SCORE_BPM/4;
const LOOP_STEPS=128;
const hz=n=>440*2**((n-69)/12);

function renderScore(ctx){
  const size=Math.round(SCORE_RATE*STEP*LOOP_STEPS);
  const buffers=[0,1,2].map(()=>ctx.createBuffer(2,size,SCORE_RATE));
  const channels=buffers.map(b=>[b.getChannelData(0),b.getChannelData(1)]);
  let seed=0x89fd21;
  function noise(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2147483648-1}
  function mix(stem,step,duration,pan,sample){
    const start=Math.round(step*STEP*SCORE_RATE),n=Math.round(duration*SCORE_RATE);
    const [l,r]=channels[stem],lg=Math.sqrt((1-pan)/2),rg=Math.sqrt((1+pan)/2);
    for(let i=0;i<n;i++){
      const t=i/SCORE_RATE,env=Math.min(1,i/88,(n-i)/132);
      const v=sample(t)*env,j=(start+i)%size;
      l[j]+=v*lg;r[j]+=v*rg;
    }
  }
  const bass=[38,34,41,43,38,34,36,45];
  const chords=[[62,65,69,76],[58,62,65,69],[60,65,69,72],[59,62,67,74],
                [62,65,69,76],[58,62,65,72],[60,64,67,74],[61,64,69,76]];
  for(let bar=0;bar<8;bar++){
    const start=bar*16,root=bass[bar],chord=chords[bar];
    // Four-on-the-floor kick with a tight offbeat hat and snappy backbeat.
    for(let k=0;k<16;k++){
      if(k%4===0)mix(0,start+k,.17,0,t=>.26*Math.exp(-t*23)*Math.sin(2*Math.PI*(47*t+3.3*(1-Math.exp(-t*45)))));
      if(k===4||k===12)mix(0,start+k,.115,.09,t=>.09*Math.exp(-t*24)*(noise()*.72+.28*Math.sin(2*Math.PI*177*t)));
      if(k%2===0||k===15){
        let prev=0;
        mix(0,start+k,.055,k%4===2?.45:-.45,t=>{const x=noise(),y=x-prev;prev=x;return y*.028*Math.exp(-t*65)});
      }
      if([0,3,6,8,10,14].includes(k)){
        const f=hz(root+(k===6?12:k===14?7:0));
        mix(0,start+k,STEP*1.8,0,t=>{const a=2*Math.PI*f*t;return .13*Math.exp(-t*6)*(Math.sin(a)+.42*Math.sin(2*a)+.18*Math.sin(3*a))});
      }
      // Syncopated glass keys, with a distinct second phrase.
      if([2,5,7,11,15].includes(k)){
        const note=chord[([2,5,7,11,15].indexOf(k)+bar)%4]+(k===11?12:0),f=hz(note);
        mix(0,start+k,.27,k%2?.5:-.45,t=>.048*Math.exp(-t*12)*Math.sin(2*Math.PI*f*t+.65*Math.exp(-t*14)*Math.sin(4*Math.PI*f*t)));
      }
      // The chase stem adds a driving sixteenth-note pulse and percussion.
      if(k%2===1||k===6||k===14){
        const f=hz(root+12+(k%4===3?7:0));
        mix(1,start+k,.092,-.24,t=>.074*Math.exp(-t*13)*(Math.sin(2*Math.PI*f*t)+.48*Math.sin(6*Math.PI*f*t)));
      }
      if(k%4===2||k===15)mix(1,start+k,.09,.35,t=>.038*noise()*Math.exp(-t*43));
      // Crystal surge introduces an octave-bright, syncopated lead motif.
      if([0,3,5,8,12].includes(k)){
        const note=chord[([0,3,5,8,12].indexOf(k)+2)%4]+12,f=hz(note);
        mix(2,start+k,.22,.28,t=>.095*Math.exp(-t*8)*Math.sin(2*Math.PI*f*t+.6*Math.sin(2*Math.PI*f*2*t)*Math.exp(-t*10)));
      }
    }
    for(const [i,n] of chord.entries()){
      const f=hz(n-12);
      mix(0,start,STEP*15.8,(i-1.5)*.45,t=>.025*Math.min(1,t*6)*(Math.sin(2*Math.PI*f*t)+.32*Math.sin(2*Math.PI*f*1.004*t)));
    }
  }
  // Bound all stems to leave headroom for simultaneous effects.
  for(const pair of channels)for(const data of pair)
    for(let i=0;i<data.length;i++)data[i]=Math.tanh(data[i]);
  return buffers;
}
function unlockAudio(){
  if(typeof AudioContext==="undefined")return;
  ensureAudio();
  if(audio.ctx.state==="suspended")audio.ctx.resume().catch(()=>{});
}
function ensureAudio(){
  if(audio.ctx)return;
  const ctx=new AudioContext({latencyHint:"interactive"});
  const master=ctx.createGain(),music=ctx.createGain(),sfx=ctx.createGain();
  master.gain.value=muted?0:masterVolume;
  music.gain.value=musicVolume;
  sfx.gain.value=effectsVolume;
  music.connect(master);sfx.connect(master);master.connect(ctx.destination);
  Object.assign(audio,{ctx,master,music,sfx,buffers:renderScore(ctx),foley:renderFoley(ctx),loaded:0,loading:null});
  loadAssets(ctx);
}
function cancelEffects(){
  for(const node of audio.effects){try{node.stop()}catch{}}
  audio.effects.clear();
}
function stopMusic(reset=false){
  if(!audio.ctx)return;
  if(audio.stems.length){
    audio.offset=(audio.offset+Math.max(0,audio.ctx.currentTime-audio.started))%audio.buffers[0].duration;
    for(const {src,gain} of audio.stems){
      try{src.stop()}catch{}
      src.disconnect();gain.disconnect();
    }
    audio.stems=[];
  }
  if(reset)audio.offset=0;
}
function desiredMusic(){
  if(muted||!audio.ctx||document.hidden)return "off";
  if(state.startsWith("pause"))return "hold";
  if(state==="die"||state==="win"||state==="ready")return "cue";
  if(state==="menu"||state==="over"||state==="kit")return "menu";
  if(frightLeft>0)return "power";
  return phase==="chase"?"hunt":"cruise";
}
function tickMusic(){
  if(!audio.ctx)return;
  const mode=desiredMusic();
  if(mode===audio.mode)return;
  audio.mode=mode;
  if(["off","hold","cue"].includes(mode)){
    stopMusic(mode==="cue");
    if(mode!=="cue")cancelEffects();
    return;
  }
  const mix=mode==="menu"?[.55,0,0]:mode==="hunt"?[1,.95,0]:mode==="power"?[.88,.35,1]:[1,0,0];
  const now=audio.ctx.currentTime;
  if(!audio.stems.length){
    audio.started=now+.005;
    audio.stems=audio.buffers.map((buffer,i)=>{
      const src=audio.ctx.createBufferSource(),gain=audio.ctx.createGain();
      src.buffer=buffer;src.loop=true;gain.gain.value=mix[i];
      src.connect(gain);gain.connect(audio.music);
      src.start(audio.started,audio.offset);
      return {src,gain};
    });
  }else audio.stems.forEach(({gain},i)=>{
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(mix[i],now,.025);
  });
}
// Original Muncher foley palette: bubbles, rubber, glass and ceramic.
// Pre-render short, non-melodic cues once. Each gameplay event starts
// a single buffer immediately on the audio clock.
const FOLEY_STYLE="kenney-cc0-files-v1";
const SFX_FILES=Object.freeze({
  "bonus": "audio/bonus.wav",
  "capture": "audio/capture.wav",
  "clear": "audio/clear.wav",
  "combo": "audio/combo.wav",
  "crystal": "audio/crystal.wav",
  "danger": "audio/danger.wav",
  "dash": "audio/dash.wav",
  "death": "audio/death.wav",
  "equip": "audio/equip.wav",
  "life": "audio/life.wav",
  "popA": "audio/popA.wav",
  "popB": "audio/popB.wav",
  "ready": "audio/ready.wav"
});
let assetBytes=null;
let pendingStart=false;
function preloadAssets(){
  if(assetBytes||typeof fetch!=="function")return;
  assetBytes=Promise.all(Object.entries(SFX_FILES).map(async([name,path])=>{
    try{
      const response=await fetch(path);
      if(!response.ok)throw Error(response.status);
      return [name,await response.arrayBuffer()];
    }catch(err){console.warn("SFX unavailable",path,err);return [name,null]}
  }));
}
function loadAssets(ctx){
  if(typeof fetch!=="function"||typeof ctx.decodeAudioData!=="function")return;
  preloadAssets();
  audio.loading=assetBytes.then(entries=>Promise.all(entries.map(async([name,bytes])=>{
    if(!bytes)return;
    try{
      const buffer=await ctx.decodeAudioData(bytes);
      audio.foley[name]=buffer;audio.loaded++;
    }catch(err){console.warn("SFX decode failed",name,err)}
  }))).then(()=>{
    audio.loading=null;
    ui("audio-status").textContent=audio.loaded===Object.keys(SFX_FILES).length?"File assets ready":audio.loaded+" / "+Object.keys(SFX_FILES).length+" files · fallback active";
    if(pendingStart){
      pendingStart=false;playBtn.disabled=false;startGame();
    }
  });
}
let masterVolume=.88,musicVolume=.66,effectsVolume=.94;
function mixValue(key,defaultValue){
  const v=Number(loadSetting("muncher-mix-"+key,String(defaultValue)));
  return Number.isFinite(v)?Math.max(0,Math.min(1,v)):defaultValue;
}
function applyMix(){
  if(!audio.ctx)return;
  const t=audio.ctx.currentTime;
  audio.master.gain.setTargetAtTime(muted?0:masterVolume,t,.008);
  audio.music.gain.setTargetAtTime(musicVolume,t,.008);
  audio.sfx.gain.setTargetAtTime(effectsVolume,t,.008);
}

function renderFoley(ctx){
  const result={},rate=SCORE_RATE;
  function build(name,sec,level,shape){
    const n=Math.round(rate*sec),b=ctx.createBuffer(1,n,rate),d=b.getChannelData(0);
    let seed=0x315eac,soft=0,previous=0,max=0;
    for(let i=0;i<n;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const noise=seed/2147483648-1;
      soft+=.15*(noise-soft);
      const grit=noise-previous;previous=noise;
      const t=i/rate;
      const env=Math.min(1,i/28,(n-i)/100);
      d[i]=env*shape(t,noise,soft,grit);max=Math.max(max,Math.abs(d[i]));
    }
    if(max>0)for(let i=0;i<n;i++)d[i]*=level/max;
    result[name]=b;
  }
  const sin=(f,t)=>Math.sin(2*Math.PI*f*t);
  const ring=(t,f,decay)=>t<0?0:Math.min(1,t*750)*Math.exp(-decay*t)*sin(f,t);
  const bubbly=(t,f)=>Math.sin(2*Math.PI*(f*t+4*(1-Math.exp(-t*45))));
  build("popA",.061,.145,(t,n)=>Math.exp(-t*71)*(bubbly(t,370)*.8+n*.15));
  build("popB",.069,.145,(t,n)=>Math.exp(-t*62)*(bubbly(t,510)*.8+n*.12));
  build("death",.66,.29,(t,n,s,g)=>{
    // One squishy burst, rubbery wobble, then a scatter of tiny shards.
    // No descending notes, bass sweep or shooter-style explosion.
    const splat=Math.exp(-t*29)*(.7*s+.28*n+.25*sin(182,t));
    const wobble=Math.exp(-t*12)*Math.sin(2*Math.PI*288*t+2.9*sin(17,t))*Math.min(1,t*100)*.4;
    const shards=[.08,.137,.206,.31,.39].reduce((a,x,i)=>a+.13*ring(t-x,910+i*397+(i%2)*133,28),0);
    return splat+wobble+shards;
  });
  build("crystal",.48,.23,(t,n)=>.42*ring(t,1237,7)+.21*ring(t,1921,9)+.18*ring(t-.04,2887,8)+.09*ring(t-.085,3511,12)+.15*n*Math.exp(-t*50));
  build("clear",.61,.24,(t,n,s)=>.32*ring(t,798,5)+.23*ring(t-.09,1589,6)+.3*ring(t-.18,2311,9)+.18*ring(t-.22,3473,10)+.1*s*Math.exp(-t*18));
  build("capture",.21,.2,(t,n,s)=>Math.exp(-t*18)*Math.sin(2*Math.PI*420*t+4*sin(23,t))*.7+Math.exp(-t*38)*s*.55);
  build("bonus",.36,.2,(t,n)=>.5*ring(t,1417,11)+.3*ring(t-.04,2131,14)+.4*ring(t-.12,2981,18)+.1*n*Math.exp(-t*27));
  build("life",.48,.23,(t,n,s)=>.42*ring(t,779,8)+.3*ring(t-.07,1183,9)+.3*ring(t-.13,1813,11)+.18*ring(t-.22,2719,14)+.13*s*Math.exp(-t*20));
  build("ready",.29,.20,(t,n)=>.7*ring(t,655,20)+.5*ring(t-.095,1073,17)+.13*n*Math.exp(-t*40));
  build("combo",.16,.18,(t,n)=>.52*ring(t,1147,27)+.33*ring(t-.028,2071,30)+.22*n*Math.exp(-t*45));
  build("equip",.24,.19,(t,n,s)=>.75*ring(t,641,25)+.45*ring(t-.065,1333,23)+.4*s*Math.exp(-t*45));
  build("dash",.32,.23,(t,n,s,g)=>Math.sin(Math.PI*t/.32)**2*(.57*g+.30*Math.sin(2*Math.PI*720*t+3.8*sin(34,t)))+.65*ring(t,1567,39));
  build("danger",.18,.11,(t,n,s)=>.65*ring(t,615,55)+.5*ring(t-.082,519,59)+.16*s*Math.exp(-t*80));
  return result;
}
function cue(name,rate=1){
  if(!audio.ctx||muted||document.hidden||audio.ctx.state!=="running")return;
  const ctx=audio.ctx,buffer=audio.foley[name];
  if(!buffer)return;
  const src=ctx.createBufferSource();src.buffer=buffer;src.playbackRate.value=rate;
  const nodes=[src];
  if(ctx.createStereoPanner){
    const pan=ctx.createStereoPanner();pan.pan.value=Math.max(-.6,Math.min(.6,(player.x/WIDTH-.5)*1.2));
    src.connect(pan);pan.connect(audio.sfx);nodes.push(pan);
  }else src.connect(audio.sfx);
  audio.effects.add(src);
  src.onended=()=>{audio.effects.delete(src);nodes.forEach(n=>n.disconnect())};
  src.start(ctx.currentTime);
}
function munch(){dotFlip^=1;cue(dotFlip?"popA":"popB",1+.04*(multi()-1))}
function powerSting(){cue("crystal")}
function deathSting(){cancelEffects();cue("death")}
function clearSting(){cancelEffects();cue("clear")}
function chompSting(chain){cue("capture",1+.13*Math.min(chain,3))}
function fruitSting(){cue("bonus")}
function extraLifeSting(){cue("life")}
function startSting(){cue("ready")}

function flushBest() {
  if (!bestDirty) return;
  bestDirty = false;
  saveSetting(bestKey(), String(best));
}

function setMuted(next) {
  muted = next;
  applyMix();
  if(muted)cancelEffects();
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
        cue("combo",1+.06*multi());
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
  cue("equip");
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
  cue("dash");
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
    cue("danger");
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
  if(audio.loading){
    pendingStart=true;playBtn.disabled=true;playBtn.textContent="Loading audio…";return;
  }
  playBtn.disabled=false;playBtn.textContent="Start run";
  cancelEffects();stopMusic(true);audio.mode="off";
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
    tickMusic();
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
  tickMusic();
  setStatus(state === "ready" ? "Ready" : `Level ${level}`);
}

// Standard browser gamepad mapping (DualShock 4 over USB or Bluetooth).
const PAD_SOURCE = "gamepad";
let padIndex = -1, padButtons = [], padDirection = null;
let padArmed = false;
function pollGamepad() {
  let pads = [];
  try { pads = Array.from(navigator.getGamepads?.() || []); } catch {}
  const controller = pads.find(p => p?.connected && p.mapping === "standard" && p.index === padIndex)
    || pads.find(p => p?.connected && p.mapping === "standard");
  if (!controller) {
    if (padIndex !== -1) {
      if (heldInputs.has(PAD_SOURCE)) releaseDir(heldInputs.get(PAD_SOURCE), PAD_SOURCE);
      if (state === "play" || state === "ready") togglePause();
      ui("controller-status").textContent = "Controller disconnected";
    }
    padIndex = -1; padButtons = []; padDirection = null; padArmed = false;
    return;
  }
  const buttons = controller.buttons.map(b => b.pressed || b.value > .5);
  const x = controller.axes[0] || 0, y = controller.axes[1] || 0;
  let dir = buttons[12] ? UP : buttons[13] ? DOWN : buttons[14] ? LEFT : buttons[15] ? RIGHT : null;
  if (dir === null && Math.max(Math.abs(x), Math.abs(y)) > .35)
    dir = Math.abs(x) >= Math.abs(y) ? (x > 0 ? RIGHT : LEFT) : (y > 0 ? DOWN : UP);
  if (controller.index !== padIndex) {
    if (heldInputs.has(PAD_SOURCE)) releaseDir(heldInputs.get(PAD_SOURCE), PAD_SOURCE);
    padIndex = controller.index; padArmed = false;
    ui("controller-status").textContent = "Controller connected";
  }
  // Wait for neutral when entering from the arcade or switching controllers.
  const inactive = document.hidden || (document.hasFocus && !document.hasFocus());
  if (inactive || !padArmed) {
    padArmed = !inactive && dir === null && !buttons.some(Boolean);
    padButtons = buttons; padDirection = dir;
    return;
  }
  const previous = padButtons;
  const hit = n => buttons[n] && !previous[n];
  const changed = dir !== padDirection;
  padButtons = buttons; padDirection = dir;
  const confirm = hit(0), dashPressed = hit(2) || hit(7);
  if (confirm || dashPressed || hit(9) || hit(8) || changed && dir !== null) unlockAudio();
  if (hit(8)) setMuted(!muted);
  if (state === "menu" || state === "over") {
    if (changed && dir !== null) {
      const modes = Object.keys(DIFFICULTIES);
      setDifficulty(modes[(modes.indexOf(difficulty) + (dir === LEFT || dir === UP ? 2 : 1)) % modes.length]);
    }
    if (confirm && !pendingStart) startGame();
  } else if (state === "kit") {
    // Choose an upgrade with the face buttons; Cross selects Slipstream.
    if (confirm || hit(2)) equip(1);
    else if (hit(3)) equip(2);
    else if (hit(1)) equip(3);
  } else if (hit(9)) {
    togglePause();
  } else if (confirm && state.startsWith("pause")) {
    resume();
  } else if (confirm && state === "ready") {
    readyLeft = 0;
  } else if (dashPressed || confirm) {
    dash();
  }
  const held = heldInputs.get(PAD_SOURCE);
  if (held !== undefined && (dir !== held || !["ready","play"].includes(state)))
    releaseDir(held, PAD_SOURCE);
  if (dir !== null && ["ready","play"].includes(state) && !heldInputs.has(PAD_SOURCE))
    pressDir(dir, PAD_SOURCE);
}

function onKeyDown(event) {
  if(state==="kit" && /^Digit[123]$/.test(event.code) && !event.repeat){
    event.preventDefault();equip(Number(event.code.slice(-1)));return;
  }
  // Let native controls handle keyboard input while focused.
  if (event.target === difficultySelect || event.target?.type==="range") return;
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
window.addEventListener("pointerdown", unlockAudio);
window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("resize", fit);
bindDpad();

preloadAssets();
for(const [key,get,set] of [
  ["master",()=>masterVolume,v=>masterVolume=v],
  ["music",()=>musicVolume,v=>musicVolume=v],
  ["effects",()=>effectsVolume,v=>effectsVolume=v]
]){
  set(mixValue(key,get()));
  const control=ui("mix-"+key);
  control.value=String(Math.round(get()*100));
  control.addEventListener("input",()=>{set(Number(control.value)/100);saveSetting("muncher-mix-"+key,String(get()));applyMix()});
}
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
  pollGamepad();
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
window.addEventListener("pagehide",()=>{flushBest();stopMusic(true);cancelEffects();audio.mode="off";});
function suspendInput() {
  padArmed = false;
  swipe = null;
  clearInput();
  if (state === "play" || state === "ready") togglePause();
}
window.addEventListener("blur", suspendInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    suspendInput();
    tickMusic();
    flushBest();
  }
});
requestAnimationFrame(frame);
