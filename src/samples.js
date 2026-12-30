// The hashes you see. Every dot is an honest sample given what the engine already
// decided, and none of this randomness ever goes back into the engine.
import { UNIT } from "./engine.js";

const UNIT_BITS = Math.log2(UNIT);
const HEX_DIGITS = 64;

/** Leading zero bits of the target at difficulty D. */
export const targetBits = (D) => UNIT_BITS + Math.log2(D);

/**
 * Leading zero bits of the best hash in a roll, never whole numbers.
 * A miss sits at target * (1 + E / r), a hit at target * U.
 * @param {number} target target in bits
 * @param {number} r expected hits in this roll, work / D
 * @param {boolean} hit what the engine said
 * @param {number} u uniform in [0, 1)
 */
export function sampleBits(target, r, hit, u) {
  if (hit) return target - Math.log2(1 - u);
  return target - Math.log2(1 - Math.log(1 - u) / r);
}

/** A miss within 15% of the target. */
export const isClose = (target, bits) => bits <= target && target - bits < Math.log2(1.15);

/** A 256-bit hash with this many leading zero bits, as { zeros, tail }. */
export function hashOf(bits, random = Math.random) {
  const zeros = Math.floor(bits / 4);
  const lead = Math.min(0xffffffff, Math.floor(2 ** (4 * zeros - bits) * 2 ** 32));
  let tail = lead.toString(16).padStart(8, "0");
  while (tail.length < HEX_DIGITS - zeros) tail += Math.floor(random() * 0x100000000).toString(16).padStart(8, "0");
  return { zeros, tail: tail.slice(0, Math.max(8, HEX_DIGITS - zeros)) };
}

/** Late in a Career there are more zeros than anyone can count. */
export const zerosText = (zeros) => (zeros <= 24 ? "0".repeat(zeros) : `0\u00d7${zeros} `);
