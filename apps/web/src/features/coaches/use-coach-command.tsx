'use client';
import { useEffect, useRef, useState } from 'react';
import { request, isDefinitiveCommandRejection } from '../tournaments/api';
type Pending = { path: string; payload: { id: string; [key: string]: unknown } };
/** Never use for passwords, SMS codes or identity files. */
export function useCoachCommand(scope: string, onSaved: () => Promise<void>) {
  const key = 'judo.coach.pending:' + scope;
  const [pending, setPending] = useState<Pending | null>(null),
    [busy, setBusy] = useState(false),
    [restored, setRestored] = useState(false),
    [error, setError] = useState<unknown>(''),
    [storageBlocked, setStorageBlocked] = useState(false);
  const running = useRef(false),
    refresh = useRef(onSaved);
  refresh.current = onSaved;
  useEffect(() => {
    setRestored(false);
    try {
      const raw = sessionStorage.getItem(key);
      const value = raw ? JSON.parse(raw) : null;
      if (value && (!/^\/coach\//.test(value.path) || !value.payload?.id))
        throw new Error('Сохранённая команда повреждена');
      setPending(value);
    } catch (e) {
      setStorageBlocked(true);
      setError(e);
    }
    setRestored(true);
  }, [key]);
  async function send(path: string, payload: Pending['payload']) {
    if (running.current || storageBlocked || !restored) return;
    const value = { path, payload };
    if (pending && JSON.stringify(pending) !== JSON.stringify(value)) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      setPending(value);
      await request(path, payload);
      sessionStorage.removeItem(key);
      setPending(null);
      await refresh.current();
    } catch (e) {
      setError(e);
      if (isDefinitiveCommandRejection(e)) {
        sessionStorage.removeItem(key);
        setPending(null);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return {
    pending,
    busy,
    error,
    setError,
    blocked: busy || !!pending || storageBlocked || !restored,
    send,
    retry: () => (pending ? send(pending.path, pending.payload) : Promise.resolve()),
  };
}
