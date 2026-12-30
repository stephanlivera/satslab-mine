#!/usr/bin/env python3
"""Play scripted runs in Chrome and save eight screenshots, plus the PNG players
can share, to screenshots/ (not in git).

    python3 scripts/capture_screenshots.py    # needs Playwright and Chrome
"""

import threading
import time
from concurrent.futures import ProcessPoolExecutor

from playwright.sync_api import sync_playwright

from serve import ROOT, make_server

OUT = ROOT / "screenshots"
SEED = "mine-v1:2026-12-30"  # Frenzy at 10, Ban at 18, Frenzy at 25, Surge at 33


def capture(name, options, event):
    server = make_server()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome")
        page = browser.new_page(accept_downloads=True, **options)
        page.goto(f"http://127.0.0.1:{server.server_address[1]}/")
        done = []

        def until(expression, timeout=60):
            end = time.monotonic() + timeout
            while not page.evaluate(f"(() => {{ const s = __mine.state; return !!({expression}); }})()"):
                assert time.monotonic() < end, f"timed out waiting for {expression}"
                page.wait_for_timeout(8)

        def shot(kind):
            path = OUT / f"{name}-{kind}.png"
            page.screenshot(path=path)
            done.append(path.name)

        def play_to(height, speed=12):
            page.evaluate(f"__mine.setSpeed({speed})")
            until(f"s.h >= {height}")
            page.evaluate("__mine.setSpeed(1)")

        page.evaluate("document.fonts.ready.then(() => 0)")
        page.wait_for_timeout(1200)
        shot("title")

        page.evaluate(f"__mine.start({{ seed: '{SEED}', bot: 'active' }})")
        play_to(event)
        page.wait_for_timeout(1900)
        until("s.event")
        shot("event")

        # A block of yours, just after it burst
        play_to(37)
        until("!s.event")
        won = page.evaluate("__mine.state.won")
        until(f"s.won > {won}")
        page.wait_for_timeout(170)
        shot("gameplay")

        page.evaluate("__mine.setSpeed(20)")
        until("s.phase === 'end'")
        page.wait_for_timeout(900)
        shot("endcard")
        if name == "desktop":
            with page.expect_download() as info:
                page.click("#pngBtn")
            info.value.save_as(OUT / "sample-share-card.png")
            done.append("sample-share-card.png")
        browser.close()
    return done


def main():
    OUT.mkdir(exist_ok=True)
    desktop = {"viewport": {"width": 1440, "height": 900}}
    phone = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2, "is_mobile": True, "has_touch": True}
    with ProcessPoolExecutor(2) as pool:
        for job in [pool.submit(capture, "desktop", desktop, 25), pool.submit(capture, "phone", phone, 33)]:
            print(*job.result(), sep="\n")


if __name__ == "__main__":
    main()
