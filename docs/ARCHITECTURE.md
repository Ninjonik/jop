# JOP Architecture Notes

This file is for AI agents and human contributors who need a fast, reliable map of the project.

It describes:

- the core tile catalog and state model
- how editor state works
- how runtime state works
- how data is stored in MongoDB
- how stations in a session relate to each other
- where mutations are allowed to happen

It is intentionally practical rather than exhaustive.

## 1. Project Shape

The monorepo has two independently runnable applications: `apps/api` contains
the Next API-only application and its custom Socket.IO server; `apps/spa`
contains the Vite/React Router entry point and Tauri 2 desktop bundle. Shared
React screens/assets live in `src/app`, reusable client/domain code in `src/lib`,
and backend services/repositories in `src/lib/server`. No Next renderer runs in
the browser or desktop app. `src/lib/navigation.tsx` and `src/lib/link.tsx` adapt
the screens' navigation to React Router.

`src/lib/api-client.ts` owns the optional public API origin. All browser HTTP
commands and Socket.IO connections use this boundary. Web builds may use the
same origin; desktop builds target the hosted API. The API custom server serves
the built web SPA when deployed together, with a client-route fallback. Vite's
development proxy is only for development. Configure `SPA_ORIGIN` for separate
web OAuth returns and `CORS_ORIGINS` for additional approved clients.

Desktop sign-in opens the system browser and returns through `jop-dis` with a
short-lived login nonce and one-time Appwrite token. The frontend accepts only
a matching unexpired locally initiated attempt. Native save dialogs preserve
station/schema/attachment downloads, and macOS declares microphone use. Tauri
contains the renderer only: MongoDB, delayed actions, Roblox calls, authorization
and canonical state remain in the hosted API.

The app is entered through DIS, which embeds the existing station tools:

- `/`
  Redirects to `/dis`.
- `/dis`
  Dispatcher portal, live session entry, shifts, staff, documents, and GVD authoring.
  The portal requires an Appwrite account and persisted profile; login and OAuth completion remain public.
- `/map` and `/linker`
  Station/topology management and linking, opened inside DIS alongside the station editor.
- `/editor`
  Layout authoring tool. This is the only place where layout is edited directly in the browser.
- `/runtime/[sessionId]/[stationId]`
  Runtime view for one persisted station.
- `/mock`
  Mock session simulator. Used to create stations, import station JSON, and define inter-station lineblock links.

Important rule:

- Editor mode is local-authoring-first.
- Runtime mode is backend-owned.
- Mock mode is session simulation and topology setup.

### Interface languages

- `src/lib/i18n/messages.json` contains Slovak and English application copy, including railway terminology and known operating errors.
- `src/lib/i18n/translate.ts` is the pure translation boundary. Template parameters preserve station names, numbers and other supplied values. Existing server error messages and retained notices are translated when displayed.
- `src/lib/i18n/client.tsx` owns the browser language preference (`dis-language` in local storage). `useLocale()` subscribes UI components without remounting them, preserving unsaved layouts and chat drafts. Storage events synchronise other tabs and embedded tools. Slovak is the default and server-rendered language.
- The selector sits beside the DIS theme control and is also available before sign-in. Dates and numbers follow the selected locale; canonical railway times remain in the existing Bratislava timezone.
- Translate presentation labels only. Persisted roles, category codes, commands, station identifiers, user documents, notes, messages and tile artwork remain unchanged. Every translated select option must have an explicit canonical `value`.
- Run `npm run test:i18n` to check static UI copy, catalogue completeness, placeholders, railway terms and error interpolation.

## 2. Source Of Truth

There are two different state ownership models in this repo.

### Editor mode

Editor mode uses local React state as the editable source of truth.

Main file:

- `src/app/components/editor/StationEditorClient.tsx`

The editor:

- creates and mutates `EditorState` locally
- exports/imports station JSON
- allows placement, deletion, rotation, mirroring, text edits, and local piece-to-piece connections

This is intentionally mutable UI state because the editor is an authoring tool.

### Runtime mode

Runtime mode does not own canonical state in the browser.

Main files:

- `src/app/components/runtime/RuntimeStationClient.tsx`
- `src/app/components/runtime/StationRuntimeBoard.tsx`

Runtime flow:

1. client fetches station snapshot from backend
2. client subscribes to Socket.IO station snapshots over WebSocket
3. backend changes MongoDB first
4. the custom server observes the MongoDB change stream
5. the custom server pushes the full station snapshot to the subscribed station room
6. client replaces local snapshot with the latest backend snapshot

The runtime client should be treated as a read model for canonical state.

## 3. Core Station Layout Model

The core station representation is shared across editor export/import, persistence, and runtime rendering.

Main file:

- `src/lib/station/layout.ts`

The central type is:

```ts
type StationLayout = {
  width: number;
  height: number;
  pieces: Record<string, PieceRecord>;
  map: GridCellRef[][];
  connections: Record<string, string>;
};
```

This model has three distinct parts:

- `map`
  2D matrix of occupied cells
- `pieces`
  record of actual piece objects and their current per-piece state
- `connections`
  intra-station logical links between specific piece endpoints

Important rule:

- `layout.connections` is only for links inside one station layout.
- It is not used for inter-station topology.

## 4. What A Cell Stores

Each grid cell stores a string ref:

```ts
type GridCellRef = `${string}.${number}`;
```

Example:

- `abc123.0`
- `abc123.1`

Meaning:

- the left side is the piece id
- the right side is the part index within a multi-cell piece

Helpers for this live in:

- `src/lib/station/layout.ts`

Key helpers:

- `parseCellRef`
- `getRenderablePieces`
- `getPieceCells`
- `placePieceAt`

## 5. Piece State

A piece record looks like this:

```ts
type PieceRecord = {
  type: string;
  rotation: 0 | 180;
  mirrored: boolean;
  state: {
    groups: Record<string, GroupSelection>;
    texts: Record<string, string>;
  };
};
```

A piece contains:

- tile type key
- orientation
- state-group selections
- text overrides

This lets the same tile definition render differently depending on runtime/editor state.

## 6. Tile Catalog And Rendering

The tile catalog is the static domain definition for every supported tile.

Main file:

- `src/app/data/tiles.ts`

This file defines:

- `tiles`
  the tile catalog
- `stateGroups`
  the shared state-group registry

Each tile entry can define:

- component SVG
- footprint size
- used cells
- traversable states
- supported state groups
- static style variables
- text slots

`singleMegaSwitch` and `singleMegaSwitchNoOcp` are the 3×4 extra-long single-switch
artwork (six occupied board cells). They retain the single-extended switch's
one `main` motor and branch states; only their footprint and route endpoints
differ. The NOOCP version uses the same route geometry without occupation lamps.
Roblox `Diagonal` (`t`) reports are normalized to `blTtr` for both long variants.

Station edges without an inter-station lineblock pairing operate without TZZ:
entrance/departure route setting does not require lineblock consent. An unpaired
RPB/AH panel may remain in the drawing; `withoutTzz` is derived from session
topology in the premain projection. Existing paired blocks retain all consent,
occupation and detector requirements. This does not invent telephone reports
or change the EDD's telephone-working records.

Important rule:

- `tiles.ts` is static tile metadata, not per-station mutable state.

### State groups

`stateGroups` defines reusable visual state categories such as:

- `signal`
- `occupation`
- `switch`
- `lineblock`

Tile state helpers live in:

- `src/lib/station/tile-state.ts`

Tile type definitions live in:

- `src/lib/station/tile-types.ts`

Rendering components use these via:

- `src/app/components/tiles/TileSvg.tsx`
- `src/app/components/tiles/tile-rendering.ts`
- `src/app/components/tiles/tile-catalog.ts`

Those `src/app/components/tiles/*` modules are currently thin wrappers around the shared domain layer.

## 7. Editor Export / Import Shape

The editor exports the in-memory `EditorState`.

Important detail:

- `EditorState` is just the shared `StationLayout` type aliased for editor use.

See:

- `src/app/components/editor/types.ts`

That means station JSON exported from the editor is directly consumable by:

- mock station import
- persisted station creation

This is intentional. The project avoids a second parallel layout shape.

## 8. Intra-Station Connections

There are two distinct concepts named "connections" in the project. Do not mix them up.

### A. Layout connections

Stored in:

- `StationLayout.connections`

Used for:

- piece endpoint links inside one station
- currently used mainly for switch ↔ switch-button editor/runtime relationships

Editor logic for these lives mostly in:

- `src/app/components/editor/StationEditorClient.tsx`
- `src/lib/station/layout.ts`

### B. Inter-station links

Stored in:

- `SessionDocument.topology.lineblockLinks`

Used for:

- linking lineblock pieces between different stations in the same session

These are session topology, not station layout.

## 9. Session / Station Persistence Model

Main file:

- `src/lib/station/domain.ts`

### Session document

```ts
type SessionDocument = {
  _id: string;
  createdAt: string;
  updatedAt: string;
  status: 'active' | 'closed';
  mockMode: true;
  topology: {
    lineblockLinks: Record<string, SessionLineblockLink>;
  };
  runtime: {
    trains: Record<string, MockTrain>;
    lineblocks: Record<string, SessionLineblockRuntimeState>;
  };
};
```

### Station document

```ts
type StationDocument = {
  _id: string;
  sessionId: string;
  stationId: string;
  revision: number;
  layout: StationLayout;
  runtime: {
    pendingActions: Record<string, PendingAction>;
    activeTrainRoutes: Record<string, ActiveTrainRoute>;
    switchAlignments: Record<string, PhysicalSwitchAlignment>;
  };
  createdAt: string;
  updatedAt: string;
};
```

### Historical action document

```ts
type StationActionLogDocument = {
  _id: string;
  sessionId: string;
  stationId: string;
  actionId: string;
  type: string;
  status: 'completed' | 'failed' | 'cancelled';
  ...
};
```

Mongo collections are accessed via:

- `src/lib/server/repositories/session-repository.ts`
- `src/lib/server/repositories/station-repository.ts`
- `src/lib/server/repositories/station-action-log-repository.ts`

## 10. Inter-Station Topology

Inter-station links are stored at the session level.

Type:

```ts
type SessionLineblockLink = {
  id: string;
  sessionId: string;
  a: {
    stationId: string;
    pieceId: string;
  };
  b: {
    stationId: string;
    pieceId: string;
  };
  createdAt: string;
};
```

Current meaning:

- one link connects one lineblock piece in station A to one lineblock piece in station B

Current limitation:

- the link stores only `stationId` and `pieceId`
- it does not yet model sub-endpoints, directions, or richer signaling semantics

Current creation path:

- mock UI posts to `POST /api/sessions/[sessionId]/lineblock-links`
- service validates both referenced stations exist
- service validates both referenced pieces are `lineblock`
- session topology is updated in Mongo

Relevant files:

- `apps/api/src/app/api/sessions/[sessionId]/lineblock-links/route.ts`
- `src/lib/server/services/station-service.ts`

## 11. Mutation Rules

This is the most important section for future agents.

### Allowed direct browser mutations

Allowed only in editor mode:

- placing/removing pieces
- rotation/mirroring
- text editing
- local endpoint connections
- board resize/reset

These all happen inside:

- `src/app/components/editor/StationEditorClient.tsx`

### Disallowed direct browser mutations

Disallowed in runtime mode:

- mutating persisted station layout directly
- patching canonical station state locally
- inventing backend results optimistically

Runtime must go through backend routes/services first.

### Backend-owned mutations

Backend-owned changes should happen through:

- route handler
- validation
- service layer
- Mongo write
- MongoDB change-stream observation
- Socket.IO snapshot propagation

Not through:

- ad hoc React state patches
- raw client-side document edits

## 12. Command / Pending Action Model

Pending actions are stored inside the station document while active.

Type:

```ts
type PendingAction = {
  id: string;
  type: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  sessionId: string;
  stationId: string;
  issuedAt: string;
  startedAt: string | null;
  dueAt: string | null;
  finishedAt: string | null;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
  };
};
```

Current implemented vertical slice:

- `switch:set-position`

Switch-button behavior:

- runtime users operate the switch-button tile directly
- switch buttons resolve their switch and `main`/`upper`/`lower` motor through `layout.connections`
- left/right setting takes three seconds and is persisted as an active action
- setting actions are recovered from persisted `dueAt` when the station is loaded
- returning a fixed handle to neutral is instant and retains physical motor alignment
- fixed button positions constrain route search; neutral buttons may be overridden by routes
- reserved or occupied switch sections cannot be manually operated
- crossover switches use one physical control slot and one switch-button link
- the extended switch persists four motor combinations but exposes only its three connected traversals

Current implementation files:

- `apps/api/src/app/api/stations/[sessionId]/[stationId]/commands/switch-set-position/route.ts`
- `src/lib/server/services/station-service.ts`

Lifecycle:

1. backend adds pending action to station doc
2. station revision increments
3. snapshot is published
4. delayed completion logic runs
5. station layout/runtime is updated
6. finished action is removed from active pending state
7. action is archived to `station_actions`
8. updated snapshot is published

## 13. Realtime Flow

Realtime uses full snapshots over Socket.IO WebSockets.

Main files:

- `apps/api/server.ts`
- `src/lib/station/realtime.ts`
- `src/app/components/runtime/RuntimeStationClient.tsx`

Behavior:

- the custom Next.js server owns Socket.IO and one MongoDB `stations` change stream
- clients subscribe to one station room using validated `sessionId` and `stationId`
- MongoDB writes are observed with `fullDocument: 'updateLookup'`
- the server sends validated full station snapshots
- clients replace their local copy
- Socket.IO reconnects automatically and the server sends the current snapshot on every subscription
- no granular patch syncing yet

This is deliberate. The system currently prefers simple, explicit snapshot replacement.

## 14. Mock Mode

Mock mode is not just a test page anymore. It is the current session simulator.

Main file:

- `src/app/components/mock/MockControlClient.tsx`

Current responsibilities:

- create a mock session
- add demo stations
- import station JSON into that session
- list stations in the session
- inspect lineblock pieces by station
- create inter-station lineblock links
- show outbound mock adapter calls
- create, place, move, and remove session-wide mock trains

Supporting routes:

- `POST /api/sessions/mock`
- `GET /api/sessions/[sessionId]`
- `GET /api/sessions/[sessionId]/stations`
- `POST /api/sessions/[sessionId]/lineblock-links`
- `POST /api/stations`

## 15. Mock Trains

Mock trains live in `SessionDocument.runtime.trains`, not in a browser and not
inside one station. A train can occupy sensors in more than one station while
crossing an inter-station lineblock.

Movement rules:

- the selected spawn sensor is the train front
- the remaining simulated sensor length is placed behind the front
- movement requires an active reserved route; call-on movement is not implemented
- each traversed tile takes two seconds
- tiles without occupation sensors consume time but do not change the board
- occupied sensor overlays are derived server-side into station snapshots
- a route reservation returns to normal after the train's rear clears that sensor
- trains stop at the last sensor before a terminal departure/shunt control
- passed signals return to danger
- physical switch traversal alignment remains persisted after route cancellation
- ordinary odhlaska is enabled when the train front reaches the receiving
  destination track; mock crossings retain that track sensor in `lineblockTransit`
- registered Roblox crossings live on the existing `gsm_r_vehicles` record,
  outside the replaceable radio binding. The stable sensor ID and existing measured
  front/contact location resolve arrival on a receiving-side occupation section,
  independently of operational track labels; GVD membership and a surviving
  entrance route are not required. Boundary geometry defaults and optional
  explicit detector groups are described in `docs/JUNCTION-DETECTION.md`
- identity-only occupation reports also evaluate arrival, without replaying route
  release or axle-counter transitions; AH retains its existing automatic behavior

Ordinary odhlaska acknowledges one arrival. Registered Roblox release eligibility
requires positive rear-clearance reports at both ends, separately from front
arrival. Registered trains have independent pending crossings per block: another unresolved crossing keeps both endpoints receiving/sending.
If physical occupation remains outside either linked entrance signal, the block also
stays held until that occupation clears. Ending a driver claim or deregistering a
radio never clears its crossing. Unidentified/disappeared trains require recovery;
there is no timeout that assumes arrival. Double right-click on an ordinary block
opens a confirmation for the explicit, logged emergency reset of both endpoints,
consent and pending crossings; physical occupation and routes are preserved.
Odhlaska availability publishes a token through the existing approach bell, using
the existing sound and autoplay recovery. Otherwise the endpoints return to
receivingFree/sendingFree. The interstation section extends from
each entrance outward toward its linked premain and onward to the layout edge.
Entrance routes do not require lineblock consent; departure routes still do.
Verify registered arrivals, repeated reports, recovery and both endpoints with
`node --env-file=.env.local --import tsx scripts/verify-lineblock-arrival.ts`.

Active routes persist an ordered `path`. `reservedOccupations` is intentionally
not used as a movement path because it is an unordered visual aggregation.

Block and entry signals use explicit `danger` as their inactive state; layout
normalization maps their legacy signal `default` selections to `danger`. Other
signal families retain their existing inactive representations.

Occupancy reports do not run interrupted-route/intrusion detection or cancel routes on that basis. Normal signal passage, occupied-track interlocking, reservation release and explicit route cancellation remain in place. The regression surface is `node --env-file=.env.local --import tsx scripts/verify-route-occupation.ts`.

Predhláška plays its recording once for each new notification, without a floating notice or mute toolbar. Duplicate snapshots and later clicks do not replay it; blocked playback retries on a user gesture. The separate RPB arrival/odhláška prompt retains its existing acknowledgement behaviour. AH button hit areas have no mouse-hover border; keyboard focus remains visible.

An entered route may retain reservations under a train while a newer route uses
the same source control. Source cancellation prefers the route whose starting
signal has not been passed; the retained route keeps its occupied reservations.
A passed starting signal also stops applying that route's turnout speed to a
new route from the same signal. Cancellation completion rechecks both physical
and mock occupancy before releasing reservations. Verify with
`node --env-file=.env.local --import tsx scripts/verify-route-source-cancellation.ts`
and `scripts/verify-signal-resolution.ts`.

Train mock routes:

- `POST /api/sessions/[sessionId]/trains`
- `POST /api/sessions/[sessionId]/trains/[trainId]/move`
- `DELETE /api/sessions/[sessionId]/trains/[trainId]`

## 16. Runtime Rendering

Runtime rendering is based on persisted station snapshots.

Main files:

- `src/app/components/runtime/RuntimeStationClient.tsx`
- `src/app/components/runtime/StationRuntimeBoard.tsx`

Current runtime page behavior:

- fetch snapshot
- subscribe through Socket.IO over WebSocket
- render board
- display pending actions
- operate lineblocks, route controls, and connected switch buttons through backend commands

## 17. Serialization Boundaries

The code tries to keep serialization explicit.

Helpers:

- `serializeStationLayout`
- `deserializeStationLayout`

Location:

- `src/lib/station/domain.ts`

Use these when moving layout data between:

- editor/export JSON
- API payloads
- Mongo persistence
- runtime in-memory layout logic

Do not scatter ad hoc object spreads for persisted layout conversion if a shared helper can be used.

## 18. Files To Read First

If you need to change the system, these are the best entry points.

For tile/domain shape:

- `src/app/data/tiles.ts`
- `src/lib/station/layout.ts`
- `src/lib/station/tile-state.ts`
- `src/lib/station/domain.ts`

For editor behavior:

- `src/app/components/editor/StationEditorClient.tsx`

For runtime behavior:

- `src/app/components/runtime/RuntimeStationClient.tsx`
- `src/app/components/runtime/StationRuntimeBoard.tsx`

For mock session simulation:

- `src/app/components/mock/MockControlClient.tsx`

For backend state changes:

- `src/lib/server/services/station-service.ts`
- `apps/api/src/app/api/stations/*`
- `apps/api/src/app/api/sessions/*`

## 19. Common Pitfalls

- Do not confuse `layout.connections` with `session.topology.lineblockLinks`.
- Do not introduce a second station layout shape unless absolutely necessary.
- Do not make runtime React state the canonical source of truth.
- Do not mutate persisted runtime state only in the browser.
- Do not reimplement tile orientation/state logic separately from `src/lib/station/*`.
- Do not assume inter-station links are directional yet.
- Do not assume lineblock links currently model terminal-side detail.
- Do not store trains in one station document; train occupancy can span stations.
- Do not use unordered route reservations as a train movement path.

## 20. Roblox Runtime Adapter

Mock and Roblox runtime integrations implement the same interpreter boundary. Domain services persist
canonical session/station state and emit a `session:changed` invalidation only after the write. The mock
interpreter records that event for inspection. The Roblox interpreter publishes the same small event to
the configured Open Cloud MessagingService topic.

MessagingService is not a state store and its 1 KiB messages are best-effort. A matching Roblox server
filters notifications by `game.JobId` (the JOP `sessionId`) and fetches a complete physical-state
projection over authenticated HTTPS. Registration returns the initial projection, and periodic fetching
repairs missed notifications.

`/map` can save a complete `SessionSchemaDocument` to `roblox_place_templates`, keyed by Roblox
`UniverseId` and `PlaceId`. On registration, a new JobId session is instantiated from that template. Tile links in Roblox
use a child `JOPPieceLinks` `StringValue` containing JSON `{ stationId, pieceId }` pairs, so one Instance can
represent multiple JOP tiles without relying on globally unique piece IDs.

Roblox occupation events persist in `SessionDocument.runtime.physicalOccupations`. An optional
`traversalState` records the occupied traversal through a switch or crossover. Both mock train
sensors and physical occupations feed the same server-side station visual projection and
availability rules.

Relevant files:

- `src/lib/server/roblox/runtime-interpreter.ts`
- `src/lib/server/roblox/roblox-open-cloud-port.ts`
- `apps/api/src/app/api/roblox/*`
- `src/lib/server/repositories/place-template-repository.ts`
- `roblox/ServerScriptService/JopBridge/*`

The Roblox bridge sends heartbeats every 20 seconds against the backend's
60-second liveness timeout.

Session liveness is derived from heartbeats, independently of the last persisted
status. A server-owned sweep runs every 20 seconds, marks Roblox sessions inactive
after 60 seconds without a heartbeat, and deletes them and their session-owned
records transactionally after 120 seconds. A heartbeat during the grace period
restores active status. Missing legacy heartbeats use creation time for expiry;
mock sessions and reusable templates are not expired.

Session list reads project only session metadata and station IDs for sessions
with recent heartbeats. DIS network reads first select the requested universe
and place, then fetch only those sessions' public station track types and labels
using a Mongo projection. They do not transfer full layouts or runtime state.

DIS GET read models share a URL-keyed browser cache and one in-flight request
and polling schedule per resource. Hidden workspaces pause their read consumers
without unmounting drafts, voice connections, or ownership controls. Successful
writes update the shared read model or invalidate its dependent resources; old
requests cannot overwrite confirmed writes. Reads abort on timeout or loss of
their last active consumer. Logout clears the browser cache.

Appwrite realtime subscriptions invalidate dependent Appwrite read models.
An authenticated `/dis-resources` Socket.IO namespace publishes collection-only
Mongo invalidations; it does not transport database records or grant access.
Reconnect invalidates reads, and rarely changed resources retain a 60-second
recovery recheck for unavailable/missed realtime events. Dynamic operational
reads keep their existing intervals. The invalidation stream excludes routine
station snapshots and heartbeat updates and never fetches full documents.

Layout-derived station IDs and track summaries are cached lazily by session,
invalidated on station creation, removal, layout replacement, and session expiry.
Canonical runtime snapshots are never cached for command validation. Timetable
definitions are cached separately from live train/EDD data, with small revision
reads detecting edits (including direct database edits) before reuse. Legacy
Mongo ObjectIds are preserved for conditional writes. Driver and traffic polling
can request live-only responses; their static catalogues load independently.

MessagingService invalidations trigger delta queue
fetches; a 10-second delta poll recovers missed notifications without periodic
full snapshots. Report batches are serialized per channel and failed batches
do not overwrite newer queued sensor transitions. See `roblox/README.md` for
deployment, source refresh, diagnostics, and executable protocol checks.

## 21. Short Summary

If you only remember five things, remember these:

1. `tiles.ts` defines static tile metadata and visual state capabilities.
2. `StationLayout` is the shared station shape used by editor, persistence, and runtime.
3. Editor mode mutates local layout state directly; runtime mode must not.
4. Persisted runtime stations live in Mongo and are pushed to clients as full snapshots.
5. Inter-station links live on the session document, not inside a station layout.

## 22. DIS persistence and workflows

The station manager uses `src/lib/station/network-layout.ts` to arrange station
previews from persisted inter-station links on one scrollable canvas. Isolated
stations appear below connected components. These coordinates are display-only;
they do not change tile placement, topology, or railway traversal. The editor
and Roblox linker share Aero controls while retaining their existing tile rendering.
`src/lib/server/roblox/place-names.ts` resolves Roblox names for both DIS and the
manager; numeric Roblox identifiers remain transport/persistence details.

DIS profiles, shifts, bookings, timetables, EDD, radio messages, and documents
use Appwrite. Browsers authenticate with their Appwrite session and send a
short-lived JWT to explicit `/api/dis/*` routes. The server verifies the account
and persisted profile before applying role checks. Staff assessments cannot
change a Roblox-derived role. Missing profiles never grant fallback permissions.
Runtime station commands and snapshots retain the MongoDB ownership described above.

The portal selects one `sessionId` / `stationId` pair for EDD, TPV, radio, and the
station pult. `/api/dis/jop-data` loads active Mongo sessions through the shared
Mongo client. Station identity never uses the composite Mongo document ID.
Runtime, simulation, editor, map manager and linker render directly inside DIS's
React tree. Authoring tools have a scoped navigation context for their URL
parameters and links, so they retain the portal, theme and local downloads
without nested iframe applications. They can also open in a separate browser
tab or native tool window.

`src/lib/dis/timetable.ts` owns clock validation, midnight unfolding, dwell, and
conflict calculation. GVD is a recurring daily plan of less than 24 hours. It
checks overlaps on the same named station track, with at least one minute for
an instantaneous stop. Concurrent use of an adjacent station pair is a capacity
warning, because the model does not define track multiplicity or headway limits.
No platform lengths or distances are inferred from tile counts. GVD does not
operate railway routes, signals, or lineblocks.

EDD automatically materializes only the selected station's timetable stops when
the journal is loaded. Deterministic document IDs make repeated loads idempotent;
existing IDs are skipped, and recorded actual times are never overwritten.
The legacy explicit import API reuses the same materialization function.
Arrival and departure are explicit server commands with validated transitions;
failed writes never appear successful locally. EDD odhlaska is intentionally
absent: real odhlaska belongs to the existing lineblock command on the pult.
TPV draws saved GVD paths and actual EDD points, with schematic station spacing.
Arrival/departure dialogs default to the current Europe/Bratislava time and send
an explicit validated HH:mm value; the server stores that chosen time and
calculates delay from it. Older API callers without a time retain the server-now
default. Radio recipient autocomplete lists visible stations, GVD trains and
current driver train labels, with manual recipient entry retained.

Radio is a persisted session-scoped text log, refreshed every three seconds.
An urgent flag requires dispatcher-manager/admin rights. It is not a Roblox
voice transmission or a canonical interlocking command. Documents support
persisted drafts, publication, GFM Markdown, and authenticated Appwrite Storage
attachments (images, PDF, Office documents, text, and ZIP, up to 10 MB). The shared
Markdown renderer handles both live editing previews and published documents.
PDF/image previews use authenticated blob URLs. PPTX and DOCX previews extract
text locally with bounded ZIP decompression; original Office layout is available
in the downloaded file. No external viewer receives private attachments.
No sample traffic, radio conversations, or operating regulations are seeded
automatically. The explicitly requested sample GVD is created by
`scripts/create-sample-gvd.ts --apply`, never by app startup or schema setup.

The separate DIS communication dock provides live station-to-station and
station-to-driver conversations. `src/lib/server/dis/chat.ts` validates active
session membership of stations and the sender's role/identity, then persists
messages in MongoDB `session_chat_messages`. The `/chat` Socket.IO namespace
authenticates Appwrite JWTs and subscribes each client to one station inbox or
its own driver inbox. A MongoDB insert change stream publishes saved messages
to the sender/recipient rooms; reconnects reload the last 200 inbox messages.
Station inboxes require the exclusive station claim described in section 26. Drivers cannot subscribe or
send as another driver or as a station. Contacts expose names, not full staff
profiles. Station contact lists include only eligible drivers with a selected
train in the same session; train selection/finish changes refresh inbox snapshots
without resubscribing or interrupting voice. Message IDs deduplicate retried sends, and clients merge history/live
events by persisted ID. This web chat does not operate interlocking commands
or replace the existing radio order journal. It does not add Roblox in-game UI.
Every inbox also joins the session's global channel (`session:all`). Global
messages are visible to every station/driver in that session, while direct
conversations retain their inbox restrictions. Chat alone uses local optimistic
messages with sending/failed states; the persisted `clientMessageId` reconciles
HTTP confirmations, WebSocket delivery, reconnect history, and explicit retries.
This exception does not permit optimistic railway/runtime state changes. The dock
opens contacts as closable local conversation tabs, retaining a separate draft
per tab; closing a tab does not delete messages or terminate an active call.
Incoming calls open the caller's conversation even when the dock is collapsed.

`Môj vlak` is the DIS driver dashboard. The server persists the current train per
session/user in MongoDB `session_driver_trains`, separately from runtime trains.
A selected GVD preset supplies an explicit timetable ID and number; operating
category (including `Pos`) is independent. Custom numbers have no timetable ID
and never bind by number alone. Consist length, tonnage, wagons and destination
are descriptive metadata, not movement commands. Timetable stops support notes
and an optional track; unknown tracks do not produce invented same-track conflicts.
GVD next-leg references must point to another saved train in the same location;
the dashboard offers that train as an explicit next selection.

`src/lib/station/visibility.ts` identifies the exact internal helper station
`inter`. Normal station lists, contacts, authoring choices and driver schedules
hide it. Its persisted layout, topology, runtime derivation and direct debug
URLs remain intact; never filter it out of saved/exported railway schemas.

Shifts last 150 minutes, including midnight rollover. Registrations use
`shift_bookings` with `assignedRole`, `assignedLocation`, and `attendance`.
A deterministic per-user/per-shift ID prevents duplicate registrations. Managers
start/complete/cancel shifts and record attendance. A strike attendance marker
and a personnel assessment are separate explicit records; marking attendance
does not silently increment a person's disciplinary total.

Shift planning is owned by `src/lib/server/dis/shift-planning.ts`. The optional
`shifts.planJson` contains a validated snapshot of the selected location, its
participating stations, selected train timetables, and station/driver assignments.
Existing shifts without a plan normalize to `plan: null`. Managers select trains
from the location's saved GVD before starting a shift; later GVD edits do not
change its snapshot. Re-selecting GVD preserves assignments only for retained
targets in the same location. Assignments can change during an active shift,
but completed/cancelled shifts are read-only. Staff eligibility is checked on
the server. A dispatcher has one station; a driver may have multiple trains.
This staffing plan is separate from self-registration preferences and attendance
in `shift_bookings`; it does not change runtime station ownership or train state.

See `docs/DIS.md` for setup, access policy migration, and verification commands.

## 23. Voice calls

The communication dock uses the authenticated `/chat` socket for transient,
session-scoped one-to-one call signalling. Calls ring claimed station or
driver voice terminals, time out after 45 seconds, and end on disconnect. An accepted
call receives short-lived, room-scoped LiveKit tokens; room names start with
`_jop_`. The custom server owns call state, so restarting it ends calls. Station
inboxes may have multiple listeners; the first to answer receives the call.
Voice is not persisted and does not change railway state. The browser needs
microphone permission and may require a user interaction before playing audio.
Station calls use local telephone bell and handset recordings; calls involving
drivers use generated radio-style alerts and a mild receive-side audio filter.
LiveKit's original audio remains the fallback until processed audio is detected,
and is restored if the processor stops producing sound. Microphone and incoming
track meters do not publish or play additional audio. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and
`LIVEKIT_API_SECRET` on the custom server. The browser-facing URL must support
secure WebSockets when the application uses HTTPS.

## 24. Roblox GSM-R registration

`gsm_r_vehicles` stores one revisioned registration per session/physical vehicle
sensor. `GsmRController` groups all Roblox radios by VehicleSensorLink's exact
Instance and mirrors their complete input/display state. Only confirmed HTTP
responses update registration. The GSM-R API validates the server-observed
Roblox driver against a linked DIS profile and matching selected GVD timetable;
its binding captures explicit timetable identity and operating category.
Mongo unique partial indexes arbitrate train/function and driver ownership, and
compare-and-set revisions protect against stale commands. This registry is
separate from mock movement. Its stable sensor identity joins physical
occupations to station train labels. See `docs/GSM-R.md` for installation,
controls, lifecycle, adaptations and verification.

Personnel callsigns use stable numbers 001–999 reserved uniquely by user in
MongoDB `personnel_callsigns` and written to Appwrite profiles. Login, import
and Personnel repair legacy suffix collisions. GSM-R accepts only the three
numeric callsign digits and verifies them against the clicking player’s linked
profile; persisted `binding.driverId` retains its Roblox identity meaning for
existing registrations, with optional `driverCallsign` for the entered number.

DIS currently enables `singlePlaceSessionMode` in
`src/lib/dis/operating-mode.ts`: it selects the default place and sole live
session automatically, hides the place/session ribbon and manual refresh, and
keeps background polling. Historical sessions are excluded from automatic
selection. Set the flag to false to restore the existing selectors and refresh
controls without changing the underlying multi-place/session APIs.

GSM-R train identification now extends physical occupation reports with an
optional list of vehicle sensor UUIDs and measured position along travel.
Identity-only updates never replay axle-counter transitions or route progress.
`src/lib/station/physical-trains.ts` owns frontmost-section selection; station
documents persist `runtime.physicalTrainLabels`, with legacy normalization.
The station change stream distributes labels in whole snapshots. Runtime
clients expose train identification as optional hover tooltips on occupied tiles;
the browser preference defaults to off. Driver dashboards join the same contacts
to the confirmed radio registration and display the current station. GVD is
the category authority; numbers absent from GVD receive Pos. Custom selections
remain without a timetable identity unless one was explicitly selected.

## 25. Browser voice terminal and GSM-R call synchronization

`src/lib/server/dis/radio-calls.ts` owns transient call/broadcast lifecycle in
one custom-server process. Each DIS user claims one authenticated `/chat`
socket as their voice terminal. The first ready communication tab requests a
claim automatically; later tabs never take over an existing owner. A compact
headset indicator in the caption exposes status/help on hover or focus and
manual claim/release on click. Automatic claims do not open the microphone.
Mongo `radio_terminals` arbitrates claims
atomically and persists the twenty-second lease plus a credential-free read
model for every browser tab and Roblox. Server heartbeat challenges every five
seconds keep a claimed background tab alive. Disconnect, explicit release or
lease expiry ends its normal call and originating broadcasts. A server restart
ends active audio rather than attempting to restore media transports.

Normal calls allow one partner, with first-answer-wins for a station's several
claimed staff terminals. Emergencies are separate LiveKit rooms: only the
originator receives microphone publishing grants; listeners receive no publishing
permission. Incoming broadcasts can coexist with a normal call and with each
other. Starting a broadcast ends the originator's normal call. Session scope
captures every claimed terminal in that session. Station scope captures that
station's dispatchers and physically located registered drivers. Its audience
is frozen at start, survives movement, and can resume after a listener changes
tabs. Originators toggle their broadcasts off explicitly. Media-room cleanup
runs outside the serialized signalling queue, with retry on service failure.

Roblox `radio-action` HTTP commands enter Mongo `radio_control_commands` with a
UUID idempotency key and ten-second deadline. The custom server consumes them,
revalidates the current vehicle binding and live session, and invokes the same
call service as browser controls. The one-second GSM-R GET poll returns zone,
terminal availability, normal call state and emergency summaries without tokens.
`physicalVehicleStation` is the shared location authority for driver status,
local dispatcher routing, emergency audiences and the zone display. It filters
inter out before comparing stations; one normal station wins even without
direction, while overlaps of normal stations use the measured frontmost
contact. Missing candidate measurements or equally frontmost stations resolve
to unknown rather than a name-based tie-break. Inter alone has no local
dispatcher and retains display code 00. Physical inter occupancy remains intact. `radio_station_zones`
persists station codes by universe/place/station; inter is 00 and unknown is --.
See `docs/GSM-R.md` for installation and controls.

Browser audio/display preferences are owned by `src/lib/dis/browser-settings.ts`
and the DIS Settings section. They are local preferences, not railway state.
Microphone and speaker selection, echo/noise processing, receive volume and radio
filter changes apply to voice media; each active call/broadcast has its own local
receive volume. Radio processing keeps the original LiveKit audio element
attached and playing silently while a second element plays the processed stream;
replacing the original stream can stall Chromium's remote audio decoder. Only
one output is audible, and both follow the chosen speaker and volume. RADIOSTOP
shows actual published-microphone and received-track meters; the server's
broadcast summary alone is not evidence that the microphone is connected.
Microphone tests stay local
and release their tracks when stopped or when leaving Settings.

## 26. Operating workspace, lines and exclusive control

DIS opens with an authorized working-position selection (administration,
signaller, driver/train crew). Choosing a position never grants a new role.
Support ranks have no vehicle-maintenance or consist-management subsystem.
Operations dispatchers may author GVD and session trains; relations managers
may publish communication announcements. Department heads and executives retain
administrator access. New v6.5 role names without supplied numerical ranks are
matched by exact name and a positive, server-observed group rank; legacy mappings
retain their exact rank checks. Run `npm run dis:setup` to extend existing Appwrite
profile role enums before admitting profiles with the additional roles.

`railway_lines` stores named, ordered lines per universe/place, referencing only
real public stations from the saved place template. The GVD line editor owns this
catalogue. Station entry groups stations by these lines and keeps unassigned
stations visible. TPV uses line order for schematic spacing, optional end points,
station selection/highlighting, and a train detail dialog. It loads EDD reports
for the entire session rather than just the currently selected station.

`session_station_claims` arbitrates exclusive station ownership atomically by
session/station. One signaller may hold several stations and switch using tabs.
Runtime Roblox commands, EDD writes, station communication, and reminder writes
require a live claim. Mock commands retain their isolated simulator behavior.
Command actor identity comes from the authenticated profile. Administrators
claim stations through the same process; there is no silent forced takeover.

Station and train selection leases last 60 seconds. The existing authenticated
`radio:heartbeat-request` / `radio:heartbeat` exchange runs once every five seconds
and renews both operation leases and the existing 20-second voice terminal
lease. It works even without voice configuration or microphone permission.
Expired claims cannot be renewed by late heartbeat packets. Claims follow the
user within the session, so another authenticated tab of that user can keep them
alive. Train records have a unique partial `claimKey` index; simultaneous claims
of one train cannot both succeed. Legacy selections without a lease are inactive
and must be explicitly selected again. GSM-R registration validates an active
selection and recognizes session-only timetables. Existing physical radio
registrations remain independent of browser operation leases.

`station_reminders` contains session/station-bound maintenance signs, paper notes
and visual button covers in board-cell coordinates. They do not change layout,
interlocking rules, or railway reservations. Current station owners may create,
move, edit or delete them; station handover preserves them. The browser previews
a drag but reloads persisted results after saving. Closed/dead Roblox sessions'
claims, reminders and additional timetables are pruned by the custom server.

`session_timetables` stores manually authored additional trains separately from
recurring Appwrite GVD. Driver selection, TPV, radio recipients, GSM-R and EDD use
the same combined operating timetable loader. Distance/kilometre and speed-limit
fields are optional per-stop values in existing `stopsJson`; no running times or
infrastructure values are inferred. The shared graph supports whole-train time
shifts and individual arrival/departure dragging, with explicit save/validation.
The driver booklet view uses the same fields and leaves absent information blank.

Communication messages retain the server-resolved sender role and optional
announcement kind (information, warning, alarm). Only authorized staff may send
announcements to the session channel. RADIOSTOP is the existing local/session
emergency audio broadcast, with no physical train-stop command. Receive volume
may be set to 200%; Web Audio supplies amplification while preserving the selected
output device and original-track fallback.

Validation: `npm run test:dis`, `npm run test:i18n`, and
`node --env-file=.env.local --import tsx scripts/verify-operating-update.ts`.
The latter creates and removes isolated Mongo fixtures. `--offline-gvd` supplies
an empty recurring-GVD read fixture when Appwrite is unavailable; Mongo claim,
reminder, line and session-timetable persistence remains real.

DIS session restoration retries its Appwrite account check once. Only an explicit
401 after that retry permits the portal's login redirect; network/service errors
show a recoverable verification screen. Profile errors do not silently revoke a
browser session. API requests share JWT minting, honor the JWT's actual expiry
(with a short margin), and retry an authentication rejection once with a fresh
token. Permission failures and other errors are not replayed. Clearing login
state also invalidates any in-flight JWT result. Tokens remain in memory; the
existing Appwrite cookie/fallback owns persistence between tabs and reloads.
The communication endpoint is always derived from the current station/role;
there is no manual identity selector.

Radio signalling writes server-owned system entries to `session_chat_messages`:
ringing, acceptance and termination of private calls (duration excludes ringing),
and RADIOSTOP activation with actor, timestamp and scope. Mongo change streams
deliver these entries like ordinary chat. Local RADIOSTOP entries carry a frozen
endpoint audience; both live fanout and history queries enforce it. Private call
entries use only the two conversation endpoints. Client send schemas cannot set
system-event or audience fields. These entries describe signalling, not recorded
voice; unexpected process termination can leave a start entry without an end.
Driver directory labels use active selected train categories/numbers, falling
back to the nickname for existing conversations after release. Historical message
and call participant names remain snapshots of their original event.
Conversation tabs and contact buttons expose the linked Roblox username on
hover. Station contacts resolve the current live claim owner; claim ownership
changes refresh the directory without changing the visible station/train label.

Workspace panels use `src/app/components/ui/ResizablePanel.tsx` for pointer and
keyboard resizing and full collapse to a reopening strip. Sizes and collapse
state are local UI preferences under `dis-panel:<userId>:<panelId>:<edge>` in
local storage; standalone tools without an authenticated context use `local`.
The communication and network panels switch orientation at 850px and retain
separate horizontal/vertical sizes without remounting their contents. Collapsed
communication keeps its socket/audio mounted and counts incoming messages as
unread. These preferences never alter persisted railway state.

### Revisioned EDD diary

The dispatcher diary retains Appwrite EDD seeds and reads new actuals/history through the
Mongo `edd_diary_entries` projection. Both EDD and TPV must use that projection. Station-scoped
structured messages share `session_chat_messages` and the existing station conversations; delivery and acknowledgment are distinct. EDD reads and writes require a live station claim.
All writes require the existing live station claim, use explicit commands and preserve the
pult/signalling boundaries. See `docs/EDD.md` for compatibility, source references and preview.

### Route command performance

Route search uses a stable minimum-cost heap (`route-search-queue.ts`). Runtime
geometry caches in `route-geometry.ts` retain piece cells/anchors/centres, physical
edge steps/neighbours, endpoint resolution, sorted traversal options, static traversal
traces and debug metadata, switch-control wiring, premain-entry wiring and platform
signal-group membership. `layout-wiring.ts` also caches authored lineblock/AH/PN/
crossing links; the server caches distant-to-block-signal associations and reuses
indexed geometry in Roblox snapshot projections. Tile/orientation traversal definitions are also shared across
stations by tile catalogue identity. Station caches are scoped by session and station,
bounded to 128 stations with least-recently-used eviction, and checked against the
supplied map, piece types/orientations and connections. Layout changes (including
external edits) replace cached geometry; deletion/session cleanup invalidates it.
Large boundary/platform/shunt traces and endpoint candidates have a separate
128-entry LRU per station. Editor searches still build a fresh layout index.

Each endpoint pair/route type/target control caches its preferred ordered geometric
traversal, derived with occupations and switch-handle locks neutralized. Every use
checks current availability through the same search/validation rules; a blocked
candidate falls back to the full stable minimum-cost search, preserving alternatives
and equal-cost ordering. Exhausted geometric searches cache unreachable endpoints.
Target geometry failures retain their prefix for live checking rather than bypassing
an earlier occupancy/lock failure. Cached traces collect all geometric reservations;
current occupancy filters their returned reservations. No cache stores availability,
authorization, command outcomes or canonical runtime state. Results returned to
callers cannot mutate cached trace/occupation records.

Search branches share predecessor nodes and materialize their ordered steps,
reservations and signals only at the destination, avoiding repeated path-array copies.
The runtime board uses indexed geometry for endpoint lookups too; its PN target lookup
retains the existing route-based choice and caches that static result. Server signal
wiring reuses the same cache instead of maintaining a separate geometry cache.

The second endpoint click persists and returns a blinking `route:build-*` action
with `payload.preparing: true` before route search. Its server-created `dueAt` is
the minimum two-second indication, not a preparation timeout. Preparation starts
immediately, shares the synchronous search implementation through a generator,
and yields to the event loop in short batches without holding the session mutation
lock. Completion compares fresh station/topology/occupation inputs under that lock;
changed inputs restart preparation while the pending endpoints keep blinking.
Only a matching preparation can apply switch alignment, reservations, lineblocks
and signals. Fast preparation waits until `dueAt`; slow preparation completes as
soon as it is ready, without an additional two-second delay. Reset/deleted actions
cannot be restored by a late result. Server startup and station loading resume
persisted route actions, including legacy actions with already prepared paths.
Terminal outcomes remain in `station_actions`; optional `lastRouteBuildFailure`
in the station read model exposes asynchronous build errors until the next route
interaction. Existing endpoint previews retire on HTTP or socket confirmation;
late HTTP failures cannot override an observed server confirmation.

Route command services return their persisted snapshot directly; emergency
completion rereads its separate action result. Dependent clicks reuse the request's
authenticated profile and recheck the live claim after waiting, without repeating
Appwrite identity/profile requests. Session mutation locks and route task deduplication
are shared through process globals between the custom server and Next route bundles.
Set server `JOP_RUNTIME_DEBUG=true` to enable detailed station and route diagnostics;
the default skips diagnostic station cloning and lazy log formatting.

Verification: run the station, route-preparation and UI response regression tests, plus
`node --env-file=.env.local --import tsx scripts/verify-route-preparation.ts`.
The latter uses isolated Mongo fixtures and removes them after checking delayed
preparation, the minimum blink duration, duplicate clicks, stale occupancy, reset
and startup recovery.

`node --import tsx scripts/benchmark-route-search.ts` compares fresh indices, cold
preparation and warm caches on 100/500/1000-track fixtures. Add `--env-file=.env.local`
before `--import` and `--mongo` after the script to include up to three saved station
layouts; this benchmark is read-only and neutralizes operational state in local copies.
Reported timings cover lookup only, excluding HTTP, persistence and the blink interval.

### Session activity timeline

`session_activity` is a session-scoped diagnostic timeline, independent of
`JOP_RUNTIME_DEBUG`. Administrators view its paginated latest/older entries under
Recovery (`/api/sessions/[sessionId]/activity`). Server timestamps, request IDs,
command/event IDs, revisions and durations link incoming station/Roblox requests,
persisted piece-state changes, delayed action outcomes, outbound Roblox notifications,
Socket.IO broadcasts, client-reported snapshot commits/errors and reconnect counts.
Entries summarize known fields (at most 40 changes/events); no credentials, raw
request bodies or upstream error bodies are retained. Browser timestamps and
acknowledgements are untrusted diagnostic reports, not railway state or paint timing.
Repeated command/event IDs can be used to identify repeated HTTP submissions.

`session-activity.ts` batches diagnostic writes every 250 ms with a 2,000-entry
in-memory bound. Logging failures never fail a railway command; storage outages,
buffer overflow or abrupt process termination can lose diagnostic entries. Graceful
server shutdown flushes its buffer. This is not a durable command queue or audit log.
The existing periodic session-artifact cleanup deletes logs for closed, absent or
dead Roblox sessions. Batch insertion rejects late events for inactive sessions;
cleanup is periodic, not an instantaneous deletion on heartbeat expiry.
Run `npm run test:session-activity` for isolated Mongo persistence, pagination,
redaction and cleanup checks; its fixtures are removed on completion.

Interior white shunt controls support double right-click plus confirmation for partial
emergency cancellation. The server validates the saved ordered traversal and every
remaining reservation/occupation in the suffix before shortening the active route.
The prefix retains its existing reservations, source and physical switch alignment;
the clicked control becomes its new target, excluded from its retained path. Optional
`cancelledSuffixFromPieceId` records this boundary for legacy-compatible normalization
and prevents mock tail-clearance extensions beyond it. Scheduled mock steps recheck
the shortened boundary under the same session mutation lock. Later source cancellation
uses the retained route. Verify with
`node --env-file=.env.local --import tsx scripts/verify-partial-route-cancellation.ts`.

Runtime station loading commits snapshot and loading completion at the same React
priority. DIS keeps claimed station boards mounted while switching tabs, preserving
viewport and subscription state; releasing a claim removes its board. Runtime
feedback uses `DispatcherFeedbackProvider` and the fixed-height status bar, so route
status and command errors do not move the canvas. Standalone runtime uses a fixed
bottom feedback area.

Lineblock commands persist both endpoints before returning their snapshots. Runtime
interpreter notification runs asynchronously with explicit failure logging. Its
Roblox snapshot factory reacquires the session mutation lock to avoid reading a
half-written endpoint pair; downstream synchronization does not hold that lock.
`node --env-file=.env.local --import tsx scripts/verify-lineblock-response.ts`
checks persisted results, notification ordering and response independence using
isolated Mongo fixtures and a deliberately blocked mock interpreter.

DIS mounts `EddMessageComposer` once beneath the shared workspace for a dispatcher
with a live station claim. The same preset form is available from EDD, runtime,
and other portal tabs, with the existing persistent bottom-panel collapse/resize
preferences. Changing tabs preserves its draft; changing the station resets scope.
Chat acceptance and receipt acknowledgements use local presentation overlays and
reconcile with HTTP/socket results, rolling back on failure. They never patch
station snapshots, train movement, reservations or lineblock state. Replies needing
a reason open the shared composer without navigating away from the current view.

Preset submissions use `useEddOutbox` in the DIS shell. The local outgoing entry
appears immediately, retains the exact request ID/content for manual retry, and
is replaced by the HTTP result or removed when the chat socket confirms it.
Socket confirmation takes precedence over a failed HTTP response. Failed messages
retain their content and error beside Retry; newer composer edits are never restored
over by an older request. Outbox entries are local presentation, not EDD actuals.

`useDisResource.applyConfirmed` applies a successful write response and invalidates
older in-flight reads. Documents, EDD, GVD, line/template and stock-profile saves
finish from confirmed results; background refresh errors do not undo those results.
EDD also applies confirmed records to the shared traffic read model. Staff assessments
and shift creation/status changes use returned records without waiting for a second GET.
Attendance and assignment selects use local presentation overlays and revert on
rejection. Attendance locks one booking; assignments retain one shared plan write at
a time because the backend persists the whole plan. No optimistic overlay grants
station/train ownership or changes controller/designer/linker behavior.

`src/lib/dis/__tests__/ui-response.test.ts` runs React in a simulated DOM to verify
message ordering/retry, stale-read protection, scope changes, attendance/assignment
rollback, and confirmed document/staff saves without dependent reload waits.

Transient DIS action/save/load notices use `ActionFeedback` to publish into the existing
fixed-height dispatcher status bar. Standalone screens use a fixed bottom-right
feedback area. These notices render no workspace row and therefore do not displace
controls or tables. GVD dialogs provide their own fixed-height feedback footer;
native personnel/audio dialogs reserve an internally scrollable validation slot.
Field validation, failed-message retry controls and persistent operational status
remain contextual. Controller/designer/linker implementations are unchanged.

Ordinary DIS sections use `WorkspacePage` (`src/app/components/ui/WorkspacePage.tsx`):
a common 36px caption, an action row with a 38px minimum height, and a bounded body.
Actions wrap at narrow widths; the body owns scrolling with a stable scrollbar gutter.
Split mode preserves existing master/detail, table and graph scroll containers. EDD
uses the same frame, while GVD shares `WorkspacePageHeader` and the toolbar classes
around its existing workbench. Personnel table columns and its header remain stable
through loading/empty states. Shift and driver controls retain their action slots
while data loads or forms are edited. This standardizes chrome without changing
station controller/designer/linker rendering or domain behavior. DOM tests verify
that captions and toolbars remain mounted through content changes; browser inspection
is still needed for visual layout and CLS measurement.

### Optional station track labels

`PieceRecord.trackLabel` is optional layout metadata (a trimmed string of up to
five characters). The editor assigns or clears it for selected pieces through
Ctrl/Cmd-click selection. It survives layout JSON import/export and persistence;
legacy layouts require no migration. Labels never affect routing or occupancy.

The chat contact location is derived from server physical occupation reports for
GSM-R vehicles bound to a driver in a live Roblox session. Multiple occupied
boards (including `inter`) or no reports yield an unknown location. Within one
public station, all occupied pieces must have the same nonempty label to show a
track. Different or missing labels yield an unknown track while retaining the
station name. This conservative contact display does not change radio zone or
call routing. The authenticated chat socket publishes locations every five
seconds, sharing one projected operational read per subscribed session; layout
label summaries reuse the station catalogue cache and its invalidation.

GSM-R display construction and spatial cue playback live in the shared
`GsmRPresentation` bridge module. It clones the original authored
`ServerStorage.JopGsmR.SurfaceGui` template into every discovered radio, falling
back to an existing radio's authored GUI if the template is absent. It does not
rebuild fonts, artwork, geometry or menus in Lua; no per-cabin GUI edits are needed. Existing VO67 icons are reused with
transparent backgrounds, including the previously misnamed keypad artwork for
F1 dialing. F4 deregistration requires explicit Enter confirmation with
F6/NULL cancellation. Confirmed backend transitions own success/call cues;
polling never restarts a ringing loop. Sound provenance, provisional waveform
fidelity and upload mappings are in `roblox/assets/gsm-r/README.md`.

### Passenger information boards

`src/lib/roblox/passenger-boards.ts` projects shared ordered timetable progress,
operating calendars, EDD cancellations and conservative physical track locations.
A Mongo change stream handles live source changes; website Appwrite GVD commits
write `passenger_board_catalogue_changes` invalidations. Only changed projection
hashes publish `boards:changed`. One-shot domain timers handle the next window,
calendar or dwell-delay boundary; there is no periodic board scan/fetch loop.
`passenger_board_revisions` persists the latest hash before publication. Existing
bridge heartbeats include that revision to repair a lost hint without additional
board requests when unchanged. Reconnect/startup resynchronizes live sessions.
Roblox conditionally fetches authorized HTTPS board data on events/startup and
replicates changed station presentation records. One client renderer preserves
the authored GUI and runs clocks, flashing and direction cycling locally. Operator
labels are fixed to ZSSK; audio is excluded. The transferable Kolárovo model includes
boards, templates and runtime scripts, with preview restricted to the testing place.
See `docs/PASSENGER-BOARDS.md` for installation, tests and display policy.

Station dispatchers have an optional passenger-information tab gated by a live
station claim and server-reported Roblox board inventory. `passenger_board_inventory`
stores logical arrival/departure/platform groups discovered from tagged models;
`passenger_board_controls` stores revision-checked automatic/adjusted/manual
selection with the latest 50 changes per group. Both are session artifacts.
The existing projection resolves effective display groups before hashing and
publishing, so operational data remains authoritative and manual selection adds
no board polling. All control reads/writes require the station claim, including
administrators. The UI preview confirms server contents, not Roblox rendering.

The workstation follows the INISS selected-train layout with installed-equipment
tabs and shared bottom controls. `passenger_board_overrides` contains station-scoped,
revision-checked passenger track/delay locks for individual arrival/departure rows
and suppression of both sides of one timetable visit. These never modify EDD or
signalling. Controls and locks expire by DIS operating date; retained revisions
still reject concurrent writes. New override writes enter the same projection
change stream and session cleanup as board controls. Automatic platforms show an
eligible scheduled train before arrival, while completed movements still remove it.

Operations dispatchers and DIS administrators may cancel/restore a session train
from its detail dialog without claiming a signalling station. This narrow
management command reuses the EDD cancellation representation, revision/audit
rules, uniqueness and completed-movement checks. All other EDD writes retain the
live station-claim requirement. Cancelled trains remain visible in station-board
lists and the existing timetable graph; platform departure displays exclude them.

### Studio link authoring

`roblox/studio-linker` is an edit-mode-only local plugin, built by
`scripts/build-studio-linker.ts`. Its native viewport palette edits the existing
`JOPPieceLinks` child StringValues and explicit component attributes with Studio
Undo recordings. Add retains other station bindings; Replace replaces all
bindings on each selected Instance. The plugin never owns runtime occupancy,
geometry or station snapshots. Its checker treats multi-station/multi-object
bindings as legitimate and unloaded catalogue references as unverified.

`/api/roblox/studio-link` authenticates DIS managers and owns one-use pairing and
revisioned authoring manifests. `/plugin` exchanges a pairing code for an expiring
opaque token, then serves changed manifests and receives diagnostic coverage.
`studio_link_sessions` stores hashed credentials, owner and optional place scope,
with TTL expiry and fresh expiry checks on every operation. This collection is
independent of live Roblox sessions and the runtime bridge secret. Browser and
plugin each serialize their requests; revisions reject stale writes/reports.
Unchanged plugin polls omit catalogue reads and payloads. The browser pauses its
connection reads while hidden in DIS. See the plugin README for installation,
limits and verification.

Entrance routes selected with a shunt-style button configured as a train control
continue beyond that selection to the next departure signal (excluded, kept at
danger), or the connected station track end. The continuation participates in
ordered movement, reservation and fresh occupation checks. It does not choose a
branch through another switch; such a destination requires explicit route geometry.
The selected button remains the route target for interaction and cancellation.

Route availability checks both persisted active reservations and their projected
visual state, independently of direction, with only compatible crossover branches
allowed to coexist. The session mutation lock protects a final reservation check
before a route is committed. A through entrance that continues beyond its selected
train control to an outbound premain must pass that boundary's departure consent
check and reserve its paired block endpoints; cancellation, AH locking and mock
boundary crossing use the same outbound-premain resolver. Verify isolated persisted
results and snapshots with
`node --env-file=.env.local --import tsx scripts/verify-route-exclusivity.ts`.
