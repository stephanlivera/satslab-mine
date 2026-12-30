// The table in design.md, replayed. If one of these fails after a rule change, the
// game got easier or harder, and past Dailies changed with it.
import test from "node:test";
import assert from "node:assert/strict";
import { play } from "../src/bots.js";
import { HZ, LAST_BLOCK, SATS } from "../src/engine.js";

const RUNS = 1000;

function quantile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const i = (sorted.length - 1) * p;
  return sorted[Math.floor(i)] + (i % 1) * (sorted[Math.ceil(i)] - sorted[Math.floor(i)]);
}

const runs = {};
const all = (bot) => (runs[bot] ??= Array.from({ length: RUNS }, (_, i) => play(bot, `bal-${i}`)));
const median = (bot, of) => quantile(all(bot).map(of), 0.5);

const halving = (e) => e.firstHalvingTick / HZ;
const time = (e) => e.seconds;
const btc = (e) => e.mined / SATS;
const feeShare = (e) => (e.mined ? (100 * e.feesMined) / e.mined : 0);

//         1st halving, Sprint s, blocks won, BTC, fee share %
const TABLE = {
  idle: [48.8, 156.4, 1, 26, 1.8],
  casual: [35.6, 140.7, 30, 942, 16.0],
  active: [26.3, 127.5, 44, 1243, 15.9],
  purist: [38.2, 156.4, 11, 417, 5.8],
  hold: [36.8, 142.4, 28, 863, 15.8],
  masher: [18.0, 103.4, 53, 1501, 15.3],
};

/** Within 1%, or within rounding of the printed number. */
function close(actual, wanted, rounding, what) {
  assert.ok(Math.abs(actual - wanted) <= Math.max(0.01 * wanted, rounding), `${what}: ${actual}, not ${wanted}`);
}

for (const [bot, [first, sprint, won, mined, share]] of Object.entries(TABLE)) {
  test(`${bot} matches the balance table`, () => {
    close(median(bot, halving), first, 0.05, "first halving");
    close(median(bot, time), sprint, 0.05, "sprint");
    assert.equal(median(bot, (e) => e.won), won);
    close(median(bot, btc), mined, 0.5, "BTC");
    close(median(bot, feeShare), share, 0.05, "fee share");
  });
}

test("a casual tapper gets there in good time", () => {
  const casual = all("casual");
  const first = median("casual", halving);
  assert.ok(first >= 30 && first <= 45, `first halving after ${first} s`);
  const inTime = casual.filter((e) => e.seconds >= 120 && e.seconds <= 180).length;
  assert.ok(inTime >= 0.95 * RUNS, `${inTime} runs in 2 to 3 minutes`);
  assert.ok(casual.filter((e) => e.rig === 3).length >= 0.9 * RUNS);
});

test("nothing stalls and nothing explodes", () => {
  for (const e of all("idle")) assert.ok(e.seconds <= 300);
  assert.ok(median("masher", (e) => e.won) <= 56);
  for (const bot of Object.keys(TABLE)) {
    for (const e of all(bot)) {
      assert.ok(Number.isFinite(e.D) && e.D > 0 && Number.isSafeInteger(e.mined) && e.wallet >= 0);
      assert.ok(e.D / 40 < 400, `difficulty ${e.D / 40}`);
      assert.equal(e.blocks.length, 64);
    }
  }
});

test("only the masher and the purist ever overheat", () => {
  for (const bot of ["idle", "casual", "hold", "active"]) assert.equal(all(bot).filter((e) => e.overheats).length, 0, bot);
  assert.ok(all("purist").filter((e) => e.overheats).length > 0.9 * RUNS);
});

test("upgrades beat tapping", () => {
  assert.ok(median("casual", btc) > 2 * median("purist", btc));
});

for (const [bot, low, high] of [["casual", 0.45, 0.65], ["active", 0.65, 0.8]]) {
  test(`a full Career stays finite and fair: ${bot}`, () => {
    let wonBefore = 0;
    const engine = play(bot, "career-0", { last: 1023 });
    wonBefore = engine.won;
    const full = play(bot, "career-0", { last: LAST_BLOCK });
    assert.equal(full.h, LAST_BLOCK + 1);
    for (const field of ["D", "wallet", "mined", "power", "net", "heat"]) assert.ok(Number.isFinite(full[field]), field);
    assert.ok(Number.isSafeInteger(full.mined));
    const rate = (full.won - wonBefore) / (LAST_BLOCK - 1023);
    assert.ok(rate >= low && rate <= high, `won ${rate}`);
  });
}
