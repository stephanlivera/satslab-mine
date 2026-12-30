#!/usr/bin/env python3
"""End-to-end tests in real Chrome, served by scripts/serve.py under the production CSP.

    python3 tests/browser_test.py              # everything
    python3 tests/browser_test.py phone_touch  # some of it
    python3 tests/browser_test.py --jobs 1     # one at a time

Every scenario has its own server and browser, so they run side by side; the frame
rate is measured afterwards, on a quiet machine. On top of its own checks, each one
fails on any CSP violation, console error, page error or off-origin request.
"""

import argparse
import io
import json
import re
import sys
import threading
import time
import traceback
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from serve import CSP, make_server  # noqa: E402

CHROME = "/usr/bin/google-chrome"
DESKTOP = {"viewport": {"width": 1440, "height": 900}}
PHONE = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2, "is_mobile": True, "has_touch": True}
KEY = "satslab_mine_v1"
SQUARES = re.compile("^[\U0001F7E7\U0001F7E8\u2B1B\U0001F7E5]{8}$")
FOOTER = "Just a game \u2014 real Bitcoin retargets every 2,016 blocks and halves every 210,000."

FAKE_DATE = """(() => {
  const Real = Date;
  const shift = Real.UTC(2026, 11, %d, 12) - Real.now();
  window.Date = class extends Real {
    constructor(...args) { args.length ? super(...args) : super(Real.now() + shift); }
    static now() { return Real.now() + shift; }
  };
})()"""

# Everything the speakers would play also goes through an analyser.
LISTEN = """(() => {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination && !window.__ear) {
      window.__ear = this.context.createAnalyser();
      window.__ear.fftSize = 2048;
      connect.call(this, window.__ear);
    }
    return connect.call(this, to, ...rest);
  };
  window.__loudness = () => {
    if (!window.__ear) return 0;
    const samples = new Float32Array(2048);
    window.__ear.getFloatTimeDomainData(samples);
    return Math.max(...samples.map(Math.abs));
  };
})()"""

# Visible text or controls that stick out of the window, or are cut off by their box
OVERFLOW = """() => {
  const bad = [];
  const W = innerWidth, H = innerHeight;
  const scrolls = ["menu", "end"].includes(document.body.dataset.phase);
  if (document.documentElement.scrollWidth > W) bad.push(`page is ${document.documentElement.scrollWidth}px wide`);
  if (!scrolls && document.documentElement.scrollHeight > H) bad.push(`page is ${document.documentElement.scrollHeight}px tall`);
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest(".sr-only, .drawer-rows, .log-hash, svg") || !el.checkVisibility({ opacityProperty: true })) continue;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const name = `${el.tagName}#${el.id}.${el.className} "${el.textContent.trim().slice(0, 30)}"`;
    if (box.left < -1 || box.right > W + 1) bad.push(`off the side: ${name}`);
    if (!scrolls && box.bottom > H + 1) bad.push(`off the bottom: ${name}`);
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).display !== "inline") bad.push(`too wide for its box: ${name}`);
  }
  return bad;
}"""

# Neighbours that must never touch
OVERLAP = """(groups) => {
  const bad = [];
  const box = (s) => [...document.querySelectorAll(s)].filter((el) => el.checkVisibility()).map((el) => [s, el.getBoundingClientRect()]);
  for (const group of groups) {
    const all = group.flatMap(box);
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const [a, b] = [all[i][1], all[j][1]];
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) bad.push(`${all[i][0]} overlaps ${all[j][0]}`);
    }
  }
  return bad;
}"""
RUN_GROUPS = [
    [".hud", ".share", ".stage", ".strip", ".slot", ".log", ".hash-btn", ".keys"],
    ["#hudBlock", "#hudProgress", "#pauseBtn", "#muteBtn"], [".money", ".reward"], ["#banner", "#heat"],
]
END_GROUPS = [[".end-kind", ".score", ".stamp", ".verdict", ".chain", ".facts", ".end-actions .btn", ".end .footer"]]
MENU_GROUPS = [[".menu .topbar", ".hero", ".how li", ".menu .panel", ".stats", ".menu .footer"], ["h1", ".tagline", "#playBtn", ".hero-note"]]


class Game:
    """One browser page plus everything it must never do."""

    def __init__(self, playwright, options, init=()):
        self.server = make_server()
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.browser = playwright.chromium.launch(executable_path=CHROME, args=["--autoplay-policy=user-gesture-required"])
        self.context = self.browser.new_context(accept_downloads=True, **options)
        self.context.grant_permissions(["clipboard-read", "clipboard-write"], origin=self.url)
        self.context.add_init_script("""
            window.__violations = [];
            document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(e.violatedDirective + " " + e.blockedURI));
        """)
        for script in init:
            self.context.add_init_script(script)
        self.problems = []
        self.page = self.context.new_page()
        self.page.on("console", lambda m: self.problems.append(f"console {m.type}: {m.text}") if m.type in ("error", "warning") else None)
        self.page.on("pageerror", lambda e: self.problems.append(f"page error: {e}"))
        self.page.on("request", self.on_request)
        self.page.on("response", lambda r: self.problems.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        self.open()

    def on_request(self, request):
        if not request.url.startswith((self.url + "/", "data:", f"blob:{self.url}/")):
            self.problems.append(f"off-origin request: {request.url}")

    def open(self):
        response = self.page.goto(self.url + "/")
        assert response.headers["content-security-policy"] == CSP
        self.until("window.__mine && __mine.state.phase === 'menu'")

    @property
    def state(self):
        return self.page.evaluate("__mine.state")

    def js(self, code, *args):
        return self.page.evaluate(code, *args)

    def until(self, expression, timeout=20):
        # Not wait_for_function: it relies on eval, which the CSP forbids. `s` is the state.
        end = time.monotonic() + timeout
        while not self.page.evaluate(f"(() => {{ const s = window.__mine?.state ?? {{}}; return !!({expression}); }})()"):
            assert time.monotonic() < end, f"timed out waiting for {expression}; state {self.state}"
            self.page.wait_for_timeout(15)

    def speed(self, x):
        self.js(f"__mine.setSpeed({x})")

    def hook(self, **options):
        self.js(f"__mine.start({json.dumps(options)})")

    def text(self, selector):
        return self.page.inner_text(selector).replace("\u00a0", " ")

    def save(self):
        return json.loads(self.js(f"localStorage.getItem('{KEY}')") or "null")

    def finish_run(self, x=30):
        """Hold Space at high speed until the end card is up."""
        self.speed(x)
        self.page.keyboard.down("Space")
        self.until("s.phase === 'end'", 40)
        self.page.keyboard.up("Space")
        self.speed(1)
        self.page.wait_for_timeout(750)  # the buttons ignore mashing at first

    def download_png(self):
        with self.page.expect_download() as info:
            self.page.click("#pngBtn")
        image = Image.open(io.BytesIO(Path(info.value.path()).read_bytes()))
        image.load()
        assert (image.format, image.size) == ("PNG", (1200, 630)), (image.format, image.size)
        assert len(image.convert("RGB").resize((300, 158)).getcolors(10**6)) > 100, "the PNG looks blank"
        return info.value.suggested_filename

    def copied(self):
        self.page.click("#copyBtn")
        self.until("document.getElementById('copyBtn').textContent === 'Copied'")
        return self.js("navigator.clipboard.readText()")

    def check_layout(self, groups, where):
        bad = self.js(OVERFLOW) + self.js(OVERLAP, groups)
        assert not bad, f"{where}: {bad}"

    def finish(self):
        violations = self.js("window.__violations")
        assert not violations, violations
        assert not self.problems, self.problems


# ---------- Scenarios ----------


def sprint(p):
    """Menu, a whole Sprint, end card, PNG, copy text, replay, menu."""
    game = Game(p, DESKTOP)
    game.page.click("#playBtn")
    assert game.state["phase"] == "ready"
    assert "Genesis is already mined" in game.text("#big")
    game.page.wait_for_timeout(200)
    assert game.state["tick"] == 0, "the clock must wait for the first press"
    game.finish_run()
    state = game.state
    assert state["h"] == 65 and state["blocks"] == 64, state
    assert game.text("#endMined") == f"{state['mined'] / 1e8:,.2f}"
    assert FOOTER in game.text("#end")
    assert game.js("document.querySelectorAll('#chain li').length") == 64
    game.check_layout(END_GROUPS, "end card")

    assert game.download_png() == "block-miner-sprint.png"
    lines = game.copied().split("\n")
    assert lines[0] == "Block Miner \u00b7 Sprint" and lines[-1] == "https://mine.satslab.cc", lines
    assert len(lines) == 11 and all(SQUARES.match(row) for row in lines[2:10]), lines
    save = game.save()
    assert save["best"]["sprint"] == state["mined"] and save["stats"]["runs"] == 1, save

    game.page.keyboard.press("r")
    assert (game.state["phase"], game.state["h"], game.state["mined"]) == ("ready", 1, 0)
    assert game.state["seed"] != state["seed"]
    game.page.keyboard.press("Space")
    game.until("s.phase === 'run' && s.tick > 30")
    game.page.keyboard.press("p")
    game.page.click("#pauseMenu")
    game.until("s.phase === 'menu'")
    assert game.text("#stats").replace("\n", " ").startswith(f"Best sprint {state['mined'] / 1e8:,.2f}")
    game.finish()


def keyboard(p):
    """Tapping, holding, key repeat, the tap cap and the upgrade keys."""
    game = Game(p, DESKTOP)
    keys = game.page.keyboard
    game.hook(seed="mine-v1:2027-01-01")
    keys.press("Space")
    begun = time.monotonic()
    taps = 1
    while game.state["wallet"] < 100e8 and time.monotonic() - begun < 45:
        game.page.wait_for_timeout(310)
        keys.press("Space")
        taps += 1
    state = game.state
    assert state["won"] >= 1, state
    assert state["taps"] >= taps - 1 and state["holds"] == 0, (taps, state)
    keys.press("1")
    game.until("s.rig === 1", 2)
    assert game.state["wallet"] == state["wallet"] - 100e8 or game.state["mined"] > state["mined"]

    game.page.wait_for_timeout(150)  # clear of the last tap

    # Holding: four rolls a second, starting 220 ms in, and the press itself is a tap
    game.js("window.__repeat = setInterval(() => dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true })), 30)")
    before = game.state
    keys.down("Space")
    game.page.wait_for_timeout(3000)
    after = game.state
    keys.up("Space")
    game.js("clearInterval(window.__repeat)")
    seconds = (after["tick"] - before["tick"]) / 60
    assert after["taps"] - before["taps"] == 1, ("key repeat must add nothing", before, after)
    assert abs((after["holds"] - before["holds"]) - 4 * (seconds - 0.22)) <= 1.5, (before, after)

    # Faster than twelve taps a second is ignored
    before = game.state
    game.js("""() => new Promise((done) => {
        let n = 0;
        const timer = setInterval(() => {
            for (const type of ["keydown", "keyup"]) document.body.dispatchEvent(new KeyboardEvent(type, { code: "Space", key: " ", bubbles: true, cancelable: true }));
            if (++n === 100) { clearInterval(timer); done(); }
        }, 20);
    })""")
    after = game.state
    seconds = (after["tick"] - before["tick"]) / 60
    assert 5 * seconds < after["taps"] - before["taps"] <= 12 * seconds + 2, (after["taps"] - before["taps"], seconds)

    # The other slots
    game.speed(8)
    keys.down("Space")
    price = game.js("Number(document.querySelectorAll('.slot-price')[1].textContent.split(' ')[0])")
    assert price in (150, 90, 54), price
    game.until("document.querySelectorAll('.slot')[1].dataset.state === 'ready'", 30)
    keys.press("2")
    game.until("s.pool", 2)
    game.until("document.querySelectorAll('.slot')[2].dataset.state === 'ready'", 30)
    keys.press("3")
    game.until("s.cool", 2)
    keys.up("Space")
    assert [game.js(f"document.querySelectorAll('.slot')[{i}].dataset.state") for i in (1, 2)] == ["owned", "owned"]
    game.speed(1)

    # Mouse on the stream, mute, explorer without pausing
    before = game.state["taps"]
    game.page.click("#stage", position={"x": 300, "y": 300})
    game.until(f"s.taps === {before + 1}", 2)
    keys.press("m")
    assert game.text("#muteBtn") == "Sound off"
    keys.press("e")
    assert game.page.is_visible("#drawer") and game.state["phase"] == "run"
    rows = game.js("document.querySelectorAll('.drawer-row').length")
    assert abs(rows - game.state["blocks"]) <= 1, rows
    keys.press("Escape")
    assert not game.page.is_visible("#drawer") and game.state["phase"] == "run"
    assert game.save() is None or game.save()["stats"]["runs"] == 0, "hook runs must not be saved"
    game.finish()


def touch(game, kind, points):
    game.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for i, x, y in points]})


def middle(game, selector):
    box = game.page.locator(selector).first.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def phone_touch(p):
    """Two thumbs, buying mid-hold, and a page that never moves."""
    game = Game(p, PHONE)
    game.cdp = game.context.new_cdp_session(game.page)
    game.js("""() => {
        window.__menus = 0;
        addEventListener("contextmenu", (e) => { if (!e.defaultPrevented) window.__menus++; });
    }""")
    game.page.tap("#playBtn")
    game.hook(seed="mine-v1:2027-01-01")
    hx, hy = middle(game, "#hashBtn")
    left, right = (hx - 90, hy), (hx + 90, hy)
    stream = middle(game, "#stage")

    # Two thumbs, alternating, the second landing before the first lifts
    for n in range(12):
        a, b = (left, right) if n % 2 else (right, left)
        touch(game, "touchStart", [(1, *a)])
        game.page.wait_for_timeout(95)
        touch(game, "touchStart", [(1, *a), (2, *b)])
        game.page.wait_for_timeout(40)
        touch(game, "touchMove", [(1, *a)])  # a point that's gone from the list is a finger lifted
        touch(game, "touchEnd", [])
        game.page.wait_for_timeout(60)
    game.until("s.taps >= 1", 3)
    assert 18 <= game.state["taps"] <= 24, game.state

    # Hold on the stream at speed until a GPU is affordable, then buy with the other thumb
    game.speed(4)
    touch(game, "touchStart", [(1, *stream)])
    game.until("document.querySelector('.slot').dataset.state === 'ready'", 30)
    game.speed(1)
    slot = middle(game, ".slot")
    held = game.state["holds"]
    assert held > 0
    touch(game, "touchStart", [(1, *stream), (2, *slot)])
    game.page.wait_for_timeout(50)
    touch(game, "touchMove", [(1, *stream)])
    game.until("s.rig === 1", 2)
    game.page.wait_for_timeout(800)
    assert game.state["holds"] >= held + 2, "buying must not interrupt the hold"

    # Drags and long presses do nothing to the page
    for dy in range(0, 240, 30):
        touch(game, "touchMove", [(1, stream[0], stream[1] - dy)])
    game.page.wait_for_timeout(700)
    touch(game, "touchEnd", [])
    assert game.js("[scrollX, scrollY, visualViewport.scale, window.__menus]") == [0, 0, 1, 0]
    assert str(game.js("getSelection().toString()")) == ""

    # The strip opens the explorer and the run waits
    game.page.tap("#strip")
    assert game.page.is_visible("#drawer") and game.state["phase"] == "paused"
    game.page.tap("#drawerClose")
    game.page.touchscreen.tap(*left)
    assert game.state["phase"] == "countdown"
    game.until("s.phase === 'run'", 3)
    game.finish()


def check_everywhere(p, name, options):
    """Nothing overflows, overlaps or gets cut off, at any size or moment."""
    late = {"seed": "late", "h": 20_000, "D": 1e200, "epochSeconds": 0, "epochBlocks": 0, "wallet": 4_000_000_000_000, "mined": 10_985_123_456_789, "rig": 3, "racks": 2490, "pool": True, "cool": True, "won": 11_000}
    game = Game(p, options)
    game.page.wait_for_timeout(100)
    game.check_layout(MENU_GROUPS, f"{name} menu")
    game.hook(seed="mine-v1:2026-12-31", bot="masher")
    for step in (("early", "s.h >= 2"), ("surge", "s.event?.type === 'surge'"), ("ban", "s.event?.type === 'ban'"), ("frenzy", "s.event?.type === 'frenzy'"), ("late", "s.h >= 50"), ("last", "s.h >= 63")):
        game.speed(12)
        game.until(step[1])
        game.speed(0.2)
        game.page.wait_for_timeout(250)
        game.check_layout(RUN_GROUPS, f"{name} {step[0]}")
    assert game.js("Math.min(...[...document.querySelectorAll('.slot')].map((el) => el.getBoundingClientRect().height))") >= 44
    assert game.js("document.getElementById('stage').getBoundingClientRect().height") >= 220 or name == "small phone"
    game.speed(1)
    game.page.keyboard.press("p")
    game.check_layout(RUN_GROUPS, f"{name} paused")
    game.page.keyboard.press("e")
    game.check_layout([[".drawer-head", ".drawer-rows"]], f"{name} drawer")
    game.page.keyboard.press("e")
    game.page.keyboard.press("p")
    game.speed(30)
    game.until("s.phase === 'end'")
    game.check_layout(END_GROUPS, f"{name} end")
    if name in ("phone", "desktop"):
        assert game.js("document.documentElement.scrollHeight <= innerHeight"), f"{name}: the end card should fit"

    # The far end of a Career has the longest numbers
    game.js(f"localStorage.setItem('{KEY}', JSON.stringify({{ v: 1, career: {json.dumps(late)} }}))")
    game.open()
    game.check_layout(MENU_GROUPS, f"{name} menu with a career")
    game.page.click("#careerBtn")
    assert game.state["h"] == 20_000
    game.speed(6)
    game.page.keyboard.down("Space")
    game.until("s.h >= 20004")
    game.speed(1)
    game.check_layout(RUN_GROUPS, f"{name} career")
    game.page.keyboard.up("Space")
    game.finish()


def layout_phone(p):
    check_everywhere(p, "phone", PHONE)


def layout_short_phone(p):
    """Browser bars showing."""
    check_everywhere(p, "short phone", {**PHONE, "viewport": {"width": 390, "height": 664}})


def layout_small_phone(p):
    check_everywhere(p, "small phone", {**PHONE, "viewport": {"width": 360, "height": 640}})


def layout_desktop(p):
    check_everywhere(p, "desktop", DESKTOP)


def persistence(p):
    """Blur pauses; bests, mute and the Career survive a reload."""
    game = Game(p, DESKTOP)
    page = game.page
    page.click("#careerBtn")
    page.keyboard.press("m")
    game.speed(8)
    page.keyboard.down("Space")
    game.until("s.h >= 6")
    game.speed(1)
    game.js("window.dispatchEvent(new Event('blur'))")
    paused = game.state
    assert paused["phase"] == "paused" and "resume" in game.text("#hashBtn").lower()
    page.wait_for_timeout(200)
    assert game.state["tick"] == paused["tick"], "a paused run must stand still"
    page.keyboard.up("Space")
    page.keyboard.press("Space")
    assert game.state["phase"] == "countdown"
    page.wait_for_timeout(500)
    assert game.state["tick"] == paused["tick"], "the countdown lasts a second"
    game.until("s.phase === 'run'", 2)
    assert game.state["taps"] == paused["taps"], "the press that resumes isn't a tap"
    career = game.save()["career"]
    assert career["h"] == game.state["h"] and career["mined"] == game.state["mined"], career

    game.open()
    assert f"Block {career['h']}" in game.text("#careerBtn") and game.text("#menuMute") == "Sound off"
    page.click("#careerBtn")
    state = game.state
    assert [state[k] for k in ("h", "wallet", "mined", "seed", "D")] == [career[k] for k in ("h", "wallet", "mined", "seed", "D")]
    page.keyboard.press("r")
    assert game.state["h"] == career["h"], "R must not throw a Career away"
    page.keyboard.press("Space")
    page.keyboard.press("p")
    page.click("#pauseMenu")
    page.click("#careerReset")
    assert game.save()["career"], "one tap must not erase it"
    page.click("#careerReset")
    assert game.save()["career"] is None and "endless" in game.text("#careerBtn")

    # A corrupt save is set aside
    game.js(f"localStorage.setItem('{KEY}', '{{broken')")
    game.open()
    assert game.js(f"localStorage.getItem('{KEY}_corrupt')") == "{broken"
    page.click("#playBtn")
    assert game.state["phase"] == "ready"
    game.finish()


def daily(p):
    """The ranked try, the block-8 rule, practice, par and the streak."""
    game = Game(p, PHONE, init=[FAKE_DATE % 30])
    page = game.page
    assert "Par today: 1,028 BTC" in game.text("#dailyBtn")
    page.tap("#dailyBtn")
    assert game.state["mode"] == "daily" and game.state["seed"] == "mine-v1:2026-12-30"
    game.speed(8)
    page.keyboard.down("Space")
    game.until("s.h >= 5")
    assert game.save() is None or not game.save()["daily"]["history"], "before block 8 nothing is spent"
    game.until("s.h >= 9")
    page.keyboard.up("Space")
    assert game.save()["daily"]["last"] == "2026-12-30"
    game.open()
    assert "spent" in game.text("#dailyBtn") and "1-day streak" in game.text("#dailyBtn")
    page.tap("#dailyBtn")
    assert game.state["mode"] == "practice"
    game.finish()
    game.browser.close()

    game = Game(p, DESKTOP, init=[FAKE_DATE % 31])
    game.js(f"localStorage.setItem('{KEY}', JSON.stringify({{ v: 1, daily: {{ last: '2026-12-30', streak: 3, history: {{}} }} }}))")
    game.open()
    game.page.click("#dailyBtn")
    game.finish_run()
    sub = game.text("#endSub")
    assert re.search(r"[+\u2212]\d+% vs par", sub) and "4-day streak" in sub, sub
    entry = game.save()["daily"]["history"]["2026-12-31"]
    assert entry["sats"] == game.state["mined"] and entry["grade"], entry
    assert game.download_png() == "block-miner-daily-2026-12-31.png"
    assert game.copied().startswith("Block Miner \u00b7 Daily 2026-12-31\n")
    game.page.click("#againBtn")
    assert game.state["mode"] == "practice"
    game.finish_run()
    assert "practice" in game.text("#endKind").lower() and "PRACTICE" in game.copied().split("\n")[0]
    assert game.save()["daily"]["history"]["2026-12-31"] == entry, "practice must not overwrite the ranked try"
    game.page.click("#menuBtn")
    assert "4-day streak" in game.text("#dailyBtn")
    game.finish()


def fork(p):
    """The orphan race: frozen stream, FORK!, and copy with the real gap."""
    game = Game(p, DESKTOP)
    game.hook(seed="mine-v1:2026-12-31", bot="casual")  # races at 49, 52 and 54
    game.speed(12)
    game.until("s.h >= 48")
    game.speed(3)
    game.until("s.blockPhase === 'freeze'", 30)
    game.speed(1)
    height = game.state["h"]
    assert "fork" in game.text("#big").lower() and "mash" in game.text("#hashBtn").lower()
    game.until(f"s.h > {height}", 30)
    copy = game.text("#big").lower()
    lost = re.search(r"orphaned\s+(\d+ ms too late|you had it by \d+ ms)", copy)
    assert lost or re.search(r"tip held\s+their block went stale", copy), copy
    assert (game.js("document.querySelector('.tile').dataset.kind") == "orphan") == bool(lost)
    game.finish()


def sound(p):
    """Silent until the first press, audible in play, silent when paused or muted."""
    game = Game(p, DESKTOP, init=[LISTEN])
    page = game.page

    def loudest(ms):
        best = 0
        for _ in range(ms // 25):
            best = max(best, game.js("__loudness()"))
            page.wait_for_timeout(25)
        return best

    game.js("__mine.start({ seed: 'mine-v1:2026-12-30', bot: null })")
    assert game.js("!window.__ear"), "no audio before a press"
    page.keyboard.press("Space")
    page.keyboard.down("Space")
    assert loudest(2500) > 0.01, "holding should tick"
    page.keyboard.press("p")
    page.wait_for_timeout(200)
    assert loudest(500) < 1e-3, "pausing must silence everything"
    page.keyboard.up("Space")
    page.keyboard.press("Space")
    game.until("s.phase === 'run'", 3)
    page.keyboard.press("m")
    page.wait_for_timeout(200)
    page.keyboard.down("Space")
    assert loudest(1200) < 1e-3, "muted is muted"
    page.keyboard.press("m")
    assert loudest(1500) > 0.01, "and comes back"
    page.keyboard.up("Space")
    page.keyboard.press("r")
    page.wait_for_timeout(200)
    assert loudest(400) < 1e-3, "restarting must silence everything"
    game.finish()


def navigation(p):
    """Back, the ready screen, a second thumb on the buttons, and what a restart leaves behind."""
    game = Game(p, PHONE, init=[FAKE_DATE % 30])
    game.cdp = game.context.new_cdp_session(game.page)
    page = game.page
    hash_button = (195, 780)

    def back():
        page.go_back()
        page.wait_for_timeout(100)

    # Before the first tap there is a way out
    page.tap("#playBtn")
    assert game.text("#pauseBtn") == "Menu"
    page.tap("#pauseBtn")
    assert game.state["phase"] == "menu"
    page.tap("#playBtn")
    page.keyboard.press("Escape")
    assert game.state["phase"] == "menu"

    # Explorer, run, menu, site
    page.tap("#playBtn")
    page.touchscreen.tap(*hash_button)
    page.tap("#strip")
    back()
    assert not page.is_visible("#drawer") and game.state["phase"] == "paused"
    page.touchscreen.tap(*hash_button)
    game.until("s.phase === 'run'", 3)
    back()
    assert game.state["phase"] == "paused" and game.text("#pauseBtn") == "Resume"
    back()
    assert game.state["phase"] == "menu"

    # Buttons work while the other thumb is down
    game.hook(seed="mine-v1:2026-12-30")
    for selector, done in (("#muteBtn", "document.getElementById('muteBtn').textContent === 'Sound off'"), ("#pauseBtn", "s.phase === 'paused'")):
        touch(game, "touchStart", [(1, *hash_button)])
        page.wait_for_timeout(60)
        touch(game, "touchStart", [(1, *hash_button), (2, *middle(game, selector))])
        touch(game, "touchMove", [(1, *hash_button)])
        game.until(done, 2)
        page.wait_for_timeout(100)
        assert game.js(f"(() => {{ const s = __mine.state; return {done}; }})()"), f"{selector} fired twice"
        touch(game, "touchEnd", [])

    # A restart in the middle of an event starts clean
    game.hook(seed="mine-v1:2026-12-30", bot="casual")
    game.speed(12)
    game.until("s.event && document.getElementById('stage').dataset.event")
    game.speed(1)
    page.keyboard.press("r")
    assert game.state["phase"] == "ready" and game.js("document.getElementById('stage').dataset.event") == ""

    # No keyboard hints on a phone; R can't throw away a run that has just ended
    game.hook(seed="mine-v1:2026-12-30", bot="masher")
    game.speed(30)
    game.until("s.phase === 'outro'")
    game.speed(1)
    page.keyboard.press("r")
    game.until("s.phase === 'end'", 5)
    assert game.text("#againBtn") == "Mine again", game.text("#againBtn")

    # A menu left open overnight shows the new day
    page.wait_for_timeout(700)
    page.tap("#menuBtn")
    assert "Par today: 1,028 BTC" in game.text("#dailyBtn")
    game.js((FAKE_DATE % 31).strip())
    game.js("document.dispatchEvent(new Event('visibilitychange'))")
    assert "Par today: 553 BTC" in game.text("#dailyBtn"), game.text("#dailyBtn")

    # From the menu, Back leaves, even with a step left over from the run
    assert game.js("window.__violations") == [] and not game.problems, game.problems
    back()
    page.wait_for_timeout(300)
    assert page.url == "about:blank", page.url


def interruption(p):
    """An iOS-style interruption: sound may only resume as a finger lifts. And no burst of noise is cut off."""
    ios = """window.AudioContext = class extends AudioContext {
        constructor(...args) { super(...args); window.__ctx = this; }
        resume() {
            const allowed = ["pointerup", "touchend", "click", "keydown"].includes(window.event?.type);
            return allowed ? super.resume() : Promise.reject(new DOMException("no gesture", "NotAllowedError"));
        }
    }"""
    game = Game(p, PHONE, init=[ios])
    game.page.tap("#playBtn")
    game.page.touchscreen.tap(195, 780)
    game.until("window.__ctx?.state === 'running'")
    game.js("__ctx.suspend()")
    game.until("__ctx.state === 'suspended'")
    game.page.touchscreen.tap(195, 780)
    game.until("__ctx.state === 'running'", 3)

    # How loud is the last millisecond of each noise burst?
    loud = game.js("""async () => {
        const { Sound } = await import("/src/audio.js");
        let worst = 0;
        for (const name of ["overheat", "stamp", "bought"]) for (let n = 0; n < 25; n++) {
            const sound = new Sound();
            sound.ctx = new OfflineAudioContext(1, 48000, 48000);
            sound.bornAt = performance.now();
            sound.build();
            sound[name]();
            const samples = (await sound.ctx.startRendering()).getChannelData(0);
            let end = samples.length - 1;
            while (end > 0 && Math.abs(samples[end]) < 1e-5) end--;
            if (!end) return "silent";
            for (let i = end - 48; i <= end; i++) worst = Math.max(worst, Math.abs(samples[i]));
        }
        return worst;
    }""")
    assert loud != "silent" and loud < 0.003, loud
    game.finish()


def quiet_motion(p):
    """prefers-reduced-motion, and a browser that refuses storage."""
    blocked = "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError'); } })"
    game = Game(p, {**PHONE, "reduced_motion": "reduce"}, init=[blocked])
    game.page.tap("#playBtn")
    game.finish_run()
    assert game.state["phase"] == "end"
    assert game.download_png() == "block-miner-sprint.png"
    game.page.tap("#menuBtn")
    assert "Best sprint\n\u2013" not in game.text("#stats"), "the best is kept in memory"
    game.finish()


def frames(p):
    """60 fps on both layouts, and scripting within 6 ms a frame on a CPU four times slower."""
    results = []
    for name, options in (("desktop", DESKTOP), ("phone", PHONE)):
        game = Game(p, options)
        game.hook(seed="mine-v1:2026-12-30", bot="masher")
        gaps = game.js("""() => new Promise((done) => {
            const gaps = [];
            let last = 0;
            const frame = (now) => {
                if (last) gaps.push(now - last);
                last = now;
                gaps.length < 480 ? requestAnimationFrame(frame) : done(gaps);
            };
            requestAnimationFrame(frame);
        })""")
        gaps.sort()
        mean, p95 = sum(gaps) / len(gaps), gaps[int(len(gaps) * 0.95)]
        assert mean < 17.5 and p95 < 21, f"{name}: mean {mean:.1f} ms, 95th percentile {p95:.1f} ms"
        game.cdp = game.context.new_cdp_session(game.page)
        game.cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        game.page.wait_for_timeout(6000)
        slow = game.state["frameMs"]
        assert slow <= 6, f"{name}: {slow:.1f} ms of scripting per frame at 4x throttle"
        results.append(f"{name} {1000 / mean:.0f} fps, {slow:.1f} ms throttled")
        game.cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
        game.finish()
        game.browser.close()
    return "; ".join(results)


SCENARIOS = [keyboard, daily, layout_phone, layout_short_phone, layout_small_phone, layout_desktop, sprint, phone_touch, persistence, fork, sound, navigation, interruption, quiet_motion]
QUIET = [frames]


def run(name):
    started = time.monotonic()
    try:
        with sync_playwright() as p:
            note = globals()[name](p)
        return name, time.monotonic() - started, None, note
    except Exception:
        return name, time.monotonic() - started, traceback.format_exc(), None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("names", nargs="*", choices=[[], *(s.__name__ for s in SCENARIOS + QUIET)], metavar="scenario")
    parser.add_argument("--jobs", type=int, default=6)
    args = parser.parse_args()
    failed = 0

    def report(result):
        name, seconds, error, note = result
        print(f"{'FAIL' if error else 'ok  '} {name} ({seconds:.1f} s){f'  {note}' if note else ''}", flush=True)
        if error:
            print(error, flush=True)
        return bool(error)

    chosen = [s.__name__ for s in SCENARIOS if not args.names or s.__name__ in args.names]
    if chosen:
        with ProcessPoolExecutor(max(1, args.jobs)) as pool:
            for job in as_completed([pool.submit(run, name) for name in chosen]):
                failed += report(job.result())
    quiet = [s.__name__ for s in QUIET if not args.names or s.__name__ in args.names]
    for name in quiet:
        failed += report(run(name))
    print(f"{len(chosen) + len(quiet) - failed} passed, {failed} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
