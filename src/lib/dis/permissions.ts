import type { UserRole } from './appwrite-client';

/** Department heads retain their role labels but have full DIS administrator access. */
export function isDisAdministrator(role: UserRole | undefined): boolean {
  return (
    role === 'admin' ||
    role === 'driver_manager' ||
    role === 'dispatcher_manager' ||
    role === 'conductor_manager' ||
    role === 'workforce_director'
  );
}

/** Senior staff may work either operational position without gaining administrator-only powers. */
export function canUseAllWorkingModes(role: UserRole | undefined): boolean {
  return (
    isDisAdministrator(role) ||
    role === 'driver_instructor' ||
    role === 'dispatcher_instructor' ||
    role === 'operations_dispatcher' ||
    role === 'vehicle_manager' ||
    role === 'relations_manager'
  );
}

export function hasDisRole(role: UserRole | undefined, allowed: readonly UserRole[]): boolean {
  return (
    role !== undefined &&
    (isDisAdministrator(role) ||
      allowed.includes(role) ||
      (role === 'operations_dispatcher' && allowed.includes('dispatcher_manager')) ||
      (canUseAllWorkingModes(role) &&
        (allowed.includes('dispatcher') || allowed.includes('driver'))))
  );
}

export type WorkingMode = 'admin' | 'dispatcher' | 'driver';
export function canUseWorkingMode(role: UserRole, mode: WorkingMode) {
  if (canUseAllWorkingModes(role)) return true;
  if (mode === 'dispatcher')
    return ['dispatcher', 'dispatcher_trainee', 'dispatcher_instructor'].includes(role);
  if (mode === 'driver')
    return ['driver', 'driver_trainee', 'driver_instructor', 'conductor', 'shuntman'].includes(
      role,
    );
  return ['operations_dispatcher', 'vehicle_manager', 'relations_manager', 'other_staff'].includes(
    role,
  );
}
export function canPublishAnnouncements(role: UserRole) {
  return (
    isDisAdministrator(role) || role === 'relations_manager' || role === 'operations_dispatcher'
  );
}

/** Shift management can cancel service without claiming a signalling station. */
export function canManageTrainCancellations(role: UserRole | undefined) {
  return isDisAdministrator(role) || role === 'operations_dispatcher';
}
