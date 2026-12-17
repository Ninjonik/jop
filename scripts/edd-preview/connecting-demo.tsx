import { assertConnectingTracks, connectedView } from '@/lib/station/connecting-tracks';
import type { StationDocument } from '@/lib/station/domain';
import { useState } from 'react';
const ids = ['nadezdovo', 'solinky'];
const tracks = ['91', '92'];
function fixture(stationId: string, index: number) {
  return {
    sessionId: 'demo',
    stationId,
    connectingTracks: [{ peer: ids[1 - index], tracks }],
    layout: {
      pieces: Object.fromEntries(
        tracks.map((trackLabel) => [
          trackLabel,
          {
            trackLabel,
            state: { groups: { occupation: { state: 'default', variant: 'normal' } } },
          },
        ]),
      ),
    },
  } as unknown as StationDocument;
}
const indication = (s: StationDocument, id: string) => s.layout.pieces[id].state.groups.occupation;
export function ConnectingDemo() {
  const [raw, setRaw] = useState(() => ids.map(fixture));
  const [views, setViews] = useState(raw);
  const [error, setError] = useState('');
  async function change(i: number, id: string, state: string) {
    const next = structuredClone(raw);
    const lookup = async (_session: string, station: string) =>
      next.find((p) => p.stationId === station);
    try {
      if (state === 'reserved') await assertConnectingTracks(next[i], [{ pieceId: id }], lookup);
      indication(next[i], id).state = state;
      setViews(await Promise.all(next.map((panel) => connectedView(panel, lookup))));
      setRaw(next);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div style={{ padding: 14, maxWidth: '90vw' }}>
      <p>Skúšobné pulty · bez pripojenia k hre. Vyberte koľaj a zmeňte stav na jednom konci.</p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2,minmax(230px,1fr))',
          gap: 12,
          margin: '12px 0',
        }}
      >
        {views.map((view, i) => (
          <section
            key={view.stationId}
            style={{ background: '#b5bcbd', color: '#151c24', padding: 14 }}
          >
            <strong>{i ? 'odb. Solinky' : 'Nadeždovo'}</strong>
            {tracks.map((id) => {
              const state = indication(view, id).state;
              const local = indication(raw[i], id).state;
              return (
                <div key={id} style={{ marginTop: 16 }}>
                  <span>
                    {id} ·{' '}
                    {state === 'reserved'
                      ? 'Postavená cesta'
                      : state === 'occupied'
                        ? 'Obsadená'
                        : 'Voľná'}
                  </span>
                  <div
                    style={{
                      display: 'flex',
                      gap: 6,
                      background: '#303030',
                      padding: 5,
                      margin: '6px 0 9px',
                    }}
                  >
                    {[1, 2, 3].map((x) => (
                      <i
                        key={x}
                        style={{
                          flex: 1,
                          borderRadius: 6,
                          height: 6,
                          background:
                            state === 'reserved'
                              ? 'white'
                              : state === 'occupied'
                                ? '#d32f2f'
                                : '#777',
                        }}
                      />
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {[
                      ['reserved', 'Cesta'],
                      ['occupied', 'Obsadiť'],
                      ['default', 'Uvoľniť'],
                    ].map(([value, label]) => (
                      <button
                        type="button"
                        key={value}
                        className="aero-btn"
                        disabled={local === value}
                        onClick={() => void change(i, id, value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <p role="status">
        {error ||
          'Biela označuje rezerváciu. Obsadenie má prednosť. Každý koniec uvoľňuje svoj vlastný stav.'}
      </p>
    </div>
  );
}
