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
  const context = vm.createContext({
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
  return { run, select, elements, values, listeners };
}

test("Normal preserves baseline speeds and uses a revision-specific record", () => {
  const g = game({ "muncher-best": "9999", "muncher-flow-best-normal": "4321" });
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
  const g = game({ "muncher-best": "700", "muncher-flow-best-normal": "100" });
  g.select("easy");
  g.run("startGame(); addScore(250); lives = 1; finishDeath()");
  assert.equal(g.values.get("muncher-flow-best-easy"), "250");
  g.select("hard");
  assert.equal(g.elements.best.textContent, "0000");
  g.run("startGame(); addScore(300); lives = 1; finishDeath()");
  assert.equal(g.values.get("muncher-flow-best-hard"), "300");
  g.select("normal");
  assert.equal(g.elements.best.textContent, "0100");
  assert.equal(g.values.get("muncher-best"), "700");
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
