// Daily Challenge: one chain per UTC day, the same for everyone.
import { play } from "./bots.js";

// Frozen. Changing the prefix or any rule in engine.js changes past and current
// Dailies; do both together, with a new prefix.
export const PREFIX = "mine-v1:";
export const SPENT_BLOCK = 8; // confirming this block uses up the ranked attempt

const DAY_MS = 86_400_000;
const KEY = /^\d{4}-\d{2}-\d{2}$/;

export const dailySeed = (key) => PREFIX + key;

export function utcKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isKey(text) {
  if (typeof text !== "string" || !KEY.test(text)) return false;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(ms) && utcKey(ms) === text;
}

export function previousKey(key) {
  return utcKey(Date.parse(`${key}T00:00:00Z`) - DAY_MS);
}

/** The streak after playing `key`. Counts consecutive UTC days played, not won. */
export function nextStreak(daily, key) {
  if (daily.last === key) return daily.streak;
  return daily.last === previousKey(key) ? daily.streak + 1 : 1;
}

/** The streak to show today: it survives until a full UTC day is missed. */
export function currentStreak(daily, today) {
  return daily.last === today || daily.last === previousKey(today) ? daily.streak : 0;
}

const pars = new Map();
/** What the Casual bot mines on this day's chain, in sats. */
export function par(key) {
  if (!pars.has(key)) pars.set(key, play("casual", dailySeed(key)).mined);
  return pars.get(key);
}
