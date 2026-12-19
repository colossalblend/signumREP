"""Encode Signum launch marks from the WebP files shipped to each platform."""
import json
from pathlib import Path
import subprocess
import sys

from PIL import Image, ImageFilter


def encode(platform, source, output):
    android = platform == 'Android'
    milliseconds = 2400 if android else 3600
    count = milliseconds * 60 // 1000
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    canvas = Image.new('RGB', (720, 720), '#090D17')
    with Image.open(source) as mark:
        mark.seek(0)
        alpha = mark.convert('RGBA').getchannel('A')
        assert alpha.getextrema() == (0, 255), 'Expected transparent Signum artwork'
        xy = ((canvas.width - mark.width) // 2, (canvas.height - mark.height) // 2)
        if android:
            glow = Image.radial_gradient('L').point(lambda i: round(56 * (1-i/255)))
            canvas.paste('#435EFF', (0, 0, *canvas.size), glow.resize(canvas.size))
        else:
            shadow = Image.new('L', canvas.size)
            shadow.paste(alpha, (xy[0], xy[1]+40))
            shadow = shadow.filter(ImageFilter.GaussianBlur(80)).point(lambda i: round(.24*i))
            canvas.paste('#345FFF', (0, 0, *canvas.size), shadow)
        ffmpeg = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
                  '-s', '720x720', '-framerate', '60', '-i', 'pipe:0', '-an', '-c:v', 'libx264',
                  '-preset', 'medium', '-crf', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(output)]
        with subprocess.Popen(ffmpeg, stdin=subprocess.PIPE) as encoder:
            elapsed = index = 0
            mark.load()
            frames = []
            for n in range(count):
                while index + 1 < mark.n_frames and elapsed + mark.info['duration'] <= round(n * 1000 / 60):
                    elapsed += mark.info['duration']
                    index += 1
                    mark.seek(index)
                    mark.load()
                frame = canvas.copy()
                rgba = mark.convert('RGBA')
                frame.paste(rgba, xy, rgba.getchannel('A'))
                if n in (0, count // 4, count // 2, 3 * count // 4, count - 1):
                    frames.append(frame.resize((240, 240), Image.Resampling.LANCZOS))
                encoder.stdin.write(frame.tobytes())
            encoder.stdin.close()
            assert encoder.wait() == 0
            assert elapsed + mark.info['duration'] == milliseconds
    strip = Image.new('RGB', (1200, 240))
    for i, frame in enumerate(frames):
        strip.paste(frame, (i * 240, 0))
    strip.save(output.with_suffix('.png'))
    stream = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                                '-of', 'json', str(output)]))['streams'][0]
    assert stream['codec_name'] == 'h264' and stream['pix_fmt'] == 'yuv420p'
    assert int(stream['nb_frames']) == count and round(float(stream['duration'])*1000) == milliseconds
    print(platform, count, 'frames', stream['duration'], 'seconds')


if __name__ == '__main__':
    encode(*sys.argv[1:])
