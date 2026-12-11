# Station editor workspace

The editor keeps the existing station format: `width`, `height`, `map`, `pieces`, `connections`. Opening a station does not write or migrate it. Saving remains explicit and keeps the existing server checks for active trains, occupations, routes and linked lineblocks.

## Using the workspace

- Find a piece in the left library by name or category. Click it, then click free cells in the plan. Choose the supported rotation/mirror variant when offered. Escape returns to selection. The original empty-footprint selection and placement workflow also remains available.
- Click a piece to select its whole footprint. Ctrl/Cmd + click adds/removes pieces. Drag a rectangle starting on empty space to select a group.
- Drag the selected group, or use arrow keys; Shift + arrow moves five cells. The destination must be inside the board and free of other pieces. A rejected move changes nothing. Undo/redo treats each move as one action.
- Mouse wheel zooms around the cursor; Shift + left drag, Space + drag or middle-button drag pans without canvas scrollbars. The zoom slider changes scale around the viewport centre; **Celý plán** fits the plan. **Veľké plátno** hides both sidebars; **Náhľad** hides editing overlays.
- The right inspector edits labels, track assignments, AH options and RPB detection groups. **Prepojené prvky** highlights the linked pieces. Right-click retains the original rotate/mirror, signal/PN/crossing/switch linking, route-button mode and timing actions.
- **Súbor, rozmery a technické nástroje** retains import/export, board resizing, ID lookup, JOPPieceLinks highlighting and traversable-path overlay.
- Resize/collapse sidebars by their borders/headers. Narrow windows stack the panels above/below the canvas.

## Preservation and recovery

Moving a group changes map positions only. Piece IDs, part indices, original records and connection keys remain intact, including references from Roblox sensors, inter-station topology, PN, AH and crossings. A geometry edit can change route connectivity; reference checks do not prove physical detector coverage or route correctness.

Copy/paste intentionally creates new IDs. Internal links and detection/AH references are remapped; links to pieces outside the copied group are omitted and must be assigned deliberately. Deleting pieces removes their links and direct detection/AH references. Undo can restore the full previous draft.

Local drafts are scoped to user and station. After reload, recovery is offered rather than silently replacing the saved layout. A draft based on a different source can be downloaded but cannot be restored over that source. Undoing all changes clears the obsolete draft. Storage failure leaves editing/export available.

The save request includes the revision that was loaded. The server serializes session mutations and rejects stale or competing writes before changing the layout. Export the draft and reopen the station if another operator changed it. Legacy callers without `expectedRevision` retain their existing contract.

## Isolated preview

Run `npm run preview:editor`, then open http://127.0.0.1:1424/ on this computer. It renders the actual editor against copies of saved Chým and Veselé layouts. These are fixture snapshots, not a live network view. API calls are blocked; only browser drafts and downloaded JSON can be changed. The theme/language controls are preview chrome.

## Checks

- `npm run test:editor`: group moves, all catalogue footprints/orientations, links/settings, collision/bounds rejection, copy remapping, deletion, malformed import, undo/redo and real canvas pointer handling; saved-layout round trips.
- `node --env-file=.env.local --import tsx scripts/verify-editor-save.ts`: isolated Mongo-backed save, stale/concurrent rejection and persisted revision; removes its temporary mock session afterward.
- Existing layout wiring, resizing, mega-switch and context-menu tests.
- `npm run build`, targeted ESLint, `git diff --check`.

No change to the routing algorithm, operating rules, tile artwork, Studio bridge or saved production layouts is included. This PR must be reviewed in the preview before merging.
