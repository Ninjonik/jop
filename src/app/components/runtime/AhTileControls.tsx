import { useTranslation } from '@/lib/i18n/client';
import { ahConfiguration } from '@/lib/station/automatic-block';
import type { LineblockActionType } from '@/lib/station/domain';
import type { PieceRecord } from '@/lib/station/layout';

/** Hit areas follow the actual 75-unit cells of the authored AH panel. */
export function AhTileControls({
  piece,
  tileSize,
  busy,
  onCommand,
}: {
  piece: PieceRecord;
  tileSize: number;
  busy: boolean;
  onCommand: (command: LineblockActionType) => void;
}) {
  const t = useTranslation();
  const config = ahConfiguration(piece)!;
  const width = piece.type === 'lineblockAhSig' ? 7 : 5;
  const stop = piece.state.groups.ahStop?.state === 'pressed';
  const callOn = piece.state.groups.signal?.state === 'shunt';
  const button = (
    x: number,
    y: number,
    label: string,
    command: LineblockActionType,
    alternate?: LineblockActionType,
    pressed?: boolean,
  ) => (
    <button
      key={command}
      type="button"
      title={t(label)}
      aria-label={t(label)}
      aria-pressed={pressed}
      disabled={busy}
      onClick={(event) => {
        event.stopPropagation();
        onCommand(command);
      }}
      onContextMenu={
        alternate
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              onCommand(alternate);
            }
          : undefined
      }
      className="pointer-events-auto absolute cursor-pointer rounded-sm border border-transparent hover:border-blue-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-wait"
      style={{
        left: (piece.mirrored ? width - x - 0.72 : x) * tileSize,
        top: y * tileSize,
        width: 0.72 * tileSize,
        height: 0.5 * tileSize,
      }}
    />
  );
  const resetLabel =
    config.variant === 'ah82a'
      ? 'Rušenie blokovej podmienky · pravé tlačidlo: zavedenie BP'
      : 'Rušenie blokovej podmienky · evidovaná mimoriadna obsluha';
  const resetAlternate = config.variant === 'ah82a' ? 'ah:introduce-block-condition' : undefined;
  if (piece.type === 'lineblockAhNoSig')
    return (
      <>
        {button(
          0.14,
          1.31,
          'Udelenie súhlasu susednej stanici',
          'ah:grant-consent',
          'ah:cancel-consent',
        )}
        {button(
          2.14,
          1.31,
          'Žiadosť o súhlas · pravé tlačidlo: zrušiť žiadosť',
          'ah:request-consent',
          'ah:cancel-request',
        )}
        {button(3.14, 1.31, resetLabel, 'ah:reset-block-condition', resetAlternate)}
        {button(4.14, 1.31, 'Potvrdiť predhlášku', 'ah:acknowledge-bell')}
      </>
    );
  // The compact AH-83 faceplate combines the TS push/pull actions in one control.
  const consentCommand =
    config.variant === 'ah83' || piece.state.groups.ahConsent?.state !== 'receiving'
      ? 'ah:grant-consent'
      : 'ah:request-consent';
  return (
    <>
      {button(
        0.14,
        1.31,
        'Traťový súhlas · ľavé: udeliť alebo žiadať · pravé: zrušiť',
        consentCommand,
        config.variant === 'ah83' ? 'ah:request-consent' : 'ah:cancel-request',
      )}
      {button(2.14, 1.31, 'Potvrdiť predhlášku', 'ah:acknowledge-bell')}
      {button(
        3.14,
        1.31,
        'Náhradné napájanie · ľavé: zapnúť · pravé: vypnúť',
        'ah:backup-on',
        'ah:backup-off',
      )}
      {button(
        4.14,
        1.31,
        callOn
          ? 'Zrušiť privolávaciu návesť'
          : 'Privolávacia návesť · evidovaná mimoriadna obsluha',
        callOn ? 'ah:cancel-call-on' : 'ah:call-on',
        undefined,
        callOn,
      )}
      {button(6.14, 0.43, resetLabel, 'ah:reset-block-condition', resetAlternate)}
      {button(
        6.14,
        1.31,
        stop
          ? 'Vytiahnuť Stoj · obnoviť automatickú činnosť'
          : 'Stoj · podržať oddielové návestidlo na Stoj',
        stop ? 'ah:release-signal' : 'ah:stop-signal',
        undefined,
        stop,
      )}
    </>
  );
}
