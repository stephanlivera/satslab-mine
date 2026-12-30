// The DOM: screens, HUD, slots, explorer and end card. Text only changes when it
// has to, and nothing here ever writes markup or a style attribute.
import {
  COOL_GAIN, COOL_SLOT, LAST_BLOCK, ORPHAN, POOL_SLOT, POWER, RACK_GAIN, RIGS, RIG_SLOT, RUN, YOU,
} from "./engine.js";
import { btc, coin, hashrate, nonces, signed, whole } from "./format.js";
import { GRADES } from "./grade.js";
import { zerosText } from "./samples.js";

const $ = (id) => document.getElementById(id);
const el = (tag, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
/** Write text only if it changed; layout is the expensive part. */
const put = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};

const STRIP_TILES = 8; // CSS hides the ones that don't fit
const LOG_ROWS = 12;
const IDS = [
  "menu", "menuMute", "heroCanvas", "playBtn", "dailyBtn", "dailyStreak", "dailyPar", "dailyText", "careerBtn", "careerBig", "careerText",
  "careerReset", "stats", "play", "hudBlock", "hudProgress", "pauseBtn", "muteBtn", "hudMined", "hudWallet", "hudSubsidy", "hudFee", "feeBar",
  "reward", "shareYou", "shareNet", "shareRates", "shareBar", "stage", "game", "banner", "heat", "heatText", "heatBar", "big", "bigTitle", "bigText",
  "pause", "pauseText", "pauseRestart", "pauseMenu", "strip", "slots", "logBtn", "logRows", "hashBtn", "hashMain", "hashSub", "drawer", "drawerClose",
  "drawerRows", "end", "endKind", "endMined", "endSub", "endStamp", "endLine", "chain", "legend", "facts", "againBtn", "copyBtn", "pngBtn", "shareBtn",
  "menuBtn", "copyFallback", "copyText", "announce",
];

export const cellClass = (block) => (block.winner === YOU ? (block.frenzy ? "frenzy" : "you") : block.winner === ORPHAN ? "orphan" : "net");

export class UI {
  constructor() {
    for (const id of IDS) this[id] = $(id);
    this.keyboard = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    this.buildSlots();
    this.buildTiles();
  }

  setPhase(phase) {
    document.body.dataset.phase = phase;
    const running = !["menu", "end", "loading"].includes(phase);
    this.menu.hidden = phase !== "menu";
    this.play.hidden = !running;
    this.end.hidden = phase !== "end";
    this.pause.hidden = phase !== "paused";
    put(this.pauseBtn, phase === "ready" ? "Menu" : phase === "paused" ? "Resume" : "Pause");
  }

  setMuted(muted) {
    for (const button of [this.menuMute, this.muteBtn]) {
      put(button, muted ? "Sound off" : "Sound on");
      button.setAttribute("aria-pressed", String(muted));
    }
  }

  announceText(text) {
    put(this.announce, text);
  }

  // ---------- Title screen ----------

  showMenu({ save, today, par, streak, spent }) {
    put(this.dailyStreak, streak ? `${streak}-day streak` : "");
    put(this.dailyPar, `Par today: ${btc(par, 0)} BTC`);
    const done = save.daily.history[today];
    put(this.dailyText, !spent ? "Same chain for everyone. First try counts."
      : done?.sats != null ? `You mined ${btc(done.sats)}, ${signed(done.sats / par - 1)} vs par. Replays are practice.`
        : "Today\u2019s try is spent. Replays are practice.");

    const { career } = save;
    put(this.careerBig, career ? `Block ${whole(career.h)}` : "The endless chain");
    put(this.careerText, career ? `${btc(career.mined)} BTC mined, ${RIGS[career.rig]}. Tap to continue.` : `One save, ${whole(LAST_BLOCK)} blocks, no rush.`);
    this.careerReset.hidden = !career;
    put(this.careerReset, "Start over");

    this.stats.replaceChildren(...[
      ["Best sprint", save.best.sprint === null ? "\u2013" : btc(save.best.sprint)],
      ["Best daily", save.best.daily === null ? "\u2013" : btc(save.best.daily)],
      ["Blocks won", whole(save.stats.blocks)],
    ].map(([name, value]) => {
      const row = el("div");
      row.append(el("dt", "", name), el("dd", "", value));
      return row;
    }));
  }

  // ---------- Slots ----------

  buildSlots() {
    this.slot = [RIG_SLOT, POOL_SLOT, COOL_SLOT].map((slot) => {
      const button = el("button", "slot");
      button.type = "button";
      button.dataset.slot = slot;
      const fill = el("i", "slot-fill");
      const key = el("kbd", "slot-key", String(slot + 1));
      const name = el("span", "slot-name");
      const effect = el("span", "slot-effect");
      const price = el("span", "slot-price");
      button.append(fill, key, name, effect, price);
      this.slots.append(button);
      return { button, fill, name, effect, price, ratio: -1 };
    });
    this.slot[POOL_SLOT].button.title = "Real pools trade jackpots for steady pay.";
  }

  updateSlots(engine) {
    const { rig, racks, pool, cool } = engine;
    const texts = [
      rig < 3 ? [RIGS[rig + 1], `${POWER[rig + 1]}x power`] : [racks < 99 ? `ASIC rack ${racks + 1}` : `Rack ${whole(racks + 1)}`, `+${Math.round((RACK_GAIN - 1) * 100)}% power`],
      ["Mining Pool", pool || rig ? "Paid if you lose" : "Needs a GPU"],
      ["Cooling", cool || rig ? `+${Math.round((COOL_GAIN - 1) * 100)}% power` : "Needs a GPU"],
    ];
    const owned = [false, pool, cool];
    this.slot.forEach((s, i) => {
      const price = engine.price(i);
      const can = price !== null && price <= engine.wallet;
      const state = owned[i] ? "owned" : price === null ? "locked" : can ? "ready" : "saving";
      put(s.name, texts[i][0]);
      put(s.effect, texts[i][1]);
      put(s.price, owned[i] ? "\u2713 Owned" : price === null ? "Locked" : `${btc(price, price < 1e11 && price % 1e8 ? 1 : 0)} BTC`);
      if (s.button.dataset.state !== state) {
        s.button.dataset.state = state;
        s.button.setAttribute("aria-disabled", String(!can));
      }
      const ratio = price === null ? 0 : Math.min(1, engine.wallet / Math.max(1, price));
      if (Math.abs(ratio - s.ratio) > 0.004 || (ratio === 1) !== (s.ratio === 1)) {
        s.ratio = ratio;
        s.fill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      }
    });
  }

  slotBought(slot) {
    this.pulse(this.slot[slot].button, "bought");
  }

  /** Restart a one-shot CSS animation. */
  pulse(node, className) {
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
  }

  // ---------- HUD ----------

  resetRun(career) {
    this.hudProgress.max = 64;
    this.big.classList.remove("show");
    this.play.dataset.mode = career ? "career" : "run";
    this.pauseRestart.hidden = career;
    this.stage.dataset.event = "";
    this.updateBlocks([]);
  }

  /** Called ten times a second. `you` and `net` are work units per second. */
  updateHud(engine, { you, career }) {
    const { net } = engine;
    const h = Math.min(engine.h, engine.last);
    put(this.hudBlock, career ? `BLOCK ${whole(h)}` : `BLOCK ${h}/${RUN}`);
    this.hudProgress.value = career && h >= RUN ? h % RUN : engine.h - 1;
    put(this.hudMined, btc(engine.mined));
    put(this.hudWallet, btc(engine.wallet));
    put(this.hudSubsidy, coin(engine.subsidy));
    put(this.hudFee, btc(engine.fee));
    this.feeBar.style.transform = `scaleX(${(engine.fee / Math.max(1, engine.reward)).toFixed(3)})`;
    this.reward.classList.toggle("frenzy", (engine.event?.mult ?? 1) > 1);

    const share = Math.round((100 * you) / (you + net));
    put(this.shareYou, `${share}%`);
    put(this.shareNet, `${100 - share}%`);
    put(this.shareRates, `${hashrate(you)} vs ${hashrate(net)}`);
    this.shareBar.value = share;

    this.updateSlots(engine);
    this.updateHeat(engine);
  }

  updateHeat(engine) {
    const show = engine.hot || engine.surging;
    this.heat.hidden = !show;
    if (!show) return;
    const immune = engine.cool && !engine.hot;
    this.heat.dataset.state = immune ? "immune" : engine.hot ? "hot" : engine.heat > 0.7 ? "warm" : "";
    put(this.heatText, immune ? "IMMERSED \u00b7 no throttle" : engine.hot ? "OVERHEATED \u00b7 let it cool" : "HEAT");
    this.heatBar.hidden = immune;
    this.heatBar.value = Math.min(1, engine.heat);
  }

  /** The button under your thumb says what matters right now. */
  updateHash({ phase, held, hot, racing }) {
    const [state, main, sub] =
      phase === "ready" ? ["ready", this.keyboard ? "Press Space to hash" : "Tap to hash", this.keyboard ? "or click, or hold" : "or hold"]
        : phase === "paused" ? ["idle", this.keyboard ? "Space to resume" : "Tap to resume", ""]
          : phase === "countdown" ? ["idle", "Ready\u2026", ""]
            : racing ? ["race", "Mash!", "first hash under the line wins"]
              : hot ? ["hot", "Overheated", "ease off to cool down"]
                : ["run", this.keyboard ? "Hash" : "Tap to hash", this.keyboard ? "Space, click, or hold" : "or hold"];
    if (this.hashBtn.dataset.state !== state) this.hashBtn.dataset.state = state;
    this.hashBtn.classList.toggle("pressed", held);
    put(this.hashMain, main);
    put(this.hashSub, sub);
  }

  showBig(title, text = "", kind = "") {
    put(this.bigTitle, title);
    put(this.bigText, text);
    this.big.dataset.kind = kind;
    this.pulse(this.big, "show");
  }

  hideBig() {
    this.big.classList.remove("show");
  }

  // ---------- Block Explorer ----------

  buildTiles() {
    this.tiles = Array.from({ length: STRIP_TILES }, () => {
      const tile = el("span", "tile");
      const height = el("span", "tile-h");
      const who = el("span", "tile-who");
      const paid = el("span", "tile-paid");
      tile.append(height, who, paid);
      return { tile, height, who, paid };
    });
    this.empty = el("span", "strip-empty", "Your blocks and theirs line up here");
    this.strip.append(this.empty, ...this.tiles.map((t) => t.tile));
    this.rows = Array.from({ length: LOG_ROWS }, () => {
      const row = el("li", "log-row");
      const cells = ["h", "who", "hash", "paid"].map((name) => el("span", `log-${name}`));
      const zeros = el("b");
      const tail = el("span");
      cells[2].append(zeros, tail);
      row.append(...cells);
      return { row, height: cells[0], who: cells[1], paid: cells[3], zeros, tail };
    });
    this.logRows.append(...this.rows.map((r) => r.row));
  }

  /** @param {object[]} blocks oldest first, each with a `hash` for show */
  updateBlocks(blocks, fresh = false) {
    this.empty.hidden = blocks.length > 0;
    this.tiles.forEach((t, i) => {
      const block = blocks[blocks.length - 1 - i];
      t.tile.hidden = !block;
      if (!block) return;
      t.tile.dataset.kind = cellClass(block);
      put(t.height, `#${whole(block.h)}`);
      put(t.who, block.winner === ORPHAN ? "ORPHAN" : block.winner);
      put(t.paid, block.paid ? `${block.winner === YOU ? "" : "+"}${btc(block.paid)}` : "\u2013");
    });
    this.rows.forEach((r, i) => {
      const block = blocks[blocks.length - 1 - i];
      r.row.classList.toggle("blank", !block);
      r.row.dataset.kind = block ? cellClass(block) : "";
      put(r.height, block ? `#${whole(block.h)}` : "");
      put(r.who, block ? block.winner : "");
      put(r.zeros, block ? zerosText(block.hash.zeros) : "");
      put(r.tail, block ? block.hash.tail : "");
      put(r.paid, block?.paid ? `${block.winner === YOU ? "" : "+"}${btc(block.paid)}` : block ? "\u2013" : "");
    });
    if (fresh) {
      this.pulse(this.tiles[0].tile, "new");
      this.pulse(this.rows[0].row, "new");
    }
  }

  openDrawer(blocks) {
    this.fillDrawer(blocks);
    this.drawer.hidden = false;
    this.drawerRows.scrollTop = 0;
    this.drawerRows.focus(); // arrow keys scroll it
  }
  closeDrawer() {
    this.drawer.hidden = true;
  }
  get drawerOpen() {
    return !this.drawer.hidden;
  }

  fillDrawer(blocks) {
    const rows = blocks.slice(-RUN).reverse().map((block) => this.drawerRow(block));
    this.drawerRows.replaceChildren(...(rows.length ? rows : [el("li", "drawer-empty", "Blocks line up here as they are found.")]));
  }

  addDrawerRow(block) {
    if (this.drawerRows.querySelector(".drawer-empty")) this.drawerRows.replaceChildren();
    this.drawerRows.prepend(this.drawerRow(block));
    if (this.drawerRows.children.length > RUN) this.drawerRows.lastElementChild.remove();
  }

  drawerRow(block) {
    const row = el("li", "drawer-row");
    row.dataset.kind = cellClass(block);
    const hash = el("span", "d-hash");
    hash.append(el("b", "", zerosText(block.hash.zeros)), el("span", "", `${block.hash.tail.slice(0, 8)}\u2026`));
    const share = block.winner !== YOU && block.paid ? ` \u00b7 +${btc(block.paid)} share` : "";
    row.append(
      el("span", "d-h", `#${whole(block.h)}`),
      el("span", "d-who", block.winner + share),
      el("span", "d-reward", `${coin(block.subsidy)} + ${btc(block.fee)}`),
      hash,
      el("span", "d-nonces", `${nonces(block.work)} nonces`),
    );
    return row;
  }

  // ---------- End card ----------

  showEnd(result, { title, best, vsPar, streak }) {
    const { grade } = result;
    const { label, color, glow, line } = GRADES[grade];
    put(this.endKind, title);
    put(this.endMined, btc(result.mined));
    const sub = [`${whole(result.won)} of ${whole(result.total)} blocks`];
    if (vsPar !== null) sub.push(`${signed(vsPar)} vs par`);
    if (streak) sub.push(`${streak}-day streak`);
    if (best) sub.push("new best");
    put(this.endSub, sub.join(" \u00b7 "));
    put(this.endStamp, label);
    this.endStamp.className = `stamp ${color}${glow ? " glow" : ""}`;
    put(this.endLine, line);

    this.chain.replaceChildren(...result.blocks.map((block) => el("li", `cell ${cellClass(block)}`)));
    this.facts.replaceChildren(...[
      ["Blocks won", `${Math.round(100 * result.winRate)}%`],
      ["Peak hashrate", hashrate(result.peak)],
      ["From fees", `${Math.round(100 * result.feeShare)}%`],
      ["Orphan races", result.racesWon + result.racesLost ? `${result.racesWon} won, ${result.racesLost} lost` : "none"],
      ["Halvings survived", `${result.survived}/4`],
      ["Time", `${Math.floor(result.seconds / 60)}:${String(Math.floor(result.seconds % 60)).padStart(2, "0")}`],
    ].map(([name, value]) => {
      const row = el("div");
      row.append(el("dt", "", name), el("dd", "", value));
      return row;
    }));
    this.copyFallback.hidden = true;
    window.scrollTo(0, 0);
  }

  /** Say something on a button for a moment. */
  flashButton(button, text) {
    const label = (button.dataset.label ??= button.textContent);
    put(button, text);
    clearTimeout(button.timer);
    button.timer = setTimeout(() => put(button, label), 1600);
  }

  showCopyFallback(text) {
    this.copyFallback.hidden = false;
    this.copyText.value = text;
    this.copyText.focus();
    this.copyText.select();
  }
}
