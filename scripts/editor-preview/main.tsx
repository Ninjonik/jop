import StationEditorClient from '@/app/components/editor/StationEditorClient';
import { stateGroups, tiles } from '@/app/data/tiles';
import '@/app/globals.css';
import { I18nProvider, setLocale } from '@/lib/i18n/client';
import { normalizeStationLayout } from '@/lib/station/domain';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import samples from './stations.json';
function Preview() {
  const [station, setStation] = useState(0),
    [dark, setDark] = useState(false);
  return (
    <>
      <div
        className="aero-toolbar"
        style={{
          height: 38,
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          padding: '4px 8px',
          fontSize: 12,
        }}
      >
        <strong>Izolovaný náhľad · bez zápisu do siete</strong>
        <select
          aria-label="Ukážková stanica"
          className="aero-select"
          value={station}
          onChange={(e) => setStation(Number(e.target.value))}
        >
          {samples.map((s, i) => (
            <option key={i} value={i}>
              {s.stationId}
            </option>
          ))}
        </select>
        <button
          className="aero-btn"
          onClick={() => {
            document.documentElement.classList.toggle('dark', !dark);
            setDark(!dark);
          }}
        >
          Svetlá / tmavá
        </button>
        <button
          className="aero-btn"
          onClick={() => setLocale(document.documentElement.lang === 'en' ? 'sk' : 'en')}
        >
          SK / EN
        </button>
        <span>Ukladanie iba ako lokálny návrh alebo export JSON.</span>
      </div>
      <div
        style={{
          height: 'calc(100vh - 38px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div className="aero-embedded-tool flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="station-editor-page flex h-dvh min-h-0 flex-col overflow-hidden">
              <StationEditorClient
                key={station}
                tiles={tiles}
                stateGroups={stateGroups}
                initialLayout={normalizeStationLayout(samples[station].layout)}
                draftId={'preview-' + samples[station].stationId}
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <I18nProvider>
      <Preview />
    </I18nProvider>
  </BrowserRouter>,
);
