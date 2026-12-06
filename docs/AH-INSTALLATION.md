# AH-83 / AH-82A integration and commissioning

For the complete step-by-step installation, first AH-82A and then conversion to AH-83, see [AH setup tutorial](AH-SETUP-TUTORIAL.md). The optional read-only Studio checker is in `roblox/StudioTools/ValidateAhInstallation.lua`; its deterministic contracts run with `node --import tsx scripts/verify-ah-installation.ts <luau executable>`.

This change is additive and is not a conversion of the existing Kolárovo–Veselé RPB. There are no existing physical `blockSignal` installations to migrate. Do not change the RPB sensors or its links to try this feature.

## Reference and scope

The behavioural reference is **ČD Z1 (effective 1 June 2007), Appendix 7**, articles 73–80, 87–88, 96–106 and 138–143: [reference PDF](https://www.iwan.eu07.pl/jw/john_woods2008/predpisy/Z/Z1.pdf), PDF pages 377–401. This is a Czech equipment-operation reference, not the Slovak ŽSR Z1 operating regulation. AH-82A is explicitly named in the indication and block-condition tables. The supplied panel screenshot determines the Slovak captions and control positions.

| Function           | Implemented behaviour                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AH-83 consent      | Neutral base state; grant to the neighbour; return to neutral before changing direction.                                                                                                                                                                                                                                                                                                    |
| AH-82A consent     | Directional base state. Request does not take consent away from the holder. White flashes at the requester; red Udelenie flashes at the holder, with green Príjem retained. Grant transfers the direction. A departure reservation cancels a pending request.                                                                                                                               |
| White Voľnosť      | Goes out when an outbound route locks. AH-83 can release the first section while the second remains occupied; AH-82A retains whole-line dependency.                                                                                                                                                                                                                                         |
| Stoj               | Holds the incoming intermediate signal at Stop. Releasing it restores automatic assessment, never unconditional green. AH-83 consent indications reflect the departure-lock exception.                                                                                                                                                                                                      |
| PN                 | Separate recorded operation; red + flashing white physically, flashing white on the panel. PN has a separate counter and explicit cancellation. The Stop gesture also releases a held web PN.                                                                                                                                                                                               |
| Rušenie BP         | Recorded exceptional operation; known-clear detectors and no active route/PN required. A locally cancelled AH-83 departure can be reset locally without withdrawing consent. Bilateral exceptional reset returns AH-83 to neutral. The bilateral exceptional recovery is a simplified game action; the real equipment’s timed recovery sequence still requires separate commissioning work. |
| Zavedenie BP (82A) | Locks the departure block condition for departure without a normal route lock. Exposed as right-click on Rušenie BP in the compact game faceplate.                                                                                                                                                                                                                                          |
| Backup supply      | Left-click enables standby supply, right-click disables it; white supply indication shows disabled standby. The game has no mains-voltage or lamp-failure telemetry, so healthy mains are assumed and no fictitious hardware failure is generated.                                                                                                                                          |
| Approach bell      | Receiver token on the first newly occupied outgoing section; its own acknowledgement control. Repeated vehicle-position reports do not ring again. Uses the existing site's sound settings/audio mechanism.                                                                                                                                                                                 |

These panels are a game implementation of the applicable dependencies, not a component-by-component relay or power-circuit simulator. The integrated-signal template consolidates the separate consent actions into the reference's single Traťový súhlas control: left-click grants consent, right-click returns AH-83 to neutral. The no-signal template retains separate grant/request buttons.

## AH-83 following trains (SŽ Z1 table 89)

The follow-up check uses the supplied **SŽ Z1, amendment 1 effective 14 December 2025**, table 89, printed pages **412–416** (PDF pages 424–428), plus §14.2.4.3. This verifies the normal passage sequence; it does not remove the exceptional timed-recovery limitation above.

- In the direction holding consent, AH-83 permits departure when the adjacent first section is proven clear and released, even while the second section is occupied. AH-82A still requires the whole interstation section.
- Departure locking extinguishes **both** white lamps (step 2). The receiving lamp has its own persisted hold; it is not an independent raw occupancy lamp.
- The intermediate signal returns to Stop when its protected section becomes occupied. Once the whole train clears the first section, the sending station receives automatic acknowledgement and its white lamp relights (step 7.1).
- A following departure can now be locked. After the leading train clears the receiving section and the entry signal, including PN, is back at Stop, the intermediate signal can return to green. The receiving white lamp remains extinguished while a following train or departure reservation is still present (table 89, receiving-station conditions 9.1d/9.2d). Sectional release at the sending station still permits the following departure. The opposite intermediate signal remains at Stop.
- Held AH-83 PN prevents automatic acknowledgement; cancelling PN rechecks stored clear evidence on both endpoints. Missing/stale detector evidence never substitutes for clearance.
- Consent remains granted until deliberately cancelled (§14.2.1.1c). The preview's entry-Stop checkboxes are disconnected test controls, not production railway controls.
- Left/right is stored panel geometry, not a preview switch. **Ľavá stanica** places the mirrored panel; **Pravá stanica** places the normal panel. New AH records default to the left-station orientation. Existing saved orientations are preserved. The preview places A left and B right through the same layout helper and has no orientation checkbox.
- Extinguished indication lenses and the off phase of flashing AH indications use solid `#333`, matching extinguished Voľnosť trate; flashing now smoothly tweens between its own lit color and that dark lens color, without opacity fading.

## Website preparation

1. Back up/export each station layout. Use a separate test relation/template initially.
2. There are exactly two supported types: **AH-83 with an intermediate signal** (`lineblockAhSig`, two sections), and **AH-82A without an intermediate signal** (`lineblockAhNoSig`, one complete interstation section).
3. Select matching AH panels on both ends. The model is fixed by the panel type. Choose **Ľavá stanica** or **Pravá stanica** during placement or under **Umiestnenie stanice** in **Automatické hradlo**. The existing context-menu mirror action remains available. Labels remain readable and the control hit areas follow the mirror; detector near/far roles remain relative to the station, not the artwork.
4. Select the corresponding entry signal. For a combined main/distant head, enable its distant option and select that entry explicitly. Set **Názov návestidla** (for example Lo/So); the PN and Stop captions derive from this existing tile text.
5. Connect each AH tile to its own line-facing premain using the editor's existing connection action. The existing network connection dialog pairs the two AH endpoints. Set neutral initially for AH-83; AH-82A requires an initial direction. Both endpoints must have the same variant and section arrangement.
6. Save/export the layouts normally. Open **Prepojovač s Robloxom**, load the exported plan and enter the station identifier. The new **AH · pripájaný objekt** selector chooses what the existing copy action generates.

## V6.5 detectors and signal linking

Keep the current RPB `Occupancy`/`VehicleSensor` detection convention. No new axle-counter or train scripts are required. The detectors must cover the whole logical section, including curves, without unobserved gaps. Train clearance is based on the complete group, not just its front vehicle.

For a split line, choose the actual intermediate-signal boundary. It need not be the geometric halfway point. Create two detector models, each containing one logical `Occupancy` group; that group may contain multiple physical volumes. A mixed normal/diagonal traversal model is refused as unknown for AH rather than reporting false clearance.

Example endpoints are `kolarovo/k-ah` and `vesele/v-ah`. Replace these with the real IDs copied by the Linker:

**Section near Kolárovo**: copy the near role from Kolárovo and the far role from Veselé into that detector model's existing `JOPPieceLinks` StringValue:

```json
[
  { "stationId": "kolarovo", "pieceId": "k-ah", "ahSection": "near" },
  { "stationId": "vesele", "pieceId": "v-ah", "ahSection": "far" }
]
```

**Section near Veselé** is the reverse: Kolárovo far + Veselé near. For a single-section line, use `ahSection: "whole"` at both endpoints instead.

The head facing **towards Veselé** links directly to the **Veselé AH tile**, using the Linker's intermediate-signal role. The opposing head links to Kolárovo's AH tile. Set `JOPComponentType = "signal"` on the head model, as for existing signals. No standalone board signal tile is involved.

```json
[{ "stationId": "vesele", "pieceId": "v-ah" }]
```

A separate distant announcing that AH head uses the same endpoint plus `"signalRole": "distant"`. A combined AH/distant head uses the normal head link and the website's combined-distant configuration. Existing lamp names (`c`, `z`, `z1`, `b`) and client fade/blink rendering remain in use. The editable signal name is exported as `JOPResolvedSignalText`.

Install **all changed bridge files from this PR together**. Configuration/secrets and existing RPB links stay intact. The bridge adds a persistent `JOPAhDetectorId` attribute only to AH-linked detectors. Duplicate cloned IDs are separated. Removal/rebinding reports unknown; replacement of an existing detector should preserve its original ID, otherwise the former unknown source deliberately continues holding the block until commissioning/recovery.

Loss of an individual sensed volume also latches the AH detector unknown, even when its Model and the other volumes remain. Subsequent empty samples cannot overwrite that missing evidence; the detector must be deliberately restored/recommissioned. Unrelated decoration removal and ordinary RPB observers are unaffected.

## Checks and boundaries

- `node --import tsx --test src/lib/station/__tests__/*.test.ts`: station/domain regressions, including AH and route behaviour.
- `node --env-file=.env.local --import tsx scripts/verify-automatic-block.ts`: isolated temporary Mongo sessions for both supported profiles, two-station snapshots, signal aspects, occupation, unknown evidence, duplicate commands and actual departure build/cancellation.
- Existing `scripts/verify-lineblock-arrival.ts`: RPB identities, multiple trains, arrival/release, cancellation and recovery.
- `scripts/verify-roblox-bridge.ts <luau executable>`: bridge requests and ordered retries, including separate AH detector sources and unknown reports.
- Isolated Studio fixtures exercised the actual repository Registry, HardwareDriver and SignalController against real Instances: clear/Stop/caution/PN attributes, distant mapping, initial physical detection, cloned IDs and removal-to-unknown. Fixtures were deleted; the place was not saved or published.
- The map currently has no commissioned AH installation. A full moving-train test through newly installed AH heads remains a commissioning check after installing the test setup; isolated verification is not described as that live test.

## Preview and rollback

Run `npx vite --config scripts/ah-preview/vite.config.mjs`; open [the isolated preview](http://127.0.0.1:1425/). This uses the real panel artwork, controls and domain rules with disconnected sample data. Its detector/route simulation controls are not production railway controls.

No destructive database migration is required. New fields are optional; old standalone-signal layouts remain readable for rollback, but the retired tile is not offered for new placement. Existing RPB uses its original command path.

Before rollback, stop new AH movements, return the physical AH heads to Stop and remove the new test links when the line is clear. Restore the saved station layouts and bridge copies together, then revert this PR's implementation commit. The pre-change base is `566f3608f8df583cc19df25c7aa75cbf738b5af3`. Do not roll back a running newly commissioned AH installation while leaving its heads displaying the last clear command.

## AH counters and receiving-lamp correction

AH-83 has separate persisted six-digit counters for BP cancellation, Stop and PN. Valid BP cancellation increments only its own counter; pressing Stop increments its own counter, not PN. Replayed command IDs cannot increment twice, and releasing Stop does not increment. Zero displays are present before the first operation. Counter digits are one text group, so mirroring preserves left-to-right reading, including PN and the AH-82A operation counter.

The follow-up review corrected an overly broad earlier interpretation of table 89: the receiving-column condition in 9.1d is not itself labelled AH-88A, and 9.2d repeats the no-following-train/no-following-route condition. The implementation therefore keeps receiving white dark while following traffic or its reservation remains, independently of the intermediate signal returning to green. Source wording also includes a repeated 9.2c/d entry; this clarification is recorded rather than claiming the table is unambiguous.

## Acoustic indications and repeated AH-82A cycles

The audio follows SŽ Z1 §14.2.1.1c (AH-83 consent receipt) and §14.2.1.4c (acoustic request at the station asked to transfer consent). Exact historical timbre and duration are not prescribed by those passages. Audio uses two separately supplied recordings: AH-83 plays the byte-identical original `vyzva.wav` once; AH-82A loops the new continuous `vyzva.mp3`, decoded to PCM with encoder padding removed and a phase-matched loop join.

| Event                                   | Where it sounds                      | Behaviour                                                                                                                                                      |
| --------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New AH-83 consent receipt               | Station receiving consent            | One short buzzer; not replayed by duplicate snapshots or initial page load.                                                                                    |
| Pending AH-82A consent-transfer request | Current consent holder being asked   | Continuous buzz, stopped by confirmed acceptance/cancellation, losing the station claim, mute or leaving the session. A pending request on reload remains audible. |
| Approach / RPB arrival bell             | Existing receiving-station bell path | Existing sound and sensor timing retained. Panel acknowledgement now also stops the client loop once its token is removed.                                     |

In DiS Settings, **Hlasitosť traťových bzučiakov** controls the new cues independently (55% default). The existing selected speaker is honoured. Browser playback denial displays a retry action; request retries are removed when the request ends. Claimed-station alarms remain enabled while viewing another DiS workspace. No request sound is played merely because a user clicks a button before the server confirms the operation.

The disconnected preview has the same player, volume setting and a **Vyskúšať bzučiak** button. Its AH-82A whole-line sensor now marks the simulated departure as used regardless of its labelled endpoint; this removes a stale preview route flag that wrongly prevented a second departure from the opposite endpoint. Canonical AH-82A block/arrival safeguards are unchanged.

Reproduce with `python scripts/prepare-lineblock-sounds.py path/to/vyzva.mp3 --ffmpeg path/to/ffmpeg`. AH-83 remains byte-identical to its original source. AH-82A preserves the new recording’s pitch and volume, with only encoder padding removed and a phase-matched 20 ms overlap at the join; no level stabilization is applied. Modern browsers use a looping AudioBufferSourceNode for sample-continuous playback without media-element seek gaps. The preview test button uses the selected AH type and offers explicit Stop for the continuous AH-82A test. Trigger rules, volume and speaker controls are unchanged.
