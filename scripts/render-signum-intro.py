"""Render the launch artwork and the sidebar reflection. Requires Pillow and NumPy."""
from pathlib import Path
import math

import numpy as np
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
SIZE = 288
FRAMES = 216
source = Image.open(ROOT / 'assets/signum-icon.png').convert('RGBA')
source = source.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
alpha = source.getchannel('A')
y, x = np.mgrid[0:SIZE, 0:SIZE].astype('float32') / (SIZE - 1)
rgb = np.asarray(source, dtype='float32')[:, :, :3] / 255
rim = 1 - np.asarray(alpha.filter(ImageFilter.GaussianBlur(5)), dtype='float32') / 255
# Carry the reflection around the two cutouts, never across a transparent gap.
path = np.array([(.07, .065), (.47, .08), (.97, .08), (.38, .44),
                 (.84, .63), (.90, .95), (.15, .95), (.61, .54), (.12, .43)])


def point(t):
    step = (t % 1) * len(path)
    i = int(step)
    f = step - i
    a, b, c, d = (path[j % len(path)] for j in range(i - 1, i + 3))
    # Periodic cubic B-spline: continuous velocity and acceleration at turns.
    return ((1-f)**3*a + (4-6*f*f+3*f**3)*b + (1+3*f+3*f*f-3*f**3)*c + f**3*d) / 6


def reflection_at(t):
    # A pearlescent pool with a soft trailing lobe, rather than a linear sweep.
    phase = 2 * math.pi * t
    def pool(offset, radius):
        cx, cy = point(t - offset)
        dx = x - cx + .026 * np.sin(6 * (y - cy) + phase)
        dy = y - cy + .022 * np.sin(6 * (x - cx) - phase)
        stretch = 1 + .14 * math.cos(phase * 2)
        return np.exp(-((dx / stretch) ** 2 + (dy * stretch) ** 2) / radius ** 2)
    glow = pool(.028, .405)
    reflection = .32 * glow + .315 * pool(0, .175) + .195 * pool(.064, .205)
    reflection += .22 * rim * glow
    return reflection


def frame(t):
    reflection = reflection_at(t)
    blue = rgb * .43 + np.array([.205, .335, .98]) * .57
    light = blue + (1 - blue) * reflection[..., None]
    image = Image.fromarray(np.uint8(np.clip(light * 255 + .5, 0, 255)))
    image.putalpha(alpha)
    return image


def render_intro():
    output = ROOT / 'assets/startup/signum-intro.webp'
    output.parent.mkdir(exist_ok=True)
    images = [frame(i / FRAMES) for i in range(FRAMES)]
    durations = [round((i + 1) * 1000 / 60) - round(i * 1000 / 60) for i in range(FRAMES)]
    images[0].save(output, save_all=True, append_images=images[1:], loop=1,
                   duration=durations, quality=94, method=5, kmin=1, kmax=1)


def render_loop():
    # Only the white reflection moves; the original logo keeps its chosen accent.
    images = []
    for i in range(FRAMES):
        opacity = reflection_at(i / FRAMES) * np.asarray(alpha)
        mask = Image.fromarray(np.uint8(np.clip(opacity + .5, 0, 255)))
        image = Image.new('RGBA', (96, 96), 'white')
        image.putalpha(mask.resize(image.size, Image.Resampling.LANCZOS))
        images.append(image)
    durations = [round((i + 1) * 4800 / FRAMES) - round(i * 4800 / FRAMES) for i in range(FRAMES)]
    images[0].save(ROOT / 'assets/signum-reflection.webp', save_all=True,
                   append_images=images[1:], loop=0, duration=durations, lossless=True, method=5)


if __name__ == '__main__':
    render_intro()
    render_loop()
