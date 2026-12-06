# Lineblock buzzer recordings

- `lineblock-consent-vyzva.wav`: the owner-supplied original `vyzva.wav`, copied byte for byte, including its fade-out. AH-83 plays it once per new consent receipt.
- `lineblock-request-vyzva-continuous.wav`: the separately supplied `vyzva.mp3` continuous recording, decoded to stereo 44,100 Hz 16-bit PCM. MP3 encoder lead-in is excluded and a phase-matched 20 ms overlap joins the loop. No normalization, compression or cyclic leveling is applied. AH-82A loops this while a transfer request is pending.

Modern browsers use a looping AudioBufferSourceNode to avoid media-element restart gaps. The preview tester follows the selected AH type and provides a Stop button for AH-82A.

Reproduce the continuous asset with `python scripts/prepare-lineblock-sounds.py path/to/vyzva.mp3 --ffmpeg path/to/ffmpeg`. This script never modifies the AH-83 recording. The owner supplied both recordings for project use; their authorship/licence has not been independently established.
