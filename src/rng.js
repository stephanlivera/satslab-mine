// Stateless randomness. Every number is a function of (seed, stream, n), so
// nothing a player does can shift the luck that is waiting at a later height.

export function fnv1a32(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** First output of mulberry32, in [0, 1). */
export function mulberry32(a) {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), a | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const draw = (seed, stream, n) => mulberry32(fnv1a32(`${seed}:${stream}:${n}`));

/** Work still to do at height n, in units of "expected blocks" (exponential, mean 1). */
export const need = (seed, stream, n) => -Math.log(1 - draw(seed, stream, n));
