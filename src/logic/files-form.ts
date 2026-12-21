// The structured form of a node's file settings (spec 13.3, docs/files.md). The form expresses exactly: one rule
// {origin, key, action} per received key whose row is not Default, then one last {action} for the Default row. Any
// other setting (a `via` selector, rules without a key, a default rule that is not last) is edited as JSON only.
export type Action = 'open' | 'open-r' | 'ignore';
export type OwnKey = {origin?: string; key?: string; path: string; access: 'R' | 'RW'; exclude?: string[]};
export type FilesValue = {open?: unknown[]; keys?: Record<string, OwnKey>};
export type FilesForm = {rows: {origin: string; key: string; action: Action}[]; fallback: Action | 'none'; keys: Record<string, OwnKey>};
type Received = {origin: string; key: string; mode: 'R' | 'RW'; root: string; paths: string[]; exclude: boolean; opened: 'R' | 'RW' | null};

const ACTIONS = new Set(['open', 'open-r', 'ignore']);
const isRow = (rule: any) => rule && typeof rule === 'object' && Object.keys(rule).sort().join() === 'action,key,origin'
  && typeof rule.origin === 'string' && typeof rule.key === 'string' && ACTIONS.has(rule.action);
const isFallback = (rule: any) => rule && typeof rule === 'object' && Object.keys(rule).join() === 'action' && ACTIONS.has(rule.action);

export function filesForm(files: FilesValue | null | undefined): FilesForm | null {
  const open = files?.open ?? [];
  if (!Array.isArray(open)) return null;
  const rows: FilesForm['rows'] = [];
  let fallback: FilesForm['fallback'] = 'none';
  for (const [i, rule] of open.entries()) {
    if (isRow(rule) && fallback === 'none') rows.push(rule as FilesForm['rows'][number]);
    else if (isFallback(rule) && i === open.length - 1) fallback = (rule as {action: Action}).action;
    else return null;
  }
  // A received key named twice cannot be one row.
  if (new Set(rows.map(row => row.origin + '\0' + row.key)).size !== rows.length) return null;
  return {rows, fallback, keys: {...(files?.keys ?? {})}};
}

export function filesValue(form: FilesForm): FilesValue {
  const open: unknown[] = form.rows.map(({origin, key, action}) => ({origin, key, action}));
  if (form.fallback !== 'none') open.push({action: form.fallback});
  return {open, keys: form.keys};
}

// One row per distinct received key (several channels of one key are one row), plus rows of rules whose key is not
// received (shown with a warning and a remove button).
export type KeyRow = {origin: string; key: string; action: Action | 'default'; received: Received | null; readOnly: boolean; exclude: boolean};
export function keyRows(form: FilesForm, received: Received[]): KeyRow[] {
  const out: KeyRow[] = [];
  const seen = new Set<string>();
  for (const r of received) {
    const id = r.origin + '\0' + r.key;
    if (seen.has(id)) continue;
    seen.add(id);
    const all = received.filter(x => x.origin === r.origin && x.key === r.key);
    const rule = form.rows.find(row => row.origin === r.origin && row.key === r.key);
    out.push({origin: r.origin, key: r.key, action: rule?.action ?? 'default', received: r,
      readOnly: all.every(x => x.mode === 'R'), exclude: all.some(x => x.exclude)});
  }
  for (const row of form.rows) if (!seen.has(row.origin + '\0' + row.key)) out.push({...row, received: null, readOnly: false, exclude: false});
  return out;
}

export function setRow(form: FilesForm, origin: string, key: string, action: Action | 'default' | 'remove'): FilesForm {
  const rows = form.rows.filter(row => !(row.origin === origin && row.key === key));
  if (action !== 'default' && action !== 'remove') {
    const index = form.rows.findIndex(row => row.origin === origin && row.key === key);
    rows.splice(index < 0 ? rows.length : index, 0, {origin, key, action});
  }
  return {...form, rows};
}

export const actionLabel: Record<Action | 'default' | 'none', string> = {
  open: 'Read & Write', 'open-r': 'Read-only', ignore: 'None', default: 'Default', none: 'None',
};

// Warnings the form adds to $.files.state's: an explicit Read & Write on a key received read-only.
export function rowWarnings(rows: KeyRow[]): string[] {
  return rows.filter(row => row.action === 'open' && row.readOnly && row.received)
    .map(row => `Key ${row.key} is received read-only; Read & Write gives read-only access.`);
}

// The source a derived own key can name: the node's opened received keys, by origin as the key setting writes it.
export function keySources(node: string, parent: string | null, received: Received[]): {origin: string; key: string; label: string; root: string}[] {
  const out = new Map<string, {origin: string; key: string; label: string; root: string}>();
  for (const r of received) if (r.opened) {
    const origin = r.origin === parent ? '..' : r.origin === node ? '.' : r.origin;
    out.set(origin + '\0' + r.key, {origin, key: r.key, label: `${r.key} (${r.origin === parent ? 'parent' : r.origin})`, root: r.root});
  }
  return [...out.values()];
}

// The text of an own key's exclusions in the form: one path per line.
export const excludeText = (exclude?: string[]) => (exclude ?? []).join('\n');
export const parseExclude = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
