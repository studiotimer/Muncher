"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const root = join(__dirname, "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), m => m[1]);
const load = file => readFileSync(join(root, file), "utf8");

function game(initial = {}) {
  const values = new Map(Object.entries(initial));
  const listeners = new Map();
  const canvas = new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "measureText") return text => ({ width: text.length * 12 });
      if (String(key).includes("Gradient")) return () => ({ addColorStop() {} });
      return () => {};
    }
  });
  function node() {
    const events = new Map();
    return {
      value: "", textContent: "", hidden: false, style: {}, children: [], attributes: {},
      classList: { add() {}, remove() {} },
      getContext() { return canvas; },
      addEventListener(name, fn) { events.set(name, fn); },
      emit(name, event = {}) { events.get(name)?.(event); },
      setAttribute(name, value) { this.attributes[name] = value; },
      replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); },
    };
  }
  const elements = Object.fromEntries(ids.map(id => [id, node()]));
  const pads = [];
  const context = vm.createContext({
    navigator: { getGamepads: () => pads },
    document: {
      getElementById: id => elements[id] ?? null,
      querySelectorAll: () => [],
      createElement: node,
      addEventListener() {},
    },
    window: {
      matchMedia: () => ({ matches: false }),
      innerWidth: 1200, innerHeight: 900, devicePixelRatio: 1,
      addEventListener(name, fn) { listeners.set(name, fn); },
    },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
    performance: { now: () => 0 },
    requestAnimationFrame() {},
    console,
  });
  vm.runInContext(load("maze.js"), context);
  vm.runInContext(load("game.js"), context);
  const run = code => vm.runInContext(code, context);
  function select(value) {
    elements.difficulty.value = value;
    elements.difficulty.emit("change");
  }
  return { run, select, elements, values, listeners, pads };
}

test("Normal preserves baseline speeds and uses a revision-specific record", () => {
  const g = game({ "muncher-best": "9999", "muncher-assets-best-normal": "4321" });
  assert.equal(g.run("state"), "menu");
  assert.equal(g.run("difficulty"), "normal");
  assert.equal(g.elements.best.textContent, "4321");
  assert.equal(g.elements["best-label"].textContent, "Best · Normal");
  g.run("startGame(); frighten()");
  assert.equal(g.run("lives"), 3);
  assert.equal(g.run("speedOf({kind:'ghost', mode:'chase'})"), 2.25);
  assert.equal(g.run("frightLeft"), 6);
  assert.equal(g.elements.overlay.hidden, true);
});

test("Easy and Hard set lives, chase speed and power-up time", () => {
  for (const [mode, lives, speed, time] of [["easy", 4, 2.25 * .85, 6 * 1.35], ["hard", 2, 2.25 * 1.13, 6 * .75]]) {
    const g = game();
    g.select(mode);
    assert.equal(g.elements.lives.children.length, lives);
    assert.equal(g.elements["best-label"].textContent, "Best · " + mode[0].toUpperCase() + mode.slice(1));
    g.run("startGame(); frighten()");
    assert.equal(g.run("lives"), lives);
    assert.equal(g.run("speedOf({kind:'ghost', mode:'chase'})"), speed);
    assert.equal(g.run("frightLeft"), time);
    assert.equal(g.run("speedOf(player)"), 2.65);
  }
});

test("Difficulty is locked during play and pause, and can change on game over", () => {
  const g = game();
  g.select("easy");
  g.run("startGame(); update(2); togglePause()");
  assert.equal(g.run("state"), "pause-play");
  assert.equal(g.elements["new-run"].hidden, true);
  g.run("setDifficulty('hard')");
  assert.equal(g.run("difficulty"), "easy");
  g.run("resume(); lives = 1; finishDeath()");
  assert.equal(g.run("state"), "over");
  assert.equal(g.elements["new-run"].hidden, false);
  g.select("hard");
  g.run("startGame()");
  assert.equal(g.run("lives"), 2);
});

test("Records are separate and selected mode persists across reloads", () => {
  const g = game({ "muncher-best": "700", "muncher-flow-best-normal": "999", "muncher-assets-best-normal": "100" });
  g.select("easy");
  g.run("startGame(); addScore(250); lives = 1; finishDeath()");
  assert.equal(g.values.get("muncher-assets-best-easy"), "250");
  g.select("hard");
  assert.equal(g.elements.best.textContent, "0000");
  g.run("startGame(); addScore(300); lives = 1; finishDeath()");
  assert.equal(g.values.get("muncher-assets-best-hard"), "300");
  g.select("normal");
  assert.equal(g.elements.best.textContent, "0100");
  assert.equal(g.values.get("muncher-best"), "700");
  assert.equal(g.values.get("muncher-flow-best-normal"), "999");
  g.select("easy");
  const reopened = game(Object.fromEntries(g.values));
  assert.equal(reopened.run("difficulty"), "easy");
  assert.equal(reopened.elements.best.textContent, "0250");
});
test("Unrecognized stored mode safely falls back to Normal", () => {
  const g = game({ "muncher-difficulty": "__proto__" });
  assert.equal(g.run("difficulty"), "normal");
});

test("Keyboard navigation in the difficulty selector does not start gameplay", () => {
  const g = game();
  const onKeyDown = g.listeners.get("keydown");
  onKeyDown({ code: "ArrowDown", target: g.elements.difficulty, preventDefault() { throw new Error("native input blocked"); } });
  assert.equal(g.run("state"), "menu");
});

test("Maze progression, ready state and player controls remain operational", () => {
  const g = game();
  g.run("startGame(); update(2); pressDir(LEFT)");
  assert.equal(g.run("state"), "play");
  const initialX = g.run("player.x");
  g.run("updatePlay(1/60)");
  assert.notEqual(g.run("player.x"), initialX);
  g.run("nextLevel()");
  assert.equal(g.run("level"), 2);
  assert.equal(g.run("state"), "ready");
  assert.equal(g.run("difficulty"), "normal");
  g.run("draw()");
});

test("A queued corner consumes actual travel distance, with no snap or wall clipping", () => {
  const g = game();
  // This intersection has legal east and north paths.
  g.run("startGame(); update(2); Object.assign(player, cellCenter(4,5), {dir:RIGHT,acc:0}); player.x -= 7");
  const x = g.run("player.x"), y = g.run("player.y");
  g.run("pressDir(UP); releaseDir(UP)");
  assert.equal(g.run("player.x"), x);
  assert.equal(g.run("player.y"), y);
  assert.equal(g.run("player.dir"), g.run("RIGHT"));
  assert.equal(g.run("player.nextDir"), g.run("UP"));
  g.run("for (let i=0;i<7;i++) nudge(player)");
  assert.equal(g.run("player.x"), x+7);
  assert.equal(g.run("player.y"), y);
  g.run("nudge(player)");
  assert.equal(g.run("player.x"), x+7);
  assert.equal(g.run("player.y"), y-1);
  assert.equal(g.run("player.nextDir"), null);
});

test("Reverse is immediate without moving or expending a pixel", () => {
  const g = game();
  g.run("startGame(); update(2); player.x -= 5");
  const x = g.run("player.x");
  g.run("queueDir(RIGHT)");
  assert.equal(g.run("player.x"), x);
  assert.equal(g.run("player.dir"), g.run("RIGHT"));
  g.run("nudge(player)");
  assert.equal(g.run("player.x"), x+1);
});

test("An impossible tapped turn expires, while a held turn stays available", () => {
  const g = game();
  g.run("startGame(); update(2); Object.assign(player,cellCenter(6,22),{dir:RIGHT,acc:0}); pressDir(UP); releaseDir(UP)");
  for(let i=0;i<20;i++) g.run("updatePlay(1/60)");
  assert.equal(g.run("player.nextDir"), null);
  assert.equal(g.run("queuedTurn()"), null);
  g.run("pressDir(UP)");
  for(let i=0;i<20;i++) g.run("updatePlay(1/60)");
  assert.equal(g.run("queuedTurn()"), g.run("UP"));
});

test("The newest input wins; duplicate bindings and auto-repeat cannot steal priority", () => {
  const g = game();
  g.run("startGame(); update(2); pressDir(LEFT,'KeyA'); pressDir(LEFT,'ArrowLeft'); pressDir(UP,'KeyW'); pressDir(LEFT,'KeyA')");
  assert.equal(g.run("latestHeldDir()"),g.run("UP"));
  g.run("releaseDir(LEFT,'KeyA')");
  assert.equal(g.run("latestHeldDir()"),g.run("UP"));
  g.run("releaseDir(UP,'KeyW')");
  assert.equal(g.run("latestHeldDir()"),g.run("LEFT"));
  g.run("releaseDir(LEFT,'ArrowLeft')");
  assert.equal(g.run("latestHeldDir()"),null);
});

test("Ready input is buffered, pause and window blur clear movement intentions", () => {
  const g = game();
  g.run("startGame(); pressDir(RIGHT); releaseDir(RIGHT)");
  assert.equal(g.run("player.dir"),g.run("LEFT"));
  g.run("update(2); nudge(player)");
  assert.equal(g.run("player.dir"),g.run("RIGHT"));
  g.run("pressDir(UP)");
  g.listeners.get("blur")();
  assert.equal(g.run("state"),"pause-play");
  assert.equal(g.run("heldInputs.size"),0);
  assert.equal(g.run("player.nextDir"),null);
  g.run("resume()");
  assert.equal(g.run("state"),"play");
});

test("Enemy release counts only active life time and new pellets, scaled by difficulty", () => {
  for(const mode of ["easy","normal","hard"]){
    const g=game();
    g.select(mode);
    g.run("startGame(); update(2); togglePause(); update(120)");
    assert.equal(g.run("lifeTime"),0);
    assert.equal(g.run("canLeave(ghosts[1])"),false);
    g.run("resume(); lifeTime=ghosts[1].releaseTime*DIFFICULTIES[difficulty].releaseScale + .01");
    assert.equal(g.run("canLeave(ghosts[1])"),true);
    g.run("pelletsEaten=50; phase='chase'; finishDeath()");
    assert.equal(g.run("phase"),"scatter");
    assert.equal(g.run("lifeTime"),0);
    assert.equal(g.run("lifePelletsStart"),50);
    assert.equal(g.run("canLeave(ghosts[1])"),false);
    g.run("pelletsEaten+=Math.ceil(ghosts[1].releaseDots*DIFFICULTIES[difficulty].releaseScale)");
    assert.equal(g.run("canLeave(ghosts[1])"),true);
  }
});

test("Navigation routes respect walls, doors and wrap tunnels", () => {
  const g=game();
  assert.equal(g.run("NAV.links[navCell(door)]"),null);
  assert.equal(g.run("NAV.links[navCell(homes[1])]"),null);
  assert.equal(g.run("distanceField(navCell({c:0,r:13}))[navCell({c:18,r:13})]"),1);
  assert.equal(g.run("distanceField(navCell({c:8,r:4}))[navCell({c:10,r:4})] > 2"),true);
  assert.equal(g.run("NAV.cells.every(id=>distanceField(navCell({c:9,r:22}))[id]>=0)"),true);
  assert.equal(g.run("NAV.cells.every(id=>NAV.links[id].every(n=>NAV.links[n].includes(id)))"),true);
  assert.equal(g.run("distanceField(navCell({c:9,r:22}))===distanceField(navCell({c:9,r:22}))"),true);
});

test("Tracking samples player position at different difficulty-specific intervals",()=>{
  for(const mode of ["easy","normal","hard"]){
    const g=game();
    g.select(mode);
    g.run("startGame(); ghosts[0].mode='chase'; lifeTime=1");
    const first=g.run("opponentTarget(ghosts[0])");
    g.run("Object.assign(player,cellCenter(14,22)); lifeTime=1+DIFFICULTIES[difficulty].sightDelay*0.5");
    assert.equal(g.run("opponentTarget(ghosts[0])"),first);
    g.run("lifeTime=1+DIFFICULTIES[difficulty].sightDelay+.01");
    assert.equal(g.run("opponentTarget(ghosts[0])"),g.run("navCell(tileOf(player))"));
    assert.notEqual(g.run("opponentTarget(ghosts[0])"),first);
  }
  const g=game();
  assert.equal(g.run("DIFFICULTIES.easy.sightDelay > DIFFICULTIES.normal.sightDelay && DIFFICULTIES.normal.sightDelay > DIFFICULTIES.hard.sightDelay"),true);
});

test("Different opponent roles choose valid, persistent, distinct junction plans",()=>{
  const g=game();
  g.run("startGame(); phase='chase'; ghosts.forEach((x,i)=>{x.mode='chase'; Object.assign(x,cellCenter([1,4,14,17][i],22))}); lifeTime=10");
  assert.equal(g.run("ghosts.map(x=>x.role).join(',')"),"Tracker,Gatekeeper,Harvester,Scout");
  assert.equal(g.run("opponentTarget(ghosts[0])"),g.run("navCell(tileOf(player))"));
  const targets=g.run("ghosts.slice(1).map(g=>opponentTarget(g)).join(',')");
  assert.equal(g.run("ghosts.slice(1).every(g=>NAV.junctions.includes(g.plan))"),true);
  assert.equal(g.run("new Set(ghosts.slice(1).map(g=>g.plan)).size >= 2"),true);
  g.run("lifeTime+=.1");
  assert.equal(g.run("ghosts.slice(1).map(g=>opponentTarget(g)).join(',')"),targets);
  g.run("placeActors()");
  assert.equal(g.run("ghosts.every(g=>g.plan===-1&&g.seen===-1)"),true);
});

test("Returning opponents can find their way home from every public tile",()=>{
  const g=game();
  assert.equal(g.run(`(()=>{
    const ghost=ghosts[0];
    for(const id of NAV.cells){
      const {c,r}=cellFromNav(id);
      Object.assign(ghost,cellCenter(c,r),{mode:"eyes",dir:RIGHT});
      let count=0;
      while(ghost.mode==="eyes" && count++<ROWS*COLS*TILE) {
        if(!nudge(ghost)) return false;
      }
      if(ghost.mode!=="house") return false;
    }
    return true;
  })()`),true);
});

test("Frightened and chase decisions never choose a prohibited corridor",()=>{
  const g=game();
  assert.equal(g.run(`(()=>{
    const ghost=ghosts[0];
    for(const difficultyName of ["easy","normal","hard"]){
      setDifficulty(difficultyName);
      for(const mode of ["scatter","chase","frightened"]){
        for(const id of NAV.cells){
          const {c,r}=cellFromNav(id);
          Object.assign(ghost,cellCenter(c,r),{mode,dir:RIGHT});
          steerGhost(ghost);
          if(!canStep(ghost,ghost.dir)) return false;
        }
      }
    }
    return true;
  })()`),true);
});

test("Every sector is connected, renderable, and supports returning bots",()=>{
  const g=game();
  g.run("startGame()");
  for(let level=1;level<=4;level++){
    assert.equal(g.run("level"),level);
    g.run("draw();syncPanel()");
    assert.equal(g.run('findCells("o").length'),4);
    assert.equal(g.run("NAV.cells.every(i=>distanceField(navCell({c:9,r:22}))[i]>=0)"),true);
    assert.equal(g.run(`(()=>{
      const ghost=ghosts[0];
      for(const id of NAV.cells){
        const {c,r}=cellFromNav(id);
        Object.assign(ghost,cellCenter(c,r),{mode:"eyes",dir:RIGHT});
        let count=0;
        while(ghost.mode==="eyes" && count++<ROWS*COLS*TILE)if(!nudge(ghost))return false;
        if(ghost.mode!=="house")return false;
      }
      return true;
    })()`),true);
    g.run("nextLevel()");
  }
  assert.equal(g.run("MAZE_ROWS===FIRST_MAZE"),true);
});
test("Dash protects briefly and recharges through chains",()=>{
  const g=game();
  g.run('startGame();state="play";dash();Object.assign(ghosts[0],{x:player.x,y:player.y,mode:"chase"});catchGhosts()');
  assert.equal(g.run("state"),"play");
  assert.equal(g.run("charge"),0);
  g.run("togglePause();effects(1)");
  assert.equal(g.run("dashTime"),.56);
  g.run("resume();effects(.7);catchGhosts()");
  assert.equal(g.run("state"),"die");
  g.run('startGame();state="play";dash();for(const {c,r} of findCells(".").slice(0,32))eatAt(cellCenter(c,r))');
  assert.equal(g.run("charge"),24);
  assert.equal(g.run("multi()"),5);
  assert.equal(g.run("score"),840);
  g.run("effects(2)");
  assert.equal(g.run("multi()"),1);
});
test("Sector upgrades expire on replacement and restart",()=>{
  const g=game();
  g.run('startGame();state="win";update(2)');
  assert.equal(g.run("state"),"kit");
  g.run('equip(1);update(2);dash()');
  assert.equal(g.run("dashTime"),.9);
  g.run('chooseKit();equip(2);frighten()');
  assert.equal(g.run("frightLeft"),7.3);
  g.run("chooseKit();equip(3);chain=52");
  assert.equal(g.run("multi()"),7);
  g.run("startGame()");
  assert.equal(g.run("kit+longest+chain"),0);
});

test("Audio score renders distinct aligned stems and changes intensity without restarting",()=>{
  const g=game();
  const result=g.run(`(()=>{
    class Param{constructor(){this.value=0} cancelScheduledValues(){} setTargetAtTime(v){this.value=v} setValueAtTime(v){this.value=v} exponentialRampToValueAtTime(v){this.value=v}}
    class Node{constructor(){this.gain=new Param();this.frequency=new Param();this.pan=new Param();this.playbackRate=new Param();this.stopped=false}connect(){}disconnect(){}start(t,offset){this.startAt=t;this.offset=offset}stop(){this.stopped=true}}
    globalThis.AudioContext=class{
      constructor(opts){this.options=opts;this.currentTime=0;this.state="running"}
      createGain(){return new Node()}
      createBufferSource(){return new Node()}
      createOscillator(){return new Node()}
      createStereoPanner(){return new Node()}
      createBiquadFilter(){return new Node()}
      createBuffer(c,n,r){const channels=Array.from({length:c},()=>new Float32Array(n));return {duration:n/r,getChannelData:i=>channels[i]}}
    };
    ensureAudio();startGame();state="play";tickMusic();
    const old=audio.stems.map(s=>s.src);
    const palette=Object.values(audio.foley);
    const unique=palette.length===13&&new Set(palette.map(b=>b.getChannelData(0).slice(0,160).join(","))).size===13;
    const safe=palette.every(b=>b.getChannelData(0).every(v=>Number.isFinite(v)&&Math.abs(v)<=.3));
    munch();const oldCue=[...audio.effects];deathSting();
    const death=oldCue.every(src=>src.stopped)&&audio.effects.size===1&&[...audio.effects][0].buffer===audio.foley.death&&[...audio.effects][0].startAt===audio.ctx.currentTime;
    const peak=audio.buffers.map(b=>b.getChannelData(0).reduce((p,v)=>Math.max(p,Math.abs(v)),0));
    const aligned=audio.buffers.every(b=>b.duration===audio.buffers[0].duration);
    phase="chase";tickMusic();
    const chase=audio.stems[1].gain.gain.value===.95&&audio.stems.every((s,i)=>s.src===old[i]);
    frightLeft=2;tickMusic();
    const power=audio.stems[2].gain.gain.value===1;
    munch();const effects=[...audio.effects];
    audio.ctx.currentTime=3;togglePause();
    const stopped=audio.stems.length===0&&old.every(s=>s.stopped)&&effects.every(s=>s.stopped)&&audio.effects.size===0;
    resume();const resumed=audio.stems.every(s=>s.src.offset>2.9&&s.src.offset<=3);
    setMuted(true);const silent=audio.stems.length===0&&audio.master.gain.value===0;
    return {peak,aligned,chase,power,stopped,resumed,silent,unique,safe,death};
  })()`);
  assert.equal(result.aligned,true);
  assert.equal(result.unique,true);
  assert.equal(result.safe,true);
  assert.equal(result.death,true);
  assert.equal(result.chase,true);
  assert.equal(result.power,true);
  assert.equal(result.stopped,true);
  assert.equal(result.resumed,true);
  assert.equal(result.silent,true);
  assert.ok(result.peak.every(p=>p>.015&&p<.8));
});

test("All 13 replaceable WAV assets have valid, nonempty PCM data",()=>{
  const g=game(),paths=g.run("Object.values(SFX_FILES)");
  assert.equal(paths.length,13);
  const hashes=new Set();
  for(const path of paths){
    const b=readFileSync(join(root,path));
    assert.equal(b.toString("ascii",0,4),"RIFF");
    assert.equal(b.toString("ascii",8,12),"WAVE");
    assert.equal(b.readUInt16LE(20),1);
    assert.equal(b.readUInt16LE(22),1);
    assert.equal(b.readUInt32LE(24),24000);
    assert.equal(b.readUInt16LE(34),16);
    assert.ok(b.length>500);
    hashes.add(require("node:crypto").createHash("sha256").update(b).digest("hex"));
  }
  assert.equal(hashes.size,13);
  g.elements["mix-music"].value="25";
  g.elements["mix-music"].emit("input");
  assert.equal(g.values.get("muncher-mix-music"),"0.25");
});

function attachPad(g) {
  const p = { connected: true, mapping: "standard", index: 0, axes: [0,0,0,0],
    buttons: Array.from({length:17},()=>({pressed:false,value:0})) };
  g.pads[0] = p;
  g.run("pollGamepad()");
  const poll = () => g.run("pollGamepad()");
  const press = n => { p.buttons[n].pressed = true; poll(); };
  const release = n => { p.buttons[n].pressed = false; poll(); };
  const tap = n => { press(n); release(n); };
  return {p, poll, press, release, tap};
}
test("standard pad starts, steers, dashes and pauses with edge-triggered buttons", () => {
  const g = game(), c = attachPad(g);
  assert.equal(g.elements["controller-status"].textContent,"Controller connected");
  c.tap(15);
  assert.equal(g.run("difficulty"),"hard");
  c.tap(0);
  assert.equal(g.run("state"),"ready");
  c.tap(0);
  g.run("update(1/60)");
  assert.equal(g.run("state"),"play");
  c.p.axes[0] = .9; c.poll();
  assert.equal(g.run("heldInputs.get(PAD_SOURCE)"),0);
  c.press(12);
  assert.equal(g.run("heldInputs.get(PAD_SOURCE)"),3);
  c.release(12); c.p.axes[0] = .12; c.poll();
  assert.equal(g.run("heldInputs.has(PAD_SOURCE)"),false);
  c.tap(2);
  assert.equal(g.run("charge"),0);
  c.press(9); c.poll();
  assert.equal(g.run("state"),"pause-play");
  c.release(9); c.tap(0);
  assert.equal(g.run("state"),"play");
  c.tap(8); assert.equal(g.run("muted"),true);
});
test("disconnect pauses and requires neutral before reconnecting", () => {
  const g = game(), c = attachPad(g);
  c.tap(0); c.tap(0); g.run("update(1/60)");
  c.press(14); g.pads.length=0; c.poll();
  assert.equal(g.run("state"),"pause-play");
  assert.equal(g.run("heldInputs.size"),0);
  g.pads[0]=c.p; c.press(0);
  assert.equal(g.run("state"),"pause-play");
  c.release(14); c.release(0); c.tap(0);
  assert.equal(g.run("state"),"play");
});
test("controller can choose sector upgrade", () => {
  const g=game(), c=attachPad(g);
  c.tap(0); g.run("chooseKit()");
  c.tap(3);
  assert.equal(g.run("kit"),2);
  assert.equal(g.run("state"),"ready");
});
