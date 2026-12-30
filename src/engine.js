// The rules. No DOM, no clock, no Math.random: seed + inputs replay a run exactly.
//
// One unit of work is 2^20 hashes, money is integer sats, and step() is one tick
// of 1/60 s. Each height holds a fixed amount of work for you and for the network
// (see rng.js), which is statistically the same as rolling every hash.
import { draw, need } from "./rng.js";
import { BAN, SURGE, eventAt } from "./events.js";

export const HZ = 60;
export const RUN = 64;
export const RETARGET = 8;
export const HALVING = 16;
export const LAST_BLOCK = 21_000; // Career ends here
export const TARGET_S = 3.5;
export const CLAMP = 2;
export const D0 = 40;
export const SATS = 1e8;
export const UNIT = 2 ** 20; // hashes in one unit of work

export const TAP = 1.5;
export const HOLD = 1;
export const HOLD_RATE = 4;
export const MAX_TAPS = 12;
export const POWER = [1, 2.5, 6, 15];
export const RIGS = ["CPU", "GPU Rig", "FPGA", "ASIC"];
export const AUTO_CPU = 0.5;
export const AUTO_RIG = 1.5;
export const PRICE = [0, 100, 250, 500];
export const POOL = 150;
export const COOL = 150;
export const CHEAPER = 0.6;
export const RACK_GAIN = 1.2;
export const RACK_BLOCKS = 15;
const RACK_TAPS = 6;
export const POOL_SHARE = 0.5;
export const COOL_GAIN = 1.5;
export const NET0 = 9;
export const NET_GROWTH = 1.6;
export const NET_GROWTH_CAREER = 1.2;
export const FEE = [1, 1.5, 2, 3, 4];
export const BAN_LEFT = 0.4;
export const LAG = 15;
export const FREEZE = 24;
export const RACE_EASE = 3;
export const HEAT_TAP = 0.09;
export const HEAT_HOLD = 0.06;
export const COOLING = 0.27;
export const HOT = 0.4;
export const HOT_UNTIL = 0.35;
export const SURGE_AUTO = 0.25;

export const YOU = "YOU";
export const NET = "NET";
export const ORPHAN = "ORPHAN"; // the network's block, after yours went stale

export const RIG_SLOT = 0;
export const POOL_SLOT = 1;
export const COOL_SLOT = 2;

export const halvings = (h) => (h <= RUN ? Math.floor(h / HALVING) : 4 + Math.floor((h - RUN) / RUN));
export const era = (h) => Math.min(4, halvings(h));
export const subsidy = (h) => Math.floor((50 * SATS) / 2 ** halvings(h));
export const isHalving = (h) => h > 0 && halvings(h) !== halvings(h - 1);
export const netRate = (h) => NET0 * NET_GROWTH ** (Math.min(h, RUN) / 8) * NET_GROWTH_CAREER ** (Math.max(0, h - RUN) / 8);

export function fees(seed, h) {
  const base = Math.round(FEE[era(h)] * (0.6 + 0.8 * draw(seed, "fee", h)) * SATS);
  return base * (eventAt(seed, h)?.mult ?? 1);
}

const discounted = (btc, h) => Math.round(btc * CHEAPER ** era(h) * SATS);

export class Engine {
  /**
   * @param {string} seed
   * @param {object} [options]
   * @param {number} [options.last] final height
   * @param {object} [options.from] a Career save to continue
   */
  constructor(seed, { last = RUN, from = null } = {}) {
    this.seed = seed;
    this.last = last;
    this.tick = 0;
    this.h = 1;
    this.D = D0;
    this.epochTicks = 0;
    this.epochBlocks = 0;
    this.wallet = 0;
    this.mined = 0;
    this.rig = 0;
    this.racks = 0;
    this.pool = false;
    this.cool = false;
    this.won = 0;
    if (from) {
      const { h, D, epochSeconds, epochBlocks, wallet, mined, rig, racks, pool, cool, won } = from;
      Object.assign(this, { h, D, epochBlocks, wallet, mined, rig, racks, pool, cool, won });
      this.epochTicks = Math.round(epochSeconds * HZ);
    }
    this.firstHeight = this.h;

    // This session only
    this.heat = 0;
    this.hot = false;
    this.overheats = 0;
    this.feesMined = 0;
    this.racesWon = 0;
    this.racesLost = 0;
    this.bought = 0;
    this.firstHalvingTick = 0;
    this.blocks = [];
    this.done = this.h > this.last;

    /** What happened during the latest step, oldest first. */
    this.events = [];
    this.lastWork = 0; // work done by you in the latest step
    this.openBlock();
  }

  openBlock() {
    const { seed, h } = this;
    this.event = eventAt(seed, h);
    this.subsidy = subsidy(h);
    this.fee = fees(seed, h);
    this.needYou = need(seed, "you", h);
    this.needNet = need(seed, "net", h);
    this.you = 0;
    this.them = 0;
    this.phase = "mine"; // mine | lag | freeze | race
    this.timer = 0;
    this.gap = 0; // s between the two finds of an orphan race
    this.youFirst = false;
    this.work = 0;
    this.blockTicks = 0;
  }

  get reward() {
    return this.subsidy + this.fee;
  }
  get power() {
    return POWER[this.rig] * RACK_GAIN ** this.racks * (this.cool ? COOL_GAIN : 1);
  }
  get surging() {
    return this.event?.type === SURGE;
  }
  /** Rigs' own rolls per second. */
  get auto() {
    return (this.rig ? AUTO_RIG : AUTO_CPU) * (this.surging && !this.cool ? SURGE_AUTO : 1);
  }
  get net() {
    return netRate(this.h) * (this.event?.type === BAN ? BAN_LEFT : 1);
  }
  get seconds() {
    return this.tick / HZ;
  }

  /** Price of a slot in sats, or null when there is nothing (more) to buy. */
  price(slot) {
    const { h } = this;
    if (slot === RIG_SLOT) {
      if (this.rig < 3) return discounted(PRICE[this.rig + 1], h);
      return Math.round(((RACK_BLOCKS * (this.subsidy + FEE[era(h)] * SATS) * RACK_TAPS * POWER[3]) * RACK_GAIN ** this.racks) / netRate(h));
    }
    if (!this.rig) return null;
    if (slot === POOL_SLOT) return this.pool ? null : discounted(POOL, h);
    if (slot === COOL_SLOT) return this.cool ? null : discounted(COOL, h);
    return null;
  }

  affordable(slot) {
    const price = this.price(slot);
    return price !== null && price <= this.wallet;
  }

  buy(slot) {
    if (this.done || !this.affordable(slot)) return false;
    const price = this.price(slot);
    this.wallet -= price;
    if (slot === RIG_SLOT) {
      if (this.rig < 3) this.rig++;
      else this.racks++;
    } else if (slot === POOL_SLOT) this.pool = true;
    else this.cool = true;
    this.bought++;
    this.events.push({ type: "buy", slot, price });
    return true;
  }

  /** One tick. `buy` is a slot number or null. Returns the events of this tick. */
  step({ taps = 0, holds = 0, buy = null } = {}) {
    this.events.length = 0;
    this.lastWork = 0;
    if (this.done) return this.events;
    if (buy !== null) this.buy(buy);

    const y = this.power * (this.hot ? HOT : 1) * (TAP * taps + HOLD * holds + this.auto / HZ);
    this.lastWork = y;
    this.heatUp(taps, holds);
    const n = this.net / HZ;
    this.tick++;
    this.epochTicks++;
    this.blockTicks++;
    this.work += y;

    const dy = y / this.D;
    const dn = n / this.D;
    switch (this.phase) {
      case "mine":
        this.you += dy;
        this.them += dn;
        if (this.you >= this.needYou) {
          if (this.them + LAG * dn >= this.needNet) this.fork(true, Math.max(0, (this.needNet - this.them) / dn / HZ));
          else this.confirm(YOU);
        } else if (this.them >= this.needNet) {
          this.phase = "lag";
          this.timer = LAG;
          this.events.push({ type: "netfound" });
        }
        break;
      case "lag":
        this.you += dy;
        this.timer--;
        if (this.you >= this.needYou) this.fork(false, (LAG - this.timer) / HZ);
        else if (this.timer <= 0) this.confirm(NET);
        break;
      case "freeze":
        if (--this.timer <= 0) {
          this.phase = "race";
          this.raceYou = 0;
          this.raceNet = 0;
          this.needYou = need(this.seed, "raceYou", this.h);
          this.needNet = need(this.seed, "raceNet", this.h);
        }
        break;
      case "race":
        this.raceYou += RACE_EASE * dy;
        this.raceNet += RACE_EASE * dn;
        if (this.raceYou >= this.needYou) this.confirm(YOU, true);
        else if (this.raceNet >= this.needNet) this.confirm(ORPHAN, true);
        break;
    }
    return this.events;
  }

  heatUp(taps, holds) {
    if (this.surging && !this.cool) this.heat += HEAT_TAP * taps + HEAT_HOLD * holds;
    this.heat = Math.max(0, this.heat - COOLING / HZ);
    // Hashing on while throttled keeps adding heat past 1, so a masher who won't
    // stop stays throttled longer; the UI shows it as a full bar.
    if (!this.hot && this.heat >= 1) {
      this.heat = 1;
      this.hot = true;
      this.overheats++;
      this.events.push({ type: "overheat" });
    } else if (this.hot && this.heat <= HOT_UNTIL) {
      this.hot = false;
      this.events.push({ type: "cooled" });
    }
  }

  fork(youFirst, gap) {
    this.phase = "freeze";
    this.timer = FREEZE;
    this.youFirst = youFirst;
    this.gap = gap;
    this.events.push({ type: "fork", gap, youFirst });
  }

  confirm(winner, raced = false) {
    const { h, reward } = this;
    let paid = 0;
    if (winner === YOU) {
      paid = reward;
      this.won++;
      if (raced) this.racesWon++;
    } else {
      if (raced) this.racesLost++;
      if (this.pool) paid = Math.floor(POOL_SHARE * this.share * reward);
    }
    this.wallet += paid;
    this.mined += paid;
    this.feesMined += (paid * this.fee) / reward;
    const block = {
      h,
      winner,
      raced,
      gap: this.gap,
      youFirst: this.youFirst,
      subsidy: this.subsidy,
      fee: this.fee,
      paid,
      frenzy: (this.event?.mult ?? 1) > 1,
      work: this.work,
      D: this.D,
      ticks: this.blockTicks,
    };
    this.blocks.push(block);
    if (this.blocks.length > 512) this.blocks.shift(); // Career; a Sprint keeps all 64
    this.events.push({ type: "block", block });

    this.epochBlocks++;
    this.h++;
    if (this.h % RETARGET === 0) this.retarget();
    if (isHalving(this.h)) {
      if (!this.firstHalvingTick) this.firstHalvingTick = this.tick;
      if (this.h <= this.last) this.events.push({ type: "halving", h: this.h, from: subsidy(h), to: subsidy(this.h) });
    }
    if (this.h > this.last) {
      this.done = true;
      this.events.push({ type: "done" });
      return;
    }
    const before = this.event;
    this.openBlock();
    if (before && before.start !== this.event?.start) this.events.push({ type: "eventEnd", event: before });
    if (this.event && this.event.start !== before?.start) this.events.push({ type: "event", event: this.event });
  }

  /**
   * Your part of the work on this block, 0 … 1. The network's stops when it finds
   * the block; yours in the 250 ms after that still counts. Work in a race doesn't.
   */
  get share() {
    return this.you ? this.you / (this.you + this.them) : 0;
  }

  retarget() {
    const average = this.epochTicks / HZ / this.epochBlocks;
    const factor = Math.min(CLAMP, Math.max(1 / CLAMP, TARGET_S / average));
    this.D *= factor;
    this.epochTicks = 0;
    this.epochBlocks = 0;
    if (this.h <= this.last) this.events.push({ type: "retarget", factor, average, h: this.h });
  }

  /** What a Career needs to continue at the current height. */
  toSave() {
    const { seed, h, D, epochBlocks, wallet, mined, rig, racks, pool, cool, won } = this;
    return { seed, h, D, epochSeconds: this.epochTicks / HZ, epochBlocks, wallet, mined, rig, racks, pool, cool, won };
  }
}
