#!/usr/bin/env python3
"""
Generate placeholder toolbar icons for Tab Session Saver.

Usage:
    python3 scripts/generate-icons.py

Produces icons/icon16.png, icons/icon48.png, icons/icon128.png — a simple
flat "stacked browser tabs + bookmark corner" glyph, rendered directly at
each target size (not just scaled down) so it stays legible at 16px.

These are intentionally simple placeholders, not final branding artwork.
Swap them out with real design assets whenever you have them; the build
script only cares that files with these exact names exist at icons/.
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "icons"

# Flat color palette (simple, high-contrast at small sizes).
BG = (37, 99, 235)        # blue-600
TAB_LIGHT = (255, 255, 255)
TAB_MID = (219, 234, 254)  # blue-100
ACCENT = (250, 204, 21)    # amber-400 (save/bookmark accent)


def draw_icon(size: int) -> Image.Image:
    """Draw the icon at native resolution `size` (supersampled 4x, then
    downsampled) so edges stay crisp instead of pixel-doubled."""
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = round(s * 0.08)
    radius = round(s * 0.16)

    # Rounded-square background.
    draw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=radius, fill=BG)

    # Two overlapping "tab" shapes to suggest multiple open tabs.
    tab_w = round(s * 0.46)
    tab_h = round(s * 0.30)
    tab_radius = round(s * 0.06)

    back_x0 = round(s * 0.20)
    back_y0 = round(s * 0.22)
    draw.rounded_rectangle(
        [back_x0, back_y0, back_x0 + tab_w, back_y0 + tab_h],
        radius=tab_radius,
        fill=TAB_MID,
    )

    front_x0 = round(s * 0.34)
    front_y0 = round(s * 0.40)
    draw.rounded_rectangle(
        [front_x0, front_y0, front_x0 + tab_w, front_y0 + tab_h],
        radius=tab_radius,
        fill=TAB_LIGHT,
    )

    # Small bookmark-style accent triangle in the bottom-right, hinting at
    # "save this session".
    bm_w = round(s * 0.22)
    bm_h = round(s * 0.30)
    bm_x1 = s - pad - round(s * 0.06)
    bm_y1 = s - pad - round(s * 0.04)
    bm_x0 = bm_x1 - bm_w
    bm_y0 = bm_y1 - bm_h
    mid_x = (bm_x0 + bm_x1) / 2
    notch_y = bm_y1 - round(bm_h * 0.28)
    draw.polygon(
        [
            (bm_x0, bm_y0),
            (bm_x1, bm_y0),
            (bm_x1, bm_y1),
            (mid_x, notch_y),
            (bm_x0, bm_y1),
        ],
        fill=ACCENT,
    )

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        icon = draw_icon(size)
        out_path = ICONS_DIR / f"icon{size}.png"
        icon.save(out_path)
        print(f"wrote {out_path.relative_to(ROOT)} ({size}x{size})")


if __name__ == "__main__":
    main()
