import StationEditorClient from '@/app/components/editor/StationEditorClient';
import StationRuntimeBoard from '@/app/components/runtime/StationRuntimeBoard';
import { stateGroups, tiles } from '@/app/data/tiles';
import '@/app/globals.css';
import { I18nProvider, useTranslation } from '@/lib/i18n/client';
import type { RobloxResolvedSignalAspect } from '@/lib/station/domain';
import { placePieceAt } from '@/lib/station/layout';
import { formatLineblockEndpoint, getLineblockEndpoints } from '@/lib/station/lineblock-endpoints';
import { resolveRouteSignalAspects } from '@/lib/station/route-signal-aspects';
import { buildSignalRoutePlans } from '@/lib/station/routes';
import '@/styles/aero-theme.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { cestoveFixture } from '../fixtures/cestove';
import { buildPreviewRoute, setPreviewStation } from './api';

const f = cestoveFixture(false, false, true);
const endpointStation = structuredClone(f.station);
for (const [x, y, track] of [
  [0, 0, '1'],
  [12, 3, '2'],
] as const) {
  const id = placePieceAt(endpointStation.layout, 'lineblock', x, y, tiles, stateGroups)!;
  endpointStation.layout.pieces[id].trackLabel = track;
}
setPreviewStation(f.station);
function aspectLabel(aspect: RobloxResolvedSignalAspect | undefined) {
  if (!aspect || aspect === 'danger') return 'Stoj';
  if (aspect === 'shunt') return 'Posun dovolený';
  if (aspect === 'proceed') return 'Voľno';
  const repeat = aspect.endsWith('Repeated') ? ' · opakovanie (biele svetlo)' : '';
  const local = aspect.match(/^proceed(\d+)/)?.[1];
  const expected = aspect.match(/(?:Expect|expect)(\d+)/)?.[1];
  const next =
    aspect.includes('Caution') || aspect.startsWith('caution')
      ? 'Výstraha'
      : expected
        ? `očakávajte ${expected} km/h`
        : 'voľno';
  return (local ? `Rýchlosť ${local} km/h a ${next}` : next) + repeat;
}
function Preview() {
  const t = useTranslation();
  const [station, setStation] = useState(f.station),
    [tab, setTab] = useState('test'),
    [error, setError] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const update = (s: typeof station) => {
    setPreviewStation(s);
    setStation(s);
  };
  const build = (from: string, to: string) => {
    try {
      setError(null);
      setStation(buildPreviewRoute(from, to));
    } catch (e) {
      setError(String(e));
    }
  };
  const routes = Object.values(station.runtime.activeTrainRoutes);
  const base = new Map<string, RobloxResolvedSignalAspect>();
  for (const [id, p] of Object.entries(station.layout.pieces))
    if (p.state.groups.signal)
      base.set(
        id,
        p.state.groups.signal.state === 'default' || p.state.groups.signal.state === 'danger'
          ? 'danger'
          : p.state.groups.signal.state === 'shunt'
            ? 'shunt'
            : p.state.groups.signal.state === 'caution'
              ? 'caution'
              : 'proceed',
      );
  const aspects = resolveRouteSignalAspects(
    station,
    routes,
    buildSignalRoutePlans(station, routes, tiles),
    base,
  );
  return (
    <main
      style={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--aero-bg)',
        color: 'var(--aero-text)',
      }}
    >
      <div className="aero-caption px-3 py-2">
        <strong>Cestové návestidlá a rozlíšenie traťových súhlasov</strong> · izolované testovacie
        údaje
      </div>
      <div className="aero-toolbar flex flex-wrap items-center gap-2 p-2">
        <button className="aero-btn" onClick={() => setTab('test')}>
          Skúška ciest
        </button>
        <button className="aero-btn" onClick={() => setTab('editor')}>
          Editor a nastavenia
        </button>
        <button
          className="aero-btn"
          onClick={() => {
            document.documentElement.classList.toggle('dark', !dark);
            setDark(!dark);
          }}
        >
          Svetlá / tmavá téma
        </button>
        <button
          className="aero-btn"
          onClick={() => {
            update(structuredClone(f.station));
            setError(null);
          }}
        >
          Reset ukážky
        </button>
      </div>
      {tab === 'editor' ? (
        <div className="aero-embedded-tool flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="station-editor-page flex min-h-0 flex-1 flex-col overflow-hidden">
            <StationEditorClient
              tiles={tiles}
              stateGroups={stateGroups}
              initialLayout={station.layout}
              draftId="isolated-cestove-preview-buttons-v2"
            />
          </div>
        </div>
      ) : (
        <div style={{ overflow: 'auto', padding: 12, display: 'grid', gap: 12 }}>
          <p>
            Náhľad neovláda hru ani uložené stanice. Pre S → L3 vyberte PrS a zelené tlačidlo L3. Po
            častiach vyberte PrS → Sc3; ďalej zelené tlačidlo Sc3 → zelené tlačidlo L3 a L3 → PrL.
            Biela polovica rovnakého tlačidlového dielu slúži pre posun. PrL patrí k protiľahlému
            vchodovému návestidlu L.
          </p>
          <div className="aero-toolbar flex flex-wrap gap-2 p-2">
            <button className="aero-btn" onClick={() => build(f.approach, f.departureButton)}>
              S → L3 cez Sc3
            </button>
            <button className="aero-btn" onClick={() => build(f.approach, f.scButton)}>
              Vchod po Sc3
            </button>
            <button className="aero-btn" onClick={() => build(f.scButton, f.departureButton)}>
              Sc3 → L3
            </button>
            <button className="aero-btn" onClick={() => build(f.departureButton, f.outward)}>
              L3 → trať
            </button>
            <label>
              Výhybka – do odbočky{' '}
              <select
                className="aero-select"
                value={station.layout.pieces[f.turnout!].switchSpeed ?? 40}
                onChange={(e) => {
                  const s = structuredClone(station);
                  s.layout.pieces[f.turnout!].switchSpeed = Number(e.target.value) as 40;
                  update(s);
                }}
              >
                {[40, 60, 80, 100].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Sc3 – zábrzdná vzdialenosť{' '}
              <select
                className="aero-select"
                value={station.layout.pieces[f.sc].signalBrakingDistance ?? 'normal'}
                onChange={(e) => {
                  const s = structuredClone(station);
                  s.layout.pieces[f.sc].signalBrakingDistance = e.target.value as 'normal';
                  update(s);
                }}
              >
                <option value="normal">Štandardná</option>
                <option value="short">Čl. 71 – dva pásy</option>
                <option value="repeated">Čl. 72 – opakovanie</option>
              </select>
            </label>
          </div>
          <div
            style={{
              height: 320,
              minHeight: 200,
              overflow: 'hidden',
              border: '1px solid var(--aero-panel-border)',
            }}
          >
            <StationRuntimeBoard
              station={station}
              onErrorChange={setError}
              onStationSnapshot={update}
              onLineblockSnapshots={() => {}}
            />
          </div>
          <table className="manager-table">
            <thead>
              <tr>
                <th>Návestidlo</th>
                <th>Fyzická návesť</th>
              </tr>
            </thead>
            <tbody>
              {[f.entry, f.sc, f.departure].map((id) => (
                <tr key={id}>
                  <td>{station.layout.pieces[id].state.texts.text}</td>
                  <td>{aspectLabel(aspects.get(id))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <label>
            Rozlíšené traťové súhlasy – ukážka dvoch samostatných panelov{' '}
            <select className="aero-select w-full">
              {getLineblockEndpoints(endpointStation).map((e) => (
                <option key={e.pieceId}>
                  {station.stationId} — {formatLineblockEndpoint(e, t)}
                </option>
              ))}
            </select>
          </label>
          <p>
            V editore kliknite pravým tlačidlom na Sc3: Funkcia návestidla → Cestové návestidlo;
            predzvestná funkcia a zábrzdná vzdialenosť. Grafické lampy zostávajú zelená/biela. Dva
            pásy podľa čl. 71 treba vytvoriť na fyzickom modeli.
          </p>
        </div>
      )}
      <div
        role="status"
        style={{
          minHeight: 30,
          padding: '6px 12px',
          borderTop: '1px solid var(--aero-panel-border)',
        }}
      >
        {error ?? 'Bez pripojenia k živej sieti · zmeny iba v pamäti prehliadača'}
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <I18nProvider>
      <Preview />
    </I18nProvider>
  </BrowserRouter>,
);
