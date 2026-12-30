import test from "node:test";
import assert from "node:assert/strict";
import { currentStreak, dailySeed, isKey, nextStreak, par, previousKey, utcKey } from "../src/daily.js";
import { schedule } from "../src/events.js";
import { fnv1a32 } from "../src/rng.js";
import { play } from "../src/bots.js";
import { SATS } from "../src/engine.js";
import { emptySave, Store } from "../src/storage.js";

const FIXTURES = {
  "2026-12-30": {
    hash: 174692084, events: "Fx7@10 B@18 Fx6@25 S@33 B@43 S@51 Fx8@57",
    idle: [1, 37.2329, 157.63], casual: [35, 1027.9412, 146.0], active: [44, 1260.4409, 141.0], purist: [16, 566.7824, 161.78],
  },
  "2026-12-31": {
    hash: 191469703, events: "S@9 B@18 Fx6@27 S@34 B@43 Fx7@49 Fx8@58",
    idle: [1, 26.1335, 167.78], casual: [19, 553.0515, 142.67], active: [37, 1074.7336, 111.27], purist: [10, 362.785, 168.78],
  },
  "2027-01-01": {
    hash: 2362983459, events: "B@10 Fx5@17 B@26 S@34 S@43 Fx7@49 Fx7@57",
    idle: [2, 102.2072, 154.72], casual: [29, 883.0277, 138.38], active: [49, 1322.791, 119.33], purist: [13, 484.2801, 150.37],
  },
};

for (const [key, { hash, events, ...bots }] of Object.entries(FIXTURES)) {
  test(`the ${key} Daily is frozen`, () => {
    const seed = dailySeed(key);
    assert.equal(fnv1a32(seed), hash);
    assert.equal(schedule(seed).map((e) => `${e.type[0].toUpperCase()}${e.mult > 1 ? `x${e.mult}` : ""}@${e.start}`).join(" "), events);
    for (const [bot, [won, btc, seconds]] of Object.entries(bots)) {
      const engine = play(bot, seed);
      assert.equal(engine.won, won, bot);
      assert.equal((engine.mined / SATS).toFixed(4), btc.toFixed(4), bot);
      assert.equal(engine.seconds.toFixed(2), seconds.toFixed(2), bot);
    }
    assert.equal((par(key) / SATS).toFixed(4), bots.casual[1].toFixed(4));
    assert.equal(par(key), par(key));
  });
}

test("the day changes at midnight UTC", () => {
  assert.equal(utcKey(Date.UTC(2026, 11, 30, 23, 59, 59)), "2026-12-30");
  assert.equal(utcKey(Date.UTC(2026, 11, 31)), "2026-12-31");
  assert.equal(previousKey("2027-01-01"), "2026-12-31");
  assert.equal(previousKey("2028-03-01"), "2028-02-29");
  assert.ok(isKey("2026-12-30") && !isKey("2026-02-30") && !isKey("today") && !isKey(5));
});

test("streaks count days in a row", () => {
  const daily = { last: "2026-12-30", streak: 4 };
  assert.equal(nextStreak(daily, "2026-12-31"), 5);
  assert.equal(nextStreak(daily, "2026-12-30"), 4);
  assert.equal(nextStreak(daily, "2027-01-02"), 1);
  assert.equal(currentStreak(daily, "2026-12-31"), 4);
  assert.equal(currentStreak(daily, "2027-01-01"), 0);
});

test("a Daily is spent once, and history keeps 30 days", () => {
  const store = new Store(null);
  assert.deepEqual(store.save, emptySave());
  for (let day = 1; day <= 31; day++) store.spendDaily(`2026-12-${String(day).padStart(2, "0")}`);
  const { daily } = store.save;
  assert.equal(daily.streak, 31);
  assert.equal(Object.keys(daily.history).length, 30);
  assert.ok(store.dailySpent("2026-12-31") && !store.dailySpent("2027-01-01"));
  store.spendDaily("2026-12-31");
  assert.equal(daily.streak, 31);
  store.record({ mode: "daily", key: "2026-12-31", mined: 5, won: 1, racesWon: 0, grade: "heater" });
  assert.deepEqual(daily.history["2026-12-31"], { sats: 5, grade: "heater" });
});
