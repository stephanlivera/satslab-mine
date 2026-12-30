// Which network event happens at which height. One per 8-block epoch, dealt from
// a shuffled deck, so every Sprint gets two of each plus a closing Frenzy.
import { draw } from "./rng.js";

export const EPOCH = 8;
export const EVENT_BLOCKS = 4;
export const EPOCHS_PER_CYCLE = 8; // 64 blocks: one quiet epoch, six from the deck, one Frenzy

export const BAN = "ban";
export const SURGE = "surge";
export const FRENZY = "frenzy";

export function deck(seed, cycle) {
  const cards = [BAN, BAN, SURGE, SURGE, FRENZY, FRENZY];
  for (let i = 5; i >= 1; i--) {
    const j = Math.floor(draw(seed, `deck${cycle}`, i) * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

/** The event of one epoch, or null for the quiet first epoch of each cycle. */
export function eventOfEpoch(seed, epoch) {
  const slot = epoch % EPOCHS_PER_CYCLE;
  if (slot === 0) return null;
  const type = slot === EPOCHS_PER_CYCLE - 1 ? FRENZY : deck(seed, Math.floor(epoch / EPOCHS_PER_CYCLE))[slot - 1];
  const start = epoch * EPOCH + 1 + Math.floor(draw(seed, "at", epoch) * 3);
  const mult = type === FRENZY ? 4 + Math.floor(draw(seed, "mult", epoch) * 5) : 1;
  return { type, start, end: start + EVENT_BLOCKS, mult };
}

/** The event covering height h, or null. */
export function eventAt(seed, h) {
  const event = eventOfEpoch(seed, Math.floor(h / EPOCH));
  return event && h >= event.start && h < event.end ? event : null;
}

/** Every event of a Sprint, in order. */
export function schedule(seed, epochs = EPOCHS_PER_CYCLE) {
  const list = [];
  for (let epoch = 1; epoch < epochs; epoch++) list.push(eventOfEpoch(seed, epoch));
  return list;
}
