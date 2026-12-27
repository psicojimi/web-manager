#!/usr/bin/env python3
"""The desktop app's icons, made from the iPhone app's (ios-app AppIcon), so both show the same one: its corners
rounded (iOS rounds them itself, a desktop doesn't), and on macOS with the margin its icons have.

Needs Pillow: python3 app/src-tauri/icons/make_icons.py
"""
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, "..", "..")
SOURCE = os.path.join(APP, "..", "ios-app", "OpenStomp", "Assets.xcassets", "AppIcon.appiconset", "icon.png")

art = Image.open(SOURCE).convert("RGBA")
mask = Image.new("L", (4096, 4096), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, 4095, 4095), radius=896, fill=255)
art.putalpha(mask.resize(art.size, Image.LANCZOS))


def at(n, image=art):
    return image.resize((n, n), Image.LANCZOS)


at(1024).save(os.path.join(HERE, "icon.png"))
for n in (32, 128, 256):
    at(n).save(os.path.join(HERE, f"{n}x{n}.png"))
at(256).save(os.path.join(HERE, "icon.ico"), sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
mac = Image.new("RGBA", (1024, 1024))
mac.paste(at(824), (100, 100))
mac.save(os.path.join(HERE, "icon.icns"))
# the logo inside the app (top bar, About)
at(96).save(os.path.join(APP, "src", "assets", "app-icon.png"))
