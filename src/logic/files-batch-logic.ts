// Batches of the file browser (files.batch.*): conflict answers, the operations bar's state and the batch kept in the
// tab across a reload. The controller plans, runs and reports; the panel asks once and shows progress.
export type Op = 'move' | 'copy' | 'remove' | 'upload';
export type Resolution = 'skip' | 'replace' | 'keep-both' | 'merge';
export type Failure = {path: string; code: string; message: string};
export type Conflict = {path: string; target: string; kind: 'file' | 'directory'; existing: {type: string; size: number; mtime: number};
  // The target is the source or holds it (moving /a/x/x to /a): replacing or merging it would destroy the source.
  holdsSource?: boolean};
export type Plan = {planId: string | null; items: unknown[]; bytes: number; conflicts: Conflict[]; errors: Failure[]};
export type Upload = {path: string; target: string; mode: 'create' | 'replace'};
export type BatchState = {id: string; op: Op; status: 'planned' | 'running' | 'done' | 'cancelled'; total: number; done: number; skipped: number;
  failed: Failure[]; touched: string[]};
export type Saved = {id: string; op: Op; to?: string; identity?: string};

export type Bar = {
  op: Op; to?: string; id?: string;
  phase: 'planning' | 'planned' | 'running' | 'uploading' | 'done' | 'cancelled' | 'interrupted';
  total: number; done: number; skipped: number; failedCount: number; failed: Failure[]; planErrors: Failure[];
  current?: string; touched: string[]; error?: string;
  // An upload: the bytes planned and sent, and what the preparation reported (folders it could not create).
  bytes: number; sentBytes: number; prepared?: {failed: Failure[]};
};

export type Action =
  | {type: 'planning'; op: Op; to?: string}
  | {type: 'planned'; op: Op; to?: string; plan: Plan}
  | {type: 'started'; id: string; uploads?: Upload[]}
  | {type: 'progress'; params: {id: string; total: number; done: number; skipped: number; failed: number; current?: string}}
  | {type: 'done'; params: Omit<BatchState, 'op'> & {op?: Op}}
  | {type: 'uploadProgress'; sentBytes: number}
  | {type: 'uploaded'; path: string; bytes: number; error?: {code: string; message: string}}
  | {type: 'uploadsFinished'; cancelled: boolean}
  | {type: 'attached'; saved: Saved; state: BatchState}
  | {type: 'error'; message: string}
  | {type: 'dismiss'};

const BASE = {total: 0, done: 0, skipped: 0, failedCount: 0, failed: [], planErrors: [], touched: [], bytes: 0, sentBytes: 0};
const ACTIVE = new Set(['planning', 'planned', 'running', 'uploading']);
export const isActive = (b: Bar | null) => !!b && ACTIVE.has(b.phase);

export function batchReducer(s: Bar | null, a: Action): Bar | null {
  switch (a.type) {
    case 'dismiss': return null;
    case 'planning': return {...BASE, op: a.op, to: a.to, phase: 'planning'};
    case 'attached': {
      const st = a.state;
      const phase = a.saved.op === 'upload' ? 'interrupted' : st.status === 'running' || st.status === 'planned' ? 'running' : st.status;
      return {...BASE, op: a.saved.op, to: a.saved.to, id: st.id, phase, total: st.total, done: st.done, skipped: st.skipped,
        failed: st.failed, failedCount: st.failed.length, touched: st.touched};
    }
    case 'planned':
      return {...(s ?? BASE), op: a.op, to: a.to, id: a.plan.planId ?? undefined, phase: a.plan.planId ? 'planned' : 'done', total: a.plan.items.length,
        bytes: a.plan.bytes, planErrors: a.plan.errors};
  }
  if (!s) return s;
  switch (a.type) {
    case 'started':
      if (s.op === 'upload') return {...s, id: a.id, phase: 'uploading', skipped: s.total - (a.uploads?.length ?? 0)};
      return {...s, id: a.id, phase: s.phase === 'planned' ? 'running' : s.phase};
    case 'progress':
      if (a.params.id !== s.id || s.phase !== 'running') return s;
      return {...s, total: a.params.total, done: a.params.done, skipped: a.params.skipped, failedCount: a.params.failed, current: a.params.current};
    case 'done': {
      if (a.params.id !== s.id) return s;
      // The preparation of an upload ends before the files are sent: remember what it reported, keep going.
      if (s.op === 'upload') return {...s, prepared: {failed: a.params.failed}, touched: a.params.touched};
      if (!ACTIVE.has(s.phase)) return s;
      return {...s, phase: a.params.status === 'cancelled' ? 'cancelled' : 'done', total: a.params.total, done: a.params.done, skipped: a.params.skipped,
        failed: a.params.failed, failedCount: a.params.failed.length, touched: a.params.touched, current: undefined};
    }
    case 'uploadProgress': return {...s, sentBytes: a.sentBytes};
    case 'uploaded': {
      const failed = a.error ? [...s.failed, {path: a.path, ...a.error}] : s.failed;
      return {...s, done: s.done + (a.error ? 0 : 1), failed, failedCount: failed.length, current: a.path};
    }
    case 'uploadsFinished': {
      const failed = [...(s.prepared?.failed ?? []), ...s.failed];
      return {...s, phase: a.cancelled ? 'cancelled' : 'done', failed, failedCount: failed.length, current: undefined};
    }
    case 'error': return {...s, phase: 'done', error: a.message};
  }
  return s;
}

const VERB: Record<Op, [string, string]> = {move: ['Moving', 'moved'], copy: ['Copying', 'copied'], remove: ['Deleting', 'deleted'], upload: ['Uploading', 'uploaded']};
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);

export function summary(b: Bar): string {
  if (b.error) return b.error;
  const [ing, ed] = VERB[b.op];
  switch (b.phase) {
    case 'planning': return `${ing}: planning…`;
    case 'planned': return `${ing} ${b.total} item(s)…`;
    case 'running': return `${ing} ${b.done + b.skipped + b.failedCount} of ${b.total}${b.current ? ` · ${b.current}` : ''}`;
    case 'uploading': return `${ing} ${b.done + b.failedCount} of ${b.total - b.skipped}${b.current ? ` · ${b.current}` : ''}`;
    case 'interrupted': return 'The upload was interrupted by a page reload. Upload the files again if some are missing.';
  }
  const failed = b.failed.length + b.planErrors.length;
  const parts = [`${ed} ${b.done}`, ...(b.skipped ? [`skipped ${b.skipped}`] : []), ...(failed ? [`failed ${failed}`] : [])];
  if (b.phase === 'cancelled') return ['Cancelled', ...parts].join(' · ');
  return cap(parts.join(' · '));
}

// "Retry failed": a new plan of the same kind from the items that failed while running (an upload's by their relative
// paths, which the panel maps back to the files it still holds).
export function retryItems(b: Bar): {op: Op; to?: string; items: string[]} | null {
  const items = b.failed.map(f => f.path).filter(p => b.op !== 'upload' || !p.startsWith('/'));
  return items.length ? {op: b.op, to: b.to, items} : null;
}

export const choicesFor = (kind: Conflict['kind'], holdsSource = false): Resolution[] =>
  holdsSource ? ['skip', 'keep-both'] : kind === 'directory' ? ['skip', 'replace', 'keep-both', 'merge'] : ['skip', 'replace', 'keep-both'];
// The general choice offers merge only when every conflict is a folder over a folder. Conflicts whose target holds the
// source do not narrow it: a general replace or merge skips them (effectiveChoice), unless they have their own answer.
export function generalChoices(conflicts: Conflict[]): Resolution[] {
  const others = conflicts.filter(c => !c.holdsSource);
  if (!others.length) return choicesFor('file', true);
  return choicesFor(others.every(c => c.kind === 'directory') ? 'directory' : 'file');
}
// What the general answer does to one conflict.
export const effectiveChoice = (general: Resolution, c: Conflict): Resolution => choicesFor(c.kind, c.holdsSource).includes(general) ? general : 'skip';

export function resolutionsFor(general: Resolution, overrides: Record<string, Resolution>, conflicts: Conflict[]): {default: Resolution; byPath?: Record<string, Resolution>} {
  const byPath: Record<string, Resolution> = {};
  for (const c of conflicts) {
    const own = overrides[c.path];
    const r = own && choicesFor(c.kind, c.holdsSource).includes(own) ? own : effectiveChoice(general, c);
    if (r !== general) byPath[c.path] = r;
  }
  return Object.keys(byPath).length ? {default: general, byPath} : {default: general};
}

export const afterPlan = (p: Plan): 'nothing' | 'ask' | 'start' => !p.planId ? 'nothing' : p.conflicts.length ? 'ask' : 'start';

export const dropAction = (o: {internal: boolean; ctrl: boolean}): Op => !o.internal ? 'upload' : o.ctrl ? 'copy' : 'move';
// Dragging a selected row drags the whole selection.
export const dragPaths = (path: string, selected: string[]) => selected.includes(path) ? selected : [path];
export const needsReload = (dir: string, touched: string[]) => touched.includes(dir);

type Store = {getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void};
const KEY = 'pappai.files.batch';
export const saveBatch = (store: Store, saved: Saved) => store.setItem(KEY, JSON.stringify(saved));
export const clearBatch = (store: Store) => store.removeItem(KEY);
export function loadBatch(store: Store, identity: string): Saved | null {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? 'null');
    return v && typeof v.id === 'string' && v.identity === identity ? v : null;
  } catch { return null; }
}
