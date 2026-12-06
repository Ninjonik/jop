import { AhTileControls } from '@/app/components/runtime/AhTileControls';
import TileSvg from '@/app/components/tiles/TileSvg';
import { stateGroups, tiles } from '@/app/data/tiles';
import '@/app/globals.css';
import {
  ahAllFree,
  ahSectionState,
  ahState,
  observeAhSection,
  operateAh,
  projectAh,
  releaseAhSection,
  reserveAhDeparture,
  type AhCommand,
  type AhConfiguration,
} from '@/lib/station/automatic-block';
import { sessionDocumentSchema, stationDocumentSchema } from '@/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '@/lib/station/layout';
import '@/styles/aero-theme.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './preview.css';
function fixture(variant: AhConfiguration['variant'], arrangement: AhConfiguration['arrangement']) {
  const stations = ['a', 'b'].map((stationId) => {
    const layout = createInitialStationLayout(10, 4, tiles, stateGroups);
    placePieceAt(
      layout,
      arrangement === 'split' ? 'lineblockAhSig' : 'lineblockAhNoSig',
      0,
      0,
      tiles,
      stateGroups,
    );
    return stationDocumentSchema.parse({
      _id: stationId,
      sessionId: 'preview-ah',
      stationId,
      layout,
      revision: 0,
      createdAt: '',
      updatedAt: '',
      runtime: {
        pendingActions: {},
        lineblockPremainLinks: {},
        premainSignalStates: {},
        routeSelection: null,
        activeTrainRoutes: {},
        switchAlignments: {},
      },
    });
  });
  const ids = stations.map((s) =>
    Object.keys(s.layout.pieces).find((id) => s.layout.pieces[id].type.startsWith('lineblockAh'))!,
  );
  const session = sessionDocumentSchema.parse({
    _id: 'preview-ah',
    status: 'active',
    mockMode: true,
    createdAt: '',
    updatedAt: '',
    topology: {
      lineblockLinks: {
        link: {
          id: 'link',
          sessionId: 'preview-ah',
          a: { stationId: 'a', pieceId: ids[0] },
          b: { stationId: 'b', pieceId: ids[1] },
          defaultFlow: variant === 'ah83' ? 'neutral' : 'b-receiving',
          createdAt: '',
        },
      },
    },
    runtime: {
      trains: {},
      physicalOccupations: {},
      lineblocks: {
        link: {
          arrivalAcknowledgementEligible: false,
          entryPassed: false,
          entryReleasePieceIds: [],
          trainId: null,
          updatedAt: '',
        },
      },
    },
  });
  const config = { variant, arrangement, combinedDistant: false };
  stations.forEach((s, i) => (s.layout.pieces[ids[i]].ah = config));
  const state = ahState(session, session.topology.lineblockLinks.link);
  observeAhSection(
    state,
    'a',
    arrangement === 'split' ? 'near' : 'whole',
    'preview-a',
    false,
    false,
    new Date().toISOString(),
  );
  if (arrangement === 'split')
    observeAhSection(state, 'b', 'near', 'preview-b', false, false, new Date().toISOString());
  stations.forEach((s) => projectAh(s, session));
  return { session, stations, ids, config, route: false };
}
function App() {
  const [view, setView] = useState(() => fixture('ah83', 'split'));
  const [error, setError] = useState('');
  const [dark, setDark] = useState(false);
  const [mirrored, setMirrored] = useState(false);
  const update = (fn: (v: typeof view) => void) => {
    try {
      const next = structuredClone(view);
      fn(next);
      next.stations.forEach((s) => projectAh(s, next.session));
      setView(next);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const state = ahState(view.session, view.session.topology.lineblockLinks.link);
  const detect = (side: 'a' | 'b', status: 'free' | 'occupied' | 'unknown') =>
    update((v) => {
      const s = ahState(v.session, v.session.topology.lineblockLinks.link);
      observeAhSection(
        s,
        side,
        v.config.arrangement === 'split' ? 'near' : 'whole',
        'preview-' + side,
        status === 'occupied',
        status === 'unknown',
        new Date().toISOString(),
      );
      if (status === 'occupied') {
        s.locked[side] = true;
        if (v.config.arrangement === 'single') s.locked[side === 'a' ? 'b' : 'a'] = true;
      }
      releaseAhSection(s, v.config, side, true);
      if (v.config.arrangement === 'single')
        releaseAhSection(s, v.config, side === 'a' ? 'b' : 'a', true);
    });
  return (
    <main className="ah-preview">
      <header className="aero-caption">Automatické hradlo · ukážka zmien</header>
      <div className="ah-toolbar">
        <strong>Izolované testovacie údaje · bez pripojenia k hre</strong>
        <select
          className="aero-input"
          aria-label="Ukážka typu"
          value={view.config.variant + ':' + view.config.arrangement}
          onChange={(e) => {
            const [variant, arrangement] = e.target.value.split(':');
            setView(
              fixture(
                variant as AhConfiguration['variant'],
                arrangement as AhConfiguration['arrangement'],
              ),
            );
            setError('');
          }}
        >
          {['ah83', 'ah82a'].flatMap((v) =>
            ['split', 'single'].map((a) => (
              <option key={v + a} value={v + ':' + a}>
                {v === 'ah83' ? 'AH-83' : 'AH-82A'} ·{' '}
                {a === 'split' ? 's oddielovým návestidlom' : 'bez oddielového návestidla'}
              </option>
            )),
          )}
        </select>
        <label>
          <input
            type="checkbox"
            checked={dark}
            onChange={(e) => {
              setDark(e.target.checked);
              document.documentElement.classList.toggle('dark', e.target.checked);
            }}
          />{' '}
          Tmavá téma
        </label>
        <label>
          <input
            type="checkbox"
            checked={mirrored}
            onChange={(e) => setMirrored(e.target.checked)}
          />{' '}
          Zrkadliť pult
        </label>
      </div>
      <section className="ah-panels">
        {view.stations.map((station, i) => {
          const side = i === 0 ? 'a' : 'b',
            id = view.ids[i],
            piece = { ...station.layout.pieces[id], mirrored };
          return (
            <article key={side}>
              <h2>
                {i === 0 ? 'Kolárovo' : 'Veselé'}{' '}
                <small>testovací koniec {side.toUpperCase()}</small>
              </h2>
              <div
                className="ah-panel"
                style={{ width: (view.config.arrangement === 'split' ? 7 : 5) * 65, height: 130 }}
              >
                <TileSvg
                  tileKey={piece.type}
                  tile={tiles[piece.type]}
                  stateGroups={stateGroups}
                  selections={piece.state.groups}
                  textValues={piece.state.texts}
                  orientation={{ rotation: 0, mirrored }}
                  className="h-full w-full"
                />
                <AhTileControls
                  piece={piece}
                  tileSize={65}
                  busy={false}
                  onCommand={(command) =>
                    update((v) =>
                      operateAh(
                        ahState(v.session, v.session.topology.lineblockLinks.link),
                        v.config,
                        side,
                        command as AhCommand,
                        v.route,
                      ),
                    )
                  }
                />
              </div>
              <p>
                Súhlas:{' '}
                <b>
                  {state.sender === null
                    ? 'neutrálny'
                    : state.sender === side
                      ? 'prijatý'
                      : 'udelený susedovi'}
                </b>{' '}
                · voľnosť: <b>{piece.state.groups.ahFree.state}</b>
              </p>
              {view.config.arrangement === 'split' ? (
                <p>
                  Návestidlo k stanici:{' '}
                  <b>
                    {piece.state.groups.signal.state === 'shunt'
                      ? 'PN · červená + blikajúca biela'
                      : piece.state.groups.signal.state === 'departure'
                        ? 'Voľno · zelená'
                        : 'Stoj · červená'}
                  </b>
                </p>
              ) : null}
              <details>
                <summary>Obsluha / záznamy</summary>
                <p>
                  Panel s návestidlom: Traťový súhlas ľavým tlačidlom udeľuje súhlas (AH-82A podľa
                  stavu žiada); pravé tlačidlo ho ruší alebo vracia AH-83 do neutrálnej polohy.
                  Panel bez návestidla má samostatné tlačidlá udelenia a žiadosti. Stoj a PN sa
                  stlačením zapnú, ďalším stlačením uvoľnia.
                </p>
                <p>
                  Evidované zásahy: {state.operations[side]} · PN: {state.pnCount[side]}
                </p>
              </details>
            </article>
          );
        })}
      </section>
      <section className="ah-testing">
        <h2>Simulácia traťových oddielov</h2>
        <p>
          Ide o ovládanie ukážky. V hre tieto údaje dodáva existujúci snímač Occupancy cez
          Prepojovač.
        </p>
        {(view.config.arrangement === 'split' ? ['a', 'b'] : ['a']).map((raw) => {
          const side = raw as 'a' | 'b';
          return (
            <div key={side}>
              <b>
                {view.config.arrangement === 'single'
                  ? 'Celý úsek'
                  : side === 'a'
                    ? 'Oddiel pri Kolárove'
                    : 'Oddiel pri Veselom'}
              </b>
              <span>
                {ahSectionState(state, view.config.arrangement === 'single' ? 'whole' : side)}
              </span>
              {['free', 'occupied', 'unknown'].map((status) => (
                <button
                  className="aero-btn"
                  key={status}
                  onClick={() => detect(side, status as 'free' | 'occupied' | 'unknown')}
                >
                  {status === 'free'
                    ? 'Voľný'
                    : status === 'occupied'
                      ? 'Obsadený'
                      : 'Strata detektora'}
                </button>
              ))}
            </div>
          );
        })}
        <div>
          <button
            className="aero-btn"
            onClick={() =>
              update((v) => {
                const s = ahState(v.session, v.session.topology.lineblockLinks.link);
                if (!s.sender || !ahAllFree(s, v.config))
                  throw Error('Najprv udeľte súhlas a uvoľnite oddiely.');
                reserveAhDeparture(s, s.sender);
                v.route = true;
              })
            }
          >
            Postaviť odchodovú cestu
          </button>
          <button
            className="aero-btn"
            onClick={() =>
              update((v) => {
                v.route = false;
                if (v.config.variant === 'ah82a') {
                  const s = ahState(v.session, v.session.topology.lineblockLinks.link);
                  if (s.sender) s.locked[s.sender] = false;
                }
              })
            }
          >
            Zrušiť odchodovú cestu
          </button>
        </div>
        <p>
          AH-83 po zrušení nepoužitej cesty zachová blokovú podmienku; skúste evidované rušenie na
          oboch koncoch. V skutočnej prevádzke sa postup riadi miestnou úpravou.
        </p>
      </section>
      <div role="status" className={error ? 'ah-error' : 'ah-status'}>
        {error ||
          'Pripravené · obsluhujte tlačidlá priamo na pulte. Nové detektory začínajú ako neznáme v ostrom systéme; ukážka ich inicializovala na voľné.'}
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
