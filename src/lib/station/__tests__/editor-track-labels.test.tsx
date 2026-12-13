import StationCanvas from '@/app/components/editor/components/StationCanvas';
import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { deserializeStationLayout, serializeStationLayout } from '../domain';
import { createInitialStationLayout, placePieceAt } from '../layout';

test('editor displays assigned tracks after a saved layout is reloaded without selection', () => {
  const layout = createInitialStationLayout(3, 1, tiles, stateGroups);
  const first = placePieceAt(layout, 'track', 0, 0, tiles, stateGroups)!;
  const second = placePieceAt(layout, 'track', 1, 0, tiles, stateGroups)!;
  layout.pieces[first].trackLabel = '1a';
  layout.pieces[second].trackLabel = '2';
  const reloaded = deserializeStationLayout(
    JSON.parse(JSON.stringify(serializeStationLayout(layout))),
  );
  const noop = () => {};
  const render = () =>
    renderToStaticMarkup(
      <StationCanvas
        editorState={reloaded}
        tiles={tiles}
        stateGroups={stateGroups}
        tileSize={48}
        selectedCells={[]}
        pendingVariants={[]}
        pendingPosition={null}
        contextMenu={null}
        pendingConnectionPieceId={null}
        showTraversablePaths={false}
        onTileClick={noop}
        onTileContextMenu={noop}
        onVariantPick={noop}
        onContextMenuRotate={noop}
        onContextMenuMirror={noop}
        onContextMenuEditText={noop}
        onContextMenuEditLevelCrossingTimings={noop}
        onContextMenuEditSwitchSpeed={noop}
        onContextMenuStartConnection={noop}
        onContextMenuCancelConnection={noop}
        onContextMenuConnect={noop}
        onContextMenuDisconnect={noop}
        onContextMenuRemove={noop}
        onSetRouteControlMode={noop}
        onSetSignalRole={noop}
        onSetSignalAnnouncesNext={noop}
        onSetSignalBrakingDistance={noop}
      />,
    );
  const markup = render();
  assert.match(markup, /aria-label="Koľaj: 1a"/);
  assert.match(markup, /aria-label="Koľaj: 2"/);
  assert.equal((markup.match(/aria-label="Koľaj:/g) ?? []).length, 2);

  delete reloaded.pieces[first].trackLabel;
  assert.doesNotMatch(render(), /aria-label="Koľaj: 1a"/);
});
