'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { authorizeCoachDrive, createFirebaseRepository, isCoachAccountCurrent } from '@/lib/firebase';
import { coachSnapshot, CoachDriveError, uploadCoachSnapshot } from '@/lib/coach-drive';

type Preference = { uid: string; enabled: boolean; fileId?: string; lastSync?: string };
const key = (uid: string) => 'zero-to-hero:coach-drive:' + uid;
function readPreference(uid: string): Preference {
  try {
    const stored = JSON.parse(localStorage.getItem(key(uid)) ?? 'null');
    if (stored && stored.uid === uid)
      return { uid, enabled: stored.enabled === true, fileId: typeof stored.fileId === 'string' ? stored.fileId : undefined, lastSync: typeof stored.lastSync === 'string' ? stored.lastSync : undefined };
  } catch { /* No persistent storage; default to disabled. */ }
  return { uid, enabled: false };
}
function persist(value: Preference) {
  try { localStorage.setItem(key(value.uid), JSON.stringify(value)); }
  catch { /* The preference remains usable for the current page. */ }
}

export function useCoachDrive(uid: string | null, ready: boolean, revision?: number, updatedAt?: string) {
  const [preference, setPreference] = useState<Preference | null>(null);
  const [credential, setCredential] = useState<{ uid: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const last = useRef<string | null>(null);
  const enabled = Boolean(uid && preference?.uid === uid && preference.enabled);
  const token = uid && credential?.uid === uid ? credential.token : null;
  const revisionKey = uid + ':' + (revision ?? '') + ':' + (updatedAt ?? '');

  useEffect(() => {
    let active = true;
    last.current = null;
    // Restore the account-specific browser preference after the effect starts.
    // The guard prevents an obsolete account from restoring its state.
    const restore = async () => {
      await Promise.resolve();
      if (!active) return;
      setPreference(uid ? readPreference(uid) : null);
      setCredential(null);
      setBusy(false);
      setError('');
    };
    void restore();
    return () => {
      active = false;
      pending.current?.abort();
      pending.current = null;
    };
  }, [uid]);

  const sync = useCallback(async (force = false) => {
    if (!uid || !ready || !enabled || !token || pending.current || (!force && last.current === revisionKey)) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      // Read the complete server history, independently of the paged UI cache.
      const snapshot = coachSnapshot(await createFirebaseRepository(uid).loadAll());
      controller.signal.throwIfAborted();
      if (!isCoachAccountCurrent(uid)) throw Error('La cuenta activa ha cambiado.');
      const file = await uploadCoachSnapshot(token, snapshot, controller.signal);
      controller.signal.throwIfAborted();
      if (!isCoachAccountCurrent(uid)) return;
      last.current = revisionKey;
      const next = { uid, enabled: true, fileId: file.id, lastSync: new Date().toISOString() };
      persist(next);
      setPreference(next);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof CoachDriveError && cause.status === 401) setCredential(null);
        setError(cause instanceof Error ? cause.message : 'No se pudo sincronizar con Drive.');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, [uid, ready, enabled, token, revisionKey]);

  useEffect(() => {
    if (!enabled || !token || !ready) return;
    const timer = window.setTimeout(() => void sync(), 15000);
    const interval = window.setInterval(() => void sync(), 300000);
    const online = () => { void sync(); };
    window.addEventListener('online', online);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener('online', online);
    };
  }, [enabled, token, ready, sync]);

  const connect = async () => {
    if (!uid || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const accessToken = await authorizeCoachDrive(uid);
      controller.signal.throwIfAborted();
      if (!isCoachAccountCurrent(uid)) return;
      const next = { ...readPreference(uid), enabled: true };
      persist(next);
      setPreference(next);
      last.current = null;
      setCredential({ uid, token: accessToken });
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'No se pudo conectar Google Drive.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  const disable = () => {
    if (!uid) return;
    pending.current?.abort();
    pending.current = null;
    setCredential(null);
    last.current = null;
    const next = { ...readPreference(uid), enabled: false };
    persist(next);
    setPreference(next);
    setBusy(false);
    setError('');
  };

  return {
    enabled, connected: Boolean(token), busy, error, ready,
    fileId: preference?.uid === uid ? preference?.fileId : undefined,
    lastSync: preference?.uid === uid ? preference?.lastSync : undefined,
    connect, disable, syncNow: () => sync(true),
  };
}
export type CoachDriveController = ReturnType<typeof useCoachDrive>;
