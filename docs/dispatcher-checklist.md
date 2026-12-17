# DiS and Kameňansko · December 2026 review checklist

Base 9c05ef4. Preview before merge. Check off only verified work. Never use live shift records as test fixtures.

## Preview evidence · 17 December

- [x] Re-fetched origin/master at 9c05ef4. No live shift, saved layout, sensor link or timetable was used as a fixture.
- [x] TypeScript, targeted ESLint, diff whitespace and 371 DiS + station tests passed. API and SPA production builds passed from an isolated copy with local dependencies. Vite reports a large main bundle.
- [x] Chrome with sample records. Acceptance advances to actual departure, OK dismisses it, refusal works, and both station colours show. Shift-wheel moved the time axis 100 px and reload restored 100 px. Plain wheel did not change time.
- [x] Browser simulation using the shared projection and conflict check. Both ends showed 91 white and 92 red. Conflicting reservation was rejected. Unit tests cover reversed ends, missing panel and release.
- [x] Studio Edit readback. The backup folder ServerStorage.DIS_Dec16_Rollback holds five original sources and seven coach references with original calibration settings. Tested source compilation, rolling asset load on sampled B and Bmee, and ordered bridge queue transitions. The isolated full-application calculation from 80 km/h at 44 t gave B ≈364 m and Bmee ≈297 m. These are gameplay calibration estimates. No moving consist was tested.
- [ ] Live verification needed for all unchecked combinations below. Especially test simultaneous dispatchers, background audio, handover, AH reversal, long trains, UIC override, camera and brake response. No merge or publication.

## How to try it

Run npm run preview:edd and open the local address with ?demo=1 for the journal or ?tracks=1 for the connecting-track simulation. A page refresh resets sample traffic. For a future actual pair, assign odb. Solinky to Nadeždovo under Spoločné pracovisko, set the section to two tracks numbered 91 and 92, enable Spojovacie koľaje bez TZZ, and assign matching track labels to the monitored connecting sections on both layouts. The workplace and links apply to new sessions when both panels exist. No live Solinky configuration was created.

Use Git revert for the web checkpoints in reverse order. For Studio, restore the original Source at each StringValue's Path and restore calibration attributes from the ObjectValue backups. Bmee had no CylinderApplyRate override originally. Keep the backup until testing is finished.

## EDD
- [ ] Direct EDD writes without a declension requirement, accent and case tolerant forms, fallback for new names, preserve communication presets.
- [ ] Permanent journal creation order across dispatchers and refresh, including corrections and delays. Keep Plan timetable order.
- [ ] Origin O, terminus P, continuing P/O. Accept incoming prediction before creating rows, no refused or premature rows. Separate reversing departures. Extraordinary trains, midnight and corrections.
- [x] Passage via O only, pr in P, one event with delay, TPV and neighbour updates. Preserve normal stops.
- [x] Leave the ten-minute guidance advisory. No new hard time limit.
- [ ] Joint chronological journal with station colours in both themes, station filtering and direct editing. Preserve takeover and handover.
- [ ] Internal actual departures create next controlled station records without self-offers or sounds. External traffic operates normally. No automatic chat.
- [ ] Compact photo-style predicted departures queue. Station, train, Z (meaning to confirm), plan, prediction, track. Right-side accept/refuse, advance and close, handle other dialogs. Preserve indicators.
- [ ] Actual departure queue with OK, time and track. Notify WAV on incoming prediction, Tada MP3 on incoming actual departure once per recipient, never on acceptance.

## Workplaces and track connections
- [ ] Configurable permanent workplace in network preparation. Nadeždovo and odb. Solinky acquired and handed over together, separate identities, panels and interlocking, shared EDD, TPV and communications.
- [ ] Temporary stations separately acquired and handed over. No conflicting ownership. Immediate operator updates.
- [ ] Compact selector, single, stacked and side by side boards, independent viewport and maximise, remembered layout, detached monitor compatibility.
- [ ] Configurable connecting tracks without TZZ. 91↔91 and 92↔92 independent. Both boards display shared white reservation, red occupancy priority and release. Conflicts, cancellation, progressive release and both directions, preserve sensors, RPB and AH.
- [x] Support only. No Solinky board exists yet. One dispatcher, independent tracks, shared indications on configured sections.

## Communications and TPV
- [ ] Unified communications with automatic and manual sender, visible recipient, no duplicate contacts or notifications, shared unread counts.
- [ ] Individual, conversation, whole session and quick mute, temporary and persistent. Retain visual calls/messages/unread. Operational and emergency alerts independent.
- [ ] Audio reliability on unlock, background, multiple stations and windows, reconnect and simultaneous events. Individual volume and tests.
- [ ] TPV remember time, zoom, vertical position, station order, filters, dimensions and preferences. Reset view, share across stations.
- [ ] Wheel vertical, Shift wheel time, Ctrl wheel cursor zoom, middle drag pan. Preserve half-minute constrained onward edit and preview, suppress unintended train info.

## RZZ and Studio bridge
- [ ] Relay vs physical indication table from supplied diagram. Entry, departure, intermediate, speed limits, flashing, PN, shunt and unlit states. Preserve Roblox aspects.
- [ ] Trace missing, stuck, split, sequential and delayed occupancy from vehicle through sensors, bridge, server and browser. Test long, stationary, reversing and shunting consists. Preserve links and performance.
- [ ] Kolárovo–Veselé AH opposite consent arrival, reservations, cancellation, complete and following movements, reversal and concurrency on AH-82A/83. Preserve RPB, sounds, counters and indications.
- [x] Defer optional admin reset, diagnostics and shortcuts.

## Rolling stock
- [ ] Back up affected Studio components. UIC override prevents automatic closing above 5 km/h, test manual and automatic modes and legacy scripts.
- [ ] B rolling sounds, asset access, volume, transitions, speed and Bmee comparison.
- [ ] B and Bmee mass, braked weight, regime, application/release, propagation, duplicate forces. Compare stopping distances and lengths, leave freight unchanged.
- [ ] B and Bmee passenger camera follows curves, gradients, banking. Preserve free look, restore on leaving, isolate driving and HandyCam.

## Release
- [x] Audit latest changes. Preserve layouts, links, GVD, existing equipment, permissions and data. Avoid unnecessary migrations.
- [ ] Reversible commits, tests, build, browser, Studio, multiplayer and performance checks. Document limits.
- [ ] Preview and review before any merge or publication.
