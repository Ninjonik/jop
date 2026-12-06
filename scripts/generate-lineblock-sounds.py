"""Original, reproducible electrical panel buzzers; mono PCM, no external recordings."""
import math
import struct
import wave
from pathlib import Path

RATE = 22050
OUT = Path(__file__).resolve().parents[1] / 'public' / 'sounds'


def write(name, duration, pulses, frequency):
    samples = []
    for i in range(round(RATE * duration)):
        t = i / RATE
        envelope = 0.0
        for start, end in pulses:
            if start <= t < end:
                envelope = min(1.0, (t - start) / .012, (end - t) / .025)
        # Soft harmonic vibration with a restrained 50 Hz electrical flutter.
        signal = (math.sin(2 * math.pi * frequency * t)
                  + .24 * math.sin(2 * math.pi * frequency * 3 * t)
                  + .08 * math.sin(2 * math.pi * frequency * 5 * t))
        sample = .42 * envelope * signal * (.88 + .12 * math.cos(2 * math.pi * 50 * t))
        samples.append(round(sample * 32767))
    OUT.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUT / name), 'wb') as sound:
        sound.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        sound.writeframes(struct.pack('<' + 'h' * len(samples), *samples))
    print(name, f'{duration:.2f}s', f'peak={max(abs(s) for s in samples) / 32767:.3f}')


write('lineblock-consent.wav', .65, [(0, .55)], 240)
write('lineblock-request.wav', 1.2, [(0, .33), (.6, .93)], 195)
