// Moving, copying, deleting and uploading many files as one batch (docs/files.md, "Batches"): a plan, one dialog for
// every conflict, then progress in the operations bar. The batch ID stays in the tab, so a reload attaches to it again.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { errorMessage, onPanelNotification, panelConnectionKey, rpc } from './api';
import { Dialog } from './controls';
import { fileUrl } from '../logic/files-logic';
import { afterPlan, batchReducer, choicesFor, clearBatch, effectiveChoice, generalChoices, isActive, loadBatch, resolutionsFor, retryItems,
  saveBatch, summary, type Bar, type BatchState, type Conflict, type Op, type Plan, type Resolution, type Upload } from '../logic/files-batch-logic';
import { putFile, type Picked } from '../logic/files-upload';

type Asking = {plan: Plan; op: Op; to?: string};
const LABEL: Record<Resolution, string> = {skip: 'Skip', replace: 'Replace', 'keep-both': 'Keep both', merge: 'Merge'};
const identityOf = () => { const key = panelConnectionKey(); return key ? key.actingAs ?? key.identity : ''; };

export function useFileBatches(reload: (folders: string[]) => void) {
  const [bar, dispatch] = useReducer(batchReducer, null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [message, setMessage] = useState('');
  const files = useRef(new Map<string, File>());
  const abort = useRef<AbortController | null>(null);

  // Progress and results arrive as notifications; a batch of this tab from before a reload is attached again.
  useEffect(() => {
    const stopProgress = onPanelNotification('$.files.batch.progress', params => dispatch({type: 'progress', params}));
    const stopDone = onPanelNotification('$.files.batch.done', params => dispatch({type: 'done', params}));
    const saved = loadBatch(sessionStorage, identityOf());
    if (saved) rpc<BatchState>('files.batch.attach', {id: saved.id})
      .then(state => dispatch({type: 'attached', saved, state}), () => clearBatch(sessionStorage));
    return () => { stopProgress(); stopDone(); };
  }, []);

  // A finished batch is forgotten by the tab, and the folders it touched are read again.
  const phase = bar?.phase;
  useEffect(() => {
    if (!bar || isActive(bar)) return;
    clearBatch(sessionStorage);
    reload([...bar.touched, ...(bar.to ? [bar.to] : [])]);
  }, [phase]);

  const sendUploads = useCallback(async (uploads: Upload[]) => {
    const key = panelConnectionKey();
    const controller = new AbortController();
    abort.current = controller;
    let before = 0;
    for (const upload of uploads) {
      if (controller.signal.aborted) break;
      const file = files.current.get(upload.path);
      if (!file || !key) { dispatch({type: 'uploaded', path: upload.path, bytes: 0, error: {code: 'pappai.not_found', message: 'The file is no longer available'}}); continue; }
      try {
        await putFile(fileUrl(upload.target, key.identity, undefined, {mode: upload.mode}), file,
          key.elevation ? {'x-pappai-elevation': key.elevation} : {}, sent => dispatch({type: 'uploadProgress', sentBytes: before + sent}), controller.signal);
        dispatch({type: 'uploaded', path: upload.path, bytes: file.size});
      } catch (error: any) {
        if (error.code === 'pappai.cancelled') break;
        dispatch({type: 'uploaded', path: upload.path, bytes: file.size, error: {code: error.code, message: error.message}});
      }
      before += file.size;
      dispatch({type: 'uploadProgress', sentBytes: before});
    }
    abort.current = null;
    dispatch({type: 'uploadsFinished', cancelled: controller.signal.aborted});
  }, []);

  const start = useCallback(async (job: Asking, resolutions?: object) => {
    setAsking(null);
    try {
      saveBatch(sessionStorage, {id: job.plan.planId!, op: job.op, to: job.to, identity: identityOf()});
      const started = await rpc<{id: string; uploads?: Upload[]}>('files.batch.start', {planId: job.plan.planId, ...(resolutions ? {resolutions} : {})});
      saveBatch(sessionStorage, {id: started.id, op: job.op, to: job.to, identity: identityOf()});
      dispatch({type: 'started', id: started.id, uploads: started.uploads});
      if (job.op === 'upload') await sendUploads(started.uploads ?? []);
    } catch (error) { dispatch({type: 'error', message: errorMessage(error)}); }
  }, [sendUploads]);

  const plan = useCallback(async (op: Op, items: unknown[], to?: string) => {
    if (isActive(bar)) { setMessage('Wait until the current operation ends.'); return; }
    if (!items.length) return;
    setMessage('');
    dispatch({type: 'planning', op, to});
    try {
      const planned = await rpc<Plan>('files.batch.plan', {op, items, ...(to ? {to} : {})});
      dispatch({type: 'planned', op, to, plan: planned});
      const next = afterPlan(planned);
      if (next === 'ask') setAsking({plan: planned, op, to});
      else if (next === 'start') await start({plan: planned, op, to});
    } catch (error) { dispatch({type: 'error', message: errorMessage(error)}); }
  }, [bar, start]);

  const upload = useCallback((picked: Picked[], to: string) => {
    files.current = new Map(picked.map(item => [item.path, item.file]));
    void plan('upload', picked.map(item => ({path: item.path, size: item.file.size})), to);
  }, [plan]);

  const cancel = useCallback(() => {
    if (abort.current) abort.current.abort();
    else if (bar?.id) void rpc('files.batch.cancel', {id: bar.id}).catch(error => setMessage(errorMessage(error)));
  }, [bar]);

  function retry() {
    const items = bar && retryItems(bar);
    if (!items) return;
    if (items.op === 'upload') void plan('upload', items.items.filter(p => files.current.has(p)).map(p => ({path: p, size: files.current.get(p)!.size})), items.to);
    else void plan(items.op, items.items, items.to);
  }

  const view = <>
    {asking && <ConflictDialog asking={asking} start={resolutions => void start(asking, resolutions)} cancel={() => { setAsking(null); dispatch({type: 'dismiss'}); }}/>}
    {bar && <OperationsBar bar={bar} cancel={cancel} retry={retry} canRetry={!!retryItems(bar) && (bar.op !== 'upload' || files.current.size > 0)}
      dismiss={() => dispatch({type: 'dismiss'})}/>}
    {message && <p className="tree-notice" role="status" onClick={() => setMessage('')}>{message}</p>}
  </>;
  return {plan, upload, view, busy: isActive(bar)};
}

// One dialog for every conflict of a plan: a general answer and, where needed, another one per path. Merge is offered
// only for a folder over a folder. A target that holds the source (moving /a/x/x to /a) offers only skip and keep both;
// a general replace or merge skips it, and its row says so.
function ConflictDialog({asking, start, cancel}: {asking: Asking; start: (resolutions: object) => void; cancel: () => void}) {
  const {conflicts, errors} = asking.plan;
  const general = generalChoices(conflicts);
  const [choice, setChoice] = useState<Resolution>('skip');
  const [overrides, setOverrides] = useState<Record<string, Resolution>>({});
  return <Dialog id="files-conflict-dialog" labelledBy="files-conflict-title" close={cancel}>
    <h2 id="files-conflict-title">{conflicts.length === 1 ? 'An item already exists' : `${conflicts.length} items already exist`}</h2>
    <label>For all items<select value={choice} onChange={event => setChoice(event.target.value as Resolution)}>
      {general.map(r => <option key={r} value={r}>{LABEL[r]}</option>)}</select></label>
    <div className="setting-table files-conflicts"><table><tbody>{conflicts.map((conflict: Conflict) => <tr key={conflict.path}>
      <td><code title={conflict.target}>{conflict.target}</code><br/>
        <small>{conflict.holdsSource ? 'holds the item itself: only skip or keep both' : conflict.kind === 'directory' ? 'a folder over a folder' : `existing ${conflict.existing.type}, ${conflict.existing.size} bytes`}</small></td>
      <td><select aria-label={`Answer for ${conflict.path}`} value={overrides[conflict.path] ?? ''}
        onChange={event => setOverrides(previous => ({...previous, [conflict.path]: event.target.value as Resolution}))}>
        <option value="">{effectiveChoice(choice, conflict) === choice ? 'As for all' : `As for all: ${LABEL[effectiveChoice(choice, conflict)]}`}</option>
        {choicesFor(conflict.kind, conflict.holdsSource).map(r => <option key={r} value={r}>{LABEL[r]}</option>)}
      </select></td>
    </tr>)}</tbody></table></div>
    {errors.length > 0 && <><h3>These items cannot run</h3><ul className="setting-warnings">{errors.map(e => <li key={e.path}><code>{e.path}</code>: {e.message}</li>)}</ul></>}
    <div className="app-actions">
      <button type="button" className="secondary" onClick={cancel}>Cancel</button>
      <button type="button" className={choice === 'replace' ? 'files-replace' : undefined}
        onClick={() => start(resolutionsFor(choice, Object.fromEntries(Object.entries(overrides).filter(([, value]) => value)), conflicts))}>Continue</button>
    </div>
  </Dialog>;
}

function OperationsBar({bar, cancel, retry, canRetry, dismiss}: {bar: Bar; cancel: () => void; retry: () => void; canRetry: boolean; dismiss: () => void}) {
  const active = isActive(bar);
  const failures = [...bar.planErrors, ...bar.failed];
  const [value, max] = bar.phase === 'uploading' ? [bar.sentBytes, bar.bytes || 1] : [bar.done + bar.skipped + bar.failedCount, bar.total || 1];
  return <div className="files-operations" role="region" aria-label="File operations" data-phase={bar.phase}>
    <div className="files-operations-line">
      <span role="status">{summary(bar)}</span>
      {active && bar.phase !== 'planning' && <button type="button" className="secondary" onClick={cancel}>Cancel</button>}
      {!active && canRetry && <button type="button" className="secondary" onClick={retry}>Retry failed</button>}
      {!active && <button type="button" className="overview-icon-button" aria-label="Dismiss" title="Dismiss" onClick={dismiss}>×</button>}
    </div>
    {(bar.phase === 'running' || bar.phase === 'uploading') && <progress aria-label="Operation progress" value={value} max={max}/>}
    {!active && failures.length > 0 && <details><summary>{failures.length === 1 ? '1 problem' : `${failures.length} problems`}</summary>
      <ul>{failures.map((failure, i) => <li key={i}><code>{failure.path}</code>: {failure.message}</li>)}</ul></details>}
  </div>;
}
