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

test("Normal preserves original game balance and existing record", () => {
  const g = game({ "muncher-best": "4321" });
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
  const g = game({ "muncher-best": "700" });
  g.select("easy");
  g.run("startGame(); addScore(250); lives = 1; finishDeath()");
  assert.equal(g.values.get("muncher-best-easy"), "250");
  g.select("hard");
  assert.equal(g.elements.best.textContent, "0000");
  g.run("startGame(); addScore(300); lives = 1; finishDeath()");
  assert.equal(g.values.get("muncher-best-hard"), "300");
  g.select("normal");
  assert.equal(g.elements.best.textContent, "0700");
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
