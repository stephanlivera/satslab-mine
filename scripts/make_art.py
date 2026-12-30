#!/usr/bin/env python3
"""Draw the favicons and the 1200x630 link preview.

    python3 scripts/make_art.py     # needs Pillow

Writes favicon.svg, favicon.ico, apple-touch-icon.png and assets/og-image.png.
"""

import math
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / "assets" / "fonts"

BG = (12, 14, 18)
INSET = (10, 13, 17)
TEXT = (226, 232, 240)
MUTED = (163, 177, 198)
DIM = (88, 102, 126)
BTC = (247, 147, 26)
HOT = (255, 244, 220)

S = 2  # supersampling


def sans(size, weight=700):
    font = ImageFont.truetype(str(FONTS / "IBMPlexSans-var.woff2"), round(size * S))
    font.set_variation_by_axes([weight])
    return font


def mono(size, name="SemiBold"):
    return ImageFont.truetype(str(FONTS / f"IBMPlexMono-{name}.woff2"), round(size * S))


def light(image, paint, color, blur, strength):
    """Add a soft glow: paint(draw) marks the shape, blur spreads it."""
    layer = Image.new("L", image.size)
    paint(ImageDraw.Draw(layer), round(255 * strength))
    layer = layer.filter(ImageFilter.GaussianBlur(blur * S))
    tint = Image.composite(Image.new("RGB", image.size, color), Image.new("RGB", image.size), layer)
    return ImageChops.add(image, tint)


def mix(a, b, k):
    return tuple(round(x + (y - x) * k) for x, y in zip(a, b))


def og_image():
    W, H = 1200 * S, 630 * S
    rng = random.Random(64)
    img = Image.new("RGB", (W, H), INSET)
    draw = ImageDraw.Draw(img)
    line, bottom = 420, 530
    for x in range(60, 1200, 120):
        draw.line([(x * S, 0), (x * S, bottom * S)], fill=(18, 22, 31), width=S)
    for y, zeros in ((90, 5), (232, 6), (374, 7), (516, 8)):
        draw.line([(0, y * S), (W, y * S)], fill=(27, 33, 46), width=S)

    # Valid territory, under the line
    warm = Image.new("RGB", (W, (bottom - line) * S), (36, 25, 14))
    img.paste(warm, (0, line * S))

    # The burst: one hash made it
    hx, hy = 930, 470
    img = light(img, lambda d, v: d.rectangle([0, (line - 6) * S, W, (line + 6) * S], fill=v), BTC, 13, 0.75)
    img = light(img, lambda d, v: d.ellipse([(hx - 60) * S, (hy - 60) * S, (hx + 60) * S, (hy + 60) * S], fill=v), BTC, 34, 0.75)
    draw = ImageDraw.Draw(img)

    # Misses: the network's in grey, yours in orange, denser towards the head
    for _ in range(95):
        x = 1140 * rng.random() ** 0.8 + 30
        y = 398 - min(330, 42 * rng.expovariate(1) + rng.random() * 90)
        if x < 790 and y < 300:
            continue  # keep the title clean
        if 770 < x < 1090 and 292 < y < 380:
            continue  # and the payout
        draw.ellipse([(x - 3) * S, (y - 3) * S, (x + 3) * S, (y + 3) * S], fill=mix(INSET, (102, 117, 143), 0.35 + 0.65 * x / 1200))
    for i in range(24):
        x = 60 + i * 47 + rng.random() * 12
        y = 392 - min(290, 48 * rng.expovariate(1) + 22 * rng.random())
        if x < 790 and y < 300:
            y = 312 + rng.random() * 80
        if math.hypot(x - hx, y - hy) < 90 or (765 < x < 1095 and 285 < y < 387):
            continue
        k = 0.45 + 0.55 * x / 1200
        draw.ellipse([(x - 14) * S, (y - 14) * S, (x + 14) * S, (y + 14) * S], fill=mix(INSET, BTC, 0.2 * k))
        draw.ellipse([(x - 7) * S, (y - 7) * S, (x + 7) * S, (y + 7) * S], fill=mix(INSET, BTC, k))

    draw.rectangle([0, (line - 2.5) * S, W, (line + 2.5) * S], fill=BTC)
    draw.text((60 * S, (line + 14) * S), "TARGET", font=mono(21), fill=BTC, anchor="la")

    draw.ellipse([(hx - 78) * S, (hy - 78) * S, (hx + 78) * S, (hy + 78) * S], outline=mix(INSET, BTC, 0.7), width=3 * S)
    for i in range(46):
        a = i / 46 * math.tau + rng.random() * 0.2
        r = 34 + 118 * rng.random()
        x, y, q = hx + math.cos(a) * r, hy + math.sin(a) * r * 0.9, 2 + 2 * rng.random()
        if y < bottom - 6:
            draw.rectangle([(x - q) * S, (y - q) * S, (x + q) * S, (y + q) * S], fill=rng.choice([HOT, BTC, BTC, (255, 177, 77)]))
    draw.ellipse([(hx - 19) * S, (hy - 19) * S, (hx + 19) * S, (hy + 19) * S], fill=BTC)
    draw.ellipse([(hx - 13) * S, (hy - 13) * S, (hx + 13) * S, (hy + 13) * S], fill=HOT)
    draw.text((hx * S, 336 * S), "+26.31 BTC", font=mono(46), fill=HOT, anchor="mm", stroke_width=7 * S, stroke_fill=INSET)

    # Title
    x, y = 56 * S, 150 * S
    for word, color in (("Block ", TEXT), ("Miner", BTC)):
        font = sans(124)
        draw.text((x, y), word, font=font, fill=color, anchor="ls")
        x += font.getlength(word)
    draw.text((60 * S, 208 * S), "You against the whole network.", font=sans(36, 500), fill=TEXT, anchor="ls")
    draw.text((60 * S, 256 * S), "64 blocks, four halvings, one thumb.", font=sans(36, 400), fill=MUTED, anchor="ls")

    # The winning hash
    draw.rectangle([0, bottom * S, W, H], fill=BG)
    draw.line([(0, bottom * S), (W, bottom * S)], fill=(42, 49, 66), width=S)
    font = mono(29)
    draw.text((60 * S, 581 * S), "0000000", font=font, fill=BTC, anchor="lm")
    draw.text((60 * S + font.getlength("0000000"), 581 * S), "a3f19c42e7b05d8816c\u2026", font=font, fill=DIM, anchor="lm")
    draw.text((1140 * S, 581 * S), "mine.satslab.cc", font=mono(31), fill=TEXT, anchor="rm")

    img.resize((1200, 630), Image.LANCZOS).save(ROOT / "assets" / "og-image.png", optimize=True)


# The icon: a mined block, lit from above. 64-unit grid.
TOP = [(32, 9), (53, 20.5), (32, 32), (11, 20.5)]
LEFT = [(11, 20.5), (32, 32), (32, 56), (11, 44.5)]
RIGHT = [(53, 20.5), (32, 32), (32, 56), (53, 44.5)]
FACES = ((TOP, (255, 196, 107)), (LEFT, BTC), (RIGHT, (178, 92, 8)))


def icon(size, rounded):
    k = 8 * max(1, size // 64 + 1)
    n = 64 * k
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0) if rounded else (*BG, 255))
    draw = ImageDraw.Draw(img)
    if rounded:
        draw.rounded_rectangle([0, 0, n - 1, n - 1], radius=13 * k, fill=BG)
    for face, color in FACES:
        draw.polygon([(x * k, y * k) for x, y in face], fill=color)
    for a, b in ((TOP[1], TOP[2]), (TOP[2], TOP[3]), (TOP[2], LEFT[2])):
        draw.line([(a[0] * k, a[1] * k), (b[0] * k, b[1] * k)], fill=BG, width=2 * k)
    return img.resize((size, size), Image.LANCZOS)


def svg():
    path = lambda face: "M" + " ".join(f"{x:g} {y:g}" for x, y in face) + "z"
    faces = "\n".join(f'  <path d="{path(face)}" fill="#{r:02x}{g:02x}{b:02x}"/>' for face, (r, g, b) in FACES)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">\n'
        '  <rect width="64" height="64" rx="13" fill="#0c0e12"/>\n'
        f"{faces}\n"
        '  <path d="M11 20.5 32 32 53 20.5M32 32V56" fill="none" stroke="#0c0e12" stroke-width="2"/>\n'
        "</svg>\n"
    )


def main():
    (ROOT / "favicon.svg").write_text(svg())
    icon(48, True).save(ROOT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    icon(180, False).convert("RGB").save(ROOT / "apple-touch-icon.png", optimize=True)
    og_image()
    for name in ("favicon.svg", "favicon.ico", "apple-touch-icon.png", "assets/og-image.png"):
        print(name, (ROOT / name).stat().st_size, "bytes")


if __name__ == "__main__":
    main()
