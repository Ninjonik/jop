import type { RunningTimeResult } from '@/lib/dis/gvd-running-times';
import { useTranslation } from '@/lib/i18n/client';
export function GvdSpeedProfile({ result }: { result: RunningTimeResult }) {
  const t = useTranslation();
  const distance = result.samples.at(-1)?.distanceM || 1;
  const maximum = Math.max(
    10,
    ...result.samples.map((p) => p.speedKmh),
    ...result.trackLimits.map((p) => p.speedKmh),
  );
  return (
    <figure className="gvd-speed-profile">
      <figcaption>
        <span style={{ color: 'var(--sig-blue)' }}>━━</span> {t('Vypočítaný rýchlostný profil')} ·{' '}
        <span style={{ color: 'var(--aero-text-muted)' }}>┄┄</span> {t('Trať a výhybky')} ·{' '}
        {t('Vzdialenosť (km)')} {t('/ km/h')}
      </figcaption>
      <svg role="img" aria-label={t('Vypočítaný rýchlostný profil')} viewBox="0 0 800 170">
        <path d="M40 10 V140 H790" fill="none" stroke="var(--aero-text)" />
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => (
          <g key={r}>
            <line
              x1="40"
              x2="790"
              y1={140 - r * 125}
              y2={140 - r * 125}
              stroke="var(--aero-panel-border)"
            />
            <text x="3" y={143 - r * 125} fill="var(--aero-text)" fontSize="10">
              {Math.round(r * maximum)}
            </text>
            <text x={40 + r * 750} y="160" textAnchor="end" fill="var(--aero-text)" fontSize="10">
              {((r * distance) / 1000).toFixed(1)}
            </text>
          </g>
        ))}
        {result.trackLimits.map((p, i) => {
          const end = result.trackLimits[i + 1]?.distanceM ?? distance;
          const x = 40 + (p.distanceM / distance) * 750;
          const y = 140 - (p.speedKmh / maximum) * 125;
          return (
            <g key={p.distanceM}>
              <title>
                {(p.distanceM / 1000).toFixed(2) +
                  ' – ' +
                  (end / 1000).toFixed(2) +
                  ' km · ' +
                  p.speedKmh +
                  ' km/h'}
              </title>
              <rect
                x={x}
                y="10"
                width={Math.max(0, ((end - p.distanceM) / distance) * 750)}
                height="130"
                fill="transparent"
              />
              <path
                d={`M${x} ${i ? 140 - (result.trackLimits[i - 1].speedKmh / maximum) * 125 : y} V${y} H${40 + (end / distance) * 750}`}
                stroke="var(--aero-text-muted)"
                strokeWidth="1.5"
                strokeDasharray="5 3"
                fill="none"
              />
            </g>
          );
        })}
        <polyline
          pointerEvents="none"
          points={result.samples
            .map(
              (p) => `${40 + (p.distanceM / distance) * 750},${140 - (p.speedKmh / maximum) * 125}`,
            )
            .join(' ')}
          fill="none"
          stroke="var(--sig-blue)"
          strokeWidth="2"
        />
      </svg>
    </figure>
  );
}
