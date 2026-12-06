'use client';
import { useTranslation } from '@/lib/i18n/client';

import AuthoringTools from '@/app/components/authoring/AuthoringTools';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { ahConfiguration, type AhSection } from '@/lib/station/automatic-block';

import Link from '@/lib/link';
import type { ChangeEvent, MouseEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { FILLER_TILE_KEY } from '@/app/components/editor/constants';
import { useResponsiveTileSize } from '@/app/components/editor/hooks/useResponsiveTileSize';
import type { EditorState } from '@/app/components/editor/types';
import { getRenderablePieces, parseCellRef, toCellKey } from '@/app/components/editor/utils';
import TileSvg from '@/app/components/tiles/TileSvg';
import type { StateGroupRegistry, TileCatalog } from '@/app/components/tiles/tile-catalog';

type LinkEntry = {
  stationId: string;
  pieceId: string;
  traversalState?: string;
  ahSection?: AhSection;
  signalRole?: 'distant';
};

interface Props {
  tiles: TileCatalog;
  stateGroups: StateGroupRegistry;
}

export default function StationLinkerClient({ tiles, stateGroups }: Props) {
  const t = useTranslation();
  const [stationId, setStationId] = useState('');
  const [ahRole, setAhRole] = useState<'signal' | 'distant' | AhSection>('signal');
  const [layout, setLayout] = useState<EditorState | null>(null);
  const [selectedPieceIds, setSelectedPieceIds] = useState<string[]>([]);
  const [copiedPieceIds, setCopiedPieceIds] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [lastCopiedCount, setLastCopiedCount] = useState(0);
  const [ctrlSelectionActive, setCtrlSelectionActive] = useState(false);
  const [selectedTraversalIndex, setSelectedTraversalIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedPieceIdsRef = useRef<string[]>([]);

  const boardWidth = layout?.width ?? 16;
  const tileSize = useResponsiveTileSize(boardWidth);

  const renderablePieces = useMemo(() => (layout ? getRenderablePieces(layout) : []), [layout]);
  const selectedPieceIdSet = useMemo(() => new Set(selectedPieceIds), [selectedPieceIds]);
  const copiedPieceIdSet = useMemo(() => new Set(copiedPieceIds), [copiedPieceIds]);

  const selectedCount = selectedPieceIds.length;
  const copiedCount = copiedPieceIds.length;

  const selectedTraversalOptions = useMemo(() => {
    if (!layout || selectedPieceIds.length === 0) {
      return ['none'];
    }

    const options = new Set<string>(['none']);
    selectedPieceIds.forEach((pieceId) => {
      const piece = layout.pieces[pieceId];
      const traversable = piece ? tiles[piece.type]?.traversable : false;
      if (!traversable || typeof traversable !== 'object') {
        return;
      }

      Object.keys(traversable).forEach((stateKey) => {
        options.add(stateKey);
      });
    });

    return Array.from(options);
  }, [layout, selectedPieceIds, tiles]);

  const effectiveTraversalIndex = Math.min(
    selectedTraversalIndex,
    Math.max(0, selectedTraversalOptions.length - 1),
  );
  const selectedTraversalState = selectedTraversalOptions[effectiveTraversalIndex] ?? 'none';

  const buildPayload = useCallback(
    (pieceIds: string[]): LinkEntry[] =>
      pieceIds.map((pieceId) => ({
        ...(function () {
          const piece = layout?.pieces[pieceId];
          const traversable = piece ? tiles[piece.type]?.traversable : false;
          const supportsSelectedTraversal =
            selectedTraversalState !== 'none' &&
            traversable &&
            typeof traversable === 'object' &&
            selectedTraversalState in traversable;

          return {
            stationId: stationId.trim().toLowerCase(),
            pieceId,
            ...(piece && ahConfiguration(piece) && ['whole', 'near', 'far'].includes(ahRole)
              ? { ahSection: ahRole as AhSection }
              : {}),
            ...(piece && ahConfiguration(piece) && ahRole === 'distant'
              ? { signalRole: 'distant' as const }
              : {}),
            ...(supportsSelectedTraversal ? { traversalState: selectedTraversalState } : {}),
          };
        })(),
      })),
    [ahRole, layout, selectedTraversalState, stationId, tiles],
  );

  useEffect(() => {
    selectedPieceIdsRef.current = selectedPieceIds;
  }, [selectedPieceIds]);

  const copyPieceIds = useCallback(
    async (pieceIds: string[]) => {
      const normalizedStationId = stationId.trim().toLowerCase();
      if (!normalizedStationId) {
        setCopyStatus('Najprv zadajte stanicu.');
        return;
      }

      if (pieceIds.length === 0) {
        return;
      }

      for (const id of pieceIds) {
        const piece = layout?.pieces[id];
        const config = piece ? ahConfiguration(piece) : null;
        if (
          config &&
          (['whole', 'near', 'far'].includes(ahRole)
            ? (config.arrangement === 'single') !== (ahRole === 'whole')
            : piece?.type !== 'lineblockAhSig')
        ) {
          setCopyStatus('Vyberte rolu zodpovedajúcu počtu traťových oddielov a návestidlu AH.');
          return;
        }
      }
      const payload = JSON.stringify(buildPayload(pieceIds), null, 2);

      try {
        await navigator.clipboard.writeText(payload);
        setCopiedPieceIds((current) => Array.from(new Set([...current, ...pieceIds])));
        setSelectedPieceIds([]);
        setLastCopiedCount(pieceIds.length);
        setCopyStatus(t('Copied element links: {0}.', pieceIds.length));
      } catch {
        setCopyStatus('Prepojenie sa nepodarilo skopírovať do schránky.');
      }
    },
    [ahRole, layout, buildPayload, stationId, t],
  );

  useEffect(() => {
    const cycleTraversal = (direction: -1 | 1) => {
      if (selectedTraversalOptions.length <= 1) {
        return;
      }

      setSelectedTraversalIndex((current) => {
        const start = Math.min(current, Math.max(0, selectedTraversalOptions.length - 1));
        const next = start + direction;
        if (next < 0) {
          return selectedTraversalOptions.length - 1;
        }
        if (next >= selectedTraversalOptions.length) {
          return 0;
        }
        return next;
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Control' || event.key === 'Meta') {
        setCtrlSelectionActive(true);
        return;
      }

      if (!ctrlSelectionActive) {
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        cycleTraversal(-1);
        return;
      }

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        cycleTraversal(1);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key !== 'Control' && event.key !== 'Meta') {
        return;
      }

      setCtrlSelectionActive(false);
      const pieceIds = selectedPieceIdsRef.current;
      if (pieceIds.length > 0) {
        void copyPieceIds(pieceIds);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [copyPieceIds, ctrlSelectionActive, selectedTraversalOptions.length]);

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const parsed = JSON.parse(await file.text()) as EditorState;
    setLayout({
      ...parsed,
      connections: parsed.connections ?? {},
    });
    setSelectedPieceIds([]);
    setCopiedPieceIds([]);
    setLastCopiedCount(0);
    setCopyStatus(null);
    setCtrlSelectionActive(false);
    setSelectedTraversalIndex(0);
    event.target.value = '';
  };

  const handleTileClick = (x: number, y: number, event: MouseEvent<HTMLButtonElement>) => {
    if (!layout) {
      return;
    }

    const { pieceId } = parseCellRef(layout.map[y][x]);
    const piece = layout.pieces[pieceId];
    if (!piece || piece.type === FILLER_TILE_KEY) {
      return;
    }

    setCopyStatus(null);
    if (event.ctrlKey || event.metaKey) {
      setCtrlSelectionActive(true);
      setSelectedPieceIds((current) => {
        const alreadySelected = current.includes(pieceId);
        return alreadySelected ? current.filter((id) => id !== pieceId) : [...current, pieceId];
      });
      return;
    }

    setCtrlSelectionActive(false);
    setSelectedPieceIds([pieceId]);
    setSelectedTraversalIndex(0);
    void copyPieceIds([pieceId]);
  };

  const handleTileContextMenu = (x: number, y: number, event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();

    if (!layout) {
      return;
    }

    const { pieceId } = parseCellRef(layout.map[y][x]);
    const piece = layout.pieces[pieceId];
    if (!piece || piece.type === FILLER_TILE_KEY) {
      return;
    }

    setCopyStatus(null);
    setCopiedPieceIds((current) => {
      const targetPieceIds = selectedPieceIdSet.has(pieceId) ? selectedPieceIds : [pieceId];
      if (targetPieceIds.length === 0) {
        return current;
      }

      const next = current.filter((id) => !targetPieceIds.includes(id));
      return next.length === current.length ? current : next;
    });
  };

  return (
    <main className="aero-tool railway-authoring flex h-screen flex-col overflow-hidden bg-[var(--aero-panel-bg)] text-[var(--aero-text)]">
      <header className="authoring-caption">
        <AeroIcon name="link" size={24} />
        <strong className="mr-auto">{t('Prepojenie koľajiska s Roblox')}</strong>
        <Link href="/map" className="aero-btn">
          <AeroIcon name="back" /> {t('Späť na sieť staníc')}{' '}
        </Link>
      </header>
      <AuthoringTools id="linker-tools" title={t('Nástroje prepojenia')}>
        <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-[var(--aero-ribbon-border)] bg-[var(--aero-ribbon-bg)] p-3 text-xs">
          <div className="flex min-w-52 flex-col gap-1">
            <label htmlFor="station-id" className="text-xs font-semibold">
              {' '}
              {t('Stanica')}{' '}
            </label>
            <input
              id="station-id"
              type="text"
              value={stationId}
              onChange={(event) => setStationId(event.target.value)}
              placeholder={t('Názov stanice')}
              className="aero-input"
            />
          </div>

          <button type="button" onClick={() => fileInputRef.current?.click()} className="aero-btn">
            <AeroIcon name="open" /> {t('Otvoriť plán zo súboru…')}{' '}
          </button>

          <label className="text-xs">
            {t('AH · pripájaný objekt')}{' '}
            <select
              className="aero-input"
              aria-label={t('Rola prepojenia AH')}
              value={ahRole}
              onChange={(e) => setAhRole(e.target.value as typeof ahRole)}
            >
              <option value="signal">{t('Oddielové návestidlo smerom k tejto stanici')}</option>
              <option value="distant">{t('Samostatná predzvesť oddielového návestidla')}</option>
              <option value="whole">{t('Detektor · celý medzistaničný oddiel')}</option>
              <option value="near">{t('Detektor · oddiel pri tejto stanici')}</option>
              <option value="far">{t('Detektor · oddiel pri susednej stanici')}</option>
            </select>
          </label>
          <div className="text-xs text-[var(--aero-text)]">
            {' '}
            {t('Vybrané:')} {selectedCount} {t('· Skopírované:')} {copiedCount}
          </div>

          <div className="w-full text-xs text-[var(--aero-text-muted)]">
            {' '}
            {t(
              'Kliknutím skopírujete prepojenie. Podržte Ctrl na výber viacerých prvkov; šípkami doľava a doprava vyberte priechod. Uvoľnením Ctrl skopírujete skupinu. Pravým tlačidlom zrušíte označenie skopírovaných prvkov.',
            )}{' '}
          </div>
        </div>
      </AuthoringTools>
      {copyStatus ? (
        <div
          role="status"
          className="border-b border-[var(--status-border)] bg-[var(--status-bg)] px-3 py-2 text-xs"
        >
          {t(copyStatus)}
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1 items-start justify-center overflow-auto bg-neutral-400">
        {layout ? (
          <div
            className="relative shrink-0 bg-neutral-500"
            style={{
              width: layout.width * tileSize,
              height: layout.height * tileSize,
              marginTop: 'auto',
              marginBottom: 'auto',
            }}
          >
            <div
              className="absolute inset-0"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(0,0,0,0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.2) 1px, transparent 1px)',
                backgroundSize: `${tileSize}px ${tileSize}px`,
              }}
            />

            {selectedPieceIds.length > 0 ? (
              <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded border border-neutral-800/70 bg-neutral-950/80 px-4 py-2 text-center text-sm text-white">
                <div>{t('Priechod')}</div>
                <div className="font-mono text-base">
                  {selectedTraversalState === 'none' ? t('none') : t(selectedTraversalState)}
                </div>
                <div className="mt-1 text-xs text-neutral-300">
                  {' '}
                  {t('Naposledy skopírované:')} {lastCopiedCount}
                </div>
              </div>
            ) : null}

            {renderablePieces.map(({ pieceId, anchorX, anchorY }) => {
              const piece = layout.pieces[pieceId];
              const tile = tiles[piece.type];

              return (
                <div
                  key={pieceId}
                  className="pointer-events-none absolute"
                  style={{
                    left: anchorX * tileSize,
                    top: anchorY * tileSize,
                    width: tile.space.x * tileSize,
                    height: tile.space.y * tileSize,
                  }}
                >
                  <TileSvg
                    tileKey={piece.type}
                    tile={tile}
                    stateGroups={stateGroups}
                    selections={piece.state.groups}
                    textValues={piece.state.texts}
                    orientation={{
                      rotation: piece.rotation,
                      mirrored: piece.mirrored,
                    }}
                    className="h-full w-full object-contain"
                  />
                </div>
              );
            })}

            {layout.map.map((row, y) =>
              row.map((value, x) => {
                const { pieceId } = parseCellRef(value);
                const piece = layout.pieces[pieceId];
                const filler = piece?.type === FILLER_TILE_KEY;
                const selected = selectedPieceIdSet.has(pieceId);
                const copied = copiedPieceIdSet.has(pieceId);

                return (
                  <button
                    type="button"
                    key={toCellKey(x, y)}
                    onClick={(event) => handleTileClick(x, y, event)}
                    onContextMenu={(event) => handleTileContextMenu(x, y, event)}
                    className={`absolute border ${
                      copied
                        ? 'border-emerald-700 bg-emerald-500/35'
                        : selected
                          ? `border-sky-600 ${ctrlSelectionActive ? 'bg-sky-500/35' : 'bg-sky-400/30'}`
                          : 'border-transparent'
                    } ${filler ? 'cursor-default' : 'cursor-pointer'}`}
                    style={{
                      left: x * tileSize,
                      top: y * tileSize,
                      width: tileSize,
                      height: tileSize,
                    }}
                  />
                );
              }),
            )}
          </div>
        ) : (
          <div className="m-auto text-sm text-neutral-800">
            {' '}
            {t(
              'Otvorte plán stanice zo súboru. Potom vyberajte prvky, ktoré chcete prepojiť s Roblox.',
            )}{' '}
          </div>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        onChange={handleImport}
        className="hidden"
      />
    </main>
  );
}
