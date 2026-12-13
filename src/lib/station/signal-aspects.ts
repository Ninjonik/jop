import type { RobloxResolvedSignalAspect } from './domain';

export function getPremainAspect(
  entry: RobloxResolvedSignalAspect | null | undefined,
): RobloxResolvedSignalAspect {
  if (entry?.endsWith('Repeated')) {
    if (entry.includes('Caution') || entry === 'cautionRepeated') return 'caution';
    const expected = entry.match(/(?:Expect|expect)(40|60|80|100)/)?.[1];
    if (expected) return `expect${expected}` as RobloxResolvedSignalAspect;
  }
  const speed = entry?.match(/^proceed(40|60|80|100)/)?.[1];
  if (speed) return `expect${speed}` as RobloxResolvedSignalAspect;
  // An unrestricted entrance at caution warns about the following main signal.
  // Its own distant announces unrestricted passage past the entrance.
  if (entry === 'caution' || entry === 'proceed' || entry?.startsWith('expect')) {
    return 'proceed';
  }
  if (entry?.startsWith('proceed40')) return 'expect40';
  if (entry === 'proceed60') return 'expect60';
  if (entry === 'proceed80') return 'expect80';
  if (entry === 'proceed100') return 'expect100';
  return 'caution';
}
