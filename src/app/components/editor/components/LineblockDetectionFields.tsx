import { useTranslation } from '@/lib/i18n/client';
import { stationDocumentSchema } from '@/lib/station/domain';
import {
  getLineblockPremainLinksFromLayout,
  type PieceRecord,
  type StationLayout,
} from '@/lib/station/layout';
import { lineblockDetectionSections } from '@/lib/station/lineblock-detection';
import { useMemo, useState } from 'react';

export function LineblockDetectionFields({
  layout,
  selectedPieceIds,
  onChange,
  onSelect,
}: {
  layout: StationLayout;
  selectedPieceIds: string[];
  onChange: (id: string, detection: PieceRecord['lineblockDetection']) => void;
  onSelect: (ids: string[]) => void;
}) {
  const t = useTranslation();
  const [boundaryId, setBoundaryId] = useState('');
  const boundaries = Object.entries(layout.pieces).filter(
    ([, piece]) => piece.type === 'lineblock',
  );
  const boundary = layout.pieces[boundaryId];
  const resolved = useMemo(
    () =>
      boundaryId && layout.pieces[boundaryId]
        ? lineblockDetectionSections(
            stationDocumentSchema.parse({
              _id: 'editor',
              stationId: 'editor',
              sessionId: 'editor',
              revision: 0,
              layout,
              runtime: {
                pendingActions: {},
                activeTrainRoutes: {},
                switchAlignments: {},
                lineblockPremainLinks: {},
                premainSignalStates: {},
                routeSelection: null,
              },
              createdAt: '',
              updatedAt: '',
            }),
            boundaryId,
          )
        : null,
    [layout, boundaryId],
  );
  const detection = resolved
    ? { linePieceIds: resolved.linePieceIds, arrivalPieceIds: resolved.arrivalPieceIds }
    : undefined;
  const links = getLineblockPremainLinksFromLayout(layout);
  const selectedSections = selectedPieceIds.filter(
    (id) => layout.pieces[id]?.state.groups.occupation,
  );
  const groups = [
    ['linePieceIds', 'Prichádzajúca trať'],
    ['arrivalPieceIds', 'Za hranicou dopravne'],
  ] as const;
  return (
    <fieldset className="flex flex-wrap items-center gap-2 border-t border-[var(--aero-border)] px-3 py-2 text-xs">
      <legend>{t('Detekcia príchodu RPB')}</legend>
      <label>
        {t('Trať / hranica')}{' '}
        <select
          className="aero-input"
          value={boundaryId}
          onChange={(event) => setBoundaryId(event.target.value)}
        >
          <option value="">{t('Vyberte RPB')}</option>
          {boundaries.map(([id], index) => {
            const approach = layout.pieces[links[id]?.premainSignalPieceId];
            const name = `RPB ${index + 1}`;
            const approachName = approach ? Object.values(approach.state.texts).join(' ') : '';
            return (
              <option key={id} value={id}>
                {name} · {approachName || t('bez pripojenej predzvesti')}
              </option>
            );
          })}
        </select>
      </label>
      {boundary ? (
        <>
          {groups.map(([key, title]) => (
            <span key={key} className="flex flex-wrap items-center gap-2">
              <span>
                {t(title)}: {detection?.[key].length ?? '—'}
              </span>
              <button
                type="button"
                className="aero-btn"
                disabled={!selectedSections.length}
                onClick={() =>
                  onChange(boundaryId, {
                    linePieceIds: detection?.linePieceIds ?? [],
                    arrivalPieceIds: detection?.arrivalPieceIds ?? [],
                    [key]: selectedSections,
                  })
                }
              >
                {t('Priradiť výber')}: {t(title)}
              </button>
              <button
                type="button"
                className="aero-btn"
                disabled={!detection?.[key].length}
                onClick={() => onSelect(detection?.[key] ?? [])}
              >
                {t('Zvýrazniť')}: {t(title)}
              </button>
            </span>
          ))}
          <button
            type="button"
            className="aero-btn"
            disabled={!boundary.lineblockDetection}
            onClick={() => onChange(boundaryId, undefined)}
          >
            {t('Použiť pôvodnú geometriu')}
          </button>
          <span role="status" className="h-10 basis-full overflow-auto">
            {resolved?.issues.length
              ? resolved.issues.map((issue) => t(issue)).join(' ')
              : boundary.lineblockDetection
                ? t('Obe skupiny sú priradené. Overte fyzické snímače na oboch koncoch trate.')
                : t(
                    'Automatická geometria: úseky pred vchodom a prvý snímaný úsek za vchodom. Pri nejednoznačnosti priraďte obe skupiny.',
                  )}
          </span>
        </>
      ) : null}
      <span>
        {t(
          'Názov koľaje nemení snímače. Jeden snímač môže zostať prepojený s viacerými tabuľami. Vyberajte cez Ctrl/Cmd + kliknutie.',
        )}
      </span>
    </fieldset>
  );
}
