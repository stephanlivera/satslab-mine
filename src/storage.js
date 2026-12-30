// Save data: one JSON object in localStorage, checked field by field on load.
import { LAST_BLOCK, RETARGET, SATS } from "./engine.js";
import { GRADES } from "./grade.js";
import { isKey, nextStreak } from "./daily.js";

export const KEY = "satslab_mine_v1";
const HISTORY_DAYS = 30;

export function emptySave() {
  return {
    v: 1,
    settings: { muted: false },
    best: { sprint: null, daily: null }, // sats
    stats: { runs: 0, blocks: 0, btc: 0, orphansWon: 0 },
    daily: { last: null, streak: 0, history: {} },
    career: null,
  };
}

const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
const count = (x, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(x) && x >= 0 && x <= max ? x : 0);
const sats = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : null);

/** A Career is all or nothing: a half-valid one would be a different game. */
export function validCareer(c) {
  if (!isObject(c)) return null;
  const whole = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
  const ok =
    typeof c.seed === "string" && c.seed.length > 0 && c.seed.length <= 64 &&
    whole(c.h, 1, LAST_BLOCK) &&
    Number.isFinite(c.D) && c.D > 0 &&
    Number.isFinite(c.epochSeconds) && c.epochSeconds >= 0 && c.epochSeconds < 1e6 &&
    whole(c.epochBlocks, 0, RETARGET - 1) &&
    whole(c.wallet, 0, Number.MAX_SAFE_INTEGER) &&
    whole(c.mined, c.wallet, Number.MAX_SAFE_INTEGER) &&
    whole(c.rig, 0, 3) &&
    whole(c.racks, 0, 5000) && (c.racks === 0 || c.rig === 3) &&
    typeof c.pool === "boolean" && typeof c.cool === "boolean" && (c.rig > 0 || !(c.pool || c.cool)) &&
    whole(c.won, 0, c.h - 1);
  if (!ok) return null;
  const { seed, h, D, epochSeconds, epochBlocks, wallet, mined, rig, racks, pool, cool, won } = c;
  return { seed, h, D, epochSeconds, epochBlocks, wallet, mined, rig, racks, pool, cool, won };
}

/** Keep every field that makes sense, default the rest. */
export function validate(raw) {
  const save = emptySave();
  if (!isObject(raw) || raw.v !== 1) return save;
  const { settings, best, stats, daily, career } = raw;
  if (isObject(settings)) save.settings.muted = settings.muted === true;
  if (isObject(best)) {
    save.best.sprint = sats(best.sprint);
    save.best.daily = sats(best.daily);
  }
  if (isObject(stats)) {
    for (const name of ["runs", "blocks", "orphansWon"]) save.stats[name] = count(stats[name]);
    if (Number.isFinite(stats.btc) && stats.btc >= 0) save.stats.btc = stats.btc;
  }
  if (isObject(daily)) {
    if (isKey(daily.last)) {
      save.daily.last = daily.last;
      save.daily.streak = Math.max(1, count(daily.streak));
    }
    if (isObject(daily.history)) {
      for (const [key, entry] of Object.entries(daily.history)) {
        if (!isKey(key) || !isObject(entry)) continue;
        save.daily.history[key] = {
          sats: sats(entry.sats),
          grade: Object.hasOwn(GRADES, entry.grade ?? "") ? entry.grade : null,
        };
      }
      trimHistory(save.daily.history);
    }
  }
  save.career = validCareer(career);
  return save;
}

function trimHistory(history) {
  for (const key of Object.keys(history).sort().slice(0, -HISTORY_DAYS)) delete history[key];
}

export class Store {
  /** @param {Storage | null} backend null when storage is unavailable */
  constructor(backend) {
    this.backend = backend;
    this.save = emptySave();
    let text = null;
    try {
      text = backend?.getItem(KEY) ?? null;
    } catch {
      this.backend = null;
    }
    if (text === null) return;
    try {
      const raw = JSON.parse(text);
      if (!isObject(raw) || raw.v !== 1) throw new TypeError("not a save");
      this.save = validate(raw);
    } catch {
      try {
        backend.setItem(`${KEY}_corrupt`, text);
        backend.removeItem(KEY);
      } catch { /* keep playing from memory */ }
    }
  }

  write() {
    try {
      this.backend?.setItem(KEY, JSON.stringify(this.save));
    } catch { /* full or blocked: keep playing from memory */ }
  }

  setMuted(muted) {
    this.save.settings.muted = muted;
    this.write();
  }

  dailySpent(key) {
    return Object.hasOwn(this.save.daily.history, key) || this.save.daily.last === key;
  }

  /** Block 8 of a Daily: the attempt now counts, finished or not. */
  spendDaily(key) {
    const { daily } = this.save;
    if (this.dailySpent(key)) return;
    daily.streak = nextStreak(daily, key);
    daily.last = key;
    daily.history[key] = { sats: null, grade: null };
    trimHistory(daily.history);
    this.write();
  }

  /**
   * Record a finished Sprint or Daily. Practice runs don't count.
   * Returns { best } telling whether it set a new record.
   */
  record({ mode, key, mined, won, racesWon, grade }) {
    if (mode !== "sprint" && mode !== "daily") return { best: false };
    const { save } = this;
    save.stats.runs++;
    this.addBlocks(won, mined, racesWon);
    const best = mined > (save.best[mode] ?? 0);
    if (best || save.best[mode] === null) save.best[mode] = mined;
    if (mode === "daily") {
      this.spendDaily(key);
      save.daily.history[key] = { sats: mined, grade };
    }
    this.write();
    return { best };
  }

  addBlocks(won, mined, racesWon) {
    const { stats } = this.save;
    stats.blocks += won;
    stats.btc = Number((stats.btc + mined / SATS).toFixed(8));
    stats.orphansWon += racesWon;
  }

  /** After every Career block. */
  saveCareer(career, block) {
    this.save.career = career;
    this.addBlocks(block.winner === "YOU" ? 1 : 0, block.paid, block.raced && block.winner === "YOU" ? 1 : 0);
    this.write();
  }

  endCareer() {
    this.save.career = null;
    this.write();
  }
}
