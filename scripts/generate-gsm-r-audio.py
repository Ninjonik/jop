"""Original simulation cues; not recordings or a claim of VO67 certification.
ETSI TR 101 041-2 table 4.7: CZ/SK ringback 425 Hz, 1 s on / 4 s off.
Table 6.23: GSM radio path acknowledgement 425 Hz for 0.2 s.
Other event motifs are clearly documented approximations (see asset README).
"""
from pathlib import Path
import math
import struct
import wave

RATE = 44100
OUTPUT = Path(__file__).resolve().parents[1] / 'roblox/assets/gsm-r/audio'

def write(name, segments):
    samples = bytearray()
    for seconds, frequencies in segments:
        count = round(seconds * RATE)
        for index in range(count):
            envelope = min(1.0, index / (RATE * .005), (count - 1 - index) / (RATE * .005))
            value = sum(math.sin(2 * math.pi * frequency * index / RATE) for frequency in frequencies)
            value = value / max(1, len(frequencies)) * .32 * envelope
            samples.extend(struct.pack('<h', round(value * 32767)))
    with wave.open(str(OUTPUT / (name + '.wav')), 'wb') as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(RATE)
        target.writeframes(samples)

OUTPUT.mkdir(parents=True, exist_ok=True)
write('PowerOn', [(.09, [800]), (.06, []), (.14, [1000])])
write('Keypress', [(.035, [1000])])
write('Registered', [(.12, [1000]), (.09, []), (.12, [1000])])
write('TerminalConnected', [(.2, [425])])
write('IncomingCall', [(.18, [800, 1000]), (.12, []), (.18, [800, 1000]), (1.52, [])])
write('OutgoingCall', [(1., [425]), (4., [])])
write('CallConnected', [(.2, [425])])
write('CallEnded', [(.2, [425]), (.2, []), (.2, [425])])
write('Error', [(.33, [950]), (.33, [1400]), (.33, [1800])])
write('Emergency', [(.15, [1000]), (.15, [1500])] * 4)
