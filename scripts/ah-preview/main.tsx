import { LineblockBuzzer } from '@/app/components/dis/LineblockBuzzer';
import {
  createLineblockRequestPlayer,
  lineblockSoundPaths,
  playLineblockAudio,
} from '@/app/components/dis/lineblock-audio';
import { AhTileControls } from '@/app/components/runtime/AhTileControls';
import TileSvg from '@/app/components/tiles/TileSvg';
import { stateGroups, tiles } from '@/app/data/tiles';
import '@/app/globals.css';
import { setBrowserSettings, useBrowserSettings } from '@/lib/dis/browser-settings';
import {
  ahSectionState,
  ahState,
  canAhDepart,
  observeAhSection,
  operateAh,
  projectAh,
  releaseAhSection,
  reserveAhDeparture,
  type AhCommand,
  type AhConfiguration,
} from '@/lib/station/automatic-block';
import { sessionDocumentSchema, stationDocumentSchema } from '@/lib/station/domain';
import {
  createInitialStationLayout,
  getAhPanelOrientation,
  placePieceAt,
} from '@/lib/station/layout';
import '@/styles/aero-theme.css';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './preview.css';
function fixture(variant: AhConfiguration['variant'], arrangement: AhConfiguration['arrangement']) {
  const stations = ['a', 'b'].map((stationId, index) => {
    const layout = createInitialStationLayout(10, 4, tiles, stateGroups);
    placePieceAt(
      layout,
      arrangement === 'split' ? 'lineblockAhSig' : 'lineblockAhNoSig',
      0,
      0,
      tiles,
      stateGroups,
      getAhPanelOrientation(index === 0 ? 'left' : 'right'),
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
  return { session, stations, ids, config, route: false, entryClosed: { a: true, b: true } };
}
function App() {
  const audioSettings = useBrowserSettings();
  const [view, setView] = useState(() => fixture('ah83', 'split'));
  const [error, setError] = useState('');
  const [dark, setDark] = useState(false);
  const testSound = useRef<{ play: () => Promise<void>; stop: () => void } | null>(null);
  const [testing, setTesting] = useState(false);
  const stopTestSound = () => {
    testSound.current?.stop();
    testSound.current = null;
    setTesting(false);
  };
  useEffect(
    () => () => {
      testSound.current?.stop();
      testSound.current = null;
    },
    [],
  );
  useEffect(() => {
    void testSound.current
      ?.play()
      .catch(() => setError('Zvuk je zablokovaný. Skontrolujte povolenie zvuku.'));
  }, [audioSettings.lineblockVolume]);
  const update = (fn: (v: typeof view) => void) => {
    try {
      const next = structuredClone(view);
      fn(next);
      const runtime = ahState(next.session, next.session.topology.lineblockLinks.link);
      for (const side of ['a', 'b'] as const)
        releaseAhSection(runtime, next.config, side, next.entryClosed[side]);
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
      if (status === 'occupied' && (v.config.arrangement === 'single' || side === s.sender))
        v.route = false;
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
            stopTestSound();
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
          <option value="ah83:split">AH-83 · s oddielovým návestidlom</option>
          <option value="ah82a:single">AH-82A · bez oddielového návestidla</option>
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
        <span>Ľavá stanica ↔ pravá stanica</span>
        <label>
          Hlasitosť bzučiakov{' '}
          <input
            aria-label="Hlasitosť bzučiakov"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={audioSettings.lineblockVolume}
            onChange={(e) => setBrowserSettings({ lineblockVolume: Number(e.target.value) })}
          />
        </label>
        <button
          className="aero-btn"
          onClick={() => {
            if (testing) {
              stopTestSound();
              return;
            }
            testSound.current?.stop();
            const continuous = view.config.variant === 'ah82a';
            const sound = new Audio(lineblockSoundPaths.consent);
            const player = continuous
              ? createLineblockRequestPlayer()
              : {
                  play: () => playLineblockAudio(sound),
                  stop: () => sound.pause(),
                };
            testSound.current = player;
            setTesting(continuous);
            sound.onended = () => {
              if (testSound.current === player) {
                testSound.current = null;
                setTesting(false);
              }
            };
            void player
              .play()
              .then(() => {
                if (testSound.current !== player) player.stop();
              })
              .catch(() => {
                if (testSound.current === player) {
                  player.stop();
                  testSound.current = null;
                  setTesting(false);
                  setError('Zvuk je zablokovaný. Skontrolujte povolenie zvuku.');
                }
              });
          }}
        >
          {testing ? 'Vypnúť skúšobný bzučiak' : 'Vyskúšať bzučiak'}
        </button>
      </div>
      <section className="ah-panels">
        {view.stations.map((station, i) => {
          const side = i === 0 ? 'a' : 'b',
            id = view.ids[i],
            piece = station.layout.pieces[id];
          return (
            <article key={side}>
              <LineblockBuzzer station={station} enabled />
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
                  orientation={{ rotation: 0, mirrored: piece.mirrored }}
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
              <label>
                <input
                  type="checkbox"
                  checked={view.entryClosed[side]}
                  onChange={(e) =>
                    update((v) => {
                      v.entryClosed[side] = e.target.checked;
                    })
                  }
                />{' '}
                Vchodové návestidlo na Stoj (ukážka)
              </label>
              <details>
                <summary>Obsluha / záznamy</summary>
                <p>
                  Panel s návestidlom: Traťový súhlas ľavým tlačidlom udeľuje súhlas; pravé tlačidlo
                  ho ruší alebo vracia AH-83 do neutrálnej polohy. Panel bez návestidla má
                  samostatné tlačidlá udelenia a žiadosti. Stoj a PN sa stlačením zapnú, ďalším
                  stlačením uvoľnia.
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
                if (!s.sender || v.route || !canAhDepart(s, v.config, s.sender))
                  throw Error(
                    'Najprv prijmite súhlas a uvoľnite odchodový oddiel (pri AH-82A celý úsek).',
                  );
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
          AH-83 po zrušení nepoužitej cesty zachová blokovú podmienku; pre ďalší odchod rovnakým
          smerom ju zrušte na odosielacom konci. V skutočnej prevádzke sa postup riadi miestnou
          úpravou.
        </p>
      </section>
      <div role="status" className={error ? 'ah-error' : 'ah-status'}>
        {error ||
          'Pripravené · obsluhujte tlačidlá priamo na pulte. Nové detektory začínajú ako neznáme v ostrom systéme; ukážka ich inicializovala na voľné.'}
      </div>
    </main>
  );
}
const root = createRoot(document.getElementById('root')!);
root.render(<App />);
// Dispose audio players as well as the React tree during preview hot reload.
const hot = (import.meta as ImportMeta & { hot?: { dispose: (callback: () => void) => void } }).hot;
hot?.dispose(() => root.unmount());
