# Passenger information boards

The website owns train selection, timetable order, operating calendars, forecasts,
track decisions and cancellations. All passenger categories from the shared train
catalogue display, whether a driver has selected them or not. Freight, empty stock,
passing stops and operational-only stops do not display.

MongoDB change streams drive board updates after occupation/binding changes, EDD
actuals/cancellations, station layout changes, session-timetable edits and clock
changes. Website commits to recurring Appwrite GVD write a scoped Mongo catalogue
invalidation, so they join the same event path. Refreshes are serialized/coalesced
per session. Hashes suppress publication when the resulting board data is unchanged.
There is no periodic backend board scan and no Roblox board-poll loop.

One-shot domain timers handle the next actual visible time-window entry/exit,
midnight calendar rollover, and the next delay-minute transition during an active
dwell. These timers are recalculated after relevant data/clock changes; an idle
session with no upcoming display change sleeps until its next boundary.

The API server persists the latest board revision before publishing
`boards:changed` on the existing MessagingService topic. Roblox filters by JobId
and fetches authorized `/api/roblox/sessions/[sessionId]/boards?revision=...` only
at startup, on a change hint, after a failed request, or when the **existing bridge
heartbeat** reports a different board revision. Unchanged heartbeats do not fetch
boards. MessagingService is best effort, so the existing heartbeat's tiny revision
field repairs a lost notification without introducing another request/timer.
The railway bridge's pre-existing physical delta recovery and liveness heartbeats
remain independent of board delivery.

Change-stream reconnect/startup rebuilds live read models. Failed publication or
failed HTTP refresh gets an explicit event retry; successful retries stop. Last
successful presentation remains visible through an HTTP failure. Recurring GVD
writes must use the website service to emit their catalogue invalidation; direct
Appwrite console edits are not subscribed to by this bridge. They need a
catalogue invalidation or a server/change-stream resynchronization.

The bridge replicates one JSON StringValue per public station under
`ReplicatedStorage.JopPassengerBoards`, updating only changed station values.
One client renderer handles all tagged boards, using a shared clock sample for
local seconds, half-second departure flashing and 1.5-second via-station cycling.
Rows are reused; clocks and cycling produce no server GUI updates. Streaming and
tag additions/removals are supported. These instances are presentation only and
never grant access or control trains.

## Station dispatcher controls

DIS exposes **Informovanie cestujúcich** only to the current station claim holder,
in dispatcher mode, after the live Roblox bridge reports tagged boards assigned
to that station. Both reads and writes revalidate the claim; administrators have
no bypass. Old bridges that do not report inventory leave the tab hidden.

The bridge reports station arrivals/departures and track-specific platform groups
at startup and after tag, assignment, capacity or Workspace membership changes.
No inventory polling is added. Multiple physical copies share one group; each
copy retains its own row limit. Refresh the bridge's ApiClient, PassengerBoards
and client controller together before using this feature.

Automatic remains the default. Adjusted mode pins selected trains and suppresses
hidden rows while filling other rows automatically. Manual mode displays only
the ordered selection (an empty selection clears the group). Returning to automatic
clears these overrides. Selection never freezes train data: delays, cancellation,
track eligibility and completed-movement removal still use the automatic projection.
Automatic platform displays select the first eligible noncancelled train on the
assigned track before arrival; manual selection can choose another eligible train.
A train physically at that platform takes precedence over an earlier unconfirmed
timetable service.
Arrival, departure and platform tabs are present only for installed equipment.
The Control tab merges arrival/departure records by timetable visit, with one
selected train and shared actions beneath the grid. F3/F4 open delay/track dialogs.

`passenger_board_overrides` holds revision-checked, movement-specific public track
and delay locks, plus station-wide suppression of a train visit. These affect the
passenger projection only: no EDD actual, vehicle position or signalling state is
changed. Null releases a field to automation; an empty locked track deliberately
withholds the public track. Suppression removes both arrival and departure from
all groups; restoration re-enables normal group rules and never cancels a train.
The latest 50 station override changes are retained. Locks, suppression and manual
group selections expire when the DIS operating date changes. Dialog writes retain
the date and revision at opening so a later day/update rejects stale drafts.

Revision-checked controls and the latest 50 changes per group are stored in
`passenger_board_controls`; live model assignments are in
`passenger_board_inventory`. Both are session-scoped and cleaned with the session.
Control persists through browser disconnect and station handover within its operating day. The server
applies it to the existing projection and publishes only changed effective output.
The workspace previews server-confirmed content, not a physical-render receipt.
Train cancellation and operational corrections remain in the existing authorized
EDD/train workflows; audio and free-text board messages are not included.

## Install in the main place

1. Refresh the bridge scripts using the existing protected updater in
   `roblox/README.md`. `PassengerBoards` must be a child ModuleScript of JopBridge;
   `JopPassengerBoardController` must be a LocalScript in StarterPlayerScripts.
2. Copy `ReplicatedStorage.JopPassengerBoardTemplates` from the testing place to
   the main place. It contains exact copies of the old BoardAPI's authored
   `TrainTemplate` and `BackgroundTemplate`; no legacy API or announcement module
   is required. Keep its original fonts, dimensions, gradients and artwork.
3. For each station board, retain its authored `Trains.GUI.List`,
   `Trains.GUI.BackgroundList` and `Time.GUI.SIGN` hierarchy. Tag the board model
   `JopStationBoard`. Set `JOPStationId` to the persisted JOP station ID (not a
   guessed display-name mapping), `JOPBoardMode` to `departures` or `arrivals`, and
   `MaxTrains` to its physical row count. Use the existing arrival board artwork
   for arrivals; captions and column headings remain authored assets.
4. Tag each individual platform-board model `JopPlatformBoard`. Set its
   `JOPStationId` and string `JOPTrack` to the corresponding public station and
   track label. Retain `Data.Front` / `Data.Back` and each field's
   `SurfaceGui.SIGN`. Track strings match exactly, including alphanumeric labels.
5. Remove `UseBoardAPI`, `UseBoardAPI_A` and `UsePlatformAPI` tags from converted
   models so the old system cannot also write their displays. Disable the old
   BoardAPI/board bootstrap in the main place when its migration is complete.
6. Publish the place and restart its live servers to load installed scripts.
   Deploying website code alone does not update Roblox scripts.

No audio, speakers or announcement triggers are installed. The typed station
read model leaves audio integration independent of rendering; future audio rules
must have their own explicit event/ordering contract.

## Display decisions

Station lists contain at most 100 upcoming/overdue services, with a two-hour
forward window. Uncompleted services from the current origin service day remain
when more than two hours overdue. Prior service days require movement/vehicle
evidence beyond the two-hour overdue window, avoiding yesterday's unoperated
trains filling a fresh day. Physical boards use their authored
row limit. Forecast order follows expected event time, including midnight. Via
stations retain timetable order. Planned clocks remain displayed beside the
confirmed/forecast delay. Actual arrivals remove arrival rows; actual departures
or later recorded stops remove completed departure rows. A forecast alone is
never treated as a confirmed departure.

A single unambiguous bound vehicle supplies physical station/track using the
shared conservative track-location helper. At that station, an unknown physical
track stays blank instead of reverting to a planned platform. Elsewhere the
EDD track, then timetable track, supplies the planned assignment. Platform boards
show the first noncancelled departure for their track. Trains physically standing
at a known track flash their departure time during the final two minutes.
All displayed services use the fixed operator label `ZSSK`.

Cancelled services remain in station lists with `Odrieknutý` in the direction
field; cancelled services never occupy platform departure displays. The existing
train window and timetable graph show the same cancellation segment/reason.
Operations dispatchers and DIS administrators can cancel/restore from the train
detail dialog without a station claim. Other EDD writes continue requiring the
live station claim. The command reuses EDD revision checks, audit history,
uniqueness and recorded-movement validation; a cancellation cannot remove an
already completed movement. A confirmed response updates the train window before
background refresh. No cancellation is optimistic.

## Ready-to-place Kolárovo package

`Workspace.JopKolarovoBoards` is the complete transferable model:

- `Boards.Departures`: five-row departure board, station `kolarovo`.
- `Boards.Arrivals`: five-row arrival board with correct arrival/origin captions.
- `Boards.Platform1`, `Platform2`, `Platform3`: double-sided displays assigned to
  string track labels `1`, `2`, `3`.
- `Runtime`: authored GUI templates, the client renderer, a complete disabled
  JopBridge prefab including Config/modules, and the local preview module.
- `Installer`: installs templates/client renderer and installs the bundled bridge
  if the destination has no JopBridge. It preserves an existing bridge; refresh
  an older bridge before testing, using the normal updater or the included prefab.

Copy the **entire model** to Workspace in the final place. You can then position
its board models independently. Keep Runtime/Installer together. The destination
still needs the ordinary bridge HTTP/Secret configuration and its saved map
reference; secrets are never embedded in the package. Existing bridge configuration
is preserved. A running server uses the installed scripts from its startup.

The package's `PreviewPlaceId` is the string `15661889648`. Only in that exact
place does Installer use local sample trains instead of the backend. In other
places it uses the real bridge. Do not change PreviewPlaceId to the final place.
Preview fixtures never run in the final place merely because this model was
copied there. The package does not contact production HTTP/MessagingService while
previewing in the disconnected testing place.

In a testing-place Play server, invoke
`workspace.JopKolarovoBoards.PreviewAction:Invoke('track-change')`, `'cancel'` or
`'clear'`; restart Play to reset. Additional preview commands `destination`,
`higher-category`, `lower-category` and `slovak-glyphs` exercise text/style transitions; `reset`
restores the initial preview without restarting Play. Fixture/installer sources are under
`roblox/PassengerBoards/`. The older isolated `JopPassengerBoardTest.Fixture`
is disabled to avoid two preview receivers writing the shared presentation folder.

The saved Kolárovo layout currently has no `PieceRecord.trackLabel` metadata.
Planned EDD/timetable assignments can still select these platform boards. To show
physical tracks once a vehicle arrives, label all relevant occupied pieces with
the correct shared track label in the station editor; no labels were guessed or
written to the saved layout as part of this package.

Verification:

```sh
node --import tsx --test src/lib/dis/__tests__/passenger-boards.test.ts
node --env-file=.env.local --import tsx scripts/verify-passenger-boards.ts
node --import tsx scripts/verify-passenger-board-bridge.ts /path/to/luau
npm run test:dis
npm run build
```

The persistence check uses real isolated Mongo records/change streams, an empty
recurring-GVD read double, and a stub publisher (no live MessagingService calls).
It verifies that idle time/heartbeat-only updates do not reread timetables or publish
board notifications, while confirmed cancellation/restoration emits events. It removes
its session, stations, timetable, diary, board revisions and activity fixtures in `finally`.
Studio checks cover authored rendering, client ticking/cycling, row reuse,
platform clearing on track changes, cancellation and empty states. Live
Open Cloud delivery still requires verification in the configured main place.

Verification limits: the DIS management dialog was covered by build/static and
Mongo service checks, but was not visually inspected in light/dark themes because
no authenticated local DIS browser session was running. `npm run test:i18n`
currently fails on pre-existing missing catalogue/attribute translations in
EddMovementAction, EddTrainEntry, GvdStopGrid, StationSelectionView and
StationRuntimeBoard; those files were not changed by this work.

## Reference display styling

Train information uses the requested opaque `#E4D70CFF` (`228, 215, 12`). Fixed
section headings, board/station captions, track-number panels and clock styling
retain their authored colors and fonts. Clocks still show 24-hour `HH:mm`.
Category cells show only the category, never the train number; train numbers
remain in the transport record for identity and reconciliation.

Train lettering reconstructs an older coarse display on 12 fixed lamp rows per
band. Five-train boards have five separated bands. Sections use fixed pitch and
big-board sections share their row's column origin; strings never resize lamps.
Long destinations page every three seconds at word boundaries. Via stations
cycle every 1.5 seconds including all pages of a long station name. UTF-8 is
handled by codepoint, including composed/decomposed Slovak accents. Explicit
bitmap source rows and diacritics replace the earlier outline-font conversion;
these are game artwork, not recovered manufacturer font ROMs.

Round-lamp and matching filled atlases are under 1024 pixels per axis. The client
uses one ImageLabel per non-space character and one faint tiled unlit grid per
field. It switches to normally filtered filled silhouettes before individual
lamps become sub-pixel; distant sampling never uses nearest-neighbour filtering.
Camera movement changes the sampling representation, not tint or transition
opacity. Actual screen resolution still limits legibility. Train panels ignore
world lighting and preserve normal occlusion and authored draw-distance limits.
See `roblox/assets/passenger-boards/README.md` for assets and verification.
Destinations/departure times use the bolder lamp pattern, intermediate stations
use the regular pattern, and higher categories use the slanted pattern.

Higher categories have a clearly visible separate red `CategoryUnderline` Frame
(`255, 0, 0`) drawn above the glyph layers and centered across the full category
field width. The higher set is SC, EC, EN, IC, Ex,
R, RR, ER, railjet/rj/rjx, RJ, IN and NJ. Os, REX, Zr and Sp remain upright without
an underline. The Ex/R versus Os grouping follows ŽSR GVD 2025/2026 §3.1
(https://tis.zsr.sk/pogvd/data_2026/zcp/rzgvd.pdf); NJ follows the premium overnight
visual treatment.

Changed train text overlaps the old and new dot patterns over five discrete
brightness steps, 65 ms each. It does not use a smooth TweenService fade.
Underlines follow the relevant pattern's brightness. Rapid updates discard the
obsolete pending target and keep at most two pattern layers. Clearing a field
steps its lamps off. Big boards keep stable display slots so row replacement,
reordering and removal animate in place without duplicate layout rows. Clock/text
updates outside the train fields preserve their authored styling and use stepped
opacity changes. Existing departure flashing remains independent.

## Shift-clock synchronization

All big-board and platform clocks use the same admin-controlled DIS session clock
(`session_clocks`), not the legacy GameClock script or the player's local timezone.
An admin offset change triggers the existing Mongo change-stream board event;
clock offset/date are part of the revision even when the displayed train rows
are otherwise unchanged. The bridge sends one atomic `ClockSample` attribute
containing seconds-of-day and the server timestamp. Clients advance that sample
with `Workspace:GetServerTimeNow()`, so ticking, midnight rollover and blinking
continue locally without clock polling or per-second server replication.

The colon is visible for one operating second and hidden for the next. Rich-text
font transparency preserves its width; only the colon blinks, without shifting
or fading the hour/minute digits. Minute/time changes retain the stepped text
transition and the clock's original font/color. Local presentation aligns to
shared half-second boundaries, keeping all faces in phase.

The disconnected Kolárovo preview supports `clock-forward` (+1 hour),
`clock-midnight` (23:59:58) and `clock-reset` in `PreviewAction`, allowing the
same receiver/rendering path to be checked without connecting the test place to
production. `reset` restores both preview trains and the initial noon clock.

## Current renderer: native text only

Train fields now use native Roblox RobotoMono text at every distance. The older
matrix/atlas styling description above is historical. No dot images, unlit grid,
asset preload or camera-dependent representation switching runs. Existing yellow
colour, category underline, paging, clock styling and stepped transitions remain.

Category underlines follow the current native text bounds rather than the whole
category field. IC, EC and SC use bold italic RobotoMono; other higher categories
use italic. Underline width refreshes after text bounds and field-size changes.
