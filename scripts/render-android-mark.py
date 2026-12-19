"""Pre-render Signum's Android first frame and a single 2.4s light pass for the APK."""
from pathlib import Path
import math

import numpy as np
from PIL import Image, ImageFilter, ImageOps


ROOT = Path(__file__).resolve().parents[1]
SIZE, FRAMES, DURATION = 320, 144, 2400
mask = Image.open(ROOT / 'assets/signum-icon.png').convert('RGBA').getchannel('A')
mask = mask.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
y, x = np.mgrid[0:SIZE, 0:SIZE].astype('float32') / (SIZE - 1)


def blend(base, tint, opacity):
    return base + (np.array(tint, dtype='float32') - base) * opacity[..., None]


def bloom(cx, cy, width, height):
    return np.exp(-(((x-cx)/width)**2 + ((y-cy)/height)**2))


# Keep the exact two cut-outs. Pad with transparent pixels to catch the outer rim, too.
border = ImageOps.expand(mask, 12).filter(ImageFilter.GaussianBlur(4))
rim = 1 - np.asarray(border, dtype='float32')[12:-12, 12:-12] / 255
blue = blend(np.array([62, 170, 255]), [48, 62, 207], .34*x + .66*y)
blue = blend(blue, [27, 98, 251], .86*bloom(.53, .42, .65, .43))
blue = blend(blue, [127, 219, 255], .7*bloom(.09, .02, .44, .42))
blue = blend(blue, [107, 90, 252], .73*bloom(.89, .93, .53, .48))
blue = blend(blue, [218, 243, 255], rim*(.45-.27*y))


def frame(index):
    # A broad diffused reflection follows the S, then settles into the static icon.
    t = index / (FRAMES - 1)
    p = .5 - .5*math.cos(math.pi*t)
    cx = .5 + .335*math.sin(2*math.pi*p - .87)
    cy = .055 + .91*p
    u = (x-cx) + .43*(y-cy)
    v = (y-cy) - .43*(x-cx)
    soft = bloom(cx, cy, .44, .37)
    core = np.exp(-((u/.105)**2 + (v/.32)**2))
    glint = np.exp(-(((u+.062)/.036)**2 + (v/.23)**2))
    intensity = math.sin(math.pi*t)**.88 * (.31*soft + .38*core + .13*glint + .31*rim*soft)
    rgb = blend(blue, [255, 255, 255], intensity)
    image = Image.fromarray(np.uint8(np.clip(rgb+.5, 0, 255)))
    image.putalpha(mask)
    return image


if __name__ == '__main__':
    frames = [frame(i) for i in range(FRAMES)]
    icon = ROOT / 'android/app/src/main/res/drawable/signum_icon.png'
    frames[0].save(icon)
    for density, size in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
        frames[0].resize((size, size), Image.Resampling.LANCZOS).save(
            icon.parents[1] / f'mipmap-{density}/ic_launcher.png')
    webp = ROOT / 'assets/startup/signum-intro.webp'
    times = [round(i * DURATION / FRAMES) for i in range(FRAMES + 1)]
    durations = [b-a for a, b in zip(times, times[1:])]
    frames[0].save(webp, save_all=True, append_images=frames[1:], loop=1,
                   duration=durations, quality=95, method=5, kmin=1, kmax=1)
    with Image.open(webp) as animation:
        assert animation.is_animated and animation.size == mask.size
        elapsed = 0
        for i in range(animation.n_frames):
            animation.seek(i)
            animation.load()
            elapsed += animation.info['duration']
        assert elapsed == DURATION
    preview = ROOT / 'build/android-artwork'
    preview.mkdir(parents=True, exist_ok=True)
    frame_dir = ROOT / 'build/android-artwork-frames'
    frame_dir.mkdir(parents=True, exist_ok=True)
    for old in frame_dir.glob('frame-*.png'):
        old.unlink()
    for index, image in enumerate(frames):
        image.save(frame_dir / f'frame-{index:03d}.png')
    sheet = Image.new('RGB', (5*224, 240), '#0B1221')
    for column, index in enumerate((0, 42, 72, 98, FRAMES-1)):
        tile = frames[index].resize((168, 168), Image.Resampling.LANCZOS)
        sheet.paste(tile, (28 + column*224, 36), tile)
    sheet.save(preview / 'signum-frames.png')
    frames[0].save(preview / 'signum-icon.png')
    print(f'Android mark: {elapsed}ms, {webp.stat().st_size} bytes')
