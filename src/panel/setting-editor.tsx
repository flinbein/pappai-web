// A versioned setting being edited (spec 13.2): read with get, saved whole with set and baseVersion. A change made
// elsewhere replaces the draft only when it has no unsaved edits; otherwise the edits stay with the version they started
// from, saving is refused with pappai.conflict, and the editor offers to reload.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { call, errorMessage, formatJSON } from './api';
import { useMounted } from './controls';
import { useNodeOverviewEvent } from './node-catalog';
import { RpcError } from './transport';

export const conflictText = 'Changed elsewhere. Reload to see the current value.';

export function useVersionedSetting<T>({id, get, set, field, events, fallback}: {
  id: string; get: string; set: string; field: string; events: string[]; fallback?: T;
}) {
  const [loaded, setLoaded] = useState<{value: T; version: number}>();
  const [text, setTextState] = useState<string>();
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const mounted = useMounted();
  const dirtyRef = useRef(false);
  const read = useCallback(async (replace: boolean) => {
    try {
      const result = await call<Record<string, unknown> & {version: number}>(id, get);
      if (!mounted.current) return;
      const value = (result[field] ?? fallback ?? null) as T;
      setError('');
      // Unsaved edits keep the version they started from, so saving them is refused instead of overwriting the change.
      if (!replace && dirtyRef.current) { setStale(true); return; }
      setLoaded({value, version: result.version});
      setTextState(formatJSON(value));
      dirtyRef.current = false;
      setStale(false);
    } catch (reason) { if (mounted.current) setError(errorMessage(reason)); }
  }, [id, get, field, mounted]);
  useEffect(() => { dirtyRef.current = false; setTextState(undefined); setLoaded(undefined); void read(true); }, [read]);
  useNodeOverviewEvent(event => { if (events.includes(event.name)) void read(false); });
  const setText = useCallback((next: string) => {
    setTextState(next);
    dirtyRef.current = true;
    setMessage('');
  }, []);
  const dirty = loaded !== undefined && text !== undefined && text !== formatJSON(loaded.value);
  const save = useCallback(async (value: unknown) => {
    if (!loaded) return;
    setSaving(true);
    setMessage('');
    try {
      await call(id, set, {[field]: value, baseVersion: loaded.version});
      if (!mounted.current) return;
      dirtyRef.current = false;
      setMessage('Saved.');
      await read(true);
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof RpcError && reason.code === 'pappai.conflict') { setStale(true); setMessage(''); }
      else setMessage(errorMessage(reason));
    } finally { if (mounted.current) setSaving(false); }
  }, [id, set, field, loaded, read, mounted]);
  const reload = useCallback(() => { setMessage(''); void read(true); }, [read]);
  return {loaded, text, setText, dirty, stale, error, message, setMessage, saving, save, reload};
}

export function SettingActions({setting, save, extra}: {
  setting: ReturnType<typeof useVersionedSetting<any>>; save: () => void; extra?: ReactNode;
}) {
  return <>
    {setting.stale && <p className="setting-stale" role="alert">{conflictText}{' '}
      <button type="button" className="secondary" onClick={setting.reload}>Reload</button> discards your edits.</p>}
    <div className="app-actions setting-actions">
      <button type="button" disabled={!setting.dirty || setting.saving} onClick={save}>{setting.saving ? 'Saving…' : 'Save'}</button>
      <button type="button" className="secondary" disabled={!setting.dirty || setting.saving} onClick={setting.reload}>Discard</button>
      {extra}
      <span role="status" className="setting-message">{setting.message}</span>
    </div>
  </>;
}

export function ModeSwitch({mode, setMode, formAvailable}: {mode: 'form' | 'json'; setMode: (mode: 'form' | 'json') => void; formAvailable: boolean}) {
  return <div role="group" aria-label="Editing mode" className="setting-mode">
    <button type="button" className="secondary" aria-pressed={mode === 'form'} disabled={!formAvailable} onClick={() => setMode('form')}>Form</button>
    <button type="button" className="secondary" aria-pressed={mode === 'json'} onClick={() => setMode('json')}>JSON</button>
  </div>;
}

export function parseText(text: string | undefined): {ok: true; value: unknown} | {ok: false} {
  try { return {ok: true, value: JSON.parse(text ?? '')}; } catch { return {ok: false}; }
}
