# JOP Linker — Studio edit-mode tool

A local Luau plugin with a native Roblox GUI over the Studio viewport. The compact translucent palette, object highlights, shared control styles, scrolling content and collapsible caption use native GUI Instances; no third-party UI package or remote artwork is required. Nothing is installed into the experience itself.

## Build and install

From the repository root:

```sh
npm run studio-linker:build
npm run studio-linker:install
```

The builder produces `roblox/studio-linker/dist/JopLinker.rbxmx`. Installation copies it to `~/Documents/Roblox/Plugins/JopLinker.rbxmx`. Reload Studio after saving your work if the **Plugins → JOP Linker** button does not appear. For a different local plugins directory, copy the built file into the directory opened by Studio's Plugins Folder command.

## Connect

1. Run the updated JOP API and SPA, or deploy both updates together.
2. In JOP's Roblox linker, load a saved place template or import a station layout and enter its station name. Saved templates load all their stations; imported station layouts are retained when another station is loaded.
3. Choose **Pripojiť Roblox Studio**. Copy the displayed API origin and pairing code.
4. In Studio edit mode, open **JOP Linker → Nastavenia** and pair using those two fields. Allow the plugin to contact that origin if Studio asks. For local development, `http://localhost:3000` addresses the API directly; the displayed Vite origin also works through its API proxy.
5. Select pieces in JOP, select parts/models in Studio and use **Skontrolovať a prepojiť…**. Review the objects and before/after links, then apply.

The browser pairing endpoint requires a dispatcher manager or equivalent DIS administrator. Pairing codes are one-use, valid for 10 minutes, and contain 96 bits of randomness. Plugin credentials expire after four hours, are kept only in plugin memory, and never expose the runtime bridge secret. Disconnect in JOP to revoke immediately; disconnect in the plugin clears its local credential. Pair again after a Studio reload. Saved-template place/universe scopes must match Studio.

## Link behavior

- **Pridať** preserves existing links and skips exact duplicates. One object can link to several pieces and several stations. Traversal, AH section and distant-signal role distinguish links to the same piece.
- **Nahradiť všetko** replaces **all** links on every selected object, including other stations.
- **Prepojenia** aggregates direct links across selected objects, distinguishes shared and partial links, removes individual links or clears all. Parent links have a separate selection action; edits never silently redirect to a parent or child.
- **Pridať cieľ z inej stanice** searches the loaded catalogue and appends to the staged targets. Select specialized traversal/AH roles in JOP.
- **Nastavenia** also prepares component roles, switch motor slots and sensor names. These edits preserve links and never change sensor geometry or physics. There is no `JOPOccupied` initialization: actual occupancy remains owned by the runtime driver.
- Every write is one Studio Undo/Redo recording. Preview does not mutate anything. Selection changes, new JOP selections, changed link values and Play/simulation invalidate previews. Unknown/malformed existing bindings block Add and individual removal; explicit Replace/Clear can repair them after review.
- **Kontrola** scans incrementally for malformed/duplicate direct links, unloaded references, incompatible traversal/AH roles, and named sensors without links. It never assumes multiple sensors for a section are an error. Reference existence is checked against the loaded catalogue, not guessed for unloaded stations.
- A valid link is reported as progress; this is authoring coverage, not proof that physical equipment works. Decorative/control-only tiles may intentionally remain unlinked. Full physical testing is a separate runtime task.

The plugin turns off for both Play and simulation, including paused sessions. It does not start Play, publish the place, move sensors or modify canonical station state. Save/publish place changes through your normal Studio workflow.

## Verification

```sh
node --env-file=.env.local --import tsx scripts/verify-studio-linker.ts
```

This uses isolated Mongo fixtures and cleans them up. `tests/LinkModel.spec.lua` verifies pure authoring plans using unparented Roblox objects. Interactive palette layout, selection, permission prompts and native Undo/Redo must be checked in Studio after loading the local plugin, at both narrow/wide viewport sizes. Do not equate source compilation or plan tests with those visual checks.
