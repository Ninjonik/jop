'use client';
import { useTranslation } from '@/lib/i18n/client';

import AuthoringTools from '@/app/components/authoring/AuthoringTools';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { ahConfiguration, type AhSection } from '@/lib/station/automatic-block';

import { disFetch } from '@/lib/dis/api-client';
import { useDisResource } from '@/lib/dis/use-dis-resource';
import Link from '@/lib/link';
import {
  deserializeStationLayout,
  stationLayoutSchema,
  type PlaceTemplateDocument,
  type PlaceTemplateSummary,
} from '@/lib/station/domain';
import type { StationLayout } from '@/lib/station/layout';
import {
  describeStudioLayout,
  studioLinkSchema,
  studioPieceKey,
  validateStudioLinks,
  type StudioLink,
} from '@/lib/station/studio-link';
import type { ChangeEvent, MouseEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionFeedback } from '../ui/DispatcherFeedback';
import StudioConnection from './StudioConnection';

import { FILLER_TILE_KEY } from '@/app/components/editor/constants';
import { useResponsiveTileSize } from '@/app/components/editor/hooks/useResponsiveTileSize';
import type { EditorState } from '@/app/components/editor/types';
import { getRenderablePieces, parseCellRef, toCellKey } from '@/app/components/editor/utils';
import TileSvg from '@/app/components/tiles/TileSvg';
import type { StateGroupRegistry, TileCatalog } from '@/app/components/tiles/tile-catalog';

interface Props {
  tiles: TileCatalog;
  stateGroups: StateGroupRegistry;
}

export default function StationLinkerClient({ tiles, stateGroups }: Props) {
  const t = useTranslation();
  const [stationId, setStationId] = useState('');
  const [stationLayouts, setStationLayouts] = useState<Record<string, StationLayout>>({});
  const [linkedKeys, setLinkedKeys] = useState<string[]>([]);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateScope, setTemplateScope] = useState<{
    placeId: string;
    universeId: string;
  } | null>(null);
  const { value: templateResult, error: templateError } = useDisResource<{
    templates: (PlaceTemplateSummary & { name: string | null })[];
  }>('/api/roblox/place-templates', { templates: [] }, 60000);
  const [ahRole, setAhRole] = useState<'signal' | 'distant' | AhSection>('signal');
  const [layout, setLayout] = useState<EditorState | null>(null);
  const [selectedPieceIds, setSelectedPieceIds] = useState<string[]>([]);
  const [copiedPieceIds, setCopiedPieceIds] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [lastCopiedCount, setLastCopiedCount] = useState(0);
  const [ctrlSelectionActive, setCtrlSelectionActive] = useState(false);
  const [selectedTraversalIndex, setSelectedTraversalIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const templateRequest = useRef<AbortController | null>(null);
  useEffect(() => () => templateRequest.current?.abort(), []);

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
    (pieceIds: string[]): StudioLink[] =>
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

  const allLayouts = useMemo(
    () => ({
      ...stationLayouts,
      ...(layout && stationId.trim() ? { [stationId.trim().toLowerCase()]: layout } : {}),
    }),
    [stationLayouts, layout, stationId],
  );
  const studioPieces = useMemo(
    () =>
      Object.entries(allLayouts).flatMap(([id, value]) => describeStudioLayout(id, value, tiles)),
    [allLayouts, tiles],
  );
  const studioManifest = useMemo(
    () => ({
      pieces: studioPieces,
      selection: stationId.trim() ? buildPayload(selectedPieceIds) : [],
      ...templateScope,
    }),
    [studioPieces, stationId, buildPayload, selectedPieceIds, templateScope],
  );
  const nextUnlinked = () => {
    const linked = new Set(linkedKeys);
    const next = studioPieces.find((piece) => !linked.has(studioPieceKey(piece)));
    if (!next) {
      setCopyStatus('Všetky načítané prvky sú prepojené.');
      return;
    }
    setStationId(next.stationId);
    setLayout(allLayouts[next.stationId] as EditorState);
    setSelectedPieceIds([next.pieceId]);
    setSelectedTraversalIndex(0);
  };
  async function loadTemplate(key: string) {
    const template = templateResult?.templates.find((item) => item._id === key);
    if (!template || templateRequest.current) return;
    const controller = new AbortController();
    templateRequest.current = controller;
    setTemplateBusy(true);
    try {
      const result = await disFetch<{ template: PlaceTemplateDocument }>(
        `/api/roblox/place-templates/${template.placeId}?universeId=${template.universeId}`,
        { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) },
      );
      controller.signal.throwIfAborted();
      const layouts = Object.fromEntries(
        result.template.schema.stations.map((station) => [
          station.stationId.toLowerCase(),
          deserializeStationLayout(station.layout),
        ]),
      );
      setStationLayouts(layouts);
      setTemplateScope({ placeId: template.placeId, universeId: template.universeId });
      const first = result.template.schema.stations[0];
      setStationId(first?.stationId.toLowerCase() ?? '');
      setLayout(first ? layouts[first.stationId.toLowerCase()] : null);
      setSelectedPieceIds([]);
      setCopiedPieceIds([]);
      setLinkedKeys([]);
    } catch (error) {
      if (!controller.signal.aborted)
        setCopyStatus(error instanceof Error ? error.message : 'Plán sa nepodarilo načítať.');
    } finally {
      templateRequest.current = null;
      if (!controller.signal.aborted) setTemplateBusy(false);
    }
  }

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

      try {
        const links = buildPayload(pieceIds).map((link) => studioLinkSchema.parse(link));
        validateStudioLinks(links, studioPieces);
        await navigator.clipboard.writeText(JSON.stringify(links, null, 2));
        setCopiedPieceIds((current) => Array.from(new Set([...current, ...pieceIds])));

        setLastCopiedCount(pieceIds.length);
        setCopyStatus(t('Copied element links: {0}.', pieceIds.length));
      } catch (error) {
        setCopyStatus(
          error instanceof Error
            ? error.message
            : 'Prepojenie sa nepodarilo skopírovať do schránky.',
        );
      }
    },
    [buildPayload, stationId, studioPieces, t],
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
      if (
        event.target instanceof HTMLElement &&
        (event.target.closest('input, textarea, select') || event.target.isContentEditable)
      )
        return;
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
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [ctrlSelectionActive, selectedTraversalOptions.length]);

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || templateBusy) {
      return;
    }

    try {
      const imported = JSON.parse(await file.text());
      const parsed = deserializeStationLayout(
        stationLayoutSchema.parse({ ...imported, connections: imported.connections ?? {} }),
      );
      if (
        !Number.isInteger(parsed.width) ||
        parsed.width < 1 ||
        !Number.isInteger(parsed.height) ||
        parsed.height < 1 ||
        !Array.isArray(parsed.map) ||
        parsed.map.length !== parsed.height ||
        parsed.map.some((row) => !Array.isArray(row) || row.length !== parsed.width) ||
        parsed.map.some((row) => row.some((cell) => !parsed.pieces[parseCellRef(cell).pieceId]))
      )
        throw new Error('Neplatný plán stanice.');
      if (layout && stationId.trim()) setStationLayouts(allLayouts);
      setLayout(parsed);
      setTemplateScope(null);
      setSelectedPieceIds([]);
      setCopiedPieceIds([]);
      setLastCopiedCount(0);
      setCopyStatus(null);
      setCtrlSelectionActive(false);
      setSelectedTraversalIndex(0);
    } catch (error) {
      setCopyStatus(error instanceof Error ? error.message : 'Neplatný plán stanice.');
    }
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
              disabled={templateBusy}
              type="text"
              value={stationId}
              list="linker-stations"
              onChange={(event) => {
                const id = event.target.value.toLowerCase();
                setStationId(id);
                setSelectedPieceIds([]);
                setSelectedTraversalIndex(0);
                if (allLayouts[id]) setLayout(allLayouts[id] as EditorState);
              }}
              placeholder={t('Názov stanice')}
              className="aero-input"
            />
          </div>

          <datalist id="linker-stations">
            {Object.keys(allLayouts).map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
          <label className="flex min-w-48 flex-col gap-1">
            {t('Uložené koľajisko')}
            <select
              className="aero-input"
              disabled={templateBusy}
              value=""
              onChange={(event) => void loadTemplate(event.target.value)}
            >
              <option value="">{t('Vybrať koľajisko…')}</option>
              {templateResult?.templates.map((item) => (
                <option key={item._id} value={item._id}>
                  {item.name || t('Koľajisko bez názvu')}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={templateBusy}
            onClick={() => fileInputRef.current?.click()}
            className="aero-btn"
          >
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

          <label>
            {t('Priechod')}{' '}
            <select
              className="aero-input"
              value={selectedTraversalState}
              onChange={(event) =>
                setSelectedTraversalIndex(selectedTraversalOptions.indexOf(event.target.value))
              }
            >
              {selectedTraversalOptions.map((option) => (
                <option key={option} value={option}>
                  {option === 'none' ? t('Automaticky podľa senzora') : option}
                </option>
              ))}
            </select>
          </label>
          <button
            className="aero-btn"
            disabled={!selectedCount || !stationId.trim()}
            onClick={() => void copyPieceIds(selectedPieceIds)}
          >
            <AeroIcon name="link" />
            {t('Kopírovať prepojenia')}
          </button>
          <StudioConnection
            manifest={studioManifest}
            onLinked={setLinkedKeys}
            onNext={nextUnlinked}
          />
          <div className="w-full text-xs text-[var(--aero-text-muted)]">
            {' '}
            {t(
              'Kliknutím vyberte prvok pre Studio. Ctrl pridáva ďalšie prvky. Priechod nechajte automatický, ak senzor používa štandardné názvy. Prepojenia môžete aj skopírovať.',
            )}{' '}
          </div>
        </div>
      </AuthoringTools>
      <ActionFeedback
        message={copyStatus ? t(copyStatus) : templateError ? t(templateError) : null}
        error={!!templateError && !copyStatus}
      />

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
                    trainOnly={
                      piece.type === 'departureButton' && piece.routeControlMode === 'train'
                    }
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
                const copied =
                  copiedPieceIdSet.has(pieceId) ||
                  linkedKeys.includes(studioPieceKey({ stationId, pieceId }));

                return (
                  <button
                    type="button"
                    key={toCellKey(x, y)}
                    onClick={(event) => handleTileClick(x, y, event)}
                    onContextMenu={(event) => handleTileContextMenu(x, y, event)}
                    aria-label={`${piece?.state.texts.name || piece?.type || pieceId}`}
                    aria-pressed={selected}
                    className={`absolute border ${
                      selected
                        ? 'border-sky-600 bg-sky-400/30'
                        : copied
                          ? 'border-emerald-700 bg-emerald-500/35'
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
