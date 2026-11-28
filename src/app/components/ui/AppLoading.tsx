'use client';

import { useTranslation } from '@/lib/i18n/client';

export function AppLoading({ message }: { message: string }) {
  const t = useTranslation();
  return (
    <div className="aero-startup">
      <section className="aero-startup-window" aria-label={t('ZSSK DIS')}>
        <div className="aero-startup-caption">{t('ZSSK DIS')}</div>
        <div className="aero-startup-body" role="status" aria-live="polite">
          {/* The application logo is decorative beside the window title. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/dis-icon.svg" width="48" height="48" alt="" />
          <div className="aero-startup-copy">
            <strong>{t('Dispečerský informačný systém')}</strong>
            <p>{t(message)}</p>
            <div className="aero-startup-progress" aria-hidden="true">
              <span />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
