# AH-82A first, then AH-83: complete Kameňansko setup

This is the installation guide for the integrated AH implementation. Start with **AH-82A without an intermediate signal**. Only after that passes should you convert the test installation to **AH-83 with an intermediate signal point**.

The web controls and Roblox scripts are separate installations. Updating the website does not update an already published place or a running Roblox server. The disconnected preview at port 1425 does not control trains.

## 1. What is already prepared

- Both AH profiles use the existing Occupancy / VehicleSensor system.
- The intermediate signal is part of the AH-83 panel; do not place a separate blockSignal tile.
- The existing Linker supplies detector and signal roles.
- The bridge changes are Main.server.lua, InstanceRegistry.lua and HardwareDriver.lua. Install these together, retaining Config and the other modules.
- AH-83 uses the original one-shot sound; AH-82A uses the separately supplied continuous recording. DiS Settings has an independent lineblock buzzer volume.
- The optional read-only checker is roblox/StudioTools/ValidateAhInstallation.lua. It never grants consent, clears detection or drives signals.

## 2. Choose a test location and make backups

Prefer a separate testing place with a copied station/network template. Its own UniverseId/PlaceId must be registered with a template on DiS. A copied Studio file alone does not create that template.

If you deliberately test by converting the existing Kolárovo–Veselé line, stop train movements, export both station plans and save the original network/template first. Do not mix an RPB endpoint with an AH endpoint. Do not change the live template while a shift is using it.

In the currently edited Kameňansko place, the original interstation detector was found at:

    Workspace.ZZKolarovo.Extra.Sensor

It contains 17 Occupancy volumes and links ordinary line-track tiles on both station boards, not the RPB panel tiles themselves. Preserve those existing links.

For the simplest AH-82A conversion of this map, reuse these three detector groups:

| Coverage | Existing model | Existing function to preserve |
|---|---|---|
| Central interstation line | Workspace.ZZKolarovo.Extra.Sensor, the group with 17 volumes | Both line-track tile links |
| Kolárovo approach | Workspace.Sensor, the group with 8 volumes linked to PrL | Kolárovo PrL occupation |
| Veselé approach | Workspace.ZZVesele.Extra.K2zb, the group with 7 volumes linked to PrS | Veselé PrS occupation |

Add the same pair of AH whole-section links to **each** group, alongside its original links. The backend aggregates the three sources into one whole-line section. Do not delete the predzvesť links or leave the approaches outside AH detection. Match the existing link IDs, not just model names: this map contains multiple Models named Sensor. The optional checker permits preserved non-AH links and asks you to verify their purpose against the station plan.

The pre-update bridge backup is stored in:

    ServerStorage.JopAhBackup_20261206.JopBridge

That backup Script is disabled. Keep it disabled; never run two bridges.

## 3. Prepare the Studio bridge

1. Stop Play before editing scripts.
2. Verify ServerScriptService.JopBridge contains the updated three sources and the existing Config, ApiClient, SignalController and other modules.
3. Keep the existing backend URL, secret configuration and MessagingTopic. Do not paste secrets into scripts or Output.
4. Keep Allow HTTP Requests enabled. Studio needs the matching Local Secret; published servers need the experience secret.
5. Keep the existing signal client renderer installed. Do not add a second copy.
6. Publish the place only when you want these changes available to your Roblox-client test. Start a fresh server afterward; an old server retains its loaded scripts and session template.

The AH installer changes the open place but does not itself save or publish it.

## 4. Author both AH-82A station plans

For this tutorial:

- **A** is the station on the left of the network drawing.
- **B** is the station on the right.
- A/B are documentation labels. The actual links use the real station IDs and generated panel piece IDs.

For each station, open its track-plan editor:

1. Place **AH-82A** / lineblockAhNoSig, not AH-83.
2. Under **Automatické hradlo → Umiestnenie stanice**, set A to **Ľavá stanica** and B to **Pravá stanica**. This changes panel geometry, not which detector is near or far.
3. Under **Vchodové návestidlo**, select the entry signal facing the interstation line at that station. Select it explicitly for commissioning, rather than relying on an inferred link.
4. Connect the AH panel to the line-facing premain through the existing editor connection action. Preserve the normal premain-to-entry connection and the rest of the route wiring.
5. Save the station plan and export its JSON for the Linker.

In the network/map view:

1. Pair the two AH-82A endpoints using **Prepojiť stanice**.
2. Choose an initial direction. For the first journey **A → B**, choose **Prijíma druhá stanica**: B receives trains and A holds consent to send them. The canonical value is b-receiving.
3. Confirm both endpoints are AH-82A. Do not leave this profile neutral.
4. Save the testing place template for the correct UniverseId and PlaceId.

After initialization and proven clear detection, A should show green **Príjem súhlasu** and B red **Udelenie súhlasu**. If the opposite station has green Príjem, the initial journey direction is reversed.

## 5. Build the AH-82A detector

Physical arrangement:

    Station A |========== one complete interstation section ==========| Station B
                          no intermediate signal point

For a new installation, one detector Model can cover the complete logical section. For the existing Kameňansko conversion above, retain the three groups and give each the same pair of whole-section AH links. Under a detector, place as many BaseParts named **Occupancy** as needed to follow the railway:

    AH82_WholeLine (Model)
      JOPPieceLinks (StringValue)
      Occupancy (Part)
      Occupancy (Part)
      ...

Each detection volume should be anchored, non-colliding, touch-enabled and normally invisible. Follow the existing Counters collision-group setup. The volumes must intersect the locomotives' and wagons' existing VehicleSensor parts, including at curves and slopes.

Important:

- These are continuous coverage volumes, not a single small arrival trigger.
- Cover the complete interstation detection limits. Do not extend through the station in a way that keeps a fully arrived train occupying the line indefinitely.
- Multiple Occupancy parts under one detector are aggregated: any occupied volume keeps that group occupied.
- Every vehicle in the test consist must retain its functioning VehicleSensor. Do not remove wagon sensors to improve performance.
- Do not add AH detector links to a model containing signal heads or switch-branch detection.
- Do not copy old RPB piece IDs into the new links.

### Get the two links through the Linker

1. Open **Prepojovač s Robloxom**.
2. Load station A's exported plan with **Otvoriť plán zo súboru…**.
3. Enter A's actual station ID in **Stanica**.
4. Set **AH · pripájaný objekt → Detektor · celý medzistaničný oddiel**.
5. Click A's AH-82A panel to copy its JSON.
6. Repeat for B, using B's plan and station ID.
7. Add the two copied entries to the detector's JOPPieceLinks JSON array, preserving any intended existing ordinary track/premain entries. Repeat for every physical group making up this whole-line section. Do not retain obsolete lineblock-panel assignments from a previous installation.

Example only—replace every ID with the copied real value:

```json
[
  {"stationId":"station-a","pieceId":"actual-ah-panel-a","ahSection":"whole"},
  {"stationId":"station-b","pieceId":"actual-ah-panel-b","ahSection":"whole"}
]
```

The detector reports the same physical occupation to both ends. You do not need a separate detector over the same track for the other station.

## 6. Check and start AH-82A

The installer provides ServerStorage.JopAhTools.ValidateAhInstallation. In Studio's Command Bar, substitute your real IDs:

```lua
local report = require(game.ServerStorage.JopAhTools.ValidateAhInstallation)({
    variant = "ah82a",
    a = {stationId = "station-a", pieceId = "actual-ah-panel-a"},
    b = {stationId = "station-b", pieceId = "actual-ah-panel-b"},
})
print(game:GetService("HttpService"):JSONEncode(report))
```

Fix every reported error. A successful check only verifies local link structure and basic part properties; it cannot prove track coverage, website configuration or moving-train clearance.

Start a fresh test session and open the matching Roblox session in DiS. Confirm Output shows bridge registration and heartbeats. Initially, an AH detector is unknown until its real clear/occupied evidence arrives. Never use a reset to hide a broken or missing detector.

### First journey A → B

1. Start with the entire line empty and both entry signals at Stop.
2. Confirm A holds consent and both white Voľnosť trate indications are lit.
3. Build a normal departure route in A using the normal route controls.
4. Both white lamps go out when the departure locks, before the train enters the line.
5. Drive the train into the line. Confirm occupation appears and a second departure is prevented.
6. Set B's entry route as needed and drive the complete train into B.
7. Return B's entry signal to Stop through the normal route/signal sequence.
8. Once the final wagon's sensor clears the interstation volumes and the release conditions are met, the line releases.
9. Send another train in the same direction. You should not need an exceptional BP reset after each normal train.

### Reverse direction

With the entire line clear and no departure route locked:

1. B presses **Žiadosť o traťový súhlas**.
2. The continuous request buzzer sounds at A, the current consent holder.
3. A presses **Udelenie súhlasu** to transfer consent.
4. The buzzer stops; B becomes the sending station.
5. Repeat the train journey B → A.

Test a long consist and a second complete cycle in both directions. The engine clearing alone must not release a section that still contains wagons.

## 7. Convert the test installation to AH-83

Do this only with no train in the interstation line and no active departure route. End the old test session before rebinding detectors.

1. Back up the working AH-82A plans/template.
2. Replace both panels with **AH-83** / lineblockAhSig. Replacing a panel can change its piece ID: re-export and obtain fresh Linker entries.
3. Reconnect each AH panel to its line-facing premain and select the correct entry signal.
4. Set the signal name under **Názov návestidla**. The panel's PN and Stop labels follow it.
5. Keep **S predzvesťou vchodového návestidla** off for a basic two-aspect intermediate head. Enable it only for an actual combined head, with the correct station entry selected.
6. Pair the two AH-83 endpoints in the network and choose **Neutrálny** initially.
7. Replace the whole-line detector with two logical detector Models, split at the actual intermediate signal point. This need not be halfway by distance.
8. Remove the old whole links from the test installation. Do not keep whole and near/far reports feeding the converted block.
9. Place the physical intermediate heads for both directions and link them as described below.
10. Save the new testing template and start a fresh test server/session.

Physical arrangement:

    A |===== section near A =====| signal point |===== section near B =====| B
                                     → B head
                                     A head ←

### AH-83 detector links

Use the Linker's **Detektor · oddiel pri tejto stanici** and **Detektor · oddiel pri susednej stanici** roles.

| Physical detector group | Link at A | Link at B |
|---|---|---|
| Section near A | near | far |
| Section near B | far | near |

Section near A:

```json
[
  {"stationId":"station-a","pieceId":"new-ah83-a","ahSection":"near"},
  {"stationId":"station-b","pieceId":"new-ah83-b","ahSection":"far"}
]
```

Section near B:

```json
[
  {"stationId":"station-a","pieceId":"new-ah83-a","ahSection":"far"},
  {"stationId":"station-b","pieceId":"new-ah83-b","ahSection":"near"}
]
```

Keep the original JOPAhDetectorId on a detector that remains the same logical source. For newly created detector groups, let the bridge assign new IDs. Do not duplicate IDs deliberately. Rebinding/removing a detector during a running session reports unknown, so perform this conversion between sessions.

### AH-83 physical signal links

On each physical head's Model:

1. Set the string attribute **JOPComponentType = signal**.
2. Keep the normal v6.5 lamp hierarchy used by existing JOP-controlled signals; the renderer recognizes the existing c/z/z1/b names.
3. Add a child JOPPieceLinks StringValue.
4. In the Linker, select **Oddielové návestidlo smerom k tejto stanici**.
5. Copy the receiving station's AH-83 panel link.

| Head seen by a train travelling | Link to |
|---|---|
| A → B | B's AH-83 panel |
| B → A | A's AH-83 panel |

For the head towards B:

```json
[{"stationId":"station-b","pieceId":"new-ah83-b"}]
```

Do not link this head to A just because the train departed from A. The panel controls the intermediate head protecting the receiving-side section.

A separate distant announcing the intermediate head uses the same endpoint and the Linker's **Samostatná predzvesť oddielového návestidla** role, which adds signalRole: distant. A combined head uses the normal head link and the combined-distant option in the editor; do not add a second independent signal controller.

## 8. AH-83 test sequence

Run the checker again with variant = "ah83" and the new panel IDs.

1. With both sections proven clear and AH-83 neutral, both intermediate directions should be at Stop.
2. B grants consent to A using B's **Traťový súhlas** control. A receives the one-shot buzzer and green Príjem súhlasu.
3. Build the departure at A: both white lamps extinguish.
4. Enter section near A. Do not expect it to release until the complete train clears.
5. Pass the intermediate head into the section near B. The head protecting that occupied section returns to Stop.
6. When the rear clears section near A, A's white lamp can relight. A may then build a following departure even while the leading train remains in section near B.
7. Drive the leading train fully into B and return B's entry signal, including any PN, to Stop.
8. The intermediate head can return to green once its protected section and dependencies permit it. B's white lamp must remain dark while a following train or departure reservation is still present.
9. Complete the following train's journey; check normal full release.
10. With the line clear and routes released, return consent to neutral using the AH-83 consent control's right-click action, then grant in the other direction and repeat.

Additional checks:

- **Stoj návestidlo** forces the controlled incoming intermediate head to Stop; releasing it restores automatic assessment, not unconditional green.
- PN uses the normal recorded control, flashing indication and separate counter. Stop also cancels a held PN. Held PN prevents automatic acknowledgement.
- Repeated clicks/replayed commands must not duplicate operation counts.
- Remove a test detector link in an isolated session: the affected section becomes unknown, not free.
- Delete one Occupancy volume while its detector Model remains: AH must immediately latch unknown. A later clear sample from the remaining volumes cannot clear that fault. Stop the test and restore/recommission the detector; do not use this as a normal release method.
- Muting the volume should silence the buzzer without changing consent or block state.
- Reconnecting the website must not replay old AH-83 consent receipts. A still-pending AH-82A request remains audible.

## 9. Troubleshooting

| Symptom | Check |
|---|---|
| AH stays unknown | Correct station and panel IDs; ahSection on both links; detector under Workspace; fresh server using the saved template; bridge Output errors |
| Empty line stays occupied | A wagon VehicleSensor is still inside a volume; volume extends into the station or over an adjacent track; duplicate/retired detector source; wrong near/far pairing |
| Section clears under a long train | Missing wagon VehicleSensor, coverage gaps, or bad volume height/width; stop commissioning and correct detection |
| Second AH-82A departure fails | Whole train clear, entry back at Stop, no active reservation, correct consent holder; use a normal route, not repeated preview-only buttons |
| Signal stays at Stop | Correct receiving-end link; detector evidence; entry-signal dependency; held Stop or PN; consent direction |
| No buzzer | Settings volume/speaker, a browser interaction to unlock audio, correct station claim, actual confirmed request/receipt rather than an old initial state |
| Old interface or no AH roles | Website deployment not complete, cached page, or outdated desktop client |
| Studio works but Roblox client does not | Place/scripts not published, missing experience secret/template, or joined an old server |

Do not repeatedly press Rušenie blokovej podmienky to compensate for an incorrect installation. Exceptional bilateral recovery is a simplified game action in this version; the real equipment's timed recovery procedure is not fully simulated.

## 10. Rollback

Stop AH movements, return the intermediate heads to Stop and wait until the line is clear. Stop the test server. Restore the saved station/network template and original detector links. Restore all three bridge sources together from the disabled backup; never enable the backup as a second bridge. Start a fresh session and test the original RPB journey before resuming a shift.

The setup checker and this guide do not certify a commissioned map. The final acceptance is a real locomotive-and-wagons journey through your installed detectors in both directions.
