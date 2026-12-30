// Hashing from many sources: fingers and the mouse on the stream or the button,
// and Space. A press is a tap; keep pressing and it rolls by itself.
import { HOLD_RATE, HZ, MAX_TAPS } from "./engine.js";

const GAP_MS = 1000 / MAX_TAPS; // 83 ms between accepted taps, all sources together
const HOLD_TICKS = Math.ceil(0.22 * HZ); // a press becomes a hold after 220 ms
const SPACE = "space";

export class Input {
  /**
   * @param {object} o
   * @param {HTMLElement[]} o.surfaces elements that hash when pressed
   * @param {() => boolean} o.live whether a run is on screen
   * @param {(x: number, y: number) => boolean} o.onPress a new press; return true
   *   if it was used up (it resumed a paused run, say) and must not count as a tap
   * @param {() => void} o.onInterrupt the browser took the pointer away
   * @param {() => void} o.onChange `held` may have changed
   */
  constructor({ surfaces, live, onPress, onInterrupt, onChange }) {
    Object.assign(this, { live, onPress, onInterrupt, onChange });
    this.down = new Set();
    this.lastTap = -Infinity;
    this.taps = 0;
    this.holdTicks = 0;
    this.rolls = 0;
    this.order = null;
    this.out = { taps: 0, holds: 0, buy: null };

    for (const el of surfaces) {
      el.addEventListener("pointerdown", (e) => {
        if (!this.live() || e.button !== 0 || e.target.closest("[data-tap]")) return;
        e.preventDefault();
        try {
          el.setPointerCapture(e.pointerId);
        } catch { /* the pointer is already gone */ }
        this.press(e.pointerId, e.timeStamp);
      });
      el.addEventListener("contextmenu", (e) => e.preventDefault());
      // Stops the iOS callout, magnifier and double-tap zoom; real buttons still work.
      el.addEventListener("touchstart", (e) => {
        if (this.live() && !e.target.closest("[data-tap]")) e.preventDefault();
      }, { passive: false });
    }
    window.addEventListener("pointerup", (e) => this.lift(e.pointerId));
    window.addEventListener("pointercancel", (e) => {
      if (!this.down.has(e.pointerId)) return;
      this.release();
      this.onInterrupt();
    });
    window.addEventListener("keydown", (e) => {
      if (e.code !== "Space") return;
      // Space still held when the end card appears must not scroll or click.
      if (e.repeat && this.down.has(SPACE)) e.preventDefault();
      if (!this.live() || e.target.closest?.("[data-tap]")) return;
      e.preventDefault();
      if (!e.repeat && !this.down.has(SPACE)) this.press(SPACE, e.timeStamp);
    });
    window.addEventListener("keyup", (e) => {
      if (e.code !== "Space" || !this.down.has(SPACE)) return;
      e.preventDefault();
      this.lift(SPACE);
    });
  }

  get held() {
    return this.down.size > 0;
  }

  press(id, at) {
    this.down.add(id);
    this.holdTicks = 0;
    if (!this.onPress() && at - this.lastTap >= GAP_MS - 0.5) {
      this.lastTap = at;
      this.taps++;
    }
    this.onChange();
  }

  lift(id) {
    if (this.down.delete(id)) this.onChange();
  }

  /** Forget every held source (pause, blur, new run). */
  release() {
    this.down.clear();
    this.taps = 0;
    this.holdTicks = 0;
    this.rolls = 0;
    this.order = null;
    this.onChange();
  }

  /** A purchase for the next tick. */
  buy(slot) {
    this.order = slot;
  }

  /** Input for one engine tick. The same object every time. */
  take() {
    const { out } = this;
    out.taps = this.taps;
    this.taps = 0;
    out.buy = this.order;
    this.order = null;
    out.holds = 0;
    if (this.held && ++this.holdTicks > HOLD_TICKS) {
      this.rolls += HOLD_RATE / HZ;
      if (this.rolls >= 1 - 1e-9) {
        this.rolls -= 1;
        out.holds = 1;
      }
    } else if (!this.held) this.rolls = 0;
    return out;
  }
}
