import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { useTranslation } from '@/lib/i18n/client';
import {
  getLevelCrossingConnectionKey,
  getLevelCrossingTrackPieceIds,
  getPieceAnchor,
  getRenderablePieces,
  isTrackCrossingPieceType,
  isTrackPieceType,
  type PieceRecord,
  type StationLayout,
} from '@/lib/station/layout';
import { approachSeconds } from '@/lib/station/level-crossings';
import { useEffect, useRef, useState } from 'react';

const fields = [
  ['approachSeconds', 'Čas pred povolením jazdy', 20],
  ['warningSeconds', 'Predzváňanie', 8],
  ['lowerSeconds', 'Sklápanie závor', 7],
  ['raiseSeconds', 'Zdvíhanie závor', 7],
  ['whiteDelaySeconds', 'Oneskorenie bieleho svetla', 0],
] as const;

export function CrossingSettings({
  layout,
  id,
  close,
  save,
}: {
  layout: StationLayout;
  id: string;
  close: () => void;
  save: (value: StationLayout) => void;
}) {
  const t = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const piece = layout.pieces[id];
  const [mode, setMode] = useState<NonNullable<PieceRecord['crossingMode']> | 'legacy'>(
    piece.crossingMode ?? 'legacy',
  );
  const [timing, setTiming] = useState<NonNullable<PieceRecord['levelCrossingTimings']>>(
    piece.levelCrossingTimings ?? {},
  );
  const [links, setLinks] = useState(() => new Set(getLevelCrossingTrackPieceIds(layout, id)));
  const { x, y } = getPieceAnchor(layout, id);
  const items = getRenderablePieces(layout);
  const rows = items.filter(
    (p) => p.anchorX === x && isTrackCrossingPieceType(layout.pieces[p.pieceId].type),
  );
  const options = items
    .filter((p) => {
      const k = p.pieceId;
      if (links.has(k) || layout.connections[k] === getLevelCrossingConnectionKey(id, k))
        return true;
      const track = layout.pieces[k];
      return (
        p.anchorX !== x &&
        !layout.connections[k] &&
        isTrackPieceType(track.type) &&
        !!track.state.groups.occupation &&
        (p.anchorY === y || track.type === 'trackSign')
      );
    })
    .sort((a, b) => a.anchorX - b.anchorX || a.anchorY - b.anchorY);
  function apply() {
    const pieces = { ...layout.pieces };
    for (const row of rows) {
      const updated = { ...pieces[row.pieceId] };
      if (mode === 'legacy') delete updated.crossingMode;
      else updated.crossingMode = mode;
      updated.levelCrossingTimings = timing;
      pieces[row.pieceId] = updated;
    }
    const connections = { ...layout.connections };
    for (const k of getLevelCrossingTrackPieceIds(layout, id)) {
      const key = getLevelCrossingConnectionKey(id, k);
      delete connections[key];
      if (connections[k] === key) delete connections[k];
    }
    for (const k of links) {
      const key = getLevelCrossingConnectionKey(id, k);
      connections[key] = k;
      connections[k] = key;
    }
    save({ ...layout, connections, pieces });
    close();
  }
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      aria-labelledby="pz-heading"
      className="aero-tool m-auto max-h-[90vh] w-[490px] max-w-[94vw] overflow-auto rounded border border-[var(--aero-panel-border)] bg-[var(--aero-panel-bg)] p-0 text-[var(--aero-text)] shadow-xl backdrop:bg-black/30"
    >
      <form
        className="grid gap-3 p-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <h2 className="flex items-center gap-2 font-semibold" id="pz-heading">
          <AeroIcon name="settings" />
          {t('Nastavenie priecestia')}
        </h2>
        <label className="flex items-center justify-between">
          {t('Ovládanie')}
          <select
            className="aero-input"
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
          >
            <option value="station">{t('V stanici podľa jazdnej cesty')}</option>
            <option value="line">{t('Na šírej trati')}</option>
            <option value="legacy">{t('Pôvodné pri rezervácii')}</option>
            <option value="disabled">{t('Mimo prevádzky')}</option>
          </select>
        </label>
        <p className="text-xs">
          {t('Režim a časy v sekundách platia pre všetky koľaje tohto priecestia.')}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {fields.map(([k, label, value]) =>
            k === 'approachSeconds' && mode !== 'station' ? null : (
              <label key={k} className="flex items-center justify-between gap-1 text-xs">
                {t(label)}
                <input
                  type="number"
                  min={0}
                  max={3600}
                  step="any"
                  className="aero-input w-16"
                  placeholder={String(value)}
                  value={timing[k] ?? ''}
                  onChange={(e) =>
                    setTiming({
                      ...timing,
                      [k]: e.target.value === '' ? undefined : e.target.valueAsNumber,
                    })
                  }
                />
              </label>
            ),
          )}
        </div>
        {mode === 'station' && (
          <strong className="text-xs">
            {t(
              'Minimálna výstraha pri obsadenom priblížení je {0} s.',
              String(approachSeconds(timing)),
            )}
          </strong>
        )}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!timing.bellContinuesAfterLowering}
            onChange={(e) => setTiming({ ...timing, bellContinuesAfterLowering: e.target.checked })}
          />
          {t('Zvoniť aj pri sklopených závorách')}
        </label>
        <fieldset className="grid gap-2 border-t border-[var(--aero-panel-border)] pt-2">
          <legend className="pr-2 font-semibold">
            {t('Približovacie úseky pre tento riadok')}
          </legend>
          <p className="text-xs">
            {mode === 'station'
              ? t(
                  'Vyberte susedné úseky a koľaje pred krycími návestidlami. Bez koľaje sa vždy čaká na výstrahu.',
                )
              : t('Vyberte úseky na oboch stranách. Smer určí prvý obsadený úsek.')}
          </p>
          <div className="grid max-h-36 grid-cols-2 gap-2 overflow-auto">
            {[-1, 1].map((side) => (
              <div key={side}>
                <strong>{side === -1 ? t('Zľava') : t('Sprava')}</strong>
                {options
                  .filter((p) => Math.sign(p.anchorX - x) === side)
                  .sort((a, b) => side * (a.anchorX - b.anchorX))
                  .map(({ pieceId: k, anchorX, anchorY }) => {
                    const name = layout.pieces[k].state.texts.text;
                    return (
                      <label className="flex items-center gap-2" key={k}>
                        <input
                          type="checkbox"
                          checked={links.has(k)}
                          onChange={(e) => {
                            const next = new Set(links);
                            if (e.target.checked) next.add(k);
                            else next.delete(k);
                            setLinks(next);
                          }}
                        />
                        {name
                          ? t('Koľaj {0}', name)
                          : t('Úsek {0}', String(anchorX + 1) + ' / ' + String(anchorY + 1))}
                      </label>
                    );
                  })}
              </div>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button className="aero-btn" type="button" onClick={close}>
            {t('Zrušiť')}
          </button>
          <button className="aero-btn" type="submit">
            {t('Použiť')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
