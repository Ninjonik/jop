import { playDepartureOfferSound, playOnce } from '@/app/components/dis/message-sounds';
import { Window } from 'happy-dom';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('chat and EDD share one notification, including after a browser blocks autoplay', async (t) => {
  const win = new Window();
  const original = Object.getOwnPropertyDescriptors(globalThis);
  const started: string[] = [];
  let blocked = true;
  class Player {
    constructor(readonly src: string) {}
    async play() {
      if (blocked) throw new DOMException('Gesture required', 'NotAllowedError');
      started.push(this.src);
    }
  }
  const globals = { Audio: Player, window: win, localStorage: win.localStorage, navigator: {} };
  t.after(async () => {
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  });
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  playDepartureOfferSound('offer');
  await settle();
  assert.equal(win.localStorage.getItem('dis-cues'), null);
  blocked = false;
  win.dispatchEvent(new win.Event('pointerdown'));
  await settle();
  playDepartureOfferSound('offer');
  playOnce('chat', 'incoming');
  playOnce('chat', 'incoming');
  await settle();
  assert.deepEqual(started, ['/sounds/windows-98-notify.wav', '/sounds/telephone-ring-iskra.ogg']);
});
