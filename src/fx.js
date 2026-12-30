// Everything that flashes: pooled sparks, rings and flying text on the stream's
// canvas, and the banner over it.
import { COLOR, MONO } from "./renderer.js";

const SPARKS = 160;
const RINGS = 6;
const NOTES = 8;
const FLASH_GAP_MS = 340; // never more than three flashes a second

const pool = (n, make) => Array.from({ length: n }, make);

export class Fx {
  constructor({ reducedMotion = false } = {}) {
    this.reducedMotion = reducedMotion;
    this.sx = new Float32Array(SPARKS);
    this.sy = new Float32Array(SPARKS);
    this.vx = new Float32Array(SPARKS);
    this.vy = new Float32Array(SPARKS);
    this.life = new Float32Array(SPARKS);
    this.nextSpark = 0;
    this.rings = pool(RINGS, () => ({ x: 0, y: 0, age: 1e9, color: "" }));
    this.nextRing = 0;
    this.notes = pool(NOTES, () => ({ text: "", x: 0, y: 0, tx: 0, ty: 0, age: 0, span: 0, font: "", color: "", payout: false, fly: false }));
    this.nextNote = 0;
    this.flashAge = 1e9;
    this.flashSpan = 1;
    this.flashAlpha = 0;
    this.flashColor = COLOR.btc;
  }

  clear() {
    this.life.fill(0);
    for (const r of this.rings) r.age = 1e9;
    for (const n of this.notes) n.span = 0;
    this.flashAge = 1e9;
  }

  burst(x, y, count = 40) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const j = this.nextSpark;
      this.nextSpark = (j + 1) % SPARKS;
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 300;
      this.sx[j] = x;
      this.sy[j] = y;
      this.vx[j] = Math.cos(angle) * speed;
      this.vy[j] = Math.sin(angle) * speed - 90;
      this.life[j] = 0.45 + Math.random() * 0.4;
    }
  }

  ring(x, y, color) {
    if (this.reducedMotion) return;
    const r = this.rings[this.nextRing];
    this.nextRing = (this.nextRing + 1) % RINGS;
    Object.assign(r, { x, y, color, age: 0 });
  }

  /** Text that rises and fades, or flies to (tx, ty) when a destination is given. */
  note(text, x, y, color, { size = 14, span = 700, tx = x, ty = y - 26, fly = false } = {}) {
    // Two payouts in quick succession would print over each other
    if (fly) for (const old of this.notes) if (old.payout) old.span = 0;
    const n = this.notes[this.nextNote];
    this.nextNote = (this.nextNote + 1) % NOTES;
    if (this.reducedMotion) {
      tx = x;
      ty = y;
    }
    Object.assign(n, { text, x, y, tx, ty, color, font: `600 ${size}px ${MONO}`, span, payout: fly, fly: fly && !this.reducedMotion, age: 0 });
  }

  flash(color, alpha, span) {
    if (this.reducedMotion || this.flashAge < FLASH_GAP_MS) return;
    Object.assign(this, { flashColor: color, flashAlpha: alpha, flashSpan: span, flashAge: 0 });
  }

  /** @param {CanvasRenderingContext2D} c */
  draw(c, dt, w, h) {
    const s = dt / 1000;
    if (this.flashAge < this.flashSpan) {
      c.globalAlpha = this.flashAlpha * (1 - this.flashAge / this.flashSpan);
      c.fillStyle = this.flashColor;
      c.fillRect(0, 0, w, h);
      c.globalAlpha = 1;
    }
    this.flashAge += dt;

    for (const r of this.rings) {
      if (r.age > 480) continue;
      const k = r.age / 480;
      c.globalAlpha = (1 - k) * 0.8;
      c.strokeStyle = r.color;
      c.lineWidth = 1 + 5 * (1 - k);
      c.beginPath();
      c.arc(r.x, r.y, 8 + 110 * (1 - (1 - k) ** 3), 0, Math.PI * 2);
      c.stroke();
      r.age += dt;
    }

    c.fillStyle = COLOR.hot;
    for (let i = 0; i < SPARKS; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= s;
      this.vy[i] += 620 * s;
      this.sx[i] += this.vx[i] * s;
      this.sy[i] += this.vy[i] * s;
      c.globalAlpha = Math.max(0, Math.min(1, this.life[i] * 2.6));
      if (i % 3 === 0) c.fillStyle = COLOR.hot;
      else if (i % 3 === 1) c.fillStyle = COLOR.btc;
      c.fillRect(this.sx[i] - 1.5, this.sy[i] - 1.5, 3, 3);
    }

    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const n of this.notes) {
      if (n.age >= n.span) continue;
      const k = n.age / n.span;
      const ease = n.fly ? k * k * k : 1 - (1 - k) ** 2;
      c.globalAlpha = n.fly ? Math.min(1, (1 - k) * 4) : Math.min(1, (1 - k) * 2);
      c.fillStyle = n.color;
      c.font = n.font;
      c.fillText(n.text, n.x + (n.tx - n.x) * ease, n.y + (n.ty - n.y) * ease - (n.fly ? Math.sin(k * Math.PI) * 24 : 0));
      n.age += dt;
    }
    c.globalAlpha = 1;
  }
}

/** The strip over the top of the stream: short news first, then the running event. */
export class Banner {
  constructor(root) {
    this.root = root;
    this.title = root.querySelector("[data-banner=title]");
    this.text = root.querySelector("[data-banner=text]");
    this.pips = [...root.querySelectorAll("[data-banner=pips] i")];
    this.queue = [];
    this.left = 0;
    this.event = null;
    this.clear();
  }

  clear() {
    this.queue.length = 0;
    this.left = 0;
    this.event = null;
    this.shown = null;
    this.root.classList.remove("show");
    this.root.dataset.kind = "";
  }

  /** Show for `ms`, after anything already waiting. */
  push(kind, title, text, ms) {
    if (this.queue.length > 2) this.queue.shift();
    this.queue.push({ kind, title, text, ms });
    if (this.left <= 0) this.next();
  }

  /** The running event stays up whenever there is no news. `left` counts blocks. */
  setEvent(event) {
    this.event = event;
    if (this.left <= 0) this.next();
  }

  setPips(left) {
    this.pips.forEach((pip, i) => pip.classList.toggle("on", i < left));
  }

  next() {
    const item = this.queue.shift() ?? null;
    this.left = item?.ms ?? 0;
    const show = item ?? this.event;
    this.root.classList.toggle("show", !!show);
    if (show && show !== this.shown) {
      this.root.dataset.kind = show.kind;
      this.title.textContent = show.title;
      this.text.textContent = show.text;
      if (this.shown) {
        // Restart the entrance so one banner replacing another is noticed.
        this.root.classList.remove("show");
        void this.root.offsetWidth;
        this.root.classList.add("show");
      }
    }
    this.shown = show;
  }

  tick(dt) {
    if (this.left <= 0) return;
    this.left -= dt;
    if (this.left <= 0) this.next();
  }
}
