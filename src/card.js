// What players take away: the copy text and the 1200x630 PNG.
import { ORPHAN, YOU } from "./engine.js";
import { btc, hashrate, signed, whole } from "./format.js";
import { GRADES } from "./grade.js";
import { COLOR, MONO, SANS } from "./renderer.js";

export const URL_TEXT = "https://mine.satslab.cc";
export const DISCLAIMER = "Just a game \u2014 real Bitcoin retargets every 2,016 blocks and halves every 210,000.";
const ROW = 8;

export function shareTitle({ mode, key, total }) {
  if (mode === "daily") return `Daily ${key}`;
  if (mode === "practice") return `Daily ${key} \u00b7 PRACTICE`;
  return mode === "career" ? `Career \u00b7 ${whole(total)} blocks` : "Sprint";
}

const square = (b) => (b.winner === YOU ? (b.frenzy ? "\u{1F7E8}" : "\u{1F7E7}") : b.winner === ORPHAN ? "\u{1F7E5}" : "\u2B1B");

/** Rows of eight: yours, yours in a Frenzy, the network's, orphaned. */
export function squares(blocks) {
  const rows = [];
  for (let i = 0; i < blocks.length; i += ROW) rows.push(blocks.slice(i, i + ROW).map(square).join(""));
  return rows;
}

export function shareText(result) {
  return [
    `Block Miner \u00b7 ${shareTitle(result)}`,
    `${btc(result.mined)} BTC \u00b7 ${whole(result.won)}/${whole(result.total)} blocks \u00b7 ${GRADES[result.grade].label.replace("\u2019", "'")}`,
    ...squares(result.blocks),
    URL_TEXT,
  ].join("\n");
}

const STAMP = { red: COLOR.down, cyan: COLOR.cyan, orange: COLOR.btc, green: COLOR.up, grey: COLOR.muted, amber: COLOR.amber };

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

/** Draw the share card on a detached canvas and return it as a PNG blob. */
export async function renderPng(result) {
  await Promise.all([`500 20px ${MONO}`, `600 20px ${MONO}`, `700 20px ${SANS}`, `400 20px ${SANS}`].map((font) => document.fonts.load(font))).catch(() => {});
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const c = canvas.getContext("2d");

  c.fillStyle = COLOR.bg;
  c.fillRect(0, 0, 1200, 630);
  const glow = c.createRadialGradient(926, 310, 40, 926, 310, 520);
  glow.addColorStop(0, "rgba(247, 147, 26, 0.16)");
  glow.addColorStop(1, "rgba(247, 147, 26, 0)");
  c.fillStyle = glow;
  c.fillRect(0, 0, 1200, 630);

  const text = (string, x, y, font, color, align = "left") => {
    c.font = font;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = "alphabetic";
    c.fillText(string, x, y);
  };
  // Shrink until it fits.
  const fit = (string, size, family, weight, width) => {
    let px = size;
    do c.font = `${weight} ${px}px ${family}`;
    while (c.measureText(string).width > width && --px > 10);
    return c.font;
  };

  // Header
  text("Block", 48, 84, `700 46px ${SANS}`, COLOR.text);
  const blockWidth = c.measureText("Block ").width;
  text("Miner", 48 + blockWidth, 84, `700 46px ${SANS}`, COLOR.btc);
  text(shareTitle(result), 48, 118, `500 20px ${MONO}`, COLOR.muted);

  // Grade stamp
  const { label, color, glow: glowing } = GRADES[result.grade];
  c.save();
  c.font = fit(label, 38, MONO, 600, 520);
  const w = c.measureText(label).width + 48;
  c.translate(52 + w / 2, 192);
  c.rotate(-0.025);
  if (glowing) {
    c.fillStyle = "rgba(247, 147, 26, 0.18)";
    c.fillRect(-w / 2 - 9, -44, w + 18, 88);
  }
  c.strokeStyle = STAMP[color];
  c.lineWidth = 4;
  c.strokeRect(-w / 2, -35, w, 70);
  c.fillStyle = STAMP[color];
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(label, 0, 2);
  c.restore();

  // Score
  const score = btc(result.mined);
  text(score, 48, 326, fit(score, 86, MONO, 600, 510), COLOR.text);
  text("BTC", 48 + c.measureText(score).width + 18, 326, `500 30px ${MONO}`, COLOR.dim);
  let under = `${whole(result.won)} of ${whole(result.total)} blocks`;
  if (result.vsPar !== null && result.vsPar !== undefined) under += ` \u00b7 ${signed(result.vsPar)} vs par`;
  text(under, 48, 366, `500 24px ${MONO}`, COLOR.btc);

  // Four stats
  const stats = [
    ["Peak hashrate", hashrate(result.peak)],
    ["From fees", `${Math.round(100 * result.feeShare)}%`],
    ["Orphan races won", `${result.racesWon} of ${result.racesWon + result.racesLost}`],
    ["Halvings survived", `${result.survived} of 4`],
  ];
  stats.forEach(([name, value], i) => {
    const x = 48 + (i % 2) * 316;
    const y = 398 + Math.floor(i / 2) * 78;
    c.fillStyle = COLOR.border;
    c.fillRect(x, y, 290, 1);
    text(name, x, y + 27, `400 18px ${SANS}`, COLOR.dim);
    text(value, x, y + 58, `600 25px ${MONO}`, COLOR.text);
  });

  // The chain, eight blocks to a row
  const x0 = 716;
  const y0 = 48;
  const size = 420;
  const gap = 7;
  const cell = (size - gap * (ROW - 1)) / ROW;
  c.fillStyle = COLOR.inset;
  roundRect(c, x0 - 16, y0 - 16, size + 32, size + 82, 14);
  c.fill();
  c.strokeStyle = COLOR.border;
  c.lineWidth = 2;
  c.stroke();
  const block = (x, y, s, kind) => {
    const [fill, stroke] = { you: [COLOR.btc, COLOR.btc], frenzy: [COLOR.amber, COLOR.amber], net: ["#1d2431", COLOR.border], orphan: ["#3a161b", COLOR.down] }[kind];
    c.fillStyle = fill;
    roundRect(c, x, y, s, s, s * 0.16);
    c.fill();
    c.strokeStyle = stroke;
    c.lineWidth = 2;
    c.stroke();
    if (kind === "orphan") {
      const m = s * 0.32;
      c.beginPath();
      c.moveTo(x + m, y + m);
      c.lineTo(x + s - m, y + s - m);
      c.moveTo(x + s - m, y + m);
      c.lineTo(x + m, y + s - m);
      c.stroke();
    }
  };
  result.blocks.forEach((b, i) => {
    const kind = b.winner === YOU ? (b.frenzy ? "frenzy" : "you") : b.winner === ORPHAN ? "orphan" : "net";
    block(x0 + (i % ROW) * (cell + gap), y0 + Math.floor(i / ROW) * (cell + gap), cell, kind);
  });
  let lx = x0;
  for (const [kind, name] of [["you", "You"], ["frenzy", "In a frenzy"], ["net", "Network"], ["orphan", "Orphaned"]]) {
    block(lx, 496, 16, kind);
    text(name, lx + 24, 510, `400 17px ${SANS}`, COLOR.muted);
    lx += 24 + c.measureText(name).width + 22;
  }

  // Footer
  c.fillStyle = COLOR.border;
  c.fillRect(48, 568, 1104, 1);
  text("mine.satslab.cc", 48, 603, `600 21px ${MONO}`, COLOR.btc);
  text(DISCLAIMER, 1152, 602, `400 17px ${SANS}`, COLOR.dim, "right");

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG export failed"))), "image/png");
  });
}

export function fileName({ mode, key }) {
  return `block-miner-${mode === "daily" || mode === "practice" ? `daily-${key}` : mode}.png`;
}

/** Save through a link; the CSP rightly refuses to show blobs as images. */
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
