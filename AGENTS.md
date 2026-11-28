<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project Agent Guidelines

This file is the operating contract for agents working in this repository.
Read `docs/ARCHITECTURE.md` before making structural or domain changes. That
document contains the detailed system map; this file defines the rules that
must guide implementation decisions.

## Engineering Priorities

Use these priorities in order:

1. Correct domain behavior
2. Readability
3. Simplicity
4. Maintainability
5. Performance, only where it is demonstrably needed

The project explicitly follows KISS, YAGNI, and DRY.

### KISS

- Choose the smallest explicit solution that correctly handles the current requirement.
- Prefer ordinary functions, clear conditionals, and concrete domain types.
- Avoid clever code, hidden control flow, metaprogramming, and overly generic frameworks.
- Keep business rules visible and easy to trace from route handler to database write.
- A few straightforward lines are better than an abstraction that obscures behavior.

### YAGNI

- Build only what the current requirement needs.
- Do not add extension systems, generic event buses, plugin layers, factories, or configuration engines for hypothetical features.
- Do not implement future Roblox behavior until its contract is known.
- Leave a short note for a known future limitation instead of prematurely implementing it.
- New abstractions must solve an existing duplication or ownership problem, not an imagined one.

### DRY

- Keep domain decisions, traversal rules, orientation transforms, state initialization, and validation in one authoritative place.
- Reuse shared tile and station helpers across editor, runtime, mock, and test pages.
- Do not duplicate backend rules in React components.
- DRY does not mean removing every repeated line. Do not create a difficult abstraction merely to deduplicate small, unrelated UI fragments.

## Readability Rules

- Use domain-specific names. Avoid vague names such as `manager`, `handler`, `data`, or `utils` when a precise name exists.
- Keep functions focused and make mutations obvious.
- Prefer explicit types at persistence and transport boundaries.
- Comments should explain non-obvious railway or state-machine reasoning, not restate code.
- Keep files cohesive. Extract a module when a file contains a distinct responsibility, not solely because it reached an arbitrary line count.
- Match existing project conventions before introducing a new pattern.

## Design Language And User Experience

### Windows Aero desktop application

- The visual language is Windows 7 Aero / WPF: a compact desktop railway application with blue glass-like captions, subtle gradients, thin borders, inset work areas, and clearly grouped controls.
- Reuse `src/styles/aero-theme.css` and its CSS variables as the authoritative theme. Inspect nearby components before adding styles; extend shared classes when the same control appears in multiple views.
- Use existing window captions, menu bars, toolbars, section headers, data grids, and status bars to establish hierarchy. Keep typography compact and readable, with modest corner radii and restrained shadows.
- Avoid introducing a different visual system: oversized dashboard cards, pill-shaped controls, giant headings, excessive whitespace, floating decorative panels, or unrelated flat icon styles.
- Support both the default light Aero theme and the dark industrial theme through existing tokens. Do not hard-code light backgrounds or text colors into shared controls.

### Icons And Actions

- Use the shared `AeroIcon` component in `src/app/components/ui/AeroIcon.tsx` and names from `aero-icons.ts` for navigation, toolbars, and common actions. The locally bundled Farm-Fresh artwork provides the established colorful, shaded desktop icon style.
- Default to 16 px icons beside action labels; use 24 or 32 px only where the existing hierarchy calls for a larger icon. Keep the same icon meaning across screens.
- Keep visible text labels on ordinary actions. Icon-only buttons are suitable for familiar compact controls such as zoom or close and must have an accessible name; provide a tooltip where useful.
- Do not use emoji as substitutes for interface icons or mix in a new icon family for an action already covered by the shared set.
- Preserve the asset license and attribution in `THIRD_PARTY_NOTICES.md` and `public/icons/aero/ATTRIBUTION.txt` when adding artwork. Keep icons local rather than depending on a remote image service.

### Layout And Discoverability

- Design for an ordinary dispatcher or staff member, not someone who knows the database or source code. Use concise Slovak labels, familiar railway terminology, and clear explanations of the next available action.
- Show resolved human-readable names for stations and Roblox locations. Raw IDs and implementation terms belong in technical diagnostics only when needed.
- Put actions beside the content they affect. Reserve global navigation for app sections; place station editing, station management, and linking under network preparation and its contextual tools.
- Network and station preparation is independent of relations. Do not require creating or selecting a relation just to create or edit a station.
- Use one autocomplete field for selecting a station, with suggestions attached to that field. Do not split search and selection into separate controls.
- Keep editor and linker tool areas collapsible so the working canvas has room. Preserve access to the existing tools and make expanded/collapsed state clear.
- Use a scrollable workspace for spatial station networks; place connected stations according to their links and keep unconnected stations discoverable for connection.
- Use dialogs for focused contextual tasks such as personnel assessments and strikes. Keep the relevant person or item visible in the dialog title and return users to their original context on close.
- Provide clear empty, loading, success, disabled, and error states. Errors should explain what failed and what the user can do next without exposing secrets or a stack trace.

### Consistent DIS Page Layout

- Reuse `WorkspacePage` in `src/app/components/ui/WorkspacePage.tsx` for ordinary DIS sections: the same compact caption, reserved action row, and bounded workspace. Keep primary actions in the toolbar and scrolling inside the content area; use its split mode for tables, graphs and master/detail views with their own scroll containers.
- Specialized EDD/GVD/TPV content may retain its domain layout, but share the caption/toolbar geometry through `WorkspacePage` or `WorkspacePageHeader` and the shared theme classes. Keep headers and action rows mounted during loading, empty states and saves; disable unavailable actions rather than removing the entire toolbar.
- Use stable scrollbar gutters for scrolling content and stable table columns where loading would otherwise move headers. Let toolbars wrap at small sizes instead of clipping actions. Do not force every page's content into an identical layout or redesign station controller/designer/linker surfaces as part of DIS chrome work.

### Feedback And Layout Stability

- Transient save, action, and load messages must not insert or remove workspace rows or move tables, forms, toolbars, or canvases. Avoid cumulative layout shift (CLS) when feedback changes.
- Reuse `ActionFeedback` in `src/app/components/ui/DispatcherFeedback.tsx`. In DIS it publishes to the existing bottom-right, fixed-height dispatcher status bar; standalone screens use its fixed bottom-right fallback. Do not introduce a separate toast system or inline success banners.
- Keep feedback visible within dialogs. Reuse the fixed-height feedback footer in `GvdDialog`; native personnel/audio dialogs use a reserved, internally scrollable validation slot. Do not send essential dialog errors only to chrome obscured by the dialog.
- Keep field validation, persistent operational status, and failed-message retry controls contextual. Reserve space for validation where its appearance would otherwise move controls; identify the affected person/item in shared action errors.
- Preserve accessible live announcements, full message text, keyboard access to recovery actions, both theme variants, and usability at smaller window sizes. Layout stability must not hide errors or remove retry actions.

### Responsive Saves And Optimistic Updates

- Prefer the simplest improvement first: when a write returns the confirmed saved record, apply that response immediately and finish the save interaction. Refresh related lists in the background instead of waiting for a second GET before closing a form or enabling its controls.
- Reuse `useDisResource.applyConfirmed` for confirmed read-model updates. Invalidate older in-flight reads and ignore responses from a previous session/station/place so stale requests cannot undo a successful save or update another scope.
- Distinguish write failure from background-refresh failure. A failed refresh must not revert a confirmed save or report that saving failed; retain the saved result and report the refresh problem separately.
- Use optimistic presentation only for predictable, reversible interactions with a clear recovery path. Existing examples are outgoing chat/preset messages, receipt acknowledgements, shift attendance, and assignment selections. Keep backend validation and authorization authoritative.
- Reuse `useEddOutbox` for preset submissions and their retries. Preserve the exact submitted content and request ID, reconcile HTTP and socket confirmations without duplicates, and treat socket confirmation as success even if the HTTP response is lost. Do not display a pending badge for these optimistic messages; show failures with a deliberate retry.
- On rejection, remove the local presentation overlay or restore the affected field and show an actionable error. Never overwrite newer typing with an older failed submission; retain submitted content separately when necessary.
- Prevent duplicate submissions immediately. Lock only the affected item when operations are independent. Keep a shared lock when writes replace the same aggregate, such as the whole shift plan; do not permit concurrent writes that can overwrite each other.
- Keep EDD actual movements, dwell, train cancellation, GVD validation/publication, staff sanctions, document publication, destructive operations, ownership/claims, session time, and actual voice/device connection states confirmed by the server or device. An optimistic selection must never grant access or ownership.
- Display preferences and authoring drafts already update locally. Reuse their existing mechanisms rather than adding another optimistic layer. Do not add generic command frameworks, global state libraries, offline queues, or automatic write retries for hypothetical future needs.
- Responsiveness work in DIS must not expand into the station controller, station designer, or station linker unless explicitly requested. In particular, retain server-confirmed station controls and never optimistically patch canonical station snapshots, signals, switches, routes, occupancy, or lineblocks.
- For asynchronous UI changes, test delayed/rejected requests, duplicate clicks, HTTP/socket response ordering, stale polling, scope changes, and preservation of newer drafts. Reuse `src/lib/dis/__tests__/ui-response.test.ts`; simulated DOM tests verify interaction behavior, not rendered layout or themes.

### Accessibility And Railway Displays

- Preserve semantic buttons, labels, keyboard operation, visible focus, and readable contrast. Do not rely on an icon or color alone to communicate an action or status.
- Keep forms, toolbars, and dialogs usable at smaller window sizes through wrapping or appropriate scrolling. Avoid clipping primary actions or making the entire page scroll when only a workspace needs to scroll.
- Apply Aero styling to application chrome, not to railway symbols. Preserve tile artwork, signal colors, track geometry, orientation, visual states, and editor/runtime rendering behavior.
- For UI changes, check the affected screen in both themes and relevant expanded, collapsed, empty, and dialog states when browser access is available. Report any visual verification limitation honestly.

## Architecture Invariants

### App surfaces

- `/` is the session and station entry page.
- `/editor` is the local station layout authoring tool.
- `/runtime/[sessionId]/[stationId]` is the canonical runtime control view.
- `/mock` simulates Roblox, session topology, station imports, and trains.

### State ownership

- MongoDB is the canonical source of truth for runtime state.
- Runtime React state is a read model of server snapshots, never canonical state.
- Runtime clients send commands; they do not directly patch station state.
- The backend writes first, the MongoDB change stream observes the write, Socket.IO sends a whole-station snapshot, then clients replace their snapshot.
- Do not add optimistic canonical station updates.
- Editor state is the exception: the editor may mutate local state because it is an authoring tool.

### Database Reads, Caching, And Realtime Invalidation

- Fetch only the records and fields required by the current operation. Apply session, place, universe, station, user, status, and pagination filters in the database before loading results. Use projections, summaries, or counts instead of fetching full station layouts, runtime state, timetables, or profile collections for labels and selectors.
- Cache reusable database read models by default, including infrequently changed reference data. Timetables, station layouts/catalogues, network definitions, and similar session reference data should be loaded once per relevant scope and reused until invalidated. A low probability of edits is a reason to cache with invalidation, not to refetch the full data on every poll.
- Reuse `useDisResource` and `src/lib/dis/read-cache.ts` for browser reads. Consumers of the same scoped URL must share cached results, in-flight requests, and refresh scheduling. Include every relevant scope in the cache key; clear user-specific reads on logout or account changes. Never share protected read models across users.
- Reuse `src/lib/dis/read-realtime.tsx` for Appwrite subscriptions and the authenticated MongoDB-backed `/dis-resources` Socket.IO namespace. Maintain collection-to-read dependencies in `src/lib/dis/read-invalidation.ts` when adding or changing a read model. Successful writes must invalidate dependent reads or apply their confirmed result immediately.
- Treat realtime events as invalidation signals: refresh through the authorized read endpoint rather than trusting event payloads as canonical records. Refresh after reconnect and retain a bounded recovery check for missed events or unavailable listeners; reference reads currently use a 60-second recovery interval. Avoid frequent full-data polling for reference data.
- Reuse server-side station catalogue and timetable caches instead of introducing parallel caches. Invalidate them on relevant writes, deletions, session cleanup, and change-stream reconnects. Where revision checks are used, fetch minimal revision metadata and reload definitions only when changed. Do not silently serve cached data when a required validation fails.
- Keep fixed station layouts separate from live station state. Never cache authorization decisions, ownership validation, or command preconditions as substitutes for fresh server checks. Preserve the canonical station snapshot stream and server-confirmed railway controls.
- Hidden DIS workspaces must pause reads through `DisReadVisibility` while preserving drafts and mounted interaction state. Resume with a refresh when dirty or stale. Share clock reads and separate slowly changing reference catalogues from frequently changing operational responses.
- Abort timed-out, superseded, and unused requests; do not merely stop awaiting them. Protect confirmed writes and scope changes from older responses. Keep cache storage bounded and preserve BSON identifiers when cloning cached persistence records.
- Verify request deduplication, scoped queries, cache isolation, invalidation after writes and external edits, reconnect recovery, hidden-screen behavior, timeout cancellation, and stale-response ordering. Reuse the existing UI regression tests and `scripts/verify-read-caches.ts` / `scripts/verify-read-realtime.ts` where applicable.

### Station layout

The shared layout shape must remain:

```ts
type StationLayout = {
  width: number;
  height: number;
  map: GridCellRef[][];
  pieces: Record<string, PieceRecord>;
  connections: Record<string, string>;
};
```

- `map`, `pieces`, and `connections` have separate responsibilities; do not collapse them.
- Runtime layout is fixed. Placement, deletion, rotation, and mirroring belong to editor mode.
- Editor exports must remain directly promotable into persisted station layouts.
- Use the serialization helpers in `src/lib/station/domain.ts`; do not spread persistence conversion logic across the app.

### Connections and topology

- `StationLayout.connections` stores logical links inside one station.
- `SessionDocument.topology.lineblockLinks` stores links between stations.
- Never store inter-station links in a station layout.
- Lineblock-to-premain links are authored in the station editor and persisted with the station layout/runtime derivation.

### Tile domain

- `src/app/data/tiles.ts` and `src/app/data/_tiles/*` are the static tile catalog and visual-state definitions.
- Shared orientation, mirroring, placement, traversal, state-group, and rendering logic belongs in shared station/tile modules.
- Do not create separate editor and runtime implementations of tile behavior.
- Preserve every supported tile type, variant, state group, text default, rotation, and mirror behavior.
- Use the bounds page as a regression surface when changing tile definitions or rendering.

### Backend flow

Use this flow for runtime mutations:

1. App Router route handler parses and validates input.
2. Service applies domain rules.
3. Repository persists the canonical document in MongoDB.
4. The custom server observes the MongoDB change and publishes the resulting station snapshot through Socket.IO.
5. Client replaces its current snapshot.

- Route handlers must remain thin.
- Do not expose generic station patch endpoints.
- Use explicit commands and explicit validation for each operation.
- Active delayed actions belong in station state and terminal actions belong in `station_actions`.
- Browser lifetime must not own delayed domain actions.

### Routes, switches, and trains

- `reservedOccupations` is an unordered visual reservation set. Never use it as an ordered train path.
- Active routes persist an ordered `path` for movement.
- Physical switch alignment is persisted separately from visual reservation and survives route cancellation.
- Switch-button fixed/neutral state is separate from physical motor alignment; neutral release retains alignment.
- Switch buttons resolve `main`/`upper`/`lower` motors through station layout connections.
- A switch cannot realign while occupied.
- Crossover branches can be independently reserved or occupied when their traversals are compatible.
- Mock trains are session-wide because a train may span station boundaries.
- Train occupancy is derived server-side into station snapshots.
- Route reservations are released sensor-by-sensor after the rear of the train clears them.
- Movement currently requires an active reserved route. Call-on movement is intentionally not implemented.
- Inter-station lineblocks remain occupied until the complete train clears the entrance signal and the dispatcher sends `odhlaska`.

## Module Guide

- `src/lib/station/domain.ts`: persisted domain types, commands, and boundary schemas
- `src/lib/station/layout.ts`: shared matrix, piece, connection, orientation, and placement logic
- `src/lib/station/routes.ts`: route search, ordered traversal, reservations, and route visual projection
- `src/lib/station/switches.ts`: switch-button connections, motor mappings, and fixed-position route constraints
- `src/lib/station/tile-state.ts`: shared tile state initialization and style resolution
- `src/lib/station/realtime.ts`: typed Socket.IO station subscription contract
- `apps/api/server.ts`: custom Next.js server, Socket.IO transport, and MongoDB station change stream
- `src/lib/server/services/station-service.ts`: backend station command and lifecycle orchestration
- `src/lib/server/repositories/*`: MongoDB access only
- `src/lib/server/roblox/*`: typed outbound Roblox ports and mock implementations
- `src/app/components/editor/*`: local layout authoring UI
- `src/app/components/runtime/*`: server-snapshot runtime UI
- `src/app/components/mock/*`: mock Roblox and train controller UI
- `docs/ARCHITECTURE.md`: detailed architecture and data-flow notes

## Change Discipline

- Inspect existing code and current working-tree changes before editing.
- Preserve user changes. Do not revert unrelated or pre-existing modifications.
- Consolidate existing logic instead of reimplementing it.
- Keep domain logic out of React components where practical.
- Add fields only when required by current persisted behavior.
- Maintain backward normalization for existing Mongo documents when adding runtime fields.
- Never silently migrate an unordered or ambiguous legacy value into a safety-relevant ordered value.
- Prefer a clear compatibility error requiring a route rebuild over guessing railway state.

## Validation And Verification

For meaningful changes:

- Run `npm run build`.
- Run targeted ESLint on changed source files.
- Run `git diff --check`.
- Test domain changes through backend APIs and Mongo-backed state when practical.
- Verify both the intermediate persisted state and the final rendered snapshot.
- Clean up isolated test sessions, stations, trains, and action logs after verification.

Repository-wide `npm run lint` may expose unrelated legacy errors. Do not hide
them or modify unrelated files merely to make a task-specific check green.
Report pre-existing failures and still run targeted checks for changed files.

## Decision Test

Before adding code, ask:

1. Is this required for the current behavior?
2. Is there already one authoritative implementation I can reuse?
3. Can a new contributor understand the state change without tracing hidden abstractions?
4. Does the backend remain the owner of runtime decisions?
5. Is the persisted representation explicit enough to recover after refresh or restart?

If the answer is no, simplify the design before implementing it.
