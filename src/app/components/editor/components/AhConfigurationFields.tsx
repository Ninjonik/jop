import { useTranslation } from '@/lib/i18n/client';
import { ahConfiguration, type AhConfiguration } from '@/lib/station/automatic-block';
import type { PieceRecord } from '@/lib/station/layout';

export function AhConfigurationFields({
  piece,
  pieces,
  onChange,
  onSignalNameChange,
  onMirroredChange,
}: {
  piece: PieceRecord;
  pieces: Record<string, PieceRecord>;
  onChange: (config: AhConfiguration) => void;
  onSignalNameChange: (name: string) => void;
  onMirroredChange: (mirrored: boolean) => void;
}) {
  const t = useTranslation();
  const config = ahConfiguration(piece);
  if (!config) return null;
  const update = (patch: Partial<AhConfiguration>) => onChange({ ...config, ...patch });
  return (
    <fieldset className="flex flex-wrap items-center gap-2 border-t border-[var(--aero-border)] px-3 py-2 text-xs">
      <legend>{t('Automatické hradlo')}</legend>
      {piece.type === 'lineblockAhSig' ? (
        <label>
          {t('Názov návestidla')}{' '}
          <input
            className="aero-input"
            aria-label={t('Názov návestidla')}
            maxLength={24}
            value={piece.state.texts.blocksignaltext ?? 'So'}
            onChange={(e) => onSignalNameChange(e.target.value)}
          />
        </label>
      ) : null}
      <span>{config.variant === 'ah83' ? t('AH-83') : t('AH-82A')}</span>
      <label>
        {t('Umiestnenie stanice')}{' '}
        <select
          className="aero-input"
          aria-label={t('Umiestnenie stanice')}
          value={piece.mirrored ? 'left' : 'right'}
          onChange={(e) => onMirroredChange(e.target.value === 'left')}
        >
          <option value="left">{t('Ľavá stanica')}</option>
          <option value="right">{t('Pravá stanica')}</option>
        </select>
      </label>
      <span>
        {config.arrangement === 'split'
          ? t('Dva traťové oddiely · oddielové návestidlo')
          : t('Jeden medzistaničný oddiel')}
      </span>
      <label>
        {t('Vchodové návestidlo')}{' '}
        <select
          className="aero-input"
          aria-label={t('Vchodové návestidlo AH')}
          value={config.entrySignalPieceId ?? ''}
          onChange={(e) =>
            update({
              entrySignalPieceId: e.target.value || undefined,
              combinedDistant: !!e.target.value && config.combinedDistant,
            })
          }
        >
          <option value="">{t('Podľa prepojenia predzvesti')}</option>
          {Object.entries(pieces)
            .filter(([, p]) => ['entrySignal', 'entrySignalNoOcp'].includes(p.type))
            .map(([id, p]) => (
              <option key={id} value={id}>
                {p.state.texts.text || id}
              </option>
            ))}
        </select>
      </label>
      {piece.type === 'lineblockAhSig' ? (
        <label>
          <input
            type="checkbox"
            checked={config.combinedDistant}
            disabled={!config.entrySignalPieceId}
            onChange={(e) => update({ combinedDistant: e.target.checked })}
          />{' '}
          {t('S predzvesťou vchodového návestidla')}
        </label>
      ) : null}
      <span className="text-[var(--aero-text-muted)]">
        {t(
          'Oba konce musia mať rovnaký typ a počet oddielov. Detektory a fyzické návestidlá pripojte cez Prepojovač s Robloxom.',
        )}
      </span>
    </fieldset>
  );
}
