import {AppConfiguration} from './app-configuration';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, errorMessage, formatJSON, getCatalog, parseJSON, statusLabel } from './api';
import type { Catalog, DirectoryNode, Status } from './api';
import { Action, useMounted } from './controls';
import type { Feedback } from './controls';
import type { Refresh } from './workspace';
import { snapshotReader } from './refresh-snapshot';
import { usePappaiEvent } from './use-pappai-event';

interface AppState {
  profile?:string;
  lastIssue: string | null;
  manifestChanged: boolean;
}
interface Pool {
  limit: number | null;
  active: number;
  queued: number;
  restarting: boolean;
}
interface Props {
  nodes: DirectoryNode[];
  id: string;
  status?: Status;
  changeLifecycle?: (command: 'start' | 'stop') => Promise<void>;
  onCatalog: (catalog: Catalog) => void;
  feedback: Feedback;
  refresh: Refresh;
}
export function AppManagement({ id, nodes, status, changeLifecycle, onCatalog, feedback, refresh }: Props) {
  const [state, setState] = useState<AppState>();
  const [pool, setPool] = useState<Pool>();
  const [manifest, setManifest] = useState<string>();
  const [revision,setRevision] = useState(0);
  const [saved, setSaved] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const mounted = useMounted();
  const readState = useMemo(() => snapshotReader(
    () => Promise.all([
      call<AppState>(id, '$.app.get'), call<Pool>(id, '$.app.executors.get'),
    ]),
    ([appState, executors]) => {
      if (!mounted.current) return;
      setState(appState);
      setPool(executors);
    },
  ), [id, mounted]);
  const synchronize = useCallback(() => {
    void readState().catch(error => { if (mounted.current) feedback(errorMessage(error)); });
  }, [readState, mounted, feedback]);
  usePappaiEvent({ node: id, events: ['$.lifecycle.statusChanged', '$.app.restarted', '$.app.lastIssueChanged'] },
    synchronize, { onSubscribed: synchronize, onError: error => {
      feedback('Could not subscribe to APP updates: ' + errorMessage(error));
      synchronize();
    } });
  useEffect(() => {
    void call(id, '$.app.manifest.get')
      .then(source => { if (mounted.current) setManifest(formatJSON(source)); })
      .catch(error => { if (mounted.current) feedback(errorMessage(error)); });
  }, [id, feedback, mounted]);

  async function restart() {
    await call(id, '$.app.restart');
    if (mounted.current) await Promise.all([readState(), refresh()]);
  }

  async function save() {
    const draft = manifest ?? '';
    const parsed = parseJSON(draft);
    const source = parsed && typeof parsed === 'object' && Object.hasOwn(parsed, 'run') ? { manifest: parsed } : parsed;
    await call(id, '$.app.manifest.set', { source });
    const [updated, catalog] = await Promise.all([call(id, '$.app.manifest.get'), getCatalog(id)]);
    if (!mounted.current) return;
    onCatalog(catalog);
    setRevision(n => n+1);
    if (editor.current?.value === draft) {
      setManifest(formatJSON(updated));
      setSaved('Manifest saved');
    }
    await readState();
  }

  return <section id="app-management"><h2>APP status</h2>
    <dl className="app-state">
      <div><dt>Status</dt><dd id="app-status">{status && statusLabel[status]}</dd></div>
      <div><dt>Slots in use</dt><dd id="app-active">{pool && (pool.limit === null ? pool.active : pool.active + ' / ' + pool.limit)}</dd></div>
      <div><dt>Queued</dt><dd id="app-queued">{pool?.queued}</dd></div>
    </dl>
    <p id="app-issue" hidden={!state?.lastIssue}>{state?.lastIssue}</p>
    <div className="app-actions">
      {changeLifecycle && <>
        <Action id="app-start" disabled={status === 'working' || status === 'stopping'} feedback={feedback} run={() => changeLifecycle('start')}>Start</Action>
        <Action id="app-stop" className="secondary" disabled={status === 'stopped' || status === 'stopping'} feedback={feedback} run={() => changeLifecycle('stop')}>Stop</Action>
      </>}
      <Action id="app-restart" className="secondary" disabled={status !== 'working' || pool?.restarting} feedback={feedback} run={restart}>Restart</Action>
      <Action id="app-refresh" className="secondary" feedback={feedback} run={readState}>Refresh status</Action>
    </div>
    <details id="manifest-details"><summary>APP manifest</summary>
      <p id="manifest-changed" hidden={!state?.manifestChanged}>The new manifest will take effect when the persistent process exits.</p>
      <label>Manifest source (JSON)<textarea id="app-manifest" ref={editor} rows={10} spellCheck={false}
        value={manifest ?? ''} disabled={manifest === undefined} onChange={event => { setManifest(event.target.value); setSaved(''); }} /></label>
      <Action id="app-save" disabled={manifest === undefined} feedback={setSaved} run={save}>Save manifest</Action>
      <p id="app-feedback" role="status">{saved}</p>
    </details>
    <AppConfiguration key={id + revision} id={id} nodes={nodes} profile={state?.profile} onChange={async () => { await readState(); onCatalog(await getCatalog(id)); }}/>
  </section>;
}
