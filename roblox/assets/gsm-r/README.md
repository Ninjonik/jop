# GSM-R cue assets

These WAVs are **original synthesized simulation cues**, not downloaded VO67
recordings. Exact VO67 frequencies/cadences were not verified. Do not describe
this pack as a certified or identical reproduction of the real unit.

The outgoing ringing cadence is grounded in ETSI TR 101 041-2, table 4.7:
CZ/SK 425 Hz, 1 second on / 4 seconds off. TerminalConnected and CallConnected
use the GSM radio-path acknowledgement described in table 6.23: 425 Hz, 0.2 s.
The error motif follows the three GSM authentication-failure frequencies in
table 6.25 (950 / 1400 / 1800 Hz), used here as a simulation action-error cue.
Other motifs and event mappings are approximations; a real VO67 reference
recording is needed to verify or replace them. The registration double beep
is consistent with Network Rail's Siemens GSM-R Bulletin 47, but that bulletin
covers different hardware and does not establish VO67 fidelity.

Sources:

- https://www.etsi.org/deliver/etsi_tr/101000_101099/10104102/01.01.01_60/tr_10104102v010101p.pdf
- https://www.networkrail.co.uk/industry-and-commercial/gsm-r-communicating-on-the-railway/gsm-r-for-drivers-and-signallers/
- VO67 control layout: https://www.zzm-czechowice.pl/wp-content/uploads/2016/01/System-GSM-R.pdf

## Upload mapping

The creator supplied the following uploaded **Audio** IDs for experience
**9571094123**. They are configured in `GsmRPresentation.SoundIds` in the repo
and `ServerScriptService.JopBridge.GsmRPresentation` in Studio.
The experience must retain permission to use each audio asset.

| File | Asset ID | Playback |
| --- | --- | --- |
| `PowerOn.wav` | `121715072213879` | Once when switching on |
| `Keypress.wav` | `103006244294503` | Accepted local key press, quiet |
| `Registered.wav` | `102252171117718` | Once after server-confirmed registration |
| `TerminalConnected.wav` | `140453429525214` | DIS voice terminal becomes available |
| `IncomingCall.wav` | `121918070654511` | Loop while a confirmed incoming call rings |
| `OutgoingCall.wav` | `140185814218495` | Loop while a confirmed outgoing call rings; includes the full 5-second cadence |
| `CallConnected.wav` | `121585564591692` | Confirmed call changes to connected |
| `CallEnded.wav` | `111929605385207` | Confirmed call ends / registration is released |
| `Error.wav` | `84083310540741` | Registration or radio HTTP command fails |
| `Emergency.wav` | `101648102047519` | Outgoing emergency starts or incoming emergency count increases |

All files are mono PCM WAV, 44.1 kHz, 16 bit, with short click-free envelopes.
Regenerate them with `python3 scripts/generate-gsm-r-audio.py`. The generated
waveforms are original project assets; no third-party recording is embedded.
Unconfigured IDs stay silent instead of playing arbitrary substitute audio.

## Icons

The shared GUI reuses the existing RadioStation artwork without modifying it.
No new icon upload is needed. The source model named the numeric keypad
icon `GroupCall`; its image ID identifies it as the **F1 number-dial** action.
The original GUI artwork, fonts, volume bars, separator lines and function menu
are preserved in the shared authored template.
The registration/deregistration and dispatcher icons retain their original
transparent backgrounds. F9 / F8 / F7 map to traffic / station / electrical
controller respectively. Unavailable actions are hidden; physical F-key markings supply the labels.
