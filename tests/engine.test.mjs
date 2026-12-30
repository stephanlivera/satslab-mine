import test from "node:test";
import assert from "node:assert/strict";
import {
  COOL_SLOT, Engine, FREEZE, HZ, LAG, NET, ORPHAN, POOL_SLOT, RIG_SLOT, SATS, YOU, fees, halvings, isHalving, netRate, subsidy,
} from "../src/engine.js";
import { BAN, FRENZY, SURGE, deck, eventAt, schedule } from "../src/events.js";
import { play, player } from "../src/bots.js";
import { GRADES, gradeOf, halvingsSurvived, summary } from "../src/grade.js";
import { hashOf, isClose, sampleBits, targetBits } from "../src/samples.js";
import { coin, difficulty, hashrate, nonces, signed } from "../src/format.js";
import { Store, KEY, emptySave, validCareer, validate } from "../src/storage.js";
import { shareText, squares } from "../src/card.js";
import { mulberry32 } from "../src/rng.js";

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} is not ${b}`);

test("subsidy halves on the first block of each period", () => {
  const edges = [[1, 50], [15, 50], [16, 25], [31, 25], [32, 12.5], [47, 12.5], [48, 6.25], [63, 6.25], [64, 3.125], [127, 3.125], [128, 1.5625], [191, 1.5625], [192, 0.78125]];
  for (const [h, btc] of edges) assert.equal(subsidy(h), btc * SATS, `block ${h}`);
  const at = Array.from({ length: 300 }, (_, h) => h).filter(isHalving);
  assert.deepEqual(at, [16, 32, 48, 64, 128, 192, 256]);
  assert.equal(subsidy(21_000), 0);
  assert.ok(Number.isInteger(subsidy(500)));
  assert.equal(halvings(127), 4);
});

test("network hashrate follows the growth curve", () => {
  near(netRate(1), 9 * 1.6 ** (1 / 8));
  assert.equal(netRate(64).toFixed(1), "386.5");
  near(netRate(72) / netRate(64), 1.2);
});

test("events: quiet start, one per epoch, never on a retarget, Frenzy last", () => {
  for (let i = 0; i < 200; i++) {
    const seed = `ev-${i}`;
    const list = schedule(seed);
    assert.equal(list.length, 7);
    const counts = { [BAN]: 0, [SURGE]: 0, [FRENZY]: 0 };
    list.forEach((e, j) => {
      const epoch = j + 1;
      counts[e.type]++;
      assert.ok(e.start >= epoch * 8 + 1 && e.start <= epoch * 8 + 3);
      assert.ok(e.end <= epoch * 8 + 7);
      if (e.type === FRENZY) assert.ok(e.mult >= 4 && e.mult <= 8);
      else assert.equal(e.mult, 1);
    });
    assert.deepEqual(counts, { [BAN]: 2, [SURGE]: 2, [FRENZY]: 3 });
    assert.equal(list[6].type, FRENZY);
    for (let h = 1; h < 8; h++) assert.equal(eventAt(seed, h), null);
    assert.equal(eventAt(seed, 64), null);
  }
  assert.notDeepEqual(deck("career", 0).concat(deck("career", 1)), deck("other", 0).concat(deck("other", 1)));
});

test("fees stay in their band and multiply in a Frenzy", () => {
  const mean = [1, 1.5, 2, 3, 4];
  for (let i = 0; i < 50; i++) {
    for (let h = 1; h <= 64; h++) {
      const event = eventAt(`fee-${i}`, h);
      const base = fees(`fee-${i}`, h) / (event?.mult ?? 1) / SATS / mean[Math.min(4, Math.floor(h / 16))];
      assert.ok(base >= 0.6 - 1e-7 && base <= 1.4 + 1e-7);
      assert.ok(Number.isInteger(fees(`fee-${i}`, h)));
    }
  }
});

test("retargets: clamp, first epoch of 7, 8 after that", () => {
  for (const bot of ["idle", "casual", "masher"]) {
    for (let i = 0; i < 40; i++) {
      const engine = new Engine(`rt-${i}`);
      const next = player(bot, engine);
      let ticks = 0;
      let blocks = 0;
      let before = engine.D;
      let seen = 0;
      while (!engine.done) {
        const events = next();
        ticks++;
        for (const e of events) {
          if (e.type === "block") blocks++;
          if (e.type !== "retarget") continue;
          assert.equal(e.h % 8, 0);
          assert.equal(blocks, seen++ ? 8 : 7);
          near(e.average, ticks / HZ / blocks);
          near(e.factor, Math.min(2, Math.max(0.5, 3.5 / e.average)));
          near(engine.D, before * e.factor);
          before = engine.D;
          ticks = blocks = 0;
        }
        assert.ok(engine.wallet >= 0);
      }
      assert.equal(seen, 8); // 8, 16, … 64
    }
  }
});

test("a halving is announced with the block that starts it", () => {
  const engine = new Engine("halve");
  const next = player("casual", engine);
  const seen = [];
  while (!engine.done) for (const e of next()) if (e.type === "halving") seen.push([e.h, e.from / SATS, e.to / SATS]);
  assert.deepEqual(seen, [[16, 50, 25], [32, 25, 12.5], [48, 12.5, 6.25], [64, 6.25, 3.125]]);
});

/** Step until the engine reports `type`, tapping when `tap(engine)` says so. */
function until(engine, type, tap = () => 0) {
  while (!engine.done) {
    const hit = engine.step({ taps: tap(engine) }).find((e) => e.type === type);
    if (hit) return hit;
  }
  return null;
}

test("the network's block needs 250 ms to arrive", () => {
  const engine = new Engine("lag");
  engine.needYou = Infinity;
  until(engine, "netfound");
  const at = engine.tick;
  const { block } = until(engine, "block");
  assert.equal(engine.tick - at, LAG);
  assert.equal(block.winner, NET);
  assert.equal(block.paid, 0);
});

test("two finds within 250 ms make an orphan race, in either order", () => {
  // The network first, you 5 ticks later
  let engine = new Engine("race");
  engine.needYou = Infinity;
  until(engine, "netfound");
  for (let i = 0; i < 4; i++) engine.step();
  engine.needYou = 0;
  let [fork] = engine.step();
  assert.equal(fork.type, "fork");
  assert.equal(fork.youFirst, false);
  near(fork.gap, 5 / HZ);
  const at = engine.tick;
  const reward = engine.reward;
  while (engine.phase === "freeze") engine.step({ taps: 1 });
  assert.equal(engine.tick - at, FREEZE);
  engine.needYou = 0;
  let { block } = until(engine, "block");
  assert.equal(block.winner, YOU);
  assert.equal(block.raced, true);
  assert.equal(engine.mined, reward);
  assert.equal(engine.racesWon, 1);

  // You first, the network 6 ticks away
  engine = new Engine("race");
  engine.step();
  const dn = engine.net / HZ / engine.D;
  engine.needYou = 0;
  engine.needNet = engine.them + 7 * dn;
  [fork] = engine.step();
  assert.equal(fork.type, "fork");
  assert.equal(fork.youFirst, true);
  near(fork.gap, 6 / HZ, 1e-6);
  while (engine.phase === "freeze") engine.step();
  engine.needYou = Infinity;
  engine.needNet = 0;
  ({ block } = until(engine, "block"));
  assert.equal(block.winner, ORPHAN);
  assert.equal(engine.racesLost, 1);
  assert.equal(engine.mined, 0);

  // You first and the network nowhere near: no race
  engine = new Engine("race");
  engine.needYou = 0;
  engine.needNet = 100;
  assert.equal(until(engine, "block").block.winner, YOU);
});

test("a race is three times easier for both sides", () => {
  const engine = new Engine("ease");
  engine.fork(true, 0);
  while (engine.phase === "freeze") engine.step();
  engine.needYou = engine.needNet = Infinity;
  engine.step({ taps: 1 });
  near(engine.raceYou, (3 * (1.5 + 0.5 / HZ)) / engine.D);
  near(engine.raceNet, (3 * netRate(1)) / HZ / engine.D);
});

test("upgrades: prices, order, discounts and the wallet", () => {
  const engine = new Engine("shop");
  assert.equal(engine.price(RIG_SLOT), 100 * SATS);
  assert.equal(engine.price(POOL_SLOT), null);
  assert.equal(engine.price(COOL_SLOT), null);
  assert.equal(engine.buy(RIG_SLOT), false);
  engine.wallet = 100 * SATS;
  engine.step({ buy: POOL_SLOT });
  assert.equal(engine.pool, false);
  engine.step({ buy: RIG_SLOT });
  assert.deepEqual([engine.rig, engine.wallet, engine.power, engine.auto], [1, 0, 2.5, 1.5]);
  engine.wallet = 1050 * SATS;
  for (const slot of [POOL_SLOT, COOL_SLOT, RIG_SLOT, RIG_SLOT, POOL_SLOT]) engine.buy(slot);
  assert.deepEqual([engine.rig, engine.pool, engine.cool, engine.wallet], [3, true, true, 0]);
  near(engine.power, 15 * 1.5);
  assert.equal(engine.price(POOL_SLOT), null);
  const rack = Math.round((15 * 51 * SATS * 6 * 15) / netRate(1));
  assert.equal(engine.price(RIG_SLOT), rack);
  engine.wallet = rack;
  engine.buy(RIG_SLOT);
  near(engine.power, 15 * 1.5 * 1.2);
  near(engine.price(RIG_SLOT), rack * 1.2, 1e-6);

  const later = new Engine("shop", { from: { ...new Engine("shop").toSave(), h: 48, rig: 1 } });
  assert.equal(later.price(RIG_SLOT), Math.round(250 * 0.6 ** 3 * SATS));
  assert.equal(later.price(COOL_SLOT), Math.round(150 * 0.6 ** 3 * SATS));
});

test("a pool pays half your share of the work", () => {
  const engine = new Engine("pool");
  Object.assign(engine, { rig: 1, pool: true, needYou: Infinity });
  const { block } = until(engine, "block", (e) => (e.tick % 20 === 0 ? 1 : 0));
  assert.equal(block.winner, NET);
  assert.ok(block.paid > 0 && block.paid < (block.subsidy + block.fee) / 2);
  assert.equal(engine.mined, block.paid);
});

test("a pool counts your work until the network's block arrives, but not the race", () => {
  const start = () => Object.assign(new Engine("pool"), { rig: 1, pool: true, needYou: Infinity });
  const paid = (lagTaps) => until(start(), "block", (e) => (e.phase === "lag" ? lagTaps : 0)).block.paid;
  assert.ok(paid(1) > paid(0));
  const raced = (taps) => {
    const engine = start();
    until(engine, "netfound");
    engine.fork(false, 0);
    while (engine.phase === "freeze") engine.step();
    Object.assign(engine, { needYou: Infinity, needNet: 0.5 });
    return until(engine, "block", () => taps).block.paid;
  };
  assert.equal(raced(1), raced(0));
});

test("bans, surges and cooling change the right rates", () => {
  const seed = "mine-v1:2026-12-30"; // Ban at 18, Surge at 33
  const at = (h, more = {}) => new Engine(seed, { from: { ...new Engine(seed).toSave(), h, rig: 2, ...more } });
  near(at(18).net, 0.4 * netRate(18));
  near(at(17).net, netRate(17));
  assert.equal(at(33).auto, 1.5 * 0.25);
  assert.equal(at(33, { cool: true }).auto, 1.5);
});

test("heat: only fast tapping without Cooling overheats", () => {
  const seed = "mine-v1:2026-12-30";
  const surge = (bot, cool) => {
    const engine = new Engine(seed, { from: { ...new Engine(seed).toSave(), h: 33, rig: 2, cool } });
    const next = player(bot, engine);
    const start = engine.tick;
    engine.needYou = engine.needNet = Infinity;
    let peak = 0;
    while (engine.tick - start < 20 * HZ) {
      next();
      peak = Math.max(peak, engine.heat);
      if (engine.hot) return { hotAfter: (engine.tick - start) / HZ, engine };
    }
    return { hotAfter: Infinity, peak };
  };
  assert.equal(surge("casual", false).hotAfter, Infinity);
  assert.equal(surge("hold", false).hotAfter, Infinity);
  assert.equal(surge("purist", true).hotAfter, Infinity);
  const { hotAfter, engine } = surge("purist", false);
  assert.ok(hotAfter > 3.3 && hotAfter < 4.5, `${hotAfter}`);
  const from = engine.tick;
  engine.step({ taps: 1 });
  near(engine.lastWork, 6 * 0.4 * (1.5 + (1.5 * 0.25) / HZ));
  while (engine.hot) engine.step();
  assert.ok(Math.abs((engine.tick - from) / HZ - 2.4) < 0.45);
});

test("the same inputs replay the same run", () => {
  const inputs = [];
  const a = new Engine("replay");
  const next = player("active", a);
  while (!a.done) {
    next();
    inputs.push({ ...next.input });
  }
  const b = new Engine("replay");
  for (const input of inputs) b.step(input);
  assert.deepEqual(b.blocks, a.blocks);
  assert.deepEqual([b.wallet, b.mined, b.D, b.tick], [a.wallet, a.mined, a.D, a.tick]);
  assert.equal(b.step({ taps: 1 }).length, 0); // finished means finished
});

test("a Career saved after any block continues exactly", () => {
  const straight = new Engine("career-save", { last: 200 });
  const next = player("casual", straight);
  while (straight.h < 100) next();
  const saved = validCareer(JSON.parse(JSON.stringify(straight.toSave())));
  const resumed = new Engine(saved.seed, { last: 200, from: saved });
  for (const e of [straight, resumed]) {
    e.heat = 0;
    while (!e.done) e.step({ taps: e.blockTicks % 20 === 0 ? 1 : 0 });
  }
  for (const field of ["h", "wallet", "mined", "won", "rig", "racks", "D"]) assert.equal(resumed[field], straight[field], field);
});

test("every grade is reachable", () => {
  const base = { won: 10, mined: 100, bought: 2, overheats: 0, racesLost: 0, feesMined: 5 };
  const fixtures = {
    spectator: { won: 0, mined: 0 }, satoshi: { won: 48 }, baron: { won: 33 }, lucky: { bought: 0 }, bill: { overheats: 1 },
    orphaned: { racesLost: 4 }, sniper: { feesMined: 20 }, garage: { won: 16 }, heater: {},
  };
  assert.deepEqual(Object.keys(fixtures), Object.keys(GRADES));
  for (const [grade, change] of Object.entries(fixtures)) assert.equal(gradeOf({ ...base, ...change }), grade);
  assert.equal(gradeOf({ ...base, won: 47 }), "baron");
  // A whole Career is graded per 64 blocks
  assert.equal(gradeOf({ ...base, won: 600, h: 1025 }), "baron");
});

test("halvings survived needs a win in each era", () => {
  const win = (h) => ({ h, winner: YOU });
  assert.equal(halvingsSurvived([win(3), win(15)]), 0);
  assert.equal(halvingsSurvived([win(16), win(20), win(40)]), 2);
  assert.equal(halvingsSurvived([win(16), win(32), win(48), win(64)]), 4);
});

test("stream samples agree with the engine", () => {
  let n = 0;
  const random = () => mulberry32(n++);
  for (let i = 0; i < 20_000; i++) {
    const D = 40 * 2 ** (random() * 8);
    const target = targetBits(D);
    const r = 0.001 + random();
    const hit = i % 2 === 0;
    const bits = sampleBits(target, r, hit, random());
    assert.ok(Number.isFinite(bits));
    assert.equal(bits >= target, hit);
    if (hit) assert.ok(!isClose(target, bits) || bits === target);
    const { zeros, tail } = hashOf(bits, random);
    assert.equal(zeros + tail.length, 64);
    // The digits themselves say the same thing as the height on the stream
    const shown = 4 * zeros - Math.log2(parseInt(tail.slice(0, 8), 16) / 2 ** 32);
    assert.ok(Math.abs(shown - bits) < 1e-5 + 2 ** -26, `${shown} ${bits}`);
    assert.notEqual(tail[0], "0");
  }
  near(sampleBits(30, 0.1, false, 1 - 1 / Math.E), 30 - Math.log2(11));
  assert.ok(isClose(30, 30 - Math.log2(1.14)) && !isClose(30, 30 - Math.log2(1.16)));
  assert.equal(hashOf(720).zeros, 180); // deep in a Career
});

test("numbers read well at every size", () => {
  assert.equal(hashrate(9), "9.44 MH/s");
  assert.equal(hashrate(0), "0.00 H/s");
  assert.match(hashrate(1e40), /^1\.0e46 H\/s$/);
  assert.equal(nonces(100), "105M");
  assert.equal(coin(312_500_000), "3.125");
  assert.equal(coin(305), "305 sats");
  assert.equal(coin(0), "0");
  assert.equal(signed(-0.18), "\u221218%");
  assert.equal(signed(0.38), "+38%");
  assert.equal(signed(-0.001), "+0%");
  assert.equal(difficulty(40), "1.00");
});

class Memory {
  constructor(items = {}) {
    this.items = items;
  }
  getItem(key) {
    return this.items[key] ?? null;
  }
  setItem(key, value) {
    this.items[key] = String(value);
  }
  removeItem(key) {
    delete this.items[key];
  }
}

test("saves survive a reload, and bad fields are dropped one by one", () => {
  const disk = new Memory();
  const store = new Store(disk);
  store.setMuted(true);
  assert.equal(store.record({ mode: "sprint", mined: 5e8, won: 3, racesWon: 1, grade: "heater" }).best, true);
  assert.equal(store.record({ mode: "sprint", mined: 4e8, won: 2, racesWon: 0, grade: "heater" }).best, false);
  assert.equal(store.record({ mode: "practice", key: "2026-12-30", mined: 9e9, won: 60, racesWon: 0, grade: "satoshi" }).best, false);
  store.record({ mode: "daily", key: "2026-12-30", mined: 7e8, won: 4, racesWon: 0, grade: "garage" });
  const career = new Engine("c").toSave();
  store.saveCareer(career, { winner: YOU, paid: 1e8, raced: true });
  const again = new Store(disk).save;
  assert.deepEqual(again, store.save);
  assert.deepEqual(again.best, { sprint: 5e8, daily: 7e8 });
  assert.deepEqual(again.stats, { runs: 3, blocks: 10, btc: 17, orphansWon: 2 });
  assert.equal(again.daily.streak, 1);

  const messy = validate({ v: 1, settings: { muted: "yes" }, best: { sprint: -4, daily: Infinity }, stats: { runs: 2.5, blocks: 7 }, daily: { last: "2026-13-40", history: { nope: {}, "2026-01-02": { sats: 5, grade: "constructor" } } }, career: { h: 5 } });
  assert.deepEqual(messy, { ...emptySave(), stats: { runs: 0, blocks: 7, btc: 0, orphansWon: 0 }, daily: { last: null, streak: 0, history: { "2026-01-02": { sats: 5, grade: null } } } });
});

test("a Career with one impossible field is refused whole", () => {
  const good = { ...new Engine("c").toSave(), h: 30, rig: 3, racks: 2, won: 10, mined: 5e9, wallet: 1e9 };
  assert.deepEqual(validCareer(good), good);
  const bad = { seed: "", h: 21_001, D: NaN, epochSeconds: -1, epochBlocks: 8, wallet: 6e9, rig: 4, racks: 1.5, pool: 1, won: 30 };
  for (const [field, value] of Object.entries(bad)) assert.equal(validCareer({ ...good, [field]: value }), null, field);
  assert.equal(validCareer({ ...good, rig: 2 }), null); // racks need an ASIC
});

test("corrupt or missing storage never stops the game", () => {
  for (const text of ["{oops", "null", "[]", '{"v":9}']) {
    const disk = new Memory({ [KEY]: text });
    assert.deepEqual(new Store(disk).save, emptySave());
    assert.equal(disk.items[`${KEY}_corrupt`], text);
    assert.equal(disk.items[KEY], undefined);
  }
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); } };
  for (const backend of [null, broken]) {
    const store = new Store(backend);
    store.record({ mode: "sprint", mined: 1, won: 1, racesWon: 0, grade: "heater" });
    assert.equal(store.save.best.sprint, 1);
  }
});

test("the share text is the one in the design", () => {
  const engine = play("casual", "mine-v1:2026-12-30");
  const result = { ...summary(engine), mode: "daily", key: "2026-12-30" };
  assert.equal(shareText(result), `Block Miner · Daily 2026-12-30
1,027.94 BTC · 35/64 blocks · HASHRATE BARON
⬛⬛🟥🟧🟧🟧🟧⬛
🟧⬛🟨⬛⬛⬛⬛⬛
⬛🟧🟧🟧🟧🟧🟧🟧
⬛⬛⬛🟨⬛🟧🟧⬛
⬛🟧🟧🟧🟧⬛🟧🟧
⬛🟧🟧🟧🟧🟧⬛⬛
🟧🟧⬛🟧🟧🟧🟧⬛
⬛⬛🟨⬛⬛⬛⬛🟧
https://mine.satslab.cc`);
  assert.equal(squares(result.blocks).length, 8);
});
