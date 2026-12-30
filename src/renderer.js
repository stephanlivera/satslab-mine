// The hash stream. X is time, Y is the hash on a log scale: every hex zero down is
// 16 times rarer. A hash under the target line is a block.
import { hashOf, isClose, sampleBits, targetBits, zerosText } from "./samples.js";

export const COLOR = {
  bg: "#0c0e12", card: "#12151c", inset: "#0a0d11", border: "#2a3142",
  text: "#e2e8f0", muted: "#a3b1c6", dim: "#8494ad", btc: "#f7931a", amber: "#fbbf24",
  up: "#34d399", down: "#ef4444", cyan: "#22d3ee", hot: "#fff4dc", net: "#66758f",
};
export const MONO = '"IBM Plex Mono", ui-monospace, monospace';
export const SANS = '"IBM Plex Sans", system-ui, sans-serif';

export const NET_DOT = 0;
export const TAP_DOT = 1;
export const HOLD_DOT = 2;
export const AUTO_DOT = 3;

const DOTS = 256;
const HEAD = 0.82; // the newest hash sits here
const SPAN_MS = 4000; // from the left edge to the head
const TOP_BITS = 16;
const VIEW_BITS = 18;
const DROP_MS = 90;
const RETARGET_MS = 600;
const LABELS = 3;
const LABEL_MS = 900;
const RACE_BITS = Math.log2(3);

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} o
   * @param {object} o.fx an Fx from fx.js
   * @param {boolean} [o.demo] title screen: no readout row, dimmer
   */
  constructor(canvas, { fx, demo = false, reducedMotion = false }) {
    this.canvas = canvas;
    this.c = canvas.getContext("2d");
    this.fx = fx;
    this.demo = demo;
    this.reducedMotion = reducedMotion;
    this.grid = document.createElement("canvas");
    this.gridLow = NaN;

    this.at = new Float64Array(DOTS);
    this.bits = new Float32Array(DOTS);
    this.kind = new Uint8Array(DOTS);
    this.hit = new Uint8Array(DOTS);
    this.labels = Array.from({ length: LABELS }, () => ({ zeros: "", tail: "", bits: 0, age: 1e9 }));
    this.nextLabel = 0;
    this.last = { x: 0, y: 0 }; // where the latest dot landed

    this.reset(targetBits(40));
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  reset(target) {
    this.clock = 0;
    this.at.fill(-1e9);
    this.nextDot = 0;
    this.hold = 0; // hit-stop: ms of picture still to hold
    this.frozen = false;
    this.fromTarget = this.toTarget = this.target = target;
    this.targetAge = RETARGET_MS;
    this.low = this.lowFor(target);
    this.racing = false;
    this.raceEase = 0;
    this.flare = 0;
    this.flareColor = COLOR.btc;
    this.zeros = "";
    this.tail = "";
    for (const label of this.labels) label.age = 1e9;
    this.fx.clear();
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const [w, h] = [Math.round(box.width * dpr), Math.round(box.height * dpr)];
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = this.grid.width = w;
      this.canvas.height = this.grid.height = h;
    }
    this.dpr = dpr;
    this.w = box.width;
    this.h = box.height;
    this.wide = this.w >= 620;
    this.readout = this.demo ? 0 : this.wide ? 40 : 32;
    this.plot = this.h - this.readout;
    this.gridLow = NaN;
  }

  /** The top of the scale: fixed for a Sprint, moving by whole hex zeros in a Career. */
  lowFor(target) {
    return TOP_BITS + 4 * Math.ceil(Math.max(0, target - TOP_BITS - 0.92 * VIEW_BITS) / 4);
  }

  y(bits) {
    return Math.max(4, Math.min(this.plot - 7, ((bits - this.low) / VIEW_BITS) * this.plot));
  }

  setTarget(target) {
    this.fromTarget = this.target;
    this.toTarget = target;
    this.targetAge = this.reducedMotion ? RETARGET_MS : 0;
  }

  /** The line everyone hashes at right now; a race is three times easier. */
  get line() {
    return this.target - RACE_BITS * this.raceEase;
  }

  /** Add one roll of `work` at difficulty D. Returns { bits, close }. */
  add(kind, work, D, hit, race = false) {
    const target = targetBits(D) - (race ? RACE_BITS : 0);
    const bits = sampleBits(target, work / D, hit, Math.random());
    const i = this.nextDot;
    this.nextDot = (i + 1) % DOTS;
    this.at[i] = this.clock;
    this.bits[i] = bits;
    this.kind[i] = kind;
    this.hit[i] = hit ? 1 : 0;
    this.last.x = this.w * HEAD;
    this.last.y = this.y(bits);
    if (kind === NET_DOT) return { bits, close: false };

    const hash = hashOf(bits);
    this.zeros = zerosText(hash.zeros);
    this.tail = hash.tail;
    if (kind !== AUTO_DOT) this.label(bits);
    const close = !hit && kind !== AUTO_DOT && isClose(target, bits);
    if (close) this.fx.note("CLOSE", this.last.x, this.last.y - 14, COLOR.cyan, { size: 14, span: 750 });
    return { bits, close };
  }

  label(bits) {
    for (const old of this.labels) if (Math.abs(this.y(old.bits) - this.y(bits)) < 15) old.age = 1e9;
    const label = this.labels[this.nextLabel];
    this.nextLabel = (this.nextLabel + 1) % LABELS;
    label.zeros = this.zeros;
    label.tail = this.tail;
    label.bits = bits;
    label.age = 0;
  }

  /** A block was found where the latest dot landed. */
  found(mine, text) {
    const { x, y } = this.last;
    this.flare = 1;
    this.flareColor = mine ? COLOR.btc : COLOR.net;
    if (!mine) return;
    if (!this.reducedMotion) this.hold = 80;
    this.fx.ring(x, y, COLOR.btc);
    this.fx.burst(x, y);
    this.fx.note(text, x, y - 18, COLOR.hot, { size: this.wide ? 24 : 18, span: 850, tx: this.w * 0.16, ty: 10, fly: true });
  }

  setRace(racing) {
    this.racing = racing;
  }

  drawGrid() {
    const g = this.grid.getContext("2d");
    const { w, plot, dpr } = this;
    this.gridLow = this.low;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, this.h);
    g.fillStyle = COLOR.inset;
    g.fillRect(0, 0, w, this.h);
    g.lineWidth = 1;
    g.strokeStyle = "#141925";
    const step = (w * HEAD) / 4;
    for (let x = w * HEAD; x > 0; x -= step) {
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, 0);
      g.lineTo(Math.round(x) + 0.5, plot);
      g.stroke();
    }
    g.font = `500 12px ${MONO}`;
    g.textBaseline = "bottom";
    g.textAlign = "left";
    for (let bits = Math.ceil((this.low + 1) / 4) * 4; bits < this.low + VIEW_BITS; bits += 4) {
      const y = Math.round(this.y(bits)) + 0.5;
      g.strokeStyle = "#1c2230";
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      if (this.demo) continue;
      g.fillStyle = "#58667e";
      g.fillText(zerosText(bits / 4).trim(), 9, y - 3);
    }
    if (this.readout) {
      g.fillStyle = COLOR.card;
      g.fillRect(0, plot, w, this.readout);
      g.fillStyle = COLOR.border;
      g.fillRect(0, plot, w, 1);
    }
  }

  /** @param {number} dt ms since the last frame, at game speed */
  draw(dt) {
    const { c, w, plot } = this;
    if (!w) return;
    let moving = dt;
    if (this.hold > 0) {
      this.hold -= dt;
      moving = 0;
    }
    if (!this.frozen) this.clock += moving;

    if (this.targetAge < RETARGET_MS) {
      this.targetAge = Math.min(RETARGET_MS, this.targetAge + moving);
      const k = this.targetAge / RETARGET_MS;
      this.target = this.fromTarget + (this.toTarget - this.fromTarget) * (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2);
    } else this.target = this.toTarget;
    const low = this.lowFor(this.toTarget);
    this.low += (low - this.low) * Math.min(1, dt / 120);
    if (Math.abs(low - this.low) < 0.01) this.low = low;
    this.raceEase += ((this.racing ? 1 : 0) - this.raceEase) * Math.min(1, dt / 70);
    this.flare = Math.max(0, this.flare - moving / 420);

    if (this.gridLow !== this.low) this.drawGrid();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.grid, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const line = this.y(this.line);
    c.save();
    c.beginPath();
    c.rect(0, 0, w, plot); // sparks and rings stay out of the readout row
    c.clip();
    this.drawTarget(c, line, w, plot);
    this.drawDots(c, w);
    if (!this.demo) this.drawLabels(c, w, moving);
    this.fx.draw(c, moving, w, plot);
    c.restore();
    if (this.readout) this.drawReadout(c, w, plot);
  }

  drawTarget(c, y, w, plot) {
    const color = this.racing ? COLOR.amber : COLOR.btc;
    c.fillStyle = color;
    c.globalAlpha = 0.045 + 0.1 * this.flare;
    c.fillRect(0, y, w, plot - y);
    // Glow from stacked strokes: shadowBlur is too slow on phones
    c.fillStyle = this.flare > 0 ? this.flareColor : color;
    const swell = 1 + 1.6 * this.flare;
    c.globalAlpha = 0.07 + 0.06 * this.flare;
    c.fillRect(0, y - 9 * swell, w, 18 * swell);
    c.globalAlpha = 0.14 + 0.1 * this.flare;
    c.fillRect(0, y - 4.5 * swell, w, 9 * swell);
    c.globalAlpha = 1;
    c.fillStyle = this.flare > 0.6 ? COLOR.hot : color;
    c.fillRect(0, y - 1.25, w, 2.5);
    if (this.demo) return;
    c.font = `600 12px ${MONO}`;
    c.textAlign = "left";
    c.textBaseline = "top";
    c.fillStyle = color;
    c.fillText(this.racing ? "TARGET, 3x EASIER" : "TARGET", 84, y + 7); // right of the zeros scale
  }

  drawDots(c, w) {
    const head = w * HEAD;
    const speed = head / SPAN_MS;
    // One pass per kind, so the fill colour changes four times a frame
    for (let kind = 0; kind < 4; kind++) {
      const mine = kind !== NET_DOT;
      const size = kind === TAP_DOT ? 4.2 : kind === HOLD_DOT ? 3.4 : kind === AUTO_DOT ? 2.8 : 2.1;
      c.fillStyle = mine ? COLOR.btc : COLOR.net;
      for (let i = 0; i < DOTS; i++) {
        if (this.kind[i] !== kind) continue;
        const age = this.clock - this.at[i];
        const x = head - age * speed;
        if (x < -10) continue;
        const y = this.y(this.bits[i]);
        const drop = this.reducedMotion ? 1 : Math.min(1, age / DROP_MS);
        const fade = Math.min(1, 0.25 + (0.75 * x) / head);
        const dy = y - 18 * (1 - drop) * (1 - drop);
        if (mine) {
          if (age < 380) {
            c.globalAlpha = 0.3 * (1 - age / 380);
            c.fillRect(x - 1, Math.max(0, dy - 64), 2, Math.min(64, dy));
          }
          c.globalAlpha = 0.2 * fade * drop;
          c.beginPath();
          c.arc(x, dy, size * 2.1, 0, 7);
          c.fill();
        }
        c.globalAlpha = fade * drop;
        c.beginPath();
        c.arc(x, dy, size, 0, 7);
        c.fill();
        if (this.hit[i]) {
          c.globalAlpha = fade;
          c.fillStyle = mine ? COLOR.hot : COLOR.muted;
          c.beginPath();
          c.arc(x, dy, size + (mine ? 1.5 : 2), 0, 7);
          c.fill();
          c.fillStyle = mine ? COLOR.btc : COLOR.net;
        }
      }
    }
    c.globalAlpha = 1;
  }

  /** The latest hashes roll past at their own height, right of the head. */
  drawLabels(c, w, dt) {
    c.font = `500 12px ${MONO}`;
    c.textAlign = "left";
    c.textBaseline = "middle";
    const x = w * HEAD + 14;
    const chars = Math.floor((w - x - 8) / 7.2);
    if (chars < 14) return; // phones have the readout row instead
    for (const label of this.labels) {
      if (label.age > LABEL_MS) continue;
      const y = this.y(label.bits);
      c.globalAlpha = Math.min(1, (1 - label.age / LABEL_MS) * 2);
      const zeros = label.zeros.slice(0, chars);
      c.fillStyle = COLOR.btc;
      c.fillText(zeros, x, y);
      c.fillStyle = COLOR.dim;
      c.fillText(label.tail.slice(0, Math.max(0, chars - zeros.length)), x + zeros.length * 7.2, y);
      label.age += dt;
    }
    c.globalAlpha = 1;
  }

  drawReadout(c, w, plot) {
    const size = this.wide ? 15 : 13;
    const y = plot + this.readout / 2 + 1;
    c.font = `600 ${size}px ${MONO}`;
    c.textAlign = "left";
    c.textBaseline = "middle";
    const char = size * 0.6;
    let x = 10;
    c.fillStyle = COLOR.dim;
    if (!this.tail) {
      c.fillText("Your hashes show up here", x, y);
      return;
    }
    if (this.wide) {
      c.fillText("HASH", x, y);
      x += 5 * char;
    }
    const room = Math.floor((w - x - 10) / char);
    const zeros = this.zeros.slice(0, room);
    let rest = this.tail.slice(0, room - zeros.length);
    if (rest.length < this.tail.length) rest = `${rest.slice(0, -1)}\u2026`;
    c.fillStyle = COLOR.btc;
    c.fillText(zeros, x, y);
    c.fillStyle = COLOR.muted;
    c.fillText(rest, x + zeros.length * char, y);
  }
}
