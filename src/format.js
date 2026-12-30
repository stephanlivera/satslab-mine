// Numbers as people read them.
import { D0, SATS, UNIT } from "./engine.js";

const fixed = new Map();
function formatter(digits) {
  if (!fixed.has(digits)) fixed.set(digits, new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  return fixed.get(digits);
}

export const btc = (sats, digits = 2) => formatter(digits).format(sats / SATS);
export const whole = (n) => formatter(0).format(n);

/** 25, 12.5, 3.125: no padding. Late in a Career the subsidy is down to sats. */
export const coin = (sats) => (sats > 0 && sats < 1e5 ? `${whole(sats)} sats` : String(Number((sats / SATS).toPrecision(5))));

/** "+12%" with a real minus sign. */
export function signed(ratio, digits = 0) {
  const text = Math.abs(ratio * 100).toFixed(digits);
  return `${ratio < 0 && Number(text) ? "\u2212" : "+"}${text}%`;
}

const scientific = (n) => n.toExponential(1).replace("e+", "e");
const short = (n) => (n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : n.toFixed(0));

function scaled(n, units) {
  let i = 0;
  while (n >= 999.5 && i < units.length) {
    n /= 1000;
    i++;
  }
  return i < units.length ? [short(n), units[i]] : null;
}

const RATES = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s", "EH/s", "ZH/s", "YH/s"];
/** Work units per second as a hashrate; past YH/s in scientific notation. */
export function hashrate(units) {
  const hashes = units * UNIT;
  const parts = scaled(hashes, RATES);
  return parts ? parts.join(" ") : `${scientific(hashes)} H/s`;
}

const COUNTS = ["", "K", "M", "B", "T"];
export function nonces(units) {
  const hashes = Math.round(units * UNIT);
  return scaled(hashes, COUNTS)?.join("") ?? scientific(hashes);
}

export function difficulty(D) {
  const d = D / D0;
  return d < 100 ? d.toFixed(2) : d < 1e6 ? whole(d) : scientific(d);
}
