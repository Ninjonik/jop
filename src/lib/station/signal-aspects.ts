import type { RobloxResolvedSignalAspect } from './domain';

export function getPremainAspect(
  entry: RobloxResolvedSignalAspect | null | undefined,
): RobloxResolvedSignalAspect {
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
