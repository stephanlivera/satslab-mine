// Scripted players. The Daily's Par is the Casual bot; the tests use all of them.
import { COOL_SLOT, Engine, HOLD_RATE, HZ, POOL_SLOT, RIG_SLOT } from "./engine.js";

/** The cheapest affordable slot; ties go left. */
function cheapest(engine) {
  let best = null;
  let bestPrice = Infinity;
  for (let slot = 0; slot < 3; slot++) {
    if (!engine.affordable(slot)) continue;
    const price = engine.price(slot);
    if (price < bestPrice) {
      best = slot;
      bestPrice = price;
    }
  }
  return best;
}

/** GPU, FPGA, Pool, ASIC, Cooling, racks: strictly in that order. */
function ordered(engine) {
  let next = RIG_SLOT;
  if (engine.rig === 2 && !engine.pool) next = POOL_SLOT;
  else if (engine.rig === 3 && !engine.cool) next = COOL_SLOT;
  return engine.affordable(next) ? next : null;
}

const throttled = (engine) => (engine.surging && !engine.cool && (engine.heat > 0.7 || engine.hot) ? 2.5 : 6);

export const BOTS = {
  idle: { rate: () => 0 },
  casual: { rate: () => 3, shop: cheapest },
  active: { rate: throttled, shop: ordered },
  purist: { rate: () => 6 },
  hold: { rate: () => HOLD_RATE, shop: cheapest, holds: true },
  masher: { rate: () => 12, shop: cheapest },
};

/** A function that plays one tick each time it is called. */
export function player(name, engine) {
  const { rate, shop, holds } = BOTS[name];
  const input = { taps: 0, holds: 0, buy: null };
  let rolls = 0;
  const next = () => {
    rolls += rate(engine) / HZ;
    const roll = rolls >= 1 - 1e-9 ? 1 : 0;
    rolls -= roll;
    input.taps = holds ? 0 : roll;
    input.holds = holds ? roll : 0;
    input.buy = shop && engine.tick % HZ === HZ - 1 ? shop(engine) : null;
    return engine.step(input);
  };
  next.input = input; // what it just did, for anyone drawing it
  return next;
}

/** Play a whole run and return the engine. */
export function play(name, seed, options) {
  const engine = new Engine(seed, options);
  const next = player(name, engine);
  while (!engine.done) next();
  return engine;
}
