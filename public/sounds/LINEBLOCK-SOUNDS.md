# Lineblock buzzer recordings

- `lineblock-consent-vyzva.wav`: the user-supplied `vyzva.wav`, copied byte for byte, including its original fade-out. AH-83 plays it once per new consent receipt.
- `lineblock-request-vyzva-loop.wav`: a continuous loop derived from the steady part of that recording. The fade-out is excluded; a phase-matched 40 ms overlap produces a natural adjacent-sample wrap. AH-82A loops this while a transfer request is pending.

No pitch, sample-rate or level change is applied. These replace the earlier synthesized buzzer assets. The source recording's authorship/licence has not been independently established; it was supplied by the project owner for this use.

Reproduce using `python scripts/prepare-lineblock-sounds.py path/to/vyzva.wav`. The byte-identical AH-83 asset also retains the source needed to reproduce the loop.
