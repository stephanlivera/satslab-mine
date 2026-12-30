// Titles for a finished run. First match wins, best and rarest first.
import { HZ, RUN, YOU, halvings } from "./engine.js";

export const GRADES = {
  spectator: { label: "NETWORK SPECTATOR", color: "grey", line: "64 blocks went by. You watched every one." },
  satoshi: { label: "SATOSHI\u2019S RIG", color: "orange", glow: true, line: "Three blocks in four. The network is asking who you are." },
  baron: { label: "HASHRATE BARON", color: "orange", line: "You mined the majority. Please don\u2019t attack anyone." },
  lucky: { label: "SOLO LUCKY", color: "green", line: "Not one upgrade. Pure thumb." },
  bill: { label: "ELECTRICITY BILL", color: "red", line: "You overheated in an energy crisis. The invoice is in the post." },
  orphaned: { label: "ORPHANED", color: "red", line: "Right block, wrong tip. Several times." },
  sniper: { label: "FEE SNIPER", color: "cyan", line: "You were there when the mempool caught fire." },
  garage: { label: "GARAGE MINER", color: "amber", line: "An honest rig, an honest share of the blocks." },
  heater: { label: "SPACE HEATER", color: "grey", line: "Mostly warmth. Some bitcoin." },
};

const RULES = [
  ["spectator", (s) => s.mined === 0],
  ["satoshi", (s) => s.won >= 48],
  ["baron", (s) => s.won >= 33],
  ["lucky", (s) => s.bought === 0],
  ["bill", (s) => s.overheats > 0],
  ["orphaned", (s) => s.racesLost >= 4],
  ["sniper", (s) => s.feesMined >= 0.2 * s.mined],
  ["garage", (s) => s.won >= 16],
  ["heater", () => true],
];

/** Takes an engine or any object with the same counters. `h` is the next height. */
export function gradeOf(run) {
  const { mined, bought, overheats, racesLost, feesMined, h = RUN + 1 } = run;
  const won = h === RUN + 1 ? run.won : (run.won * RUN) / Math.max(1, h - 1); // Career, per 64 blocks
  const counters = { won, mined, bought, overheats, racesLost, feesMined };
  return RULES.find(([, rule]) => rule(counters))[0];
}

/** Halvings after which you still won a block, out of 4 in a Sprint. */
export function halvingsSurvived(blocks) {
  const eras = new Set();
  for (const b of blocks) if (b.winner === YOU && b.h <= RUN && halvings(b.h) > 0) eras.add(halvings(b.h));
  return eras.size;
}

/** Everything the end card, the PNG and the share text need. */
export function summary(engine, { peak = 0 } = {}) {
  const { won, mined, blocks, racesWon, racesLost, feesMined } = engine;
  const total = engine.h - 1;
  return {
    grade: gradeOf(engine),
    mined,
    won,
    total,
    winRate: total ? won / total : 0,
    feeShare: mined ? feesMined / mined : 0,
    racesWon,
    racesLost,
    survived: halvingsSurvived(blocks),
    seconds: engine.tick / HZ,
    peak,
    blocks: blocks.slice(-RUN),
  };
}
