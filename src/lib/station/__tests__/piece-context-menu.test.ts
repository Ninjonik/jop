import PieceContextMenu from '@/app/components/editor/components/PieceContextMenu';
import { Window } from 'happy-dom';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';

test('opening the route-mode dropdown stays inside the menu; choosing and outside dismissal work', async () => {
  const win = new Window();
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: win,
    document: win.document,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const container = win.document.createElement('div');
  win.document.body.append(container);
  const root = createRoot(container as unknown as HTMLElement);
  let outsideClicks = 0;
  const selected: string[] = [];
  function Harness() {
    const [open, setOpen] = useState(true);
    const close = () => setOpen(false);
    return createElement(
      'main',
      {
        onClick: () => {
          outsideClicks++;
          close();
        },
      },
      open
        ? createElement(PieceContextMenu, {
            contextMenu: {
              pieceId: 'control',
              endpointKey: null,
              x: 0,
              y: 0,
              supportsOrientationChange: false,
              canRotate: false,
              canMirror: false,
              isTrackCrossing: false,
              isSwitch: false,
              textKeys: [],
              canStartConnection: false,
              canConnectToPending: false,
              canCancelPendingConnection: false,
              pendingConnectionEndpointKey: null,
              connectedPieceIds: [],
              connectedPieceCells: [],
              routeControlMode: 'shunt',
            },
            pendingConnectionPieceId: null,
            onRotate: close,
            onMirror: close,
            onEditText: close,
            onEditLevelCrossingTimings: close,
            onEditSwitchSpeed: close,
            onStartConnection: close,
            onCancelConnection: close,
            onConnect: close,
            onDisconnect: close,
            onRemove: close,
            onSetSignalRole: () => {},
            onSetSignalAnnouncesNext: () => {},
            onSetSignalBrakingDistance: () => {},
            onSetRouteControlMode: (mode) => {
              selected.push(mode);
              close();
            },
          })
        : null,
    );
  }
  try {
    await act(async () => root.render(createElement(Harness)));
    const select = container.querySelector('select')!;
    await act(async () => select.click());
    assert.ok(container.querySelector('select'), 'native dropdown click must not dismiss its menu');
    assert.equal(outsideClicks, 0);
    await act(async () => {
      select.value = 'train';
      select.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    assert.deepEqual(selected, ['train']);
    assert.equal(container.querySelector('select'), null, 'selection may close the completed menu');
    await act(async () => root.render(createElement(Harness, { key: 'reopen' })));
    assert.ok(container.querySelector('select'));
    await act(async () => container.querySelector('main')!.click());
    assert.equal(container.querySelector('select'), null);
    assert.equal(outsideClicks, 1);
  } finally {
    await act(async () => root.unmount());
    win.happyDOM.abort();
    for (const [key, value] of saved) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
