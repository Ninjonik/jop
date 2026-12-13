'use client';
import { apiFetch } from '@/lib/api-client';
import { downloadBlob } from '@/lib/download';
import { useTranslation } from '@/lib/i18n/client';

import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { ResizablePanel } from '@/app/components/ui/ResizablePanel';
import { useDisAuth } from '@/lib/dis/auth-context';
import {
  assertEditorGrid,
  copyEditorPieces,
  deleteEditorPieces,
  editorLayoutIssues,
  moveEditorPieces,
  pasteEditorPieces,
  selectedEditorPieces,
  wholeEditorSelection,
  type Cell,
  type EditorClipboard,
} from '@/lib/station/editor-operations';
import { placePieceAt, type StationLayout } from '@/lib/station/layout';
import { EditorTextField } from './components/EditorTextField';
import './editor-workspace.css';
import { useEditorHistory } from './hooks/useEditorHistory';

import Link from '@/lib/link';
import { useSearchParams } from '@/lib/navigation';
import type { ChangeEvent, MouseEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { StateGroupRegistry, TileCatalog } from '@/app/components/tiles/tile-catalog';
import {
  normalizeStationLayout,
  stationLayoutSchema,
  type StationDocument,
} from '@/lib/station/domain';

import { AhConfigurationFields } from './components/AhConfigurationFields';
import EditorControls from './components/EditorControls';
import { LineblockDetectionFields } from './components/LineblockDetectionFields';
import PlacementToolbar from './components/PlacementToolbar';
import StationCanvas from './components/StationCanvas';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH } from './constants';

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
  initialLayout?: StationLayout;
  draftId?: string;
}

export default function StationEditorClient({ tiles, stateGroups, initialLayout, draftId }: Props) {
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
  const history = useEditorHistory(() =>
    initialLayout
      ? structuredClone(initialLayout)
      : createInitialEditorState(DEFAULT_WIDTH, DEFAULT_HEIGHT, tiles, stateGroups),
  );
  const resetHistory = history.reset;
  const editorState = history.state,
    setEditorState = history.setState;
  const { profile } = useDisAuth();
  const [savedLayout, setSavedLayout] = useState<EditorState>(editorState);
  const revision = useRef<number | undefined>(undefined);
  const saveLock = useRef(false);
  const latest = useRef({ editorState, stationKey });
  useEffect(() => {
    latest.current = { editorState, stationKey };
  }, [editorState, stationKey]);
  const [tileSize, setTileSize] = useState(48),
    [fitRequest, setFitRequest] = useState(0);
  const [focus, setFocus] = useState(false),
    [preview, setPreview] = useState(false);
  const [feedback, setFeedback] = useState(''),
    [armedTile, setArmedTile] = useState<string | null>(null);
  const stamp = useRef<{ x: number; y: number } | null>(null);
  const [clipboard, setClipboard] = useState<EditorClipboard | null>(null),
    [pasting, setPasting] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [recovery, setRecovery] = useState<{ layout: EditorState; base: string } | null>(null);
  const draftScope = `station-editor-draft:1:${profile?.userId ?? 'local'}:${draftId ?? stationKey}`;
  const dirty = editorState !== savedLayout;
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
        const next = { ...layout, connections: layout.connections ?? {} };
        resetHistory(next);
        setSavedLayout(next);
        revision.current = body.station.revision;
        setSelectedCells([]);
        setArmedTile(null);
        setRecovery(null);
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
  }, [sessionId, stationId, stationKey, resetHistory]);

  const allowedPlacements = useMemo(
    () => getAllowedPlacements(editorState, selectedCells, placementVariants),
    [editorState, placementVariants, selectedCells],
  );

  const selectedPieceIds = selectedEditorPieces(editorState, selectedCells);
  const issues = useMemo(() => editorLayoutIssues(editorState), [editorState]);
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
    if (stamp.current) {
      const at = stamp.current;
      stamp.current = null;
      try {
        const next = structuredClone(editorState);
        const id = placePieceAt(
          next,
          variant.tileKey,
          at.x,
          at.y,
          tiles,
          stateGroups,
          variant.orientation,
        );
        if (!id) throw Error('Prvok sa nezmestí.');
        setEditorState(next);
        setSelectedCells([]);
        clearPlacementUi();
      } catch (e) {
        setFeedback(String(e));
      }
      return;
    }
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

  const handleMove = (ids: string[], dx: number, dy: number) => {
    try {
      const next = moveEditorPieces(editorState, ids, dx, dy, tiles, stateGroups);
      if (next === editorState) return;
      setEditorState(next);
      const chosen = new Set(ids);
      setSelectedCells(
        next.map.flatMap((row, y) =>
          row.flatMap((ref, x) => (chosen.has(parseCellRef(ref).pieceId) ? [[x, y] as Cell] : [])),
        ),
      );
      clearContextMenu();
      clearPlacementUi();
      setFeedback('Presun dokončený. Prepojenia zostali zachované.');
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : String(e));
    }
  };
  const handleTileClick = (x: number, y: number, event: MouseEvent<HTMLButtonElement>) => {
    clearPlacementUi();
    clearContextMenu();
    if (pasting && clipboard) {
      try {
        const next = pasteEditorPieces(editorState, clipboard, x, y);
        setEditorState(next.layout);
        setSelectedCells(next.cells);
        setPasting(false);
        setFeedback('Kópia vložená. Vonkajšie prepojenia skontrolujte pred uložením.');
      } catch (e) {
        setFeedback(String(e));
      }
      return;
    }
    if (armedTile) {
      const variants = placementVariants.filter(
        (v) =>
          v.tileKey === armedTile &&
          v.usedSpace.every(([dx, dy]) => {
            const ref = editorState.map[y + dy]?.[x + dx];
            return ref && editorState.pieces[parseCellRef(ref).pieceId]?.type === 'filler';
          }),
      );
      if (!variants.length) {
        setFeedback('Prvok sa nezmestí.');
        return;
      }
      stamp.current = { x, y };
      setPendingPosition({ x, y });
      setPendingVariants(variants);
      if (variants.length === 1) applyPlacement(variants[0]);
      return;
    }
    const cells = wholeEditorSelection(editorState, [[x, y]]);
    setSelectedCells((current) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        const keys = new Set(cells.map(([cx, cy]) => toCellKey(cx, cy)));
        const has = cells.every(([cx, cy]) => current.some(([sx, sy]) => sx === cx && sy === cy));
        return has
          ? current.filter(([cx, cy]) => !keys.has(toCellKey(cx, cy)))
          : wholeEditorSelection(editorState, [...current, ...cells]);
      }
      return cells;
    });
  };
  const handleToolbarTileClick = (tileKey: string) => {
    setPasting(false);
    stamp.current = null;
    setArmedTile(tileKey);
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
      setFeedback(error instanceof Error ? error.message : 'Could not save station.');
    });
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      if (file.size > 10000000) throw new Error('Neplatné rozmery alebo obsah plánu.');
      const parsed = stationLayoutSchema.parse(JSON.parse(await file.text())) as EditorState;
      assertEditorGrid(parsed, tiles);
      setArmedTile(null);
      setPasting(false);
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
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : String(e));
    }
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

    setSelectedCells(getPieceCells(editorState, pieceId));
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
      ...(['departureSignal', 'departureSignalNoOcp'].includes(piece.type)
        ? {
            signalRole: piece.signalRole ?? 'departure',
            signalAnnouncesNext: piece.signalAnnouncesNext !== false,
            signalBrakingDistance: piece.signalBrakingDistance ?? 'normal',
          }
        : {}),
      ...(['shuntButton', 'shuntButtonNoOcp', 'departureButton'].includes(piece.type)
        ? {
            departureControl: piece.type === 'departureButton',
            routeControlMode: piece.routeControlMode ?? 'shunt',
          }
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
    closeMenu = true,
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

    if (closeMenu) clearContextMenu();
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
    if (!sessionId || !stationId || saveLock.current || isStationLoading || stationLoadError)
      return;
    saveLock.current = true;
    setIsSaving(true);
    const submitted = editorState;
    try {
      const response = await apiFetch(
        `/api/stations/${encodeURIComponent(sessionId)}/${encodeURIComponent(stationId)}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ layout: editorState, expectedRevision: revision.current }),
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
      if (latest.current.stationKey !== stationKey) return;
      setStationLoadError(null);
      setSavedLayout(submitted);
      revision.current = body.station.revision;
      setFeedback(t('Saved {0}.', body.station.stationId));
      try {
        if (latest.current.editorState === submitted) localStorage.removeItem(draftScope);
      } catch {
        /* Storage is optional. */
      }
    } catch (error) {
      if (latest.current.stationKey === stationKey)
        setFeedback(error instanceof Error ? error.message : 'Could not save station.');
    } finally {
      saveLock.current = false;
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

    setEditorState(deleteEditorPieces(editorState, [contextMenu.pieceId], tiles, stateGroups));
    setSelectedCells([]);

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

  const checkedRecovery = useRef('');
  useEffect(() => {
    if (isStationLoading || stationLoadError || checkedRecovery.current === draftScope) return;
    const timer = setTimeout(() => {
      checkedRecovery.current = draftScope;
      try {
        const raw = localStorage.getItem(draftScope);
        if (raw && raw.length < 10000000) {
          const draft = JSON.parse(raw);
          if (draft.version === 1 && draft.scope === draftScope) {
            const result = stationLayoutSchema.safeParse(draft.layout);
            if (result.success && JSON.stringify(result.data) !== JSON.stringify(savedLayout)) {
              assertEditorGrid(result.data, tiles);
              setRecovery({ layout: normalizeStationLayout(result.data), base: draft.base });
            }
          }
        }
      } catch {
        /* Browser drafts are optional; malformed drafts never replace a station. */
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [draftScope, isStationLoading, stationLoadError, savedLayout, tiles]);
  useEffect(() => {
    if (isStationLoading || stationLoadError || recovery) return;
    if (!dirty) {
      if (checkedRecovery.current === draftScope)
        try {
          localStorage.removeItem(draftScope);
        } catch {
          /* Optional storage. */
        }
      return;
    }
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          draftScope,
          JSON.stringify({
            version: 1,
            scope: draftScope,
            base: JSON.stringify(savedLayout),
            layout: editorState,
          }),
        );
      } catch {
        /* Keep editing available if storage is full. */
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [editorState, savedLayout, dirty, isStationLoading, stationLoadError, recovery, draftScope]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const copy = () => {
    const copied = copyEditorPieces(editorState, selectedPieceIds);
    if (copied) {
      setClipboard(copied);
      setFeedback('Výber skopírovaný. Vloženie vytvorí nové identifikátory.');
    }
  };
  const remove = () => {
    if (!selectedPieceIds.length) return;
    if (!window.confirm(t('Odstrániť vybrané prvky a ich prepojenia?'))) return;
    setEditorState(deleteEditorPieces(editorState, selectedPieceIds, tiles, stateGroups));
    setSelectedCells([]);
    clearContextMenu();
  };
  const keyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (preview || isStationLoading || stationLoadError) return;
    if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]'))
      return;
    const key = event.key.toLowerCase(),
      ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) history.redo();
      else history.undo();
      setSelectedCells([]);
      clearContextMenu();
    } else if (ctrl && key === 'y') {
      event.preventDefault();
      history.redo();
      setSelectedCells([]);
    } else if (ctrl && key === 'c' && selectedPieceIds.length) {
      event.preventDefault();
      copy();
    } else if (ctrl && key === 'v' && clipboard) {
      event.preventDefault();
      setPasting(true);
      setArmedTile(null);
    } else if (key === 'escape') {
      setArmedTile(null);
      setPasting(false);
      stamp.current = null;
      clearPlacementUi();
      clearContextMenu();
      setPendingConnectionEndpointKey(null);
    } else if (key === 'delete' && selectedPieceIds.length) {
      event.preventDefault();
      remove();
    } else if (
      !ctrl &&
      selectedPieceIds.length &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)
    ) {
      event.preventDefault();
      const n = event.shiftKey ? 5 : 1;
      handleMove(
        selectedPieceIds,
        event.key === 'ArrowLeft' ? -n : event.key === 'ArrowRight' ? n : 0,
        event.key === 'ArrowUp' ? -n : event.key === 'ArrowDown' ? n : 0,
      );
    }
  };
  return (
    <main
      className="aero-tool railway-authoring station-editor-workspace flex h-full min-h-0 flex-col overflow-hidden bg-[var(--aero-panel-bg)] text-[var(--aero-text)]"
      data-focus={focus || preview}
      onKeyDown={keyDown}
      onClick={() => clearContextMenu()}
      onContextMenu={(e) => e.preventDefault()}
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

      <div className="editor-toolbar">
        <button
          className="aero-btn"
          disabled={!history.canUndo}
          onClick={() => {
            history.undo();
            setSelectedCells([]);
            clearContextMenu();
          }}
        >
          <AeroIcon name="undo" /> {t('Späť')}
        </button>
        <button
          className="aero-btn"
          disabled={!history.canRedo}
          onClick={() => {
            history.redo();
            setSelectedCells([]);
            clearContextMenu();
          }}
        >
          <AeroIcon name="redo" /> {t('Znova')}
        </button>
        <button
          className="aero-btn"
          aria-pressed={!armedTile && !pasting}
          onClick={() => {
            setArmedTile(null);
            setPasting(false);
            clearPlacementUi();
          }}
        >
          {t('Výber')}
        </button>
        <button className="aero-btn" disabled={!selectedPieceIds.length} onClick={copy}>
          {t('Kopírovať')}
        </button>
        <button
          className="aero-btn"
          disabled={!clipboard}
          aria-pressed={pasting}
          onClick={() => {
            setPasting(!pasting);
            setArmedTile(null);
          }}
        >
          {t('Vložiť')}
        </button>
        <button className="aero-btn" disabled={!selectedPieceIds.length} onClick={remove}>
          <AeroIcon name="delete" /> {t('Odstrániť')}
        </button>
        <button className="aero-btn" onClick={() => setFitRequest((n) => n + 1)}>
          <AeroIcon name="zoomReset" /> {t('Celý plán')}
        </button>
        <label>
          {t('Priblíženie')}{' '}
          <input
            aria-label={t('Priblíženie')}
            type="range"
            min={4}
            max={96}
            step={0.1}
            value={tileSize}
            onChange={(e) => setTileSize(Number(e.target.value))}
          />
          {Math.round((tileSize / 48) * 100)}%
        </label>
        <button className="aero-btn" aria-pressed={focus} onClick={() => setFocus(!focus)}>
          <AeroIcon name="expand" /> {t('Veľké plátno')}
        </button>
        <button
          className="aero-btn"
          aria-pressed={preview}
          onClick={() => {
            setPreview(!preview);
            clearContextMenu();
            clearPlacementUi();
          }}
        >
          {t('Náhľad')}
        </button>
        <button className="aero-btn" onClick={handleExport}>
          <AeroIcon name="download" /> {t('Stiahnuť plán')}
        </button>
        {sessionId && stationId && (
          <button
            className="aero-btn"
            disabled={isSaving || isStationLoading || !!stationLoadError}
            onClick={handleSaveStation}
          >
            <AeroIcon name="save" /> {t(isSaving ? 'Ukladám…' : 'Uložiť koľajisko')}
          </button>
        )}
      </div>
      {recovery && (
        <div className="editor-recovery">
          <span>{t('K dispozícii je neuložený návrh.')}</span>
          <button
            className="aero-btn"
            disabled={recovery.base !== JSON.stringify(savedLayout)}
            onClick={() => {
              setEditorState(recovery.layout);
              setRecovery(null);
            }}
          >
            {t('Obnoviť návrh')}
          </button>
          <button
            className="aero-btn"
            onClick={() => {
              void downloadBlob(
                new Blob([JSON.stringify(recovery.layout)], { type: 'application/json' }),
                'station-draft.json',
              );
            }}
          >
            {t('Stiahnuť návrh')}
          </button>
          <button
            className="aero-btn"
            onClick={() => {
              setRecovery(null);
              try {
                localStorage.removeItem(draftScope);
              } catch {
                /* Optional store. */
              }
            }}
          >
            {t('Zahodiť návrh')}
          </button>
          {recovery.base !== JSON.stringify(savedLayout) && (
            <span>{t('Zdrojový plán sa zmenil. Návrh môžete stiahnuť na porovnanie.')}</span>
          )}
        </div>
      )}
      <div className="editor-workspace-body">
        <ResizablePanel
          id="station-editor-library"
          title={t('Prvky koľajiska')}
          edge="left"
          defaultSize={230}
          responsive
        >
          <PlacementToolbar
            tileKeys={Object.keys(tiles)}
            tiles={tiles}
            stateGroups={stateGroups}
            activeTile={armedTile}
            onSelect={handleToolbarTileClick}
          />
        </ResizablePanel>
        <StationCanvas
          editorState={editorState}
          onSelectionChange={setSelectedCells}
          onMove={handleMove}
          onFit={setTileSize}
          fitRequest={fitRequest}
          preview={preview}
          onFeedback={setFeedback}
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
          onSetSignalRole={(signalRole) => {
            updateContextPiece((piece) => ({ ...piece, signalRole }), false);
            setContextMenu((current) => current && { ...current, signalRole });
          }}
          onSetSignalAnnouncesNext={(signalAnnouncesNext) => {
            updateContextPiece((piece) => ({ ...piece, signalAnnouncesNext }), false);
            setContextMenu((current) => current && { ...current, signalAnnouncesNext });
          }}
          onSetSignalBrakingDistance={(signalBrakingDistance) => {
            updateContextPiece((piece) => ({ ...piece, signalBrakingDistance }), false);
            setContextMenu((current) => current && { ...current, signalBrakingDistance });
          }}
        />

        <ResizablePanel
          id="station-editor-properties"
          title={t('Vlastnosti a prepojenia')}
          edge="right"
          defaultSize={310}
          responsive
        >
          <div className="editor-inspector">
            <h2>
              {t(
                'Výber: {0} · koľaj: {1}',
                String(selectedPieceIds.length),
                selectedTrackLabels.join(', ') || '-',
              )}
            </h2>
            <p>{t('Ťahajte výber alebo použite šípky. Shift posúva o päť buniek.')}</p>
            {selectedPieceIds.length === 1 && (
              <div className="editor-linked-list">
                <strong>
                  {t(
                    editorState.pieces[selectedPieceIds[0]].signalRole === 'route'
                      ? 'Cestové návestidlo'
                      : editorState.pieces[selectedPieceIds[0]].type,
                  )}
                </strong>
                {Object.entries(editorState.pieces[selectedPieceIds[0]].state.texts).map(
                  ([key, value]) => (
                    <EditorTextField
                      key={selectedPieceIds[0] + key}
                      label={t('Upraviť {0}', key)}
                      value={value}
                      onCommit={(text) =>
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
                                  [key]: text,
                                },
                              },
                            },
                          },
                        }))
                      }
                    />
                  ),
                )}
                <small>{t('Ďalšie akcie: pravé tlačidlo na prvku.')}</small>
              </div>
            )}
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

            <details open>
              <summary>{t('Prepojené prvky')}</summary>
              <div className="editor-linked-list">
                {[
                  ...new Set(
                    selectedPieceIds.flatMap((id) =>
                      getAllConnectionEndpointKeysForPiece(editorState, id).flatMap((key) =>
                        getConnectedPieceIdsForEndpointKey(editorState, key),
                      ),
                    ),
                  ),
                ].map((id) => (
                  <button
                    key={id}
                    className="aero-btn"
                    onClick={() => {
                      setSelectedCells(getPieceCells(editorState, id));
                      setFeedback(t('Zvýraznený prepojený prvok.'));
                    }}
                  >
                    {t(editorState.pieces[id]?.type ?? id)} ·{' '}
                    {Object.values(editorState.pieces[id]?.state.texts ?? {})
                      .filter(Boolean)
                      .join(' ')}
                  </button>
                ))}
              </div>
            </details>
            <details open={issuesOpen} onToggle={(e) => setIssuesOpen(e.currentTarget.open)}>
              <summary>
                {t('Kontrola plánu')} ({issues.length})
              </summary>
              <div className="editor-linked-list">
                {issues.map((issue, index) => (
                  <button
                    key={index}
                    className="aero-btn"
                    onClick={() => setSelectedCells(getPieceCells(editorState, issue.pieceId))}
                  >
                    {t(issue.message)}
                  </button>
                ))}
                {!issues.length && (
                  <p>
                    {t('Nenašli sa poškodené odkazy. Fyzické pokrytie snímačov overte v Robloxe.')}
                  </p>
                )}
              </div>
            </details>
            <details>
              <summary>{t('Súbor, rozmery a technické nástroje')}</summary>{' '}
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
            </details>
          </div>
        </ResizablePanel>
      </div>
      <div className="editor-status">
        <span>{t(dirty ? 'Neuložené zmeny' : 'Bez neuložených zmien')}</span>
        <span>
          {t(
            isStationLoading
              ? 'Načítavam koľajisko…'
              : pasting
                ? 'Kliknite na miesto vloženia.'
                : armedTile
                  ? 'Vkladanie prvku · Escape ukončí nástroj.'
                  : 'Koliesko približuje pri kurzore · Shift + ťahanie posúva pohľad · Ctrl/Cmd pridáva prvky.',
          )}
        </span>
      </div>
      <ActionFeedback message={stationLoadError || t(feedback)} error={!!stationLoadError} />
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
