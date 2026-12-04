import {useEffect, useRef, useState} from 'react';
import {errorMessage, rpc} from './api';
import {Dialog} from './controls';

type Command = {operation: 'mkdir'; directory: string; name: string}
  | {operation: 'rename'; paths: [string]; name: string}
  | {operation: 'delete'; paths: string[]}
  | {operation: 'copy' | 'move'; paths: string[]; directory: string}
  | {operation: 'upload'; directory: string; uploads: {name: string; size: number}[]};

type Choice = 'skip' | 'replace' | 'keepBoth' | 'merge';
type Operation = {
  id: string;
  state: 'running' | 'conflict' | 'done' | 'cancelled' | 'error';
  completed: number;
  total: number;
  current?: string;
  skipped: number;
  error?: string;
  conflict?: {path: string; choices: Choice[]};
};

const titles: Record<Command['operation'], string> = {
  mkdir: 'Creating folder', rename: 'Renaming', delete: 'Deleting', copy: 'Copying', move: 'Moving', upload: 'Uploading',
};
const choiceLabels: Record<Choice, string> = {skip: 'Skip', replace: 'Replace', keepBoth: 'Keep both', merge: 'Merge'};

type Request = {command: Command; files?: File[]; refresh: string[]};
type UploadProgress = {name: string; sent: number; total: number};
type Job = {
  request: Request;
  operation?: Operation;
  controller: AbortController;
  stopping: boolean;
  resolved: boolean;
  refresh: (paths: string[], operation?: Operation) => void;
};

async function upload(job: Job, id: string, report: (progress: UploadProgress) => void) {
  const {signal} = job.controller;
  const total = job.request.files?.reduce((bytes, file) => bytes + file.size, 0) ?? 0;
  let sent = 0;
  for (const [index, file] of (job.request.files ?? []).entries()) {
    signal.throwIfAborted();
    report({name: file.name, sent, total});
    await new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      const abort = () => request.abort();
      const fail = () => reject(Error('Could not upload ' + file.name + (request.status ? ` (${request.status})` : '') + '.'));
      request.upload.onprogress = event => report({name: file.name, sent: sent + event.loaded, total});
      request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : fail();
      request.onerror = fail;
      request.onabort = () => reject(signal.reason ?? Error('Upload cancelled.'));
      request.onloadend = () => signal.removeEventListener('abort', abort);
      signal.addEventListener('abort', abort, {once: true});
      request.open('PUT', '/api/file-operations/' + encodeURIComponent(id) + '/uploads/' + index);
      request.setRequestHeader('Content-Type', 'application/octet-stream');
      request.send(file);
    });
    sent += file.size;
  }
}

export function useFilesOperation(refresh: Job['refresh']) {
  const [dialog, setDialog] = useState<{command: Command; operation?: Operation; error?: string; uploadProgress?: UploadProgress}>();
  const [showProgress, setShowProgress] = useState(false);
  const [pending, setPending] = useState(false);
  const jobRef = useRef<Job | undefined>(undefined);

  const command = dialog?.command;
  useEffect(() => {
    if (!command) return;
    const timer = setTimeout(() => setShowProgress(true), 180);
    return () => clearTimeout(timer);
  }, [command]);

  useEffect(() => () => {
    const job = jobRef.current;
    jobRef.current = undefined;
    if (job && !job.resolved) {
      job.stopping = true;
      job.controller.abort();
      if (job.operation) void rpc('files.cancel', {id: job.operation.id}).catch(() => undefined);
    }
  }, []);

  function finish(job: Job, state?: Operation, error?: string) {
    if (jobRef.current !== job) return;
    if (!job.resolved) {
      job.resolved = true;
      job.controller.abort();
      job.refresh(job.request.refresh, state);
    }
    setPending(false);
    if (state?.state === 'done' && state.skipped === 0 && !error) {
      jobRef.current = undefined;
      setDialog(undefined);
    } else {
      setDialog({command: job.request.command, operation: state, error});
    }
  }

  async function poll(job: Job, id: string) {
    while (jobRef.current === job && !job.resolved) {
      const state = await rpc<Operation>('files.status', {id});
      if (jobRef.current !== job || job.resolved) return;
      job.operation = state;
      if (state.state !== 'running' && state.state !== 'conflict') {
        finish(job, state, state.error);
        return;
      }
      if (state.state === 'conflict') setShowProgress(true);
      setDialog(current => current && {...current, operation: state});
      await new Promise(resolve => setTimeout(resolve, state.state === 'conflict' ? 350 : 180));
    }
  }

  function start(request: Request) {
    if (jobRef.current) return;
    const job: Job = {request, controller: new AbortController(), stopping: false, resolved: false, refresh};
    jobRef.current = job;
    setShowProgress(false);
    setDialog({command: request.command});
    void (async () => {
      try {
        const state = await rpc<Operation>('files.start', request.command);
        job.operation = state;
        if (job.stopping) { await rpc('files.cancel', {id: state.id}); return; }
        if (jobRef.current !== job) return;
        if (state.state === 'conflict') setShowProgress(true);
        setDialog(current => current && {...current, operation: state});
        if (request.files?.length) {
          const report = (uploadProgress?: UploadProgress) => {
            if (jobRef.current === job && !job.resolved) setDialog(current => current && {...current, uploadProgress});
          };
          void upload(job, state.id, report).then(() => {
            report(undefined);
          }, async reason => {
            if (job.stopping || job.resolved) return;
            job.stopping = true;
            const cancelled = await rpc<Operation>('files.cancel', {id: state.id}).catch(() => undefined);
            finish(job, cancelled, errorMessage(reason));
          });
        }
        await poll(job, state.id);
      } catch (reason) {
        if (job.operation && !job.resolved) void rpc('files.cancel', {id: job.operation.id}).catch(() => undefined);
        finish(job, job.operation, errorMessage(reason));
      }
    })();
  }

  function dismiss() {
    if (jobRef.current?.resolved) {
      jobRef.current = undefined;
      setDialog(undefined);
    }
  }

  async function respond(choice?: Choice, applyToRemaining?: boolean) {
    const job = jobRef.current;
    if (!job?.operation || job.resolved || pending) return;
    const id = job.operation.id;
    setPending(true);
    try {
      const state = choice ? await rpc<Operation>('files.resolve', {id, choice, applyToRemaining: !!applyToRemaining})
        : await rpc<Operation>('files.cancel', {id});
      if (jobRef.current !== job || job.resolved) return;
      if (!choice) {
        job.stopping = true;
        job.controller.abort();
      }
      if (state.state !== 'running' && state.state !== 'conflict') finish(job, state, state.error);
      else setDialog(current => current && {...current, operation: state, error: undefined});
    } catch (reason) {
      setDialog(current => current && {...current, error: errorMessage(reason)});
    } finally {
      setPending(false);
    }
  }

  const ended = !!jobRef.current?.resolved;
  return {start, dialog: dialog && (showProgress || ended || dialog.operation?.state === 'conflict') &&
    <OperationDialog {...dialog} ended={ended} pending={pending}
    dismiss={dismiss} choose={(choice, apply) => void respond(choice, apply)} cancel={() => void respond()}/>};
}

function OperationDialog({command, operation, error, ended, pending, uploadProgress, dismiss, choose, cancel}: {
  command: Command; operation?: Operation; error?: string; ended: boolean; pending: boolean; uploadProgress?: UploadProgress;
  dismiss: () => void; choose: (choice: Choice, apply: boolean) => void; cancel: () => void;
}) {
  const [apply, setApply] = useState(false);
  const conflict = !ended && operation?.state === 'conflict' ? operation.conflict : undefined;
  return <Dialog id="files-operation-dialog" labelledBy="files-operation-title" busy={!ended} close={dismiss}>
    <h2 id="files-operation-title">{titles[command.operation]}</h2>
    {operation && <p role="status">{operation.completed} of {operation.total} completed{operation.skipped ? ` · ${operation.skipped} skipped` : ''}</p>}
    {!ended && <progress aria-label="Operation progress" value={uploadProgress ? uploadProgress.sent : operation?.completed}
      max={(uploadProgress ? uploadProgress.total : operation?.total) || 1}/>}
    {!conflict && !ended && (uploadProgress?.name || operation?.current) && <p>{uploadProgress?.name || operation?.current}</p>}
    {conflict && <>
      <p role="alert">An item already exists at <strong>{conflict.path}</strong>.</p>
      <label className="files-conflict-choice"><input type="checkbox" checked={apply} disabled={pending}
        onChange={event => setApply(event.currentTarget.checked)}/> Apply to remaining conflicts</label>
      <div className="app-actions">{conflict.choices.map(choice => <button type="button" className={choice === 'replace' ? 'files-replace' : 'secondary'}
        key={choice} disabled={pending} onClick={() => choose(choice, apply)}>{choiceLabels[choice]}</button>)}</div>
    </>}
    {operation?.state === 'cancelled' && <p>Operation cancelled.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="app-actions">{ended ? <button type="button" onClick={dismiss}>Close</button>
      : operation && <button type="button" className="secondary" disabled={pending} onClick={cancel}>Cancel</button>}</div>
  </Dialog>;
}
