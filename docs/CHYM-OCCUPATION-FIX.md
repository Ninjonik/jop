# Chým occupation and approach audio

## Confirmed causes

The website's ApproachBell treated `:odhlaska` notification tokens as a separate
looping use of the predhláška recording. This is removed entirely: those tokens
and acknowledgement lamp changes no longer start audio or show an overlay.
Only genuine approach tokens play the recording, once, with browser gesture
retry if autoplay is blocked. Existing RPB acknowledgement state is unchanged.

The saved Studio line detector includes two curved UnionOperations with bounding
boxes around 987×564 and 1438×562 studs. A nine-position geometry probe found four
bounding-box hits but only one actual-shape hit for each union. Periodic box scans
could therefore disagree with contact events and retain false line occupation.

The bridge retains a cheap bounding-box broad phase and checks candidate vehicle
sensors with GetPartsInPart against the detector's actual collision geometry.
Query parameters are reused. Positive contact is immediate; both periodic scans
and TouchEnded require a subsequent clear scan after the existing 0.5-second
settling interval. Polls no longer replace counters which later TouchEnded events
decrement incorrectly. Previously free sections are also reconciled to recover
missed contacts. The interval stays one second, with no per-frame loop.

No sensor shape, placement, link, track label, consent or AH release rule changes.
This must not paint an artificial continuous train or force an occupied line free.
An actual coverage gap or a detector with unsuitable collision geometry still
needs a placement/configuration correction after an end-to-end train test.

## Verification

- 29 browser interaction tests: odhláška silent on mount/new token; it cannot
  interrupt a genuine approach; one-shot audio, gesture retry, duplicate snapshot
  suppression and AH buzzer behaviour remain covered.
- 94 station/arrival/EDD tests, including both AH profiles and following trains.
- Play integration using the updated HardwareDriver: multi-volume handover has
  no false free gap; completed movement clears; disconnected observers stop;
  actual Chým curved-union bounding-box empty space remains free; periodic scans
  detect entry into a previously free section and clear after departure.
- The Play fixture is `roblox/StudioTools/VerifyOccupationDetection.lua`; it takes
  the HardwareDriver module and a real curved detector UnionOperation. It creates
  and removes its own probes, does not move trains or write backend state.

Studio saved version: 2270. Roblox place publication is separate from the website
release. A new live train run is still required; an already running game server
does not acquire an edited server ModuleScript from a website deployment.
