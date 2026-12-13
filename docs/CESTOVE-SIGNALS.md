# Cestové signals and distinguishable lineblock endpoints

## Authoring

Use the existing departure signal tile (with or without occupation). Right-click
it and select **Funkcia návestidla → Cestové návestidlo**. Its board symbol is
unchanged: green/white indications, dark at Stop; no red board lamp is introduced.
The physical main signal still has a red Stop aspect. IDs, Roblox links,
orientation, labels, occupation and PN connections are retained.

**Predzvestí nasledujúce hlavné návestidlo** defaults to enabled. Disable only
where the authored installation genuinely has no combined distant function.
The next signal is the selected route's destination or next facing main signal
in its ordered path; no manual route table or fixed global successor is needed.

Select the approach and L3 green button to reserve S → Sc3 → L3 together, or set sections: approach → Sc, Sc → next main signal, departure → line.
Use the existing separate green/white departure-button piece beside each
cestové signal: green for train routes and white for shunting. A main signal
may also be selected directly, but a separate button is not replaced by a
hidden hotspot. Both mirrored placements and same-facing shunt destinations
are supported.
The destination main signal remains at Stop until its own onward route is set.
A through route includes intermediate facing cestové signals and checks reservations along the entire path.
Internal routes do not need lineblock consent; routes entering the line still do.
Existing button-based routes retain their controls and reservation rules.

Each main signal uses the lowest configured **Rýchlosť do odbočky** of the
switches actually traversed in divergence before the next facing main signal.
Straight traversals do not impose that speed. Local and next-signal speeds are
independent: 40 followed by 60 means 40 and expect 60, rather than expect 40.
An omitted switch speed retains the existing 40 km/h default.

## ŽSR Z1 basis and short braking distances

Reference: [ŽSR Z1](https://www.zsr.sk/dopravcovia/legislativa/legislativa/_/attachment/inline/41f0f5dd-77fd-4649-b179-d22c16539172:0e2a5bdc51350a66f4740f87107508528a561a77/zsr-z-1.pdf),
articles 49 and 71–72. This is a simulation implementation, not certification
of a real installation or an automatic verification of physical braking distance.

- **Štandardná:** ordinary main/distant dependency.
- **Kratšia – dva biele pásy (article 71):** choose only when local conditions
  permit the necessary braking. The two vertical white marking strips must be
  present on the physical Roblox model; the editor does not generate that plate.
- **Nedostatočná – opakovanie (article 72):** a further reduction is repeated
  with a steady white light, and propagated to the preceding signal so the
  warning does not first appear at insufficient distance. This does not turn
  the main signal into a standalone distant signal or remove Stop/PN. A head
  must have the necessary white lamp and speed indicators. Sufficient advance
  distance remains the layout author's responsibility.

## Lineblock selectors

Selectors show board side, assigned line track and one-based cell position in
addition to the existing label. Cell position distinguishes panels on the same
side/track. Side describes board placement, not consent direction or left-hand
traffic. Missing tracks say **TK nepriradená**; track numbers are never guessed.
Select the lineblock in the editor and assign its line-track number using the
existing **Koľaj → Priradiť koľaj** field; board label text remains unchanged.
The descriptions are computed on read and do not rewrite saved stations.

## Preview and deployment

Run `node node_modules/vite/bin/vite.js --config scripts/cestove-preview/vite.config.mjs`
and open http://127.0.0.1:1425/. The preview includes the actual runtime board,
editor and shared route/aspect rules with a local-only command adapter.
It cannot write production data. Its instantaneous cancellation is a demo
control; the production backend retains its existing cancellation timing.

Deploy the updated `JopBridge/SignalController.lua` with the website change and
restart/update test servers before testing the new composite/repeated aspects.
An older bridge does not understand all new aspect names. Physical head lamp
availability and a moving-train test must be checked in connected Studio before
production use; the disconnected preview cannot establish those checks.

Rollback is a revert of this PR. No saved station migration is run. Existing
stations without the new optional settings keep their tile types and metadata.
Stations deliberately authored with new intermediate-signal routes should have
those active routes cancelled before rolling the application back.
