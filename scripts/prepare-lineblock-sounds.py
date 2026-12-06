"""Prepare the separately supplied continuous AH-82A recording.

Usage: python scripts/prepare-lineblock-sounds.py path/to/vyzva.mp3 --ffmpeg path/to/ffmpeg
AH-83's original WAV is never modified. No normalization or envelope processing.
"""
import argparse
import math
from pathlib import Path
import struct
import subprocess
import tempfile
import wave

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('--ffmpeg', default='ffmpeg')
args = parser.parse_args()
output = Path(__file__).resolve().parents[1] / 'public/sounds/lineblock-request-vyzva-continuous.wav'
with tempfile.TemporaryDirectory() as temporary:
    decoded = Path(temporary) / 'decoded.wav'
    subprocess.run([args.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(args.source),
                    '-map_metadata', '-1', '-c:a', 'pcm_s16le', str(decoded)], check=True)
    with wave.open(str(decoded), 'rb') as sound:
        channels, rate = sound.getnchannels(), sound.getframerate()
        raw = sound.readframes(sound.getnframes())
values = struct.unpack('<' + 'h' * (len(raw) // 2), raw)
frames = [values[i:i + channels] for i in range(0, len(values), channels)]
# Exclude MP3 encoder lead-in and match steady windows before the export tail.
start, overlap = round(.065 * rate), round(.020 * rate)
minimum, maximum = round(.70 * rate), round(.81 * rate)
if start + maximum + overlap > len(frames):
    raise ValueError('Recording is too short for the selected steady region.')
lag = min(range(minimum, maximum + 1), key=lambda length: sum(
    (frames[start + length + i][c] - frames[start + i][c]) ** 2
    for i in range(0, overlap, 8) for c in range(channels)))
segment = frames[start:start + lag + overlap]
result = list(segment[overlap:lag])
result.extend(tuple(round(segment[lag + i][c] * (1 - i / (overlap - 1))
                         + segment[i][c] * i / (overlap - 1)) for c in range(channels))
              for i in range(overlap))
# End and beginning now form an original adjacent-sample pair on every channel.
assert result[-1] == segment[overlap - 1] and result[0] == segment[overlap]
flat = [value for frame in result for value in frame]
with wave.open(str(output), 'wb') as sound:
    sound.setparams((channels, 2, rate, 0, 'NONE', 'not compressed'))
    sound.writeframes(struct.pack('<' + 'h' * len(flat), *flat))
rms = math.sqrt(sum(x * x for x in flat) / len(flat)) / 32768
print(f'AH-82A: {len(result) / rate:.3f}s, {channels} channels, {rate}Hz, RMS={rms:.4f}')
print('AH-83 unchanged. Only encoder padding and a phase-matched 20ms loop join are removed.')
