import assert from 'node:assert/strict';
import { test } from 'node:test';
import { railwayNetworkSchema } from '../railway-network';
import { lineTrackLookup } from '../line-track';

test('line tracks follow configured section direction and the station end of each leg', () => {
  const network = railwayNetworkSchema.parse({
    points: ['a', 'b', 'c'].map((id) => ({
      id,
      name: id.toUpperCase(),
      kind: 'Stanica',
      x: 0,
      y: 0,
      symbols: [],
    })),
    sections: [
      {
        id: 'ab',
        from: 'a',
        to: 'b',
        tracks: 2,
        oddTrackNumber: 3,
        evenTrackNumber: 4,
        forwardDirection: 'even',
      },
      { id: 'bc', from: 'b', to: 'c', tracks: 1, singleTrackNumber: 7 },
    ],
  });
  const track = lineTrackLookup(network);
  assert.equal(track('A', 'C', 'departure'), '4');
  assert.equal(track('A', 'C', 'arrival'), '7');
  assert.equal(track('C', 'A', 'arrival'), '3');
  assert.equal(track('B', 'C', 'departure'), '7');
  assert.equal(track('X', 'C', 'arrival'), '');
  assert.equal(
    lineTrackLookup({
      ...network,
      sections: [
        ...network.sections,
        {
          id: 'ac',
          from: 'a',
          to: 'c',
          tracks: 1,
          block: 'unknown',
          against: false,
          singleTrackNumber: 8,
        },
      ],
    })('A', 'C', 'departure'),
    '',
  );
});
