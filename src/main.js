// Boot, the state machine and the frame loop.
//
//   menu → ready → run → outro → end
//                  ↕
//        paused → countdown
import { COOL_SLOT, HOLD, HOT, HZ, Engine, LAST_BLOCK, RUN, TAP, YOU } from "./engine.js";
import { BAN, FRENZY, SURGE } from "./events.js";
import { player } from "./bots.js";
import { SPENT_BLOCK, currentStreak, dailySeed, par, utcKey } from "./daily.js";
import { btc, coin, signed } from "./format.js";
import { summary } from "./grade.js";
import { hashOf, sampleBits, targetBits } from "./samples.js";
import { AUTO_DOT, COLOR, HOLD_DOT, NET_DOT, Renderer, TAP_DOT } from "./renderer.js";
import { Banner, Fx } from "./fx.js";
import { download, fileName, renderPng, shareText, shareTitle } from "./card.js";
import { Sound } from "./audio.js";
import { Input } from "./input.js";
import { Store } from "./storage.js";
import { UI } from "./ui.js";

const TICKS_PER_FRAME = 6;
const RESUME_MS = 1000;
const OUTRO_MS = 1300;
const HUD_MS = 100; // text changes at most ten times a second
const NET_DOTS = 8; // per second
const IDLE_MS = 45_000; // Career pauses itself
const LIVE = new Set(["ready", "run", "paused", "countdown", "outro"]);

const HALVING_LINES = {
  16: "Half the pay. Same work.",
  32: "Rigs get cheaper. So does your block.",
  48: "Fees are starting to matter.",
  64: "One block at 3.125. Make it yours.",
};
const READY_LINES = {
  daily: "Your ranked try. Tap to mine block 1.",
  practice: "PRACTICE. Tap to mine block 1.",
};
const EVENT_COPY = {
  [BAN]: () => ["China bans mining", "Network at 40%. Push now."],
  [FRENZY]: (e) => [`Fee frenzy x${e.mult}`, `Fees pay x${e.mult}. Tap hard!`],
  [SURGE]: (e, cool) => ["Energy price surge", cool ? "Your cooling shrugs this off." : "Rigs starved. Pace your taps."],
};

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = window.matchMedia("(max-width: 859px)");

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let phase = "loading";
let game = null; // the current run and everything around it
let speed = 1;
let last = 0;
let hudDue = 0;
let timer = 0; // ms left in countdown or outro
let resumeTo = "run";
let frameMs = 0;

const store = new Store(storage());
const sound = new Sound(store.save.settings.muted);
const ui = new UI();
const fx = new Fx({ reducedMotion });
const stream = new Renderer(ui.game, { fx, reducedMotion });
const hero = new Renderer(ui.heroCanvas, { fx: new Fx({ reducedMotion }), demo: true, reducedMotion });
const banner = new Banner(ui.banner);
const input = new Input({
  surfaces: [ui.stage, ui.hashBtn],
  live: () => LIVE.has(phase) && !(ui.drawerOpen && phone.matches),
  onPress: press,
  onInterrupt: pause,
  onChange: showHash,
});

function setPhase(next) {
  phase = next;
  ui.setPhase(next);
  showHash();
}

function showHash() {
  if (!game) return;
  const { engine } = game;
  ui.updateHash({ phase, held: input.held, hot: engine.hot, racing: engine.phase === "race" || engine.phase === "freeze" });
}

// ---------- Starting and stopping ----------

const randomSeed = () => [...crypto.getRandomValues(new Uint32Array(2))].map((n) => n.toString(16).padStart(8, "0")).join("");

/**
 * mode: "sprint" | "daily" | "practice" | "career"
 * hook: started by window.__mine; never touches the save
 */
function start({ mode = "sprint", seed, key = null, bot = null, hook = false } = {}) {
  sound.stop();
  input.release();
  document.activeElement?.blur();
  ui.closeDrawer();
  const saved = mode === "career" && !hook ? store.save.career : null;
  const chainSeed = seed ?? saved?.seed ?? (key ? dailySeed(key) : randomSeed());
  const engine = new Engine(chainSeed, { last: mode === "career" ? LAST_BLOCK : RUN, from: saved });
  game = {
    mode,
    key,
    hook,
    engine,
    next: bot ? player(bot, engine) : null,
    acc: 0, // ticks owed
    bigFor: 0, // ms the big text still has
    autoRolls: 0,
    netRolls: 0,
    work: new Float64Array(2 * HZ), // your last two seconds, for the hashrate
    workAt: 0,
    workSum: 0,
    ticks: 0,
    peak: 0,
    taps: 0,
    holds: 0,
    blocks: [], // the engine's records plus a hash to show
    idle: 0,
    result: null,
  };
  stream.reset(targetBits(engine.D));
  stream.resize();
  banner.clear();
  ui.resetRun(mode === "career");
  if (engine.event) startEvent(engine.event);
  setPhase("ready");
  stream.resize();
  updateHud();
  ui.showBig(saved ? `Block ${engine.h.toLocaleString("en-US")} is waiting` : "Genesis is already mined", saved ? "Tap to carry on." : READY_LINES[mode] ?? "Tap to mine block 1.", "ready");
  if (!history.state?.game) history.pushState({ game: true }, ""); // something for Back to undo
  if (bot) press();
}

function startDaily() {
  const key = utcKey(Date.now());
  start({ mode: store.dailySpent(key) ? "practice" : "daily", key });
}

function again() {
  // A finished run is recorded with its end card, a moment after the last block.
  if (!game || phase === "outro") return;
  const { mode, hook, key } = game;
  if (mode === "career" && phase !== "end") return;
  if (key && !hook) startDaily();
  else start({ mode, hook });
}

function goMenu() {
  sound.stop();
  input.release();
  banner.clear();
  ui.closeDrawer();
  game = null;
  setPhase("menu");
  window.scrollTo(0, 0);
  hero.resize();
  showMenu();
}

function showMenu() {
  const today = utcKey(Date.now());
  const { save } = store;
  ui.showMenu({ save, today, par: par(today), streak: currentStreak(save.daily, today), spent: store.dailySpent(today) });
}

/** A new press anywhere. True means it was used up and isn't a tap. */
function press() {
  sound.unlock();
  if (game) game.idle = 0;
  if (phase === "ready") {
    ui.hideBig();
    setPhase("run");
    return false;
  }
  if (phase === "paused") {
    timer = RESUME_MS;
    setPhase("countdown");
    return true;
  }
  return phase !== "run";
}

function pause(text = "") {
  if (phase !== "run" && phase !== "countdown") return;
  input.release();
  sound.stop();
  ui.pauseText.textContent = typeof text === "string" && text ? text : ui.keyboard ? "Press Space or click to carry on." : "Tap to carry on.";
  setPhase("paused");
}

function togglePause() {
  if (phase === "paused") press();
  else pause();
}

/** The button in the corner, and Esc: before the first tap there is nothing to pause. */
function pauseOrLeave() {
  if (phase === "ready") goMenu();
  else togglePause();
}

/** Back goes one step out: explorer, then the run, then the menu, then the site. */
function back() {
  const forward = !!history.state?.game;
  if (phase === "menu") {
    if (!forward) history.back(); // the step a run left behind
    return;
  }
  if (forward) return;
  if (!ui.drawerOpen && ["ready", "paused", "end"].includes(phase)) {
    goMenu();
    return;
  }
  if (ui.drawerOpen) ui.closeDrawer();
  else pause();
  history.pushState({ game: true }, "");
}

function toggleDrawer() {
  if (!game || !LIVE.has(phase)) return;
  if (ui.drawerOpen) {
    ui.closeDrawer();
    return;
  }
  // On a phone the drawer covers the stream, so the run waits.
  if (phone.matches) pause();
  ui.openDrawer(game.blocks);
}

function setMuted(muted) {
  sound.unlock();
  sound.setMuted(muted);
  store.setMuted(muted);
  ui.setMuted(muted);
  if (!muted) sound.click();
}

function buy(slot) {
  if (phase !== "run" || !game) return;
  game.idle = 0;
  if (game.engine.affordable(slot)) input.buy(slot);
}

// ---------- One tick ----------

function tick() {
  const { engine } = game;
  const D = engine.D;
  const racing = engine.phase === "race";
  const mining = engine.phase === "mine" || engine.phase === "lag" || racing;
  let did;
  let events;
  if (game.next) {
    events = game.next();
    did = game.next.input;
  } else {
    did = input.take();
    events = engine.step(did);
  }
  const { taps, holds } = did;
  game.taps += taps;
  game.holds += holds;

  // Hashrate over two seconds
  const { work } = game;
  game.workSum += engine.lastWork - work[game.workAt];
  work[game.workAt] = engine.lastWork;
  game.workAt = (game.workAt + 1) % work.length;
  if (++game.ticks >= work.length) game.peak = Math.max(game.peak, game.workSum / 2);

  // Did this tick hold the winning hash?
  let mine = false;
  let theirs = false;
  for (const e of events) {
    if (e.type === "netfound") theirs = true;
    else if (e.type === "fork") mine = true;
    else if (e.type === "block") {
      if (e.block.winner === YOU) mine = true;
      else if (racing) theirs = true;
    }
  }

  if (mining) {
    const power = engine.power * (engine.hot ? HOT : 1);
    let hit = mine;
    for (let i = 0; i < taps; i++) {
      roll(TAP_DOT, power * TAP, D, hit, racing);
      hit = false;
    }
    for (let i = 0; i < holds; i++) {
      roll(HOLD_DOT, power * HOLD, D, hit, racing);
      hit = false;
    }
    game.autoRolls += engine.auto / HZ;
    if (hit || game.autoRolls >= 1) {
      game.autoRolls = hit ? 0 : game.autoRolls - 1;
      roll(AUTO_DOT, power, D, hit, racing);
    }
    game.netRolls += NET_DOTS / HZ;
    if (theirs || game.netRolls >= 1) {
      game.netRolls = theirs ? 0 : game.netRolls - 1;
      if (!mine) stream.add(NET_DOT, engine.net / NET_DOTS, D, theirs, racing);
    }
  }
  for (const e of events) react(e);
}

function roll(kind, work, D, hit, racing) {
  const { bits } = stream.add(kind, work, D, hit, racing);
  if (kind !== AUTO_DOT && speed === 1) sound.tick((bits - stream.low) / Math.max(1, stream.target - stream.low), kind === TAP_DOT);
}

function react(e) {
  const { engine } = game;
  switch (e.type) {
    case "buy":
      sound.bought();
      ui.slotBought(e.slot);
      if (e.slot === COOL_SLOT && engine.surging) startEvent(engine.event); // new advice
      updateHud();
      fx.note(["New rig online", "Joined a pool", "Cooling online"][e.slot], stream.w / 2, stream.plot * 0.42, COLOR.amber, { size: 15, span: 900 });
      fx.flash(COLOR.btc, 0.12, 120);
      break;
    case "fork":
      stream.frozen = true;
      game.bigFor = 0;
      ui.showBig("Fork!", "Two blocks, one height. Mash!", "fork");
      sound.fork();
      showHash();
      break;
    case "block":
      block(e.block);
      break;
    case "retarget":
      stream.setTarget(targetBits(engine.D));
      retarget(e);
      break;
    case "halving":
      halving(e);
      break;
    case "event":
      startEvent(e.event);
      sound.event();
      break;
    case "eventEnd":
      banner.setEvent(null);
      ui.stage.dataset.event = "";
      break;
    case "overheat":
      sound.overheat();
      ui.updateHeat(engine);
      showHash();
      break;
    case "cooled":
      showHash();
      break;
    case "done":
      timer = OUTRO_MS;
      input.release();
      setPhase("outro");
      break;
  }
}

function block(b) {
  const { engine, mode, hook, key } = game;
  const mine = b.winner === YOU;
  const target = targetBits(b.D);
  b.hash = hashOf(sampleBits(target, 1, true, Math.random()));
  game.blocks.push(b);
  if (game.blocks.length > 2 * RUN) game.blocks.shift();

  if (b.raced) {
    const ms = Math.max(1, Math.round(b.gap * 1000));
    const text = mine ? "Their block went stale" : b.youFirst ? `You had it by ${ms} ms` : `${ms} ms too late`;
    ui.showBig(mine ? "Tip held" : "Orphaned", text, mine ? "won" : "lost");
    game.bigFor = 1100;
  }
  stream.frozen = false;
  stream.setRace(false);
  stream.found(mine, `+${btc(b.paid)} BTC`);
  if (mine) {
    sound.found();
    ui.pulse(ui.hudMined, "bump");
  } else if (b.raced) sound.orphaned();
  else sound.lost();
  ui.updateBlocks(game.blocks, true);
  if (ui.drawerOpen) ui.addDrawerRow(b);
  banner.setPips(engine.event ? engine.event.end - engine.h : 0);

  if (!hook) {
    if (mode === "daily" && b.h === SPENT_BLOCK) store.spendDaily(key);
    if (mode === "career") store.saveCareer(engine.done ? null : engine.toSave(), b);
  }
  updateHud();
  showHash();
}

function retarget({ factor, average, h }) {
  const harder = factor >= 1;
  const n = h === 8 ? 7 : 8;
  banner.push(harder ? "harder" : "easier", `Difficulty ${signed(factor - 1)}`, `Last ${n} blocks took ${average.toFixed(1)} s each, target 3.5 s`, 1800);
  // The halving fanfare says it louder.
  if (!game.engine.events.some((e) => e.type === "halving")) sound.retarget(harder);
}

function halving({ h, from, to }) {
  const pay = to ? `${coin(from)} \u2192 ${coin(to)} BTC` : "no more new coins";
  banner.push("halving", `Halving: ${pay}`, HALVING_LINES[h] ?? "Half again. Fees are the job now.", 1600);
  fx.flash(COLOR.btc, 0.32, 520);
  sound.halving();
  ui.announceText(`Halving. ${pay}`);
}

function startEvent(event) {
  const [title, text] = EVENT_COPY[event.type](event, game.engine.cool);
  banner.setEvent({ kind: event.type, title, text });
  banner.setPips(event.end - game.engine.h);
  ui.stage.dataset.event = event.type;
}

function updateHud() {
  hudDue = HUD_MS;
  const { engine } = game;
  ui.updateHud(engine, { you: game.workSum / 2, career: game.mode === "career" });
}

function finish() {
  const { engine, mode, key, hook } = game;
  const result = { ...summary(engine, { peak: game.peak }), mode, key };
  const daily = mode === "daily" || mode === "practice";
  result.vsPar = daily && key ? result.mined / par(key) - 1 : null;
  game.result = result;
  let best = false;
  if (!hook) {
    best = store.record({ mode, key, mined: result.mined, won: result.won, racesWon: result.racesWon, grade: result.grade }).best;
    if (mode === "career") store.endCareer();
  }
  const streak = mode === "daily" && !hook ? currentStreak(store.save.daily, key) : 0;
  banner.clear();
  ui.closeDrawer();
  setPhase("end");
  ui.showEnd(result, { title: shareTitle(result), best, vsPar: result.vsPar, streak });
  sound.stop();
  sound.stamp();
  // Thumbs are still mashing where the buttons just appeared.
  ui.end.classList.add("settling");
  setTimeout(() => ui.end.classList.remove("settling"), 650);
}

// ---------- Frames ----------

/** The title screen plays itself. */
const demo = {
  engine: null,
  next: null,
  rolls: 0,
  acc: 0,
  step() {
    if (!this.engine || this.engine.done) {
      this.engine = new Engine(randomSeed());
      this.next = player("active", this.engine);
      hero.reset(targetBits(this.engine.D));
      // Start with a full screen of hashes
      for (let i = 0; i < 4 * HZ; i++) {
        this.step();
        hero.clock += 1000 / HZ;
      }
      hero.fx.clear();
      hero.hold = 0;
    }
    const { engine } = this;
    const { D } = engine;
    const racing = engine.phase === "race";
    const events = this.next();
    let mine = false;
    let theirs = false;
    for (const e of events) {
      if (e.type === "fork" || (e.type === "block" && e.block.winner === YOU)) mine = true;
      if (e.type === "netfound") theirs = true;
    }
    if (this.next.input.taps || mine) hero.add(TAP_DOT, engine.power * TAP, D, mine, racing);
    this.rolls += NET_DOTS / HZ;
    if (theirs || this.rolls >= 1) {
      this.rolls = theirs ? 0 : this.rolls - 1;
      if (!mine) hero.add(NET_DOT, engine.net / NET_DOTS, D, theirs, racing);
    }
    for (const e of events) {
      if (e.type === "block" && e.block.winner === YOU) hero.found(true, "");
      if (e.type === "retarget") hero.setTarget(targetBits(engine.D));
    }
  },
};

function frame(now) {
  requestAnimationFrame(frame);
  const began = performance.now();
  const dt = Math.min(250, Math.max(0, now - last));
  last = now;

  if (phase === "menu") {
    if (!demo.engine) demo.step();
    if (!reducedMotion) {
      demo.acc = Math.min(TICKS_PER_FRAME, demo.acc + (dt * HZ) / 1000);
      while (demo.acc >= 1) {
        demo.acc -= 1;
        demo.step();
      }
    }
    hero.draw(dt);
    return;
  }
  if (!game || phase === "end") return;

  let view = 0; // ms of picture to advance
  if (phase === "run") {
    view = Math.min(dt, (TICKS_PER_FRAME * 1000) / HZ) * speed;
    game.acc = Math.min(TICKS_PER_FRAME * speed, game.acc + (dt * HZ * speed) / 1000);
    while (game.acc >= 1 && phase === "run") {
      game.acc -= 1;
      tick();
    }
    if (game.engine.phase === "race" && !stream.racing) {
      stream.frozen = false;
      stream.setRace(true);
      showHash();
    }
    if (game.mode === "career" && !game.next && !input.held) {
      game.idle += dt;
      if (game.idle > IDLE_MS) {
        game.idle = 0;
        pause("Nobody at the controls, so the chain is waiting.");
      }
    }
  } else if (phase === "countdown") {
    timer -= dt;
    if (timer <= 0) setPhase("run");
  } else if (phase === "outro") {
    view = dt;
    timer -= dt * speed;
    if (timer <= 0) {
      finish();
      return;
    }
  }

  if (view) {
    banner.tick(view);
    if (game.bigFor > 0 && (game.bigFor -= view) <= 0 && game.engine.phase !== "freeze" && game.engine.phase !== "race") ui.hideBig();
    hudDue -= dt;
    if (hudDue <= 0) updateHud();
  }
  stream.draw(view);
  frameMs += (performance.now() - began - frameMs) * 0.05;
}

// ---------- Sharing ----------

async function copyResult() {
  const text = shareText(game.result);
  try {
    await navigator.clipboard.writeText(text);
    ui.flashButton(ui.copyBtn, "Copied");
  } catch {
    ui.showCopyFallback(text);
  }
}

async function savePng() {
  try {
    download(await renderPng(game.result), fileName(game.result));
    ui.flashButton(ui.pngBtn, "Saved");
  } catch {
    ui.flashButton(ui.pngBtn, "Didn\u2019t work");
  }
}

async function sharePng() {
  try {
    const file = new File([await renderPng(game.result)], fileName(game.result), { type: "image/png" });
    await navigator.share({ files: [file], text: shareText(game.result) });
  } catch (error) {
    if (error?.name !== "AbortError") ui.flashButton(ui.shareBtn, "Didn\u2019t work");
  }
}

function canShareFiles() {
  try {
    return !!navigator.canShare?.({ files: [new File([""], "x.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

// ---------- Wiring ----------

const onClick = (button, action) => button.addEventListener("click", () => {
  sound.unlock();
  action();
});

// Usable while the other thumb is hashing, when browsers don't send a click.
const onPress = (button, action) => {
  onClick(button, action);
  button.addEventListener("touchstart", (e) => {
    if (e.touches.length < 2) return;
    e.preventDefault(); // no click as well
    action();
  }, { passive: false });
};

onClick(ui.playBtn, () => start());
onClick(ui.dailyBtn, startDaily);
onClick(ui.careerBtn, () => start({ mode: "career" }));
onClick(ui.careerReset, () => {
  if (ui.careerReset.textContent !== "Tap again to erase") {
    ui.flashButton(ui.careerReset, "Tap again to erase");
    return;
  }
  store.endCareer();
  goMenu();
});
for (const button of [ui.menuMute, ui.muteBtn]) onPress(button, () => setMuted(!sound.muted));
onPress(ui.pauseBtn, pauseOrLeave);
onClick(ui.pauseRestart, again);
onClick(ui.pauseMenu, goMenu);
onPress(ui.strip, toggleDrawer);
onClick(ui.logBtn, toggleDrawer);
onClick(ui.drawerClose, toggleDrawer);
onClick(ui.againBtn, again);
onClick(ui.copyBtn, copyResult);
onClick(ui.pngBtn, savePng);
onClick(ui.shareBtn, sharePng);
onClick(ui.menuBtn, goMenu);
ui.shareBtn.hidden = !canShareFiles();

// Slots act on the press, not the click: browsers don't send a click for a second finger.
ui.slots.addEventListener("pointerdown", (e) => {
  const button = e.target.closest(".slot");
  if (!button || e.button !== 0) return;
  e.preventDefault();
  buy(Number(button.dataset.slot));
});
ui.slots.addEventListener("click", (e) => {
  const button = e.target.closest(".slot");
  if (button && e.detail === 0) buy(Number(button.dataset.slot)); // keyboard and screen readers
});
ui.slots.addEventListener("contextmenu", (e) => e.preventDefault());

window.addEventListener("keydown", (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("textarea")) return;
  if (e.code === "KeyM") setMuted(!sound.muted);
  else if (e.code === "KeyR" && (LIVE.has(phase) || phase === "end")) again();
  else if (e.code === "Escape" && ui.drawerOpen) ui.closeDrawer();
  else if (e.code === "KeyE") toggleDrawer();
  else if (e.code === "KeyP") togglePause();
  else if (e.code === "Escape") pauseOrLeave();
  else if (/^(Digit|Numpad)[123]$/.test(e.code)) buy(Number(e.code.at(-1)) - 1);
});

window.addEventListener("popstate", back);
window.addEventListener("blur", () => pause());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause();
  else {
    sound.wake();
    if (phase === "menu") showMenu(); // it may be a new day
  }
});
window.addEventListener("pageshow", () => sound.wake());
// After a call or an alarm, iOS only lets sound resume while a finger lifts.
for (const type of ["pointerup", "touchend"]) window.addEventListener(type, () => sound.wake());

// ---------- Test hook ----------

Object.defineProperty(window, "__mine", {
  value: Object.freeze({
    get state() {
      const base = { phase, speed, frameMs };
      if (!game) return base;
      const { engine: e, mode, key, taps, holds, peak } = game;
      return {
        ...base, mode, key, taps, holds, peak,
        seed: e.seed, tick: e.tick, h: e.h, D: e.D, wallet: e.wallet, mined: e.mined, won: e.won, rig: e.rig, racks: e.racks,
        pool: e.pool, cool: e.cool, heat: e.heat, hot: e.hot, blockPhase: e.phase, event: e.event ? { ...e.event } : null, blocks: game.blocks.length,
      };
    },
    /** `bot` plays the run by itself: "casual", "active", … (see bots.js) */
    start({ mode = "sprint", seed, key = null, bot = null } = {}) {
      start({ mode, seed, key, bot, hook: true });
    },
    setSpeed(x) {
      speed = Math.min(40, Math.max(0.1, Number(x) || 1));
    },
  }),
});

ui.setMuted(sound.muted);
goMenu();
requestAnimationFrame((now) => {
  last = now;
  frame(now);
});
