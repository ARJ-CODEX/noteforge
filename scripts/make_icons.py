#!/usr/bin/env python3
"""NoteForge icon by A.R.J — clean flat 2D, no white/off-white anywhere,
transparent outside the brand frame, glossy black only inside the frame.
Artwork (gold notepad, red bookmark, checklist marks) sits in the safe zone;
the strongly rounded frame itself fits inside a circle launcher mask, so no
mask crops the icon. Generates every size plus a framing contact sheet and
asserts: transparency, safe-zone inset, no near-white pixels, no mask crop.
"""
import math
import pathlib

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
S = 2048  # supersample, downscale for clean edges
BLACK = (11, 11, 16, 255)
BLACK2 = (26, 26, 36, 255)
GOLD = (232, 183, 58, 255)
GOLD_LIGHT = (246, 211, 101, 255)
GOLD_DEEP = (154, 116, 20, 255)
RED = (224, 30, 43, 255)
RED_DEEP = (143, 15, 26, 255)
INK = (24, 18, 4, 255)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))


def vertical_gradient(size, top, bottom):
    img = Image.new("RGBA", (1, size))
    for y in range(size):
        img.putpixel((0, y), lerp(top, bottom, y / max(1, size - 1)))
    return img.resize((size, size))


def draw_icon():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    u = S / 1024.0

    def R(x0, y0, x1, y1, r, **kw):
        d.rounded_rectangle([x0 * u, y0 * u, x1 * u, y1 * u], radius=r * u, **kw)

    # Brand frame: glossy black, inset ~9%, radius large enough to fit a
    # circle mask without cropping.
    frame = vertical_gradient(S, (34, 34, 48, 255), (7, 7, 11, 255))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [92 * u, 92 * u, 932 * u, 932 * u], radius=300 * u, fill=255)
    img.paste(frame, (0, 0), mask)
    d = ImageDraw.Draw(img, "RGBA")
    # Gloss sweep inside the frame only.
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    gd.polygon([(92 * u, 400 * u), (520 * u, 92 * u), (760 * u, 92 * u),
                (92 * u, 640 * u)], fill=(246, 211, 101, 18))
    gloss.putalpha(Image.composite(gloss.getchannel("A"),
                                   Image.new("L", (S, S), 0), mask))
    img.alpha_composite(gloss)
    d = ImageDraw.Draw(img, "RGBA")
    # Gold inner border + red accent arc (FORGE: black dominant, gold, red).
    R(116, 116, 908, 908, 278, outline=(232, 183, 58, 170), width=int(7 * u))
    d.arc([128 * u, 128 * u, 896 * u, 896 * u], start=18, end=104,
          fill=RED, width=int(15 * u))

    # Gold notepad page (safe zone: x 330-694, y 252-772 on a 1024 canvas).
    page_grad = vertical_gradient(S, GOLD_LIGHT, (201, 147, 28, 255))
    page_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(page_mask).rounded_rectangle(
        [306 * u, 262 * u, 718 * u, 762 * u], radius=44 * u, fill=255)
    # Soft shadow under the page.
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [306 * u, 282 * u, 730 * u, 780 * u], radius=44 * u, fill=(0, 0, 0, 130))
    img.alpha_composite(shadow)
    img.paste(page_grad, (0, 0), page_mask)
    d = ImageDraw.Draw(img, "RGBA")
    # Black spine strip with gold binder rings.
    d.rounded_rectangle([306 * u, 262 * u, 386 * u, 762 * u], radius=44 * u, fill=BLACK2)
    d.rectangle([362 * u, 262 * u, 386 * u, 762 * u], fill=BLACK2)
    for cy in (342, 512, 682):
        d.ellipse([(346 - 24) * u, (cy - 24) * u, (346 + 24) * u, (cy + 24) * u],
                  outline=GOLD, width=int(12 * u))
    # Folded corner (deep gold fold, red underside edge).
    d.polygon([(718 * u, 366 * u), (614 * u, 262 * u), (718 * u, 262 * u)], fill=BLACK2)
    d.polygon([(718 * u, 366 * u), (614 * u, 262 * u), (614 * u, 366 * u)],
              fill=GOLD_DEEP)
    d.line([(614 * u, 366 * u), (718 * u, 366 * u)], fill=RED, width=int(9 * u))
    # Red bookmark ribbon from the top of the page.
    d.polygon([(632 * u, 262 * u), (682 * u, 262 * u), (682 * u, 472 * u),
               (657 * u, 438 * u), (632 * u, 472 * u)], fill=RED)
    d.polygon([(632 * u, 262 * u), (657 * u, 262 * u), (657 * u, 438 * u),
               (632 * u, 472 * u)], fill=RED_DEEP)
    # Title line + checklist rows (bold, readable at 32 px).
    R(424, 322, 586, 360, 19, fill=INK)
    rows = [(428, True), (540, True), (652, False)]
    for y, done in rows:
        d.ellipse([424 * u, y * u, 486 * u, (y + 62) * u],
                  outline=INK, width=int(10 * u),
                  fill=RED if done else None)
        if done:
            d.line([(438 * u, (y + 32) * u), (452 * u, (y + 46) * u),
                    (474 * u, (y + 17) * u)], fill=(246, 211, 101, 255),
                   width=int(11 * u), joint="curve")
        R(512, y + 10, 672, y + 48, 19, fill=INK)
    return img


def save(img, name, size):
    out = img.resize((size, size), Image.LANCZOS)
    out.save(ROOT / name)
    return out


def mask_image(kind, size):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    if kind == "circle":
        d.ellipse([0, 0, size - 1, size - 1], fill=255)
    elif kind == "squircle":
        d.rounded_rectangle([0, 0, size - 1, size - 1],
                            radius=int(size * 0.36), fill=255)
    else:  # rounded square
        d.rounded_rectangle([0, 0, size - 1, size - 1],
                            radius=int(size * 0.22), fill=255)
    return m


def check(img512):
    px = img512.load()
    w = h = 512
    near_white = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 8 and min(r, g, b) > 205:
                near_white += 1
    assert near_white == 0, f"near-white pixels: {near_white}"
    bbox = img512.getchannel("A").getbbox()
    assert bbox[0] >= 40 and bbox[1] >= 40 and bbox[2] <= 472 and bbox[3] <= 472, bbox
    for corner in [(0, 0), (511, 0), (0, 511), (511, 511)]:
        assert px[corner][3] == 0, corner
    # No launcher mask may crop any opaque pixel.
    alpha = img512.getchannel("A")
    for kind in ("circle", "squircle", "rounded"):
        m = mask_image(kind, 512)
        outside = sum(1 for a, mm in zip(alpha.getdata(), m.getdata())
                      if a > 8 and mm == 0)
        assert outside == 0, f"{kind} mask crops {outside} px"
    print(f"ICON CHECK OK bbox={bbox} near_white=0 masks=circle/squircle/rounded no-crop")


def contact_sheet(img):
    font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    font = ImageFont.truetype(font_path, 30)
    small = ImageFont.truetype(font_path, 24)
    cell, pad, label_h = 300, 26, 52
    cols, rows = 4, 3
    sheet = Image.new("RGB", (cols * cell + (cols + 1) * pad,
                              rows * (cell + label_h) + (rows + 1) * pad + 64),
                      (16, 16, 22))
    d = ImageDraw.Draw(sheet)
    tiles = []
    for kind in ("circle", "squircle", "rounded"):
        tiles.append((f"{kind} mask", kind, 256))
    tiles.append(("full icon", None, 256))
    for size in (192, 96, 64, 48):
        tiles.append((f"{size} px", None, size))
    for size in (32, 24):
        tiles.append((f"{size} px", None, size))
    tiles.append(("on gold", None, 256))
    tiles.append(("on red", None, 256))
    for i, (label, kind, size) in enumerate(tiles[:12]):
        cx = pad + (i % cols) * (cell + pad)
        cy = pad + (i // cols) * (cell + label_h + pad)
        bg = (16, 16, 22)
        if label == "on gold":
            bg = (154, 116, 20)
        if label == "on red":
            bg = (143, 15, 26)
        d.rounded_rectangle([cx, cy, cx + cell, cy + cell], radius=26, fill=bg,
                            outline=(60, 60, 76), width=2)
        icon = img.resize((size, size), Image.LANCZOS)
        if kind:
            m = mask_image(kind, size)
            icon.putalpha(Image.composite(icon.getchannel("A"),
                                          Image.new("L", (size, size), 0), m))
        # Checker hint for transparency on the full-icon tile.
        if label == "full icon":
            for yy in range(cy + 8, cy + cell - 8, 24):
                for xx in range(cx + 8, cx + cell - 8, 24):
                    if ((xx + yy) // 24) % 2 == 0:
                        d.rectangle([xx, yy, xx + 23, yy + 23], fill=(38, 38, 50))
        sheet.paste(icon, (cx + (cell - size) // 2, cy + (cell - size) // 2), icon)
        tw = d.textlength(label, font=small)
        d.text((cx + (cell - tw) / 2, cy + cell + 12), label,
               fill=(246, 211, 101), font=small)
    title = "NoteForge icon — framing tests (A.R.J)"
    d.text((pad, sheet.height - 44), title, fill=(246, 211, 101), font=font)
    sheet = sheet.crop((0, 0, sheet.width, sheet.height))
    out = ROOT / "docs" / "icon-contact-sheet.png"
    out.parent.mkdir(exist_ok=True)
    sheet.save(out)
    print("contact sheet", out, sheet.size)


def main():
    img = draw_icon()
    icon512 = save(img, "icon-512.png", 512)
    save(img, "icon-1024.png", 1024)
    save(img, "icon-192.png", 192)
    save(img, "icon-maskable-512.png", 512)
    save(img, "apple-touch-icon.png", 180)
    launcher = ROOT / "android" / "res" / "mipmap-xxxhdpi" / "ic_launcher.png"
    launcher.parent.mkdir(parents=True, exist_ok=True)
    img.resize((192, 192), Image.LANCZOS).save(launcher)
    ico = img.resize((256, 256), Image.LANCZOS)
    ico.save(ROOT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    check(icon512)
    contact_sheet(img.resize((512, 512), Image.LANCZOS))


if __name__ == "__main__":
    main()
