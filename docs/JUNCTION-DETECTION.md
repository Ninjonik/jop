# Junction arrival detection and signalling

Registered Roblox RPB arrivals no longer depend on a numbered station track.
Operational `trackLabel` names remain available to station displays, GSM-R,
EDD and timetables. They are not physical sensor identities or line boundaries.
No station track labels or Studio bindings are rewritten by this change.

## Setup

1. Link the RPB panel to its approach/predzvesť and verify the corresponding
   entry main signal can be resolved. Each incoming line has its own boundary.
2. In the station editor, open **Detekcia príchodu RPB** and select that boundary.
   **Zvýrazniť** selects its existing sections on the board.
3. The default traces connected approach geometry outward from the entry and
   uses the first occupation section inside the entry for arrival. Branching
   approach geometry is unknown and requires an explicit assignment. Older
   layouts without resolvable geometry retain named-track arrival compatibility;
   missing line geometry still cannot prove clearance.
4. With Ctrl/Cmd-click, select the existing monitored sections covering that
   incoming line. Assign **Prichádzajúca trať**. Include every circuit needed
   to prove the whole incoming line is free, including boundary-straddling
   detectors where appropriate. Select the receiving-side section(s) and assign
   **Za hranicou dopravne**. A throat or switch section can qualify; it needs no
   artificial operational track number.
5. Resolve missing/deleted sections and overlap between the two groups of the
   same boundary. Assignments are independent for each line. An outgoing line
   must not accidentally be included in an unrelated incoming line's group.
6. Save/export normally. `PieceRecord.lineblockDetection` on the RPB stores
   `linePieceIds` and `arrivalPieceIds`. Omission uses compatible geometry defaults;
   existing `map`, `pieces`, `connections` and track labels retain their shape.
7. Verify physical sensor coverage on **both** boards. Board assignment does not
   create a Roblox detector. Keep valid multi-board `JOPPieceLinks`: a short line
   may have one logical detector linked to both boards. Do not duplicate its
   physical train identity. A tied front report across boards remains unknown
   until a distinct receiving-side detector establishes arrival.

Arrival and clearance are different evidence. A measured front on the receiving
side latches arrival for the registered crossing. Each configured line section
at both ends must then have an explicit unoccupied report newer than departure.
Missing, occupied, stale, tied, or contradictory equal-time reports cannot prove
clearance. The button becomes eligible only after arrival and clearance; fresh
clearance is checked again under the session mutation lock on acknowledgement.
New occupation revokes eligibility. Another pending train keeps the block held.
Route disappearance, cancellation, radio deregistration and timeouts never prove
arrival. Use the existing confirmed, logged emergency recovery when detection is
uncertain; it does not erase occupation or routes.

`gsm_r_vehicles.lineblockTransits` stores independent crossings for different
blocks. The legacy singleton is read compatibly and upgraded atomically on a
write. A through train can enter its outgoing block while its incoming crossing
is still pending acknowledgement. Clearing/resetting one block removes only
that block's crossing. Neither RPB acknowledgement nor its equipment clearance
record writes the EDD telephone **Odhláška** time field.

## Signals and scope of the rule interpretation

The existing tile functions distinguish entry/departure main signals from
standalone `premainSignal` distant signals. An established through route with
an outbound premain boundary has already passed outgoing consent and reservation
validation. Its final main may therefore resolve to passage rather than the
ordinary entrance fallback warning. A standalone distant is not a following
main. An ordinary entrance ending before a departure signal at Stop retains its
warning. Actual following main signals in the route retain their warning chain;
AH combined-distant configuration and final speed resolution remain authoritative.
Turnout restrictions still produce the existing physical aspects: the isolated
snapshot test checks `proceed` straight and `proceed40Proceed` diverging, alongside
ordinary `caution` and `proceed40Caution` entrances.

Slovak references consulted:

- [Slovak Decree 351/2010, version effective 1 November 2024](https://static.slov-lex.sk/static/SK/ZZ/2010/351/20241101.print.html), §§6–7:
  main signals authorize movement and determine permitted speed; warning has a
  following-stop relationship. This supports separating main and distant functions.
- [ŽSR Z 1](https://www.zsr.sk/files/dopravcovia/legislativa/predpisy-zsr/zsr-z-1.pdf),
  indexed pages 56–68: distinguishes passage, warning and turnout-speed indications.
  The full PDF could not be retrieved by the web tool; indexed excerpts are
  corroboration, not a complete equipment specification.

The inference here is limited to a validated route into an outgoing line without
an authored following main relationship. It is not approval of Chým's physical
installation, braking distances or lamp equipment. Czech rules are not used as
Slovak authority. Arbitrary cross-station combined-main/AB announcing relationships
are not newly inferred from names, absent assets, or a distant signal. Those
require identified physical equipment and an explicit supported configuration.

## Evidence and remaining checks (7 December 2026)

Fetched `origin/master` was `dcfaf7e`. Existing consent validation and the final
reservation check under the session lock are preserved.

- Station unit regressions include both directions and OCP/NOOCP, ordinary Stop
  destinations and through passage. Registered-arrival tests cover unnamed
  sections, front/rear separation, missing/stale detection and shared-report ties.
- `verify-junction-lineblocks.ts` uses isolated Mongo fixtures: a long through
  train on Chym/Vesele/Kolarovo, legacy record upgrade, two independent blocks,
  remote-end clearance, and out-of-order/equal-time reports.
- `verify-lineblock-arrival.ts` and `--reverse` exercise multiple registered
  trains, repeated reports, deregistration, recovery, ordinary numbered tracks,
  persisted state and snapshots. Its separate mock phase retains the existing
  mock arrival model; this change does not add multiple simultaneous mock-train
  transit records or replace AH's detector state machine.
- `verify-route-exclusivity.ts` checks unavailable outgoing consent and conflicting
  routes without altering the established reservations.
- `verify-signal-resolution.ts` checks actual server physical snapshot aspects
  for straight/diverging through and ordinary station routes.
- Latest saved Chým inspected: updated `2026-12-07T18:55:40.356Z`. Its isolated
  `verify-chym-controls.ts` run finds five approaches and ten valid train routes;
  all ten full reservation snapshots and through-route aspects pass; all five
  PN activation/cancellation cycles retain counters, and lowercase
  occupation/switch feedback reaches the capitalised station. Some endpoint
  combinations require choosing a switch beyond the selected button and remain
  unsupported by the existing continuation contract; select a suitable control.
- PN VL (`fj5yz1jvqx`) is already linked to VL (`sm99a7qbi1`). The new 1L approach
  `0gm6iyhc06` remains labelled `Text`. None of the eight reported deleted IDs
  exists on that latest board. Physical links cannot be inferred from this fact.

No Studio instance was connected. Physical VL/1L assets, stale sensor references,
live-client reconnection and live shared-detector behaviour remain unverified;
no live wiring or scripts were changed. The Luau AH installation checker also
requires an available `luau` binary. AH unit regressions are separate from physical
AH-82A/AH-83 installation verification. Coordinate an isolated game test before
claiming the actual Chým installation is ready.

Run checks from the repository root:

```sh
node --import tsx --test src/lib/station/__tests__/*.test.ts src/lib/dis/__tests__/registered-lineblock.test.ts
node --env-file=.env.local --import tsx scripts/verify-junction-lineblocks.ts
node --env-file=.env.local --import tsx scripts/verify-lineblock-arrival.ts
node --env-file=.env.local --import tsx scripts/verify-lineblock-arrival.ts --reverse
node --env-file=.env.local --import tsx scripts/verify-route-exclusivity.ts
node --env-file=.env.local --import tsx scripts/verify-signal-resolution.ts
node --env-file=.env.local --import tsx scripts/verify-chym-controls.ts /path/to/read-only-audit.json
npm run build
```

Preview: run `npm run dev:spa`, open `http://localhost:1420/editor`, and import a
layout copy. Select a boundary and highlight/assign both groups. The preview
shown during development uses a read-only exported Chým layout in local editor
memory; it is not a published deployment or an edit of the saved live station.

Validation limits: production build and targeted ESLint pass. Repository-wide
`tsc --noEmit` still reports existing errors in `scripts/edd-preview/api.ts`,
`scripts/verify-edd-movement-recording.ts`, `EddMessageComposer.tsx` and
`edd-journal.test.ts`; they are unrelated to this change. Browser interaction
checks confirmed section highlighting and wrapped controls at 900px in light
and dark themes. The screenshot tool failed, so pixel-level visual QA remains
outstanding. No merge or publication was performed.
