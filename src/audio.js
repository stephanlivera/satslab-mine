// All sound is synthesised. The context is created on the first press, as
// browsers require, and every method is a no-op until then.
const LEAD = 0.012; // s; the audio clock moves in steps, so a note due "now" would lose its attack and click
const WARM_UP = 250; // ms a new context may take to start running
const VOICES = 12;
const VOLUME = 0.8;

export class Sound {
  constructor(muted = false) {
    this.muted = muted;
    this.ctx = null;
    this.bornAt = 0;
    this.ends = new Float64Array(VOICES); // when each voice falls silent
    this.streak = 0;
  }

  /** Call from a user gesture. Safe to call often. */
  unlock() {
    if (!this.ctx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        this.ctx = new Context();
      } catch {
        return;
      }
      this.bornAt = performance.now();
      this.build();
    }
    this.wake();
  }

  /** Resume after the browser stopped the sound. iOS calls that "interrupted", not "suspended". */
  wake() {
    if (this.ctx && this.ctx.state !== "running") this.ctx.resume()?.catch(() => {});
  }

  /** Notes queued on a stopped context would all play at once when it resumes. */
  get audible() {
    return !!this.ctx && !this.muted && (this.ctx.state === "running" || performance.now() - this.bornAt < WARM_UP);
  }

  build() {
    const { ctx } = this;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : VOLUME;
    this.master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
    this.newBus();

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.noise = noise;
  }

  /** Every note of a run plays through one bus, so stop() can end them all together. */
  newBus() {
    this.bus = this.ctx.createGain();
    this.bus.connect(this.master);
    this.ends.fill(0);
  }

  /** Fade out whatever is ringing (pause, restart, menu). A 30 ms fade doesn't pop. */
  stop() {
    this.streak = 0;
    if (!this.ctx) return;
    const { bus } = this;
    const now = this.ctx.currentTime;
    bus.gain.setValueAtTime(1, now);
    bus.gain.linearRampToValueAtTime(0, now + 0.03);
    setTimeout(() => bus.disconnect(), 120);
    this.newBus();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : VOLUME, this.ctx.currentTime, 0.015);
  }

  /** Reserve a voice until `end`. Ticks may only use the last few when nothing else needs them. */
  voice(end, minor) {
    const now = this.ctx.currentTime;
    let free = -1;
    let used = 0;
    for (let i = 0; i < VOICES; i++) {
      if (this.ends[i] > now) used++;
      else free = i;
    }
    if (free < 0 || (minor && used > VOICES - 5)) return false;
    this.ends[free] = end;
    return true;
  }

  /** Attack and decay that start and end in silence. */
  envelope(at, attack, length, volume) {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + attack);
    gain.gain.exponentialRampToValueAtTime(volume / 1000, at + length);
    gain.gain.linearRampToValueAtTime(0, at + length + 0.01);
    gain.connect(this.bus);
    return gain;
  }

  tone(type, from, to, delay, length, volume, { attack = 0.006, detune = 0 } = {}) {
    if (!this.audible) return;
    const at = this.ctx.currentTime + LEAD + delay;
    const end = at + length + 0.02;
    if (!this.voice(end, false)) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(from, at);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, at + length);
    osc.connect(this.envelope(at, attack, length, volume));
    osc.start(at);
    osc.stop(end);
  }

  hiss(type, from, to, delay, length, volume, { attack = 0.002, q = 0.8, minor = false } = {}) {
    if (!this.audible) return;
    const at = this.ctx.currentTime + LEAD + delay;
    const end = at + length + 0.02;
    if (!this.voice(end, minor)) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true; // a random start can be too close to the end, and running out clicks
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at);
    if (to !== from) filter.frequency.exponentialRampToValueAtTime(to, at + length);
    source.connect(filter).connect(this.envelope(at, attack, length, volume));
    source.start(at, Math.random() * 0.9);
    source.stop(end);
  }

  /** One roll. Closer to the target sounds higher; taps are brighter than holds. */
  tick(closeness, tapped) {
    const pitch = 700 * 2 ** (Math.max(0, Math.min(1, closeness)) * 2.4);
    this.hiss("bandpass", pitch * (tapped ? 1.5 : 1), pitch, 0, 0.022, tapped ? 0.5 : 0.28, { q: 5, minor: true });
  }

  /** Struck metal, one step higher per block in a row. */
  found() {
    this.streak = Math.min(5, this.streak + 1);
    const base = 523.25 * 2 ** ([0, 0, 2, 4, 7, 9][this.streak] / 12);
    this.tone("sine", base, base, 0, 0.7, 0.3);
    this.tone("sine", base * 2.76, base * 2.76, 0, 0.42, 0.13);
    this.tone("sine", base * 5.4, base * 5.4, 0, 0.2, 0.06);
  }
  lost() {
    this.streak = 0;
    this.tone("sine", 105, 52, 0, 0.17, 0.32);
  }
  halving() {
    [262, 349, 440, 523].forEach((f, i) => {
      const length = i === 3 ? 0.9 : 0.2;
      this.tone("sawtooth", f, f, i * 0.15, length, 0.075, { attack: 0.02 });
      this.tone("triangle", f / 2, f / 2, i * 0.15, length, 0.14, { attack: 0.02 });
    });
  }
  retarget(harder) {
    const [a, b] = harder ? [392, 587] : [587, 392];
    this.tone("triangle", a, a, 0, 0.13, 0.16);
    this.tone("triangle", b, b, 0.12, 0.24, 0.16);
  }
  event() {
    for (const delay of [0, 0.17]) this.tone("square", 740, 740, delay, 0.1, 0.06);
  }
  fork() {
    for (let i = 0; i < 5; i++) this.tone("sawtooth", i % 2 ? 233 : 220, i % 2 ? 233 : 220, i * 0.08, 0.075, 0.08);
  }
  orphaned() {
    this.streak = 0;
    this.tone("sawtooth", 92, 70, 0, 0.42, 0.13);
    this.tone("sawtooth", 92, 70, 0, 0.42, 0.13, { detune: 35 });
  }
  overheat() {
    this.hiss("highpass", 5200, 1800, 0, 0.75, 0.22, { attack: 0.03 });
  }
  /** Relay clunk and a short spin-up. */
  bought() {
    this.hiss("lowpass", 1700, 200, 0, 0.08, 0.6);
    this.tone("square", 150, 82, 0, 0.09, 0.14);
    this.tone("triangle", 220, 660, 0.06, 0.24, 0.12);
  }
  stamp() {
    this.hiss("lowpass", 900, 80, 0, 0.18, 0.7);
    this.tone("sine", 120, 50, 0, 0.18, 0.4);
  }
  click() {
    this.tone("square", 620, 620, 0, 0.03, 0.03);
  }
}
