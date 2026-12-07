'use client';
import { apiFetch } from '@/lib/api-client';
import { downloadBlob } from '@/lib/download';
import { useTranslation } from '@/lib/i18n/client';

import AuthoringTools from '@/app/components/authoring/AuthoringTools';
import { AeroIcon } from '@/app/components/ui/AeroIcon';

import Link from '@/lib/link';
import { useSearchParams } from '@/lib/navigation';
import type { ChangeEvent, MouseEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { StateGroupRegistry, TileCatalog } from '@/app/components/tiles/tile-catalog';
import { normalizeStationLayout, type StationDocument } from '@/lib/station/domain';

import { AhConfigurationFields } from './components/AhConfigurationFields';
import EditorControls from './components/EditorControls';
import { LineblockDetectionFields } from './components/LineblockDetectionFields';
import PlacementToolbar from './components/PlacementToolbar';
import StationCanvas from './components/StationCanvas';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH } from './constants';
import { useResponsiveTileSize } from './hooks/useResponsiveTileSize';
import type {
  EditorState,
  PendingPlacementPosition,
  PieceContextMenuState,
  PlacementVariant,
} from './types';
import {
  buildPlacementVariants,
  canPieceUseInPlaceOrientation,
  canPiecesConnect,
  createId,
  createInitialEditorState,
  createPieceRecord,
  expandStationLayout,
  getAhBlockSignalConnectionKey,
  getAllConnectionEndpointKeysForPiece,
  getAllowedPlacements,
  getConnectedPieceIdsForEndpointKey,
  getConnectionEndpointKey,
  getConnectionPieceId,
  getLevelCrossingConnectionKey,
  getPieceCells,
  getPrivolavaciaConnectionKey,
  isAhLineblockPieceType,
  isBlockSignalPieceType,
  isLineblockPieceType,
  isPremainSignalPieceType,
  isPrivolavaciaCounterPieceType,
  isPrivolavaciaSignalPieceType,
  isSwitchButtonPieceType,
  isSwitchPieceType,
  isTrackCrossingPieceType,
  isTrackPieceType,
  parseCellRef,
  shrinkStationLayout,
  toCellKey,
  type LayoutExpansionDirection,
} from './utils';

interface Props {
  tiles: TileCatalog;
  stateGroups: StateGroupRegistry;
}

export default function StationEditorClient({ tiles, stateGroups }: Props) {
  const t = useTranslation();
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('sessionId')?.trim() ?? '';
  const stationId = searchParams.get('stationId')?.trim() ?? '';
  const stationKey = `${sessionId}/${stationId}`;
  const placementVariants = useMemo(() => buildPlacementVariants(tiles), [tiles]);
  const [draftWidth, setDraftWidth] = useState(DEFAULT_WIDTH);
  const [draftHeight, setDraftHeight] = useState(DEFAULT_HEIGHT);
  const [pieceIdLookup, setPieceIdLookup] = useState('');
  const [jopPieceLinksInput, setJopPieceLinksInput] = useState('');
  const [jopPieceLinksError, setJopPieceLinksError] = useState<string | null>(null);
  const [showTraversablePaths, setShowTraversablePaths] = useState(false);
  const [editorState, setEditorState] = useState<EditorState>(() =>
    createInitialEditorState(DEFAULT_WIDTH, DEFAULT_HEIGHT, tiles, stateGroups),
  );
  const [stationLoadError, setStationLoadError] = useState<string | null>(null);
  const [loadedStationKey, setLoadedStationKey] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [trackLabelDraft, setTrackLabelDraft] = useState('');
  const [selectedCells, setSelectedCells] = useState<[number, number][]>([]);
  const [pendingVariants, setPendingVariants] = useState<PlacementVariant[]>([]);
  const [pendingPosition, setPendingPosition] = useState<PendingPlacementPosition | null>(null);
  const [contextMenu, setContextMenu] = useState<PieceContextMenuState | null>(null);
  const [pendingConnectionEndpointKey, setPendingConnectionEndpointKey] = useState<string | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tileSize = useResponsiveTileSize(editorState.width);
  const isStationLoading = Boolean(sessionId && stationId) && loadedStationKey !== stationKey;

  useEffect(() => {
    if (!sessionId || !stationId) return;
    let active = true;
    void apiFetch(
      `/api/stations/${encodeURIComponent(sessionId)}/${encodeURIComponent(stationId)}`,
      {
        cache: 'no-store',
      },
    )
      .then(async (response) => {
        const body = (await response.json()) as
          { station: StationDocument } | { error?: { message?: string } };
        if (!response.ok || !('station' in body)) {
          throw new Error(
            'error' in body
              ? (body.error?.message ?? 'Could not load station.')
              : 'Could not load station.',
          );
        }
        if (!active) return;
        const layout = body.station.layout as EditorState;
        setEditorState({ ...layout, connections: layout.connections ?? {} });
        setDraftWidth(layout.width);
        setDraftHeight(layout.height);
        setStationLoadError(null);
        setLoadedStationKey(stationKey);
      })
      .catch((error: unknown) => {
        if (active) {
          setStationLoadError(error instanceof Error ? error.message : 'Could not load station.');
          setLoadedStationKey(stationKey);
        }
      });
    return () => {
      active = false;
    };
  }, [sessionId, stationId, stationKey]);

  const allowedPlacements = useMemo(
    () => getAllowedPlacements(editorState, selectedCells, placementVariants),
    [editorState, placementVariants, selectedCells],
  );

  const selectedPieceIds = [
    ...new Set(selectedCells.map(([x, y]) => parseCellRef(editorState.map[y]?.[x] ?? '').pieceId)),
  ].filter((id) => editorState.pieces[id]?.type !== 'filler' && editorState.pieces[id]);
  const selectedTrackLabels = [
    ...new Set(selectedPieceIds.map((id) => editorState.pieces[id].trackLabel || '-')),
  ];
  const assignTrackLabel = (label: string) => {
    setEditorState((current) => {
      const pieces = { ...current.pieces };
      for (const id of selectedPieceIds) {
        const piece = { ...pieces[id] };
        if (label) piece.trackLabel = label;
        else delete piece.trackLabel;
        pieces[id] = piece;
      }
      return { ...current, pieces };
    });
  };

  const toolbarTileKeys = useMemo(
    () => Array.from(new Set(allowedPlacements.map((variant) => variant.tileKey))),
    [allowedPlacements],
  );

  const clearPlacementUi = () => {
    setPendingVariants([]);
    setPendingPosition(null);
  };

  const clearContextMenu = () => {
    setContextMenu(null);
  };

  const handleFindPieceId = () => {
    const pieceId = pieceIdLookup.trim();
    if (!pieceId || !editorState.pieces[pieceId]) {
      return;
    }

    clearPlacementUi();
    clearContextMenu();
    setPendingConnectionEndpointKey(null);
    setSelectedCells(getPieceCells(editorState, pieceId));
  };

  const handleHighlightJopPieceLinks = () => {
    try {
      const parsed = JSON.parse(jopPieceLinksInput) as Array<{ pieceId?: string }>;
      if (!Array.isArray(parsed)) {
        throw new Error('JOPPieceLinks must be a JSON array.');
      }

      const nextSelectedCells: [number, number][] = [];
      const seen = new Set<string>();

      parsed.forEach((entry) => {
        const pieceId = typeof entry?.pieceId === 'string' ? entry.pieceId.trim() : '';
        if (!pieceId || !editorState.pieces[pieceId]) {
          return;
        }

        getPieceCells(editorState, pieceId).forEach(([x, y]) => {
          const key = `${x},${y}`;
          if (seen.has(key)) {
            return;
          }
          seen.add(key);
          nextSelectedCells.push([x, y]);
        });
      });

      clearPlacementUi();
      clearContextMenu();
      setPendingConnectionEndpointKey(null);
      setSelectedCells(nextSelectedCells);
      setJopPieceLinksError(null);
    } catch (error) {
      setSelectedCells([]);
      setJopPieceLinksError(error instanceof Error ? error.message : 'Invalid JOPPieceLinks JSON.');
    }
  };

  const applyPlacement = (variant: PlacementVariant) => {
    const tile = tiles[variant.tileKey];
    const minX = Math.min(...selectedCells.map(([x]) => x));
    const minY = Math.min(...selectedCells.map(([, y]) => y));
    const pieceId = createId();

    setEditorState((current) => {
      const nextPieces = { ...current.pieces };
      const nextMap = current.map.map((row) => [...row]);
      const nextConnections = { ...current.connections };

      selectedCells.forEach(([x, y]) => {
        const { pieceId: previousPieceId } = parseCellRef(nextMap[y][x]);
        getAllConnectionEndpointKeysForPiece(current, previousPieceId).forEach((endpointKey) => {
          const linkedEndpointKey = nextConnections[endpointKey];
          if (linkedEndpointKey) {
            delete nextConnections[linkedEndpointKey];
            delete nextConnections[endpointKey];
          }
        });
        if (
          pendingConnectionEndpointKey &&
          getConnectionPieceId(pendingConnectionEndpointKey) === previousPieceId
        ) {
          setPendingConnectionEndpointKey(null);
        }
        delete nextPieces[previousPieceId];
      });

      nextPieces[pieceId] = {
        ...createPieceRecord(variant.tileKey, tile, stateGroups),
        rotation: variant.orientation.rotation,
        mirrored: variant.orientation.mirrored,
      };

      variant.usedSpace.forEach(([dx, dy]) => {
        nextMap[minY + dy][minX + dx] = `${pieceId}.${variant.partsByKey[toCellKey(dx, dy)]}`;
      });

      return {
        ...current,
        pieces: nextPieces,
        map: nextMap,
        connections: nextConnections,
      };
    });

    clearPlacementUi();
    clearContextMenu();
    setSelectedCells([]);
  };

  const handleTileClick = (x: number, y: number, event: MouseEvent<HTMLButtonElement>) => {
    clearPlacementUi();
    clearContextMenu();

    setSelectedCells((current) => {
      const key = toCellKey(x, y);
      const alreadySelected = current.some(([cx, cy]) => toCellKey(cx, cy) === key);

      if (event.ctrlKey || event.metaKey) {
        return alreadySelected
          ? current.filter(([cx, cy]) => toCellKey(cx, cy) !== key)
          : [...current, [x, y]];
      }

      return alreadySelected && current.length === 1 ? current : [[x, y]];
    });
  };

  const handleToolbarTileClick = (tileKey: string) => {
    const variants = allowedPlacements.filter((variant) => variant.tileKey === tileKey);
    if (variants.length === 0) {
      return;
    }

    if (variants.length === 1) {
      applyPlacement(variants[0]);
      return;
    }

    const minX = Math.min(...selectedCells.map(([x]) => x));
    const minY = Math.min(...selectedCells.map(([, y]) => y));
    setPendingVariants(variants);
    setPendingPosition({ x: minX, y: minY });
    clearContextMenu();
  };

  const handleResetBoard = () => {
    setEditorState(createInitialEditorState(draftWidth, draftHeight, tiles, stateGroups));
    setSelectedCells([]);
    clearPlacementUi();
    clearContextMenu();
    setPendingConnectionEndpointKey(null);
  };

  const handleExpandBoard = (direction: LayoutExpansionDirection) => {
    setEditorState((current) => expandStationLayout(current, direction, 1, tiles, stateGroups));
    setDraftWidth(editorState.width + (direction === 'left' || direction === 'right' ? 1 : 0));
    setDraftHeight(editorState.height + (direction === 'top' || direction === 'bottom' ? 1 : 0));
    setSelectedCells([]);
    clearPlacementUi();
    clearContextMenu();
    setPendingConnectionEndpointKey(null);
  };

  const handleShrinkBoard = (edge: LayoutExpansionDirection) => {
    const horizontal = edge === 'left' || edge === 'right';
    if ((horizontal ? editorState.width : editorState.height) <= 1) return;
    const edgeLabel = {
      left: 'Odstrániť ľavý stĺpec',
      right: 'Odstrániť pravý stĺpec',
      top: 'Odstrániť horný riadok',
      bottom: 'Odstrániť dolný riadok',
    }[edge];
    if (
      !window.confirm(
        t(
          '{0}? Prvky zasahujúce do odstránenej časti sa odstránia celé vrátane ich prepojení. Pokračovať?',
          t(edgeLabel),
        ),
      )
    )
      return;
    setEditorState((current) => shrinkStationLayout(current, edge, tiles, stateGroups));
    setDraftWidth(editorState.width - (horizontal ? 1 : 0));
    setDraftHeight(editorState.height - (horizontal ? 0 : 1));
    setSelectedCells([]);
    clearPlacementUi();
    clearContextMenu();
    setPendingConnectionEndpointKey(null);
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(editorState, null, 2)], {
      type: 'application/json',
    });
    void downloadBlob(blob, 'station.json').catch((error: unknown) => {
      setStationLoadError(error instanceof Error ? error.message : 'Could not save station.');
    });
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const parsed = JSON.parse(await file.text()) as EditorState;
    setEditorState(
      normalizeStationLayout({
        ...parsed,
        connections: parsed.connections ?? {},
      }),
    );
    setDraftWidth(parsed.width);
    setDraftHeight(parsed.height);
    setSelectedCells([]);
    clearPlacementUi();
    clearContextMenu();
    setPendingConnectionEndpointKey(null);
    setJopPieceLinksError(null);
    event.target.value = '';
  };

  const handleTileContextMenu = (x: number, y: number, event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    clearPlacementUi();

    const { pieceId, part } = parseCellRef(editorState.map[y][x]);
    const piece = editorState.pieces[pieceId];

    if (!piece) {
      clearContextMenu();
      return;
    }

    if (piece.type === 'filler') {
      clearContextMenu();
      return;
    }

    const tile = tiles[piece.type];
    const supportsOrientationChange = tile ? canPieceUseInPlaceOrientation(tile) : false;
    const allowedOrientations = tile?.orientations;
    const canRotate =
      supportsOrientationChange &&
      (!allowedOrientations ||
        allowedOrientations.some((orientation) => orientation.rotation === 180));
    const canMirror =
      supportsOrientationChange &&
      (!allowedOrientations || allowedOrientations.some((orientation) => orientation.mirrored));
    const textKeys = Object.keys(tile?.texts ?? {});
    const endpointKey = getConnectionEndpointKey(editorState, pieceId, part);
    const connectedPieceIds = getConnectedPieceIdsForEndpointKey(editorState, endpointKey);
    const connectedPieceCells = connectedPieceIds.flatMap((connectedPieceId) =>
      getPieceCells(editorState, connectedPieceId),
    );
    const pendingPiece = pendingConnectionEndpointKey
      ? editorState.pieces[getConnectionPieceId(pendingConnectionEndpointKey)]
      : null;
    const eligibleType =
      isSwitchPieceType(piece.type) ||
      isSwitchButtonPieceType(piece.type) ||
      isLineblockPieceType(piece.type) ||
      isBlockSignalPieceType(piece.type) ||
      isPremainSignalPieceType(piece.type) ||
      isPrivolavaciaCounterPieceType(piece.type) ||
      isPrivolavaciaSignalPieceType(piece.type) ||
      isTrackCrossingPieceType(piece.type);
    const canStartConnection =
      eligibleType &&
      Boolean(endpointKey) &&
      (connectedPieceIds.length === 0 ||
        isPrivolavaciaCounterPieceType(piece.type) ||
        isTrackCrossingPieceType(piece.type));
    const canCancelPendingConnection = pendingConnectionEndpointKey === endpointKey;
    const canConnectToPending = Boolean(
      endpointKey &&
      pendingConnectionEndpointKey &&
      pendingConnectionEndpointKey !== endpointKey &&
      pendingPiece &&
      canPiecesConnect(pendingPiece.type, piece.type) &&
      ((isPrivolavaciaCounterPieceType(pendingPiece.type) &&
        isPrivolavaciaSignalPieceType(piece.type) &&
        connectedPieceIds.length === 0) ||
        (isPrivolavaciaCounterPieceType(piece.type) &&
          isPrivolavaciaSignalPieceType(pendingPiece.type) &&
          !editorState.connections[pendingConnectionEndpointKey]) ||
        (isTrackCrossingPieceType(pendingPiece.type) &&
          isTrackPieceType(piece.type) &&
          connectedPieceIds.length === 0) ||
        (isTrackCrossingPieceType(piece.type) &&
          isTrackPieceType(pendingPiece.type) &&
          !editorState.connections[pendingConnectionEndpointKey]) ||
        (isAhLineblockPieceType(pendingPiece.type) &&
          isPremainSignalPieceType(piece.type) &&
          connectedPieceIds.length === 0 &&
          !editorState.connections[pendingConnectionEndpointKey]) ||
        (isAhLineblockPieceType(piece.type) &&
          isPremainSignalPieceType(pendingPiece.type) &&
          connectedPieceIds.length === 0 &&
          !editorState.connections[pendingConnectionEndpointKey]) ||
        (!isPrivolavaciaCounterPieceType(pendingPiece.type) &&
          !isPrivolavaciaCounterPieceType(piece.type) &&
          !isTrackCrossingPieceType(pendingPiece.type) &&
          !isTrackCrossingPieceType(piece.type) &&
          !isAhLineblockPieceType(pendingPiece.type) &&
          !isAhLineblockPieceType(piece.type) &&
          connectedPieceIds.length === 0 &&
          !editorState.connections[pendingConnectionEndpointKey])),
    );

    setSelectedCells([]);
    setContextMenu({
      pieceId,
      endpointKey,
      x: event.clientX,
      y: event.clientY,
      supportsOrientationChange,
      canRotate,
      canMirror,
      isTrackCrossing: isTrackCrossingPieceType(piece.type),
      isSwitch: isSwitchPieceType(piece.type),
      ...(['shuntButton', 'shuntButtonNoOcp'].includes(piece.type)
        ? { routeControlMode: piece.routeControlMode ?? 'shunt' }
        : {}),
      textKeys,
      canStartConnection,
      canConnectToPending,
      canCancelPendingConnection,
      pendingConnectionEndpointKey,
      connectedPieceIds,
      connectedPieceCells,
    });
  };

  const updateContextPiece = (
    updater: (piece: EditorState['pieces'][string]) => EditorState['pieces'][string],
  ) => {
    if (!contextMenu) {
      return;
    }

    setEditorState((current) => {
      const piece = current.pieces[contextMenu.pieceId];
      if (!piece) {
        return current;
      }

      return {
        ...current,
        pieces: {
          ...current.pieces,
          [contextMenu.pieceId]: updater(piece),
        },
      };
    });

    clearContextMenu();
  };

  const handleContextMenuRotate = () => {
    updateContextPiece((piece) => ({
      ...piece,
      rotation: piece.rotation === 0 ? 180 : 0,
    }));
  };

  const handleContextMenuMirror = () => {
    updateContextPiece((piece) => ({
      ...piece,
      mirrored: !piece.mirrored,
    }));
  };

  const handleContextMenuEditText = (textKey: string) => {
    if (!contextMenu) {
      return;
    }

    const piece = editorState.pieces[contextMenu.pieceId];
    if (!piece) {
      clearContextMenu();
      return;
    }

    const currentValue = piece.state.texts[textKey] ?? '';
    const nextValue = window.prompt(t('Set {0}', textKey), currentValue);

    if (nextValue === null) {
      clearContextMenu();
      return;
    }

    updateContextPiece((currentPiece) => ({
      ...currentPiece,
      state: {
        ...currentPiece.state,
        texts: {
          ...currentPiece.state.texts,
          [textKey]: nextValue,
        },
      },
    }));
  };

  const handleSaveStation = async () => {
    if (!sessionId || !stationId || isSaving || isStationLoading) return;
    setIsSaving(true);
    try {
      const response = await apiFetch(
        `/api/stations/${encodeURIComponent(sessionId)}/${encodeURIComponent(stationId)}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ layout: editorState }),
        },
      );
      const body = (await response.json()) as
        { station: StationDocument } | { error?: { message?: string } };
      if (!response.ok || !('station' in body)) {
        throw new Error(
          'error' in body
            ? (body.error?.message ?? 'Could not save station.')
            : 'Could not save station.',
        );
      }
      setStationLoadError(null);
      window.alert(t('Saved {0}.', body.station.stationId));
    } catch (error) {
      setStationLoadError(error instanceof Error ? error.message : 'Could not save station.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleContextMenuEditLevelCrossingTimings = () => {
    if (!contextMenu) return;
    const piece = editorState.pieces[contextMenu.pieceId];
    if (!piece) return;
    const current = piece.levelCrossingTimings ?? {};
    const fields: Array<
      ['warningSeconds' | 'lowerSeconds' | 'raiseSeconds' | 'whiteDelaySeconds', string]
    > = [
      ['warningSeconds', 'Warning before barriers lower (seconds; blank = 8)'],
      ['lowerSeconds', 'Barrier lowering duration (seconds; blank = 7)'],
      ['raiseSeconds', 'Barrier raising duration (seconds; blank = 7)'],
      ['whiteDelaySeconds', 'White return delay (seconds; blank = immediate)'],
    ];
    const next: NonNullable<typeof piece.levelCrossingTimings> = {};
    for (const [key, label] of fields) {
      const value = window.prompt(t(label), current[key]?.toString() ?? '');
      if (value === null) return;
      const parsed = value.trim() === '' ? undefined : Number(value);
      if (parsed !== undefined && (!Number.isFinite(parsed) || parsed < 0)) {
        window.alert(t('Timings must be zero or more seconds, or blank for the default.'));
        return;
      }
      if (parsed !== undefined) next[key] = parsed;
    }
    const bellValue = window.prompt(
      t('Keep bell sounding after barriers finish lowering? (yes/no; blank = no)'),
      current.bellContinuesAfterLowering ? t('yes') : '',
    );
    if (bellValue === null) return;
    const normalizedBellValue = bellValue.trim().toLowerCase();
    if (['yes', 'true', 'áno', 'ano'].includes(normalizedBellValue)) {
      next.bellContinuesAfterLowering = true;
    } else if (
      normalizedBellValue !== '' &&
      normalizedBellValue !== 'no' &&
      normalizedBellValue !== 'nie' &&
      normalizedBellValue !== 'false'
    ) {
      window.alert(t('Bell option must be yes, no, or blank.'));
      return;
    }
    updateContextPiece((currentPiece) => ({
      ...currentPiece,
      levelCrossingTimings: Object.keys(next).length > 0 ? next : undefined,
    }));
  };

  const handleContextMenuEditSwitchSpeed = () => {
    if (!contextMenu) return;
    const piece = editorState.pieces[contextMenu.pieceId];
    if (!piece || !isSwitchPieceType(piece.type)) return;
    const answer = window.prompt(
      t('Diverging speed (40, 60, 80, or 100 km/h; blank means the compatible default 40)'),
      String(piece.switchSpeed ?? 40),
    );
    if (answer === null) return;
    const speed = Number(answer.trim());
    if (speed !== 40 && speed !== 60 && speed !== 80 && speed !== 100) {
      window.alert(t('Use 40, 60, 80, or 100.'));
      return;
    }
    setEditorState((current) => ({
      ...current,
      pieces: {
        ...current.pieces,
        [contextMenu.pieceId]: { ...current.pieces[contextMenu.pieceId], switchSpeed: speed },
      },
    }));
    clearContextMenu();
  };

  const handleContextMenuRemove = () => {
    if (!contextMenu) {
      return;
    }

    setEditorState((current) => {
      const nextPieces = { ...current.pieces };
      const nextMap = current.map.map((row) => [...row]);
      const nextConnections = { ...current.connections };
      const fillerTile = tiles.filler;
      const targetPiece = current.pieces[contextMenu.pieceId];

      if (!targetPiece || !fillerTile || targetPiece.type === 'filler') {
        return current;
      }

      getAllConnectionEndpointKeysForPiece(current, contextMenu.pieceId).forEach((endpointKey) => {
        const linkedEndpointKey = nextConnections[endpointKey];
        if (linkedEndpointKey) {
          delete nextConnections[linkedEndpointKey];
          delete nextConnections[endpointKey];
        }
      });

      nextMap.forEach((row, y) => {
        row.forEach((value, x) => {
          const { pieceId } = parseCellRef(value);
          if (pieceId !== contextMenu.pieceId) {
            return;
          }

          const fillerPieceId = createId();
          nextPieces[fillerPieceId] = createPieceRecord('filler', fillerTile, stateGroups);
          nextMap[y][x] = `${fillerPieceId}.0`;
        });
      });

      delete nextPieces[contextMenu.pieceId];

      return {
        ...current,
        pieces: nextPieces,
        map: nextMap,
        connections: nextConnections,
      };
    });

    if (
      pendingConnectionEndpointKey &&
      getConnectionPieceId(pendingConnectionEndpointKey) === contextMenu.pieceId
    ) {
      setPendingConnectionEndpointKey(null);
    }

    clearContextMenu();
  };

  const handleContextMenuStartConnection = () => {
    if (!contextMenu) {
      return;
    }

    if (!contextMenu.endpointKey) {
      return;
    }

    setPendingConnectionEndpointKey(contextMenu.endpointKey);
    clearContextMenu();
  };

  const handleContextMenuCancelConnection = () => {
    setPendingConnectionEndpointKey(null);
    clearContextMenu();
  };

  const handleContextMenuConnect = () => {
    const targetEndpointKey = contextMenu?.endpointKey;

    if (
      !targetEndpointKey ||
      !pendingConnectionEndpointKey ||
      pendingConnectionEndpointKey === targetEndpointKey
    ) {
      return;
    }

    setEditorState((current) => {
      const sourcePiece = current.pieces[getConnectionPieceId(pendingConnectionEndpointKey)];
      const targetPiece = current.pieces[contextMenu.pieceId];

      if (!sourcePiece || !targetPiece || !canPiecesConnect(sourcePiece.type, targetPiece.type)) {
        return current;
      }

      if (
        isPrivolavaciaCounterPieceType(sourcePiece.type) &&
        isPrivolavaciaSignalPieceType(targetPiece.type)
      ) {
        if (current.connections[targetEndpointKey]) {
          return current;
        }

        const syntheticEndpointKey = getPrivolavaciaConnectionKey(
          getConnectionPieceId(pendingConnectionEndpointKey),
          contextMenu.pieceId,
        );
        return {
          ...current,
          connections: {
            ...current.connections,
            [syntheticEndpointKey]: targetEndpointKey,
            [targetEndpointKey]: syntheticEndpointKey,
          },
        };
      }

      if (isTrackCrossingPieceType(sourcePiece.type) && isTrackPieceType(targetPiece.type)) {
        if (current.connections[targetEndpointKey]) {
          return current;
        }

        const syntheticEndpointKey = getLevelCrossingConnectionKey(
          getConnectionPieceId(pendingConnectionEndpointKey),
          contextMenu.pieceId,
        );
        return {
          ...current,
          connections: {
            ...current.connections,
            [syntheticEndpointKey]: targetEndpointKey,
            [targetEndpointKey]: syntheticEndpointKey,
          },
        };
      }

      if (isTrackCrossingPieceType(targetPiece.type) && isTrackPieceType(sourcePiece.type)) {
        if (current.connections[pendingConnectionEndpointKey]) {
          return current;
        }

        const syntheticEndpointKey = getLevelCrossingConnectionKey(
          contextMenu.pieceId,
          getConnectionPieceId(pendingConnectionEndpointKey),
        );
        return {
          ...current,
          connections: {
            ...current.connections,
            [syntheticEndpointKey]: pendingConnectionEndpointKey,
            [pendingConnectionEndpointKey]: syntheticEndpointKey,
          },
        };
      }

      if (isAhLineblockPieceType(sourcePiece.type) && isBlockSignalPieceType(targetPiece.type)) {
        if (current.connections[targetEndpointKey]) {
          return current;
        }
        const syntheticEndpointKey = getAhBlockSignalConnectionKey(
          getConnectionPieceId(pendingConnectionEndpointKey),
          contextMenu.pieceId,
        );
        return {
          ...current,
          connections: {
            ...current.connections,
            [syntheticEndpointKey]: targetEndpointKey,
            [targetEndpointKey]: syntheticEndpointKey,
          },
        };
      }

      if (isAhLineblockPieceType(targetPiece.type) && isBlockSignalPieceType(sourcePiece.type)) {
        if (current.connections[pendingConnectionEndpointKey]) {
          return current;
        }
        const syntheticEndpointKey = getAhBlockSignalConnectionKey(
          contextMenu.pieceId,
          getConnectionPieceId(pendingConnectionEndpointKey),
        );
        return {
          ...current,
          connections: {
            ...current.connections,
            [syntheticEndpointKey]: pendingConnectionEndpointKey,
            [pendingConnectionEndpointKey]: syntheticEndpointKey,
          },
        };
      }

      if (
        isPrivolavaciaCounterPieceType(targetPiece.type) &&
        isPrivolavaciaSignalPieceType(sourcePiece.type)
      ) {
        if (current.connections[pendingConnectionEndpointKey]) {
          return current;
        }

        const syntheticEndpointKey = getPrivolavaciaConnectionKey(
          contextMenu.pieceId,
          getConnectionPieceId(pendingConnectionEndpointKey),
        );
        return {
          ...current,
          connections: {
            ...current.connections,
            [syntheticEndpointKey]: pendingConnectionEndpointKey,
            [pendingConnectionEndpointKey]: syntheticEndpointKey,
          },
        };
      }

      if (
        current.connections[pendingConnectionEndpointKey] ||
        current.connections[targetEndpointKey]
      ) {
        return current;
      }

      return {
        ...current,
        connections: {
          ...current.connections,
          [pendingConnectionEndpointKey]: targetEndpointKey,
          [targetEndpointKey]: pendingConnectionEndpointKey,
        },
      };
    });

    setPendingConnectionEndpointKey(null);
    clearContextMenu();
  };

  const handleContextMenuDisconnect = () => {
    if (!contextMenu || contextMenu.connectedPieceIds.length === 0) {
      return;
    }

    const disconnectMenu = contextMenu;

    setEditorState((current) => {
      if (!disconnectMenu.endpointKey) {
        return current;
      }

      const nextConnections = { ...current.connections };
      const piece = current.pieces[disconnectMenu.pieceId];
      if (!piece) {
        return current;
      }

      if (isPrivolavaciaCounterPieceType(piece.type)) {
        Object.keys(nextConnections)
          .filter((endpointKey) => endpointKey.startsWith(`${disconnectMenu.pieceId}:pn:`))
          .forEach((endpointKey) => {
            const linkedEndpointKey = nextConnections[endpointKey];
            if (linkedEndpointKey) {
              delete nextConnections[linkedEndpointKey];
            }
            delete nextConnections[endpointKey];
          });
      } else if (isTrackCrossingPieceType(piece.type)) {
        Object.keys(nextConnections)
          .filter((endpointKey) =>
            endpointKey.startsWith(`${disconnectMenu.pieceId}:level-crossing:`),
          )
          .forEach((endpointKey) => {
            const linkedEndpointKey = nextConnections[endpointKey];
            if (linkedEndpointKey) {
              delete nextConnections[linkedEndpointKey];
            }
            delete nextConnections[endpointKey];
          });
      } else if (isAhLineblockPieceType(piece.type)) {
        Object.keys(nextConnections)
          .filter((endpointKey) =>
            endpointKey.startsWith(`${disconnectMenu.pieceId}:ah-block-signal:`),
          )
          .forEach((endpointKey) => {
            const linkedEndpointKey = nextConnections[endpointKey];
            if (linkedEndpointKey) delete nextConnections[linkedEndpointKey];
            delete nextConnections[endpointKey];
          });
      } else {
        const linkedEndpointKey = nextConnections[disconnectMenu.endpointKey];
        if (!linkedEndpointKey) {
          return current;
        }
        delete nextConnections[disconnectMenu.endpointKey];
        delete nextConnections[linkedEndpointKey];
      }

      return {
        ...current,
        connections: nextConnections,
      };
    });

    if (
      pendingConnectionEndpointKey === disconnectMenu.endpointKey ||
      pendingConnectionEndpointKey === disconnectMenu.pendingConnectionEndpointKey
    ) {
      setPendingConnectionEndpointKey(null);
    }

    clearContextMenu();
  };

  return (
    <main
      className="aero-tool railway-authoring flex h-screen flex-col overflow-hidden bg-[var(--aero-panel-bg)] text-[var(--aero-text)]"
      onClick={() => clearContextMenu()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <header className="authoring-caption">
        <AeroIcon name="edit" size={24} />
        <strong className="mr-auto">
          {t('Editor koľajiska')}
          {stationId ? ` — ${stationId}` : ''}
        </strong>
        <Link
          href={sessionId ? `/map?sessionId=${encodeURIComponent(sessionId)}` : '/map'}
          className="aero-btn"
        >
          {' '}
          {t('Späť na sieť staníc')}{' '}
        </Link>
      </header>
      {isStationLoading && (
        <p role="status" className="px-3 py-1 text-xs">
          {' '}
          {t('Načítavam koľajisko…')}{' '}
        </p>
      )}
      {t(stationLoadError) && (
        <p role="alert" className="px-3 py-1 text-xs text-red-700">
          {t(stationLoadError)}
        </p>
      )}
      <AuthoringTools id="editor-tools" title={t('Nástroje a prvky koľajiska')}>
        <EditorControls
          width={draftWidth}
          height={draftHeight}
          pieceIdLookup={pieceIdLookup}
          jopPieceLinksInput={jopPieceLinksInput}
          jopPieceLinksError={jopPieceLinksError}
          onWidthChange={setDraftWidth}
          onHeightChange={setDraftHeight}
          onPieceIdLookupChange={setPieceIdLookup}
          onFindPieceId={handleFindPieceId}
          onJopPieceLinksInputChange={setJopPieceLinksInput}
          onHighlightJopPieceLinks={handleHighlightJopPieceLinks}
          showTraversablePaths={showTraversablePaths}
          onShowTraversablePathsChange={setShowTraversablePaths}
          onSet={handleResetBoard}
          onExpand={handleExpandBoard}
          onShrink={handleShrinkBoard}
          layoutWidth={editorState.width}
          layoutHeight={editorState.height}
          onImport={() => fileInputRef.current?.click()}
          onExport={handleExport}
          onSave={sessionId && stationId && !isStationLoading ? handleSaveStation : undefined}
          saveLabel={isSaving ? t('Ukladám…') : t('Uložiť koľajisko')}
        />
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
          <label htmlFor="editor-track-label">{t('Koľaj')}</label>
          <input
            id="editor-track-label"
            className="aero-input"
            maxLength={5}
            value={trackLabelDraft}
            onChange={(event) => setTrackLabelDraft(event.target.value)}
          />
          <button
            type="button"
            className="aero-btn"
            disabled={!selectedPieceIds.length || !trackLabelDraft.trim()}
            onClick={() => assignTrackLabel(trackLabelDraft.trim())}
          >
            {t('Priradiť koľaj')}
          </button>
          <button
            type="button"
            className="aero-btn"
            disabled={!selectedPieceIds.length}
            onClick={() => assignTrackLabel('')}
          >
            {t('Odstrániť označenie koľaje')}
          </button>
          <span>
            {t(
              'Výber: {0} · koľaj: {1}',
              String(selectedPieceIds.length),
              selectedTrackLabels.join(', ') || '-',
            )}
          </span>
          <span>{t('Viac prvkov vyberiete cez Ctrl/Cmd + kliknutie.')}</span>
        </div>
        <LineblockDetectionFields
          layout={editorState}
          selectedPieceIds={selectedPieceIds}
          onSelect={(ids) =>
            setSelectedCells(
              ids
                .filter((id) => editorState.pieces[id])
                .flatMap((id) => getPieceCells(editorState, id)),
            )
          }
          onChange={(id, detection) =>
            setEditorState((current) => {
              const piece = { ...current.pieces[id] };
              if (detection) piece.lineblockDetection = detection;
              else delete piece.lineblockDetection;
              return { ...current, pieces: { ...current.pieces, [id]: piece } };
            })
          }
        />
        {selectedPieceIds.length === 1 ? (
          <AhConfigurationFields
            piece={editorState.pieces[selectedPieceIds[0]]}
            pieces={editorState.pieces}
            onMirroredChange={(mirrored) =>
              setEditorState((current) => ({
                ...current,
                pieces: {
                  ...current.pieces,
                  [selectedPieceIds[0]]: { ...current.pieces[selectedPieceIds[0]], mirrored },
                },
              }))
            }
            onSignalNameChange={(name) =>
              setEditorState((current) => ({
                ...current,
                pieces: {
                  ...current.pieces,
                  [selectedPieceIds[0]]: {
                    ...current.pieces[selectedPieceIds[0]],
                    state: {
                      ...current.pieces[selectedPieceIds[0]].state,
                      texts: {
                        ...current.pieces[selectedPieceIds[0]].state.texts,
                        blocksignaltext: name,
                      },
                    },
                  },
                },
              }))
            }
            onChange={(ah) =>
              setEditorState((current) => ({
                ...current,
                pieces: {
                  ...current.pieces,
                  [selectedPieceIds[0]]: { ...current.pieces[selectedPieceIds[0]], ah },
                },
              }))
            }
          />
        ) : null}
        <div className="authoring-section-title">
          {' '}
          {t('Prvky koľajiska · vyberte prvok a kliknite do plánu')}{' '}
        </div>
        <PlacementToolbar
          tileKeys={toolbarTileKeys}
          tiles={tiles}
          stateGroups={stateGroups}
          onSelect={handleToolbarTileClick}
        />
      </AuthoringTools>
      <StationCanvas
        editorState={editorState}
        tiles={tiles}
        stateGroups={stateGroups}
        tileSize={tileSize}
        selectedCells={selectedCells}
        pendingVariants={pendingVariants}
        pendingPosition={pendingPosition}
        onTileClick={handleTileClick}
        onTileContextMenu={handleTileContextMenu}
        onVariantPick={applyPlacement}
        contextMenu={contextMenu}
        pendingConnectionPieceId={pendingConnectionEndpointKey}
        showTraversablePaths={showTraversablePaths}
        onContextMenuRotate={handleContextMenuRotate}
        onContextMenuMirror={handleContextMenuMirror}
        onContextMenuEditText={handleContextMenuEditText}
        onContextMenuEditLevelCrossingTimings={handleContextMenuEditLevelCrossingTimings}
        onContextMenuEditSwitchSpeed={handleContextMenuEditSwitchSpeed}
        onContextMenuStartConnection={handleContextMenuStartConnection}
        onContextMenuCancelConnection={handleContextMenuCancelConnection}
        onContextMenuConnect={handleContextMenuConnect}
        onContextMenuDisconnect={handleContextMenuDisconnect}
        onContextMenuRemove={handleContextMenuRemove}
        onSetRouteControlMode={(routeControlMode) =>
          updateContextPiece((piece) => ({ ...piece, routeControlMode }))
        }
      />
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
