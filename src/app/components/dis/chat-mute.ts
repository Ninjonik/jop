import { useSyncExternalStore } from 'react';
const event = 'dis:mute';
function subscribe(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener('storage', listener);
  const tick = setInterval(listener, 15000);
  return () => {
    clearInterval(tick);
    window.removeEventListener(event, listener);
    window.removeEventListener('storage', listener);
  };
}
function read(owner: string, key: string) {
  try {
    return localStorage.getItem(JSON.stringify(['dis-mute', owner, key])) || '';
  } catch {
    return '';
  }
}
export function muteValue(owner: string, session: string, key: string) {
  const v = read(owner, key);
  if (v === 'always') return v;
  if (v === 'session:' + session) return 'session';
  const [duration, end] = v.split(':');
  return Number(end) > Date.now() ? duration : '';
}
export function isMuted(owner: string, session: string, key: string) {
  return !!(muteValue(owner, session, '*') || muteValue(owner, session, key));
}
export function setMute(owner: string, session: string, key: string, value: string) {
  const storage = JSON.stringify(['dis-mute', owner, key]);
  if (!value) localStorage.removeItem(storage);
  else
    localStorage.setItem(
      storage,
      value === 'session'
        ? 'session:' + session
        : value === 'always'
          ? value
          : value + ':' + (Date.now() + Number(value) * 60000),
    );
  window.dispatchEvent(new Event(event));
}
export function useMute(owner: string, session: string, key: string) {
  return useSyncExternalStore(
    subscribe,
    () => muteValue(owner, session, key),
    () => '',
  );
}
