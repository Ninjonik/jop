'use client';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { WorkspacePage } from '@/app/components/ui/WorkspacePage';
import { useDisReadVisible } from '@/lib/dis/read-visibility';
import { useTranslation } from '@/lib/i18n/client';

import { AeroIcon } from '@/app/components/ui/AeroIcon';

import { disFetch } from '@/lib/dis/api-client';
import { useDisAuth } from '@/lib/dis/auth-context';
import type { PlannedShift, ShiftPlan } from '@/lib/dis/shift-plan';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ShiftPlanView } from './ShiftPlanView';

type Shift = PlannedShift;
type Booking = {
  $id: string;
  shiftId: string;
  userId: string;
  userName: string;
  assignedRole: string;
  assignedLocation: string;
  attendance: string;
};

export function ShiftManagementView() {
  const visible = useDisReadVisible();
  const t = useTranslation();
  const { profile, canManageStaff, canDriveTrain, canOperateStation } = useDisAuth();
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const mutationLock = useRef(false);
  const listGeneration = useRef(0);
  const bookingGeneration = useRef(0);
  const attendanceLocks = useRef(new Set<string>());
  const [attendanceEdits, setAttendanceEdits] = useState<Record<string, string>>({});
  const [attendanceErrors, setAttendanceErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [role, setRole] = useState(canOperateStation ? 'dispatcher' : 'driver');
  const [location, setLocation] = useState('');

  const loadShifts = useCallback(async () => {
    const generation = ++listGeneration.current;
    const result = await disFetch<{ shifts: Shift[] }>('/api/dis/shifts');
    if (generation !== listGeneration.current) return;
    const loaded = result.shifts;
    setShifts(loaded);
    setSelectedShiftId((previous) =>
      loaded.some((shift) => shift.$id === previous) ? previous : loaded[0]?.$id || '',
    );
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => {
      loadShifts()
        .catch((error) =>
          setError(error instanceof Error ? error.message : 'Zmeny sa nepodarilo načítať.'),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => clearTimeout(initial);
  }, [loadShifts]);

  useEffect(() => {
    if (!visible || !selectedShiftId) return;
    const controller = new AbortController();
    let reading = false;
    let cancelled = false;
    const refresh = async () => {
      if (reading) return;
      reading = true;
      const generation = bookingGeneration.current;
      try {
        const result = await disFetch<{ bookings: Booking[]; plan: ShiftPlan | null }>(
          `/api/dis/shifts?${new URLSearchParams({ shiftId: selectedShiftId })}`,
          { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) },
        );
        if (!cancelled && generation === bookingGeneration.current) {
          setBookings(result.bookings);
          setShifts((previous) =>
            previous.map((shift) =>
              shift.$id === selectedShiftId ? { ...shift, plan: result.plan } : shift,
            ),
          );
        }
      } catch (error) {
        if (!cancelled)
          setError(error instanceof Error ? error.message : 'Registrácie sa nepodarilo načítať.');
      }
    };
    void refresh();
    const interval = setInterval(refresh, 15000);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(interval);
    };
  }, [selectedShiftId, visible]);

  async function manage(command: 'status' | 'attendance', id: string, value: string) {
    if (command === 'attendance') {
      if (attendanceLocks.current.has(id)) return;
      attendanceLocks.current.add(id);
      bookingGeneration.current++;
      setAttendanceEdits((previous) => ({ ...previous, [id]: value }));
      setAttendanceErrors((previous) => ({ ...previous, [id]: '' }));
    } else {
      if (mutationLock.current) return;
      mutationLock.current = true;
      setBusy(true);
      setError(null);
    }
    try {
      const result = await disFetch<{ booking?: Booking; shift?: Shift }>('/api/dis/shifts', {
        method: 'POST',
        body: JSON.stringify({
          command,
          id,
          [command === 'status' ? 'status' : 'attendance']: value,
        }),
      });
      if (result.booking) {
        const saved = result.booking;
        setBookings((previous) =>
          previous.map((booking) => (booking.$id === id ? saved : booking)),
        );
      }
      if (result.shift) {
        const saved = result.shift;
        listGeneration.current++;
        setShifts((previous) =>
          previous.map((shift) =>
            shift.$id === id ? { ...shift, ...saved, plan: shift.plan } : shift,
          ),
        );
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '\u005amenu sa nepodarilo ulo\u017ei\u0165.';
      if (command === 'attendance')
        setAttendanceErrors((previous) => ({ ...previous, [id]: message }));
      else setError(message);
    } finally {
      if (command === 'attendance') {
        bookingGeneration.current++;
        attendanceLocks.current.delete(id);
        setAttendanceEdits((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
      } else {
        mutationLock.current = false;
        setBusy(false);
      }
    }
  }

  const currentShift = shifts.find((shift) => shift.$id === selectedShiftId);
  const currentBookings = bookings.filter((booking) => booking.shiftId === selectedShiftId);
  const alreadyRegistered = currentBookings.some((booking) => booking.userId === profile?.userId);

  async function createShift(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageStaff || mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await disFetch<{ shift: Shift }>('/api/dis/shifts', {
        method: 'POST',
        body: JSON.stringify({ command: 'create', title, date, startTime }),
      });
      listGeneration.current++;
      setShifts((previous) =>
        [
          { ...result.shift, plan: null },
          ...previous.filter((shift) => shift.$id !== result.shift.$id),
        ].sort((a, b) => b.date.localeCompare(a.date)),
      );
      setSelectedShiftId(result.shift.$id);
      setTitle((current) => (current === title ? '' : current));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Zmenu sa nepodarilo vytvoriť.');
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  async function register(event: React.FormEvent) {
    event.preventDefault();
    if (
      !profile ||
      !currentShift ||
      currentShift.status !== 'open' ||
      alreadyRegistered ||
      mutationLock.current ||
      !location.trim()
    )
      return;
    if ((role === 'dispatcher' && !canOperateStation) || (role === 'driver' && !canDriveTrain))
      return;
    mutationLock.current = true;
    bookingGeneration.current++;
    setBusy(true);
    setError(null);
    try {
      const result = await disFetch<{ booking: Booking }>('/api/dis/shifts', {
        method: 'POST',
        body: JSON.stringify({
          command: 'register',
          shiftId: currentShift.$id,
          assignedRole: role,
          assignedLocation: location,
        }),
      });
      bookingGeneration.current++;
      setBookings((previous) => [
        ...previous.filter((item) => item.$id !== result.booking.$id),
        result.booking,
      ]);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Registrácia sa nepodarila.');
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  return (
    <WorkspacePage
      title={t('Plánovač a registrácia šicht — 2,5 hodiny')}
      icon="calendar"
      toolbar={
        <>
          <select
            aria-label={t('Vybrať zmenu')}
            className="aero-select workspace-page-selector"
            value={selectedShiftId}
            disabled={loading || !shifts.length}
            onChange={(event) => setSelectedShiftId(event.target.value)}
          >
            {!shifts.length && (
              <option value="">
                {t(loading ? 'Na\u010d\u00edtavam...' : '\u017diadne pl\u00e1novan\u00e9 zmeny.')}
              </option>
            )}
            {shifts.map((shift) => (
              <option key={shift.$id} value={shift.$id}>
                {shift.date} {shift.startTime}–{shift.endTime} — {shift.title} ({t(shift.status)})
              </option>
            ))}
          </select>
          {canManageStaff && (
            <div className="workspace-page-actions">
              <button
                className="aero-btn"
                disabled={
                  busy || !currentShift || !['open', 'active'].includes(currentShift.status)
                }
                onClick={() =>
                  currentShift &&
                  manage(
                    'status',
                    currentShift.$id,
                    currentShift.status === 'active' ? 'completed' : 'active',
                  )
                }
              >
                <AeroIcon name={currentShift?.status === 'active' ? 'confirm' : 'play'} />
                {t(currentShift?.status === 'active' ? 'Ukončiť zmenu' : 'Začať zmenu')}
              </button>
              <button
                className="aero-btn"
                disabled={
                  busy || !currentShift || !['open', 'active'].includes(currentShift.status)
                }
                onClick={() => currentShift && manage('status', currentShift.$id, 'cancelled')}
              >
                <AeroIcon name="close" /> {t('Zrušiť zmenu')}
              </button>
            </div>
          )}
        </>
      }
    >
      <ActionFeedback message={t(error)} error />
      {canManageStaff && (
        <form onSubmit={createShift} className="flex flex-wrap gap-2 items-center">
          <input
            aria-label={t('Názov zmeny')}
            placeholder={t('Názov zmeny')}
            className="aero-input"
            required
            maxLength={128}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <input
            aria-label={t('Dátum zmeny')}
            className="aero-input"
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <input
            aria-label={t('Začiatok zmeny')}
            className="aero-input"
            type="time"
            required
            value={startTime}
            onChange={(event) => setStartTime(event.target.value)}
          />
          <button className="aero-btn" disabled={busy || !title.trim()}>
            <AeroIcon name="calendar" /> {t('Vytvoriť zmenu')}{' '}
          </button>
        </form>
      )}
      {loading ? (
        <p>{t('Načítavam...')}</p>
      ) : shifts.length === 0 ? (
        <p>{t('Žiadne plánované zmeny.')}</p>
      ) : (
        <>
          {currentShift && (
            <ShiftPlanView
              key={currentShift.$id}
              shift={currentShift}
              canManage={canManageStaff}
              onPlan={(plan) => {
                bookingGeneration.current++;
                listGeneration.current++;
                setShifts((previous) =>
                  previous.map((shift) =>
                    shift.$id === currentShift.$id ? { ...shift, plan } : shift,
                  ),
                );
              }}
            />
          )}
          {currentShift?.status === 'open' &&
            !alreadyRegistered &&
            (canDriveTrain || canOperateStation) && (
              <form onSubmit={register} className="flex gap-2">
                <select
                  aria-label={t('Pracovná rola')}
                  className="aero-select"
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                >
                  <option value="dispatcher" disabled={!canOperateStation}>
                    {' '}
                    {t('Výpravca')}{' '}
                  </option>
                  <option value="driver" disabled={!canDriveTrain}>
                    {' '}
                    {t('Rušňovodič')}{' '}
                  </option>
                </select>
                <input
                  aria-label={t('Stanica alebo turnus')}
                  placeholder={t('Stanica / turnus')}
                  required
                  maxLength={64}
                  className="aero-input"
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                />
                <button className="aero-btn" disabled={busy}>
                  <AeroIcon name="addUser" /> {t('Zapísať sa na zmenu')}{' '}
                </button>
              </form>
            )}
          {alreadyRegistered && (
            <p className="text-emerald-700">{t('Na túto zmenu ste prihlásený.')}</p>
          )}
          <table className="aero-grid w-full text-left">
            <thead>
              <tr>
                <th>{t('Zamestnanec')}</th>
                <th>{t('Rola')}</th>
                <th>{t('Stanica / turnus')}</th>
                <th>{t('Dochádzka')}</th>
              </tr>
            </thead>
            <tbody>
              {currentBookings.map((booking) => (
                <tr key={booking.$id}>
                  <td>{booking.userName}</td>
                  <td>{t(booking.assignedRole)}</td>
                  <td>{booking.assignedLocation}</td>
                  <td>
                    {canManageStaff ? (
                      <>
                        <select
                          aria-label={t('Dochádzka {0}', booking.userName)}
                          className="aero-select"
                          disabled={attendanceEdits[booking.$id] !== undefined}
                          value={attendanceEdits[booking.$id] ?? booking.attendance}
                          aria-invalid={!!attendanceErrors[booking.$id] || undefined}
                          title={
                            attendanceErrors[booking.$id]
                              ? t(attendanceErrors[booking.$id])
                              : undefined
                          }
                          onChange={(event) =>
                            manage('attendance', booking.$id, event.target.value)
                          }
                        >
                          {['registered', 'present', 'strike', 'excused'].map((attendance) => (
                            <option key={attendance} value={attendance}>
                              {t(attendance)}
                            </option>
                          ))}
                        </select>
                        <ActionFeedback
                          message={
                            attendanceErrors[booking.$id]
                              ? `${booking.userName}: ${t(attendanceErrors[booking.$id])}`
                              : null
                          }
                          error
                        />
                      </>
                    ) : (
                      t(booking.attendance)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </WorkspacePage>
  );
}
