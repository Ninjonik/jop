"""Preserve the supplied AH-83 recording and derive a continuous AH-82A loop.

Usage: python scripts/prepare-lineblock-sounds.py path/to/vyzva.wav
The loop uses only the steady portion, with phase-matched linear overlap.
No resampling, pitch change or normalization is applied.
"""
import argparse
import hashlib
import math
from pathlib import Path
import shutil
import struct
import wave

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
args = parser.parse_args()
out = Path(__file__).resolve().parents[1] / 'public' / 'sounds'
out.mkdir(parents=True, exist_ok=True)
original = out / 'lineblock-consent-vyzva.wav'
loop_path = out / 'lineblock-request-vyzva-loop.wav'

with wave.open(str(args.source), 'rb') as sound:
    if (sound.getnchannels(), sound.getsampwidth(), sound.getcomptype()) != (1, 2, 'NONE'):
        raise ValueError('Expected the supplied mono 16-bit PCM recording.')
    rate = sound.getframerate()
    raw = sound.readframes(sound.getnframes())
samples = struct.unpack('<' + 'h' * (len(raw) // 2), raw)
start = round(.08 * rate)
overlap = round(.04 * rate)
minimum, maximum = round(.40 * rate), round(.50 * rate)
if start + maximum + overlap > len(samples):
    raise ValueError('Source is too short for the selected steady region.')

# Match two windows inside the steady buzz, before the original fade-out.
lag = min(range(minimum, maximum + 1), key=lambda length: sum(
    (samples[start + length + i] - samples[start + i]) ** 2
    for i in range(0, overlap, 8)))
segment = samples[start:start + lag + overlap]
result = list(segment[overlap:lag])
result.extend(round(segment[lag + i] * (1 - i / (overlap - 1))
                    + segment[i] * i / (overlap - 1)) for i in range(overlap))

if args.source.resolve() != original.resolve():
    shutil.copyfile(args.source, original)
assert hashlib.sha256(args.source.read_bytes()).digest() == hashlib.sha256(original.read_bytes()).digest()

# The wrap is an original adjacent-sample pair, not a cut across unrelated phases.
assert result[-1] == segment[overlap - 1] and result[0] == segment[overlap]
# Start on a near-zero sample too, avoiding an abrupt onset when playback begins.
rotation = min(range(1, len(result) - overlap),
               key=lambda i: abs(result[i]) + abs(result[i] - result[i - 1]))
result = result[rotation:] + result[:rotation]
with wave.open(str(loop_path), 'wb') as sound:
    sound.setparams((1, 2, rate, 0, 'NONE', 'not compressed'))
    sound.writeframes(struct.pack('<' + 'h' * len(result), *result))
rms = math.sqrt(sum(x * x for x in result) / len(result)) / 32768
print(f'AH-83: byte-identical source, {len(samples) / rate:.3f}s')
print(f'AH-82A: {len(result) / rate:.3f}s continuous loop, 40ms overlap, RMS={rms:.4f}')
print(f'Wrap step: {abs(result[0] - result[-1]) / 32768:.6f}; peak: {max(abs(x) for x in result) / 32768:.4f}')
