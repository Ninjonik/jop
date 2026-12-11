'use client';
import { useTranslation } from '@/lib/i18n/client';

import TileSvg from '@/app/components/tiles/TileSvg';
import type { StateGroupRegistry, TileCatalog } from '@/app/components/tiles/tile-catalog';
import { createPieceRecord } from '@/lib/station/layout';
import { useMemo, useState } from 'react';

interface Props {
  tileKeys: string[];
  tiles: TileCatalog;
  stateGroups: StateGroupRegistry;
  onSelect: (tileKey: string) => void;
  activeTile?: string | null;
}

export default function PlacementToolbar({
  tileKeys,
  tiles,
  stateGroups,
  onSelect,
  activeTile,
}: Props) {
  const t = useTranslation();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const categoryFor = (key: string) =>
    /switch/i.test(key)
      ? 'switch'
      : /signal/i.test(key)
        ? 'signal'
        : /lineblock/i.test(key)
          ? 'block'
          : /track/i.test(key)
            ? 'track'
            : /sign/i.test(key)
              ? 'label'
              : 'control';
  const shown = useMemo(
    () =>
      tileKeys.filter(
        (key) =>
          key !== 'filler' &&
          (category === 'all' || categoryFor(key) === category) &&
          `${t(key)} ${key}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
      ),
    [tileKeys, category, search, t],
  );
  return (
    <div className="editor-library authoring-palette">
      <label>
        {t('Vyhľadať prvok')}
        <input className="aero-input" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <label>
        {t('Kategória')}
        <select
          className="aero-select"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {[
            ['all', 'Všetky prvky'],
            ['track', 'Koľaje'],
            ['switch', 'Výhybky'],
            ['signal', 'Návestidlá'],
            ['block', 'Traťové zabezpečenie'],
            ['control', 'Ovládače'],
            ['label', 'Popisy'],
          ].map(([value, label]) => (
            <option key={value} value={value}>
              {t(label)}
            </option>
          ))}
        </select>
      </label>
      <div className="editor-library-items">
        {[...shown]
          .sort((a, b) => a.localeCompare(b))
          .map((tileKey) => {
            const tile = tiles[tileKey];
            const previewPiece = createPieceRecord(tileKey, tile, stateGroups);

            return (
              <button
                type="button"
                key={tileKey}
                title={t(tileKey)}
                aria-label={t(tileKey)}
                aria-pressed={activeTile === tileKey}
                onClick={() => onSelect(tileKey)}
                className="editor-library-piece"
              >
                <TileSvg
                  tileKey={tileKey}
                  tile={tile}
                  stateGroups={stateGroups}
                  selections={previewPiece.state.groups}
                  textValues={previewPiece.state.texts}
                  className="editor-library-symbol"
                />
                <span>
                  {t(tileKey)}
                  <small>
                    {tile.space.x} × {tile.space.y}
                  </small>
                </span>
              </button>
            );
          })}
        {!shown.length && <p>{t('Žiadne zodpovedajúce prvky.')}</p>}
      </div>
    </div>
  );
}
