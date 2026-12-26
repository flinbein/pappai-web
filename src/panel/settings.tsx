// Editors of a node's settings, shown in the action column of the node panel.
import { useCallback, useEffect, useState } from 'react';
import { Ban, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { call, errorMessage, formatJSON, type Catalog, type DirectoryNode, type Status } from './api';
import { Action, Dialog, useMounted } from './controls';
import { readSchemaInput, SchemaInput } from './schema-input';
import { JsonInput } from './json-input';
import { propsOf } from './schema-draft';
import { useNodeOverviewEvent } from './node-catalog';
import { ModeSwitch, parseText, SettingActions, useVersionedSetting } from './setting-editor';
import { NodeReference } from './node-overview';
import { manifestSchema, emptyManifest, permissionsLayout, permissionsSchema } from '../logic/system-schemas';
import { actionLabel, excludeText, filesForm, filesValue, keyRows, keySources, parseExclude, rowWarnings, setRow,
  type Action as KeyAction, type FilesForm, type FilesValue, type OwnKey } from '../logic/files-form';
import { inheritedRows, overrideValue, parseValue, previewValue, validName, valueText, type EnvSetting, type EnvValue } from '../logic/env-form';
import { describeWarning, suggestNodes } from '../logic/forms';
import { formatSize, limitsForm, limitsValue, sizeUnits, type Limits, type LimitsForm, type SizeField, type SizeUnit } from '../logic/size-units';
import { leaseChanges, leaseSummary, toLocalInput, type LeaseInfo } from '../logic/app-logic';

type Choose = (id: string) => void;

// Data that follows events of the selected node.
function useNodeData<T>(id: string, method: string, events: string[], input: unknown = {}) {
  const [state, setState] = useState<{data?: T; error?: string}>({});
  const mounted = useMounted();
  const load = useCallback(() => call<T>(id, method, input).then(data => { if (mounted.current) setState({data}); },
    reason => { if (mounted.current) setState(previous => ({...previous, error: errorMessage(reason)})); }), [id, method, mounted]);
  useEffect(() => { setState({}); void load(); }, [load]);
  useNodeOverviewEvent(event => { if (events.includes(event.name)) void load(); });
  return {...state, reload: load};
}

// A schema from help (the controller's own, when it publishes one), otherwise the panel's bundled one.
function helpSchema(catalog: Catalog | undefined, method: string, field: string, fallback: unknown) {
  const schema = propsOf(catalog?.[method]?.schema?.input)[field];
  return schema && typeof schema === 'object' && Object.keys(schema).length ? schema : fallback;
}

// ---- Permissions ----

export function PermissionsEditor({id, catalog}: {id: string; catalog?: Catalog}) {
  const schema = helpSchema(catalog, '$.permissions.set', 'permissions', permissionsSchema);
  // The form edits the list of rules; null (unrestricted) has its own button.
  const layout = (schema as {anyOf?: unknown[]}).anyOf?.find(branch => (branch as {type?: string})?.type === 'array') ?? permissionsLayout;
  const setting = useVersionedSetting<unknown[] | null>({id, get: '$.permissions.get', set: '$.permissions.set', field: 'permissions', events: ['$.permissions.changed']});
  if (setting.error && !setting.loaded) return <p role="alert">{setting.error}</p>;
  if (setting.text === undefined) return <p role="status">Loading permissions…</p>;
  const unrestricted = setting.text.trim() === 'null';
  return <section className="setting-editor">
    <h2>Permissions</h2>
    <p className="setting-help">The first rule that matches an action decides it. Every level of a permission path must allow the action.</p>
    {unrestricted ? <p className="setting-unrestricted">No restrictions at this level.{' '}
      <button type="button" className="secondary" onClick={() => setting.setText('[]')}>Add rules</button></p>
      : <SchemaInput label="Permission rules" schema={schema} layout={layout} value={setting.text}
        change={setting.setText} compactJson seedOptional={false}/>}
    {!unrestricted && <p><button type="button" className="secondary" onClick={() => setting.setText('null')}>No restrictions</button>{' '}
      <small>Removes this node’s own limits. Other levels on its permission paths still apply their rules.</small></p>}
    <SettingActions setting={setting} save={() => {
      try { void setting.save(readSchemaInput(setting.text ?? '', schema)); }
      catch (reason) { setting.setMessage(errorMessage(reason)); }
    }}/>
  </section>;
}

// ---- Files ----

type FilesState = {
  received: {origin: string; key: string; via: string; mode: 'R' | 'RW'; root: string; paths: string[]; exclude: boolean; opened: 'R' | 'RW' | null; rule: number | null}[];
  own: {name: string; root: string | null; paths: string[]; mode: 'R' | 'RW' | null; error?: string}[];
  tree: {path: string; mode: 'R' | 'RW' | 'none'; source: {origin: string; key: string} | null}[];
  warnings: {code: string; key?: string; rule?: number; path?: string}[];
};
const modeText = (mode: string | null) => mode === 'RW' ? 'RW' : mode === 'R' ? 'R' : '⊘';

export function FilesEditor({id, node, nodes, choose}: {id: string; node: DirectoryNode; nodes: DirectoryNode[]; choose: Choose}) {
  const setting = useVersionedSetting<FilesValue>({id, get: '$.files.get', set: '$.files.set', field: 'files', events: ['$.files.changed'], fallback: {open: []}});
  const state = useNodeData<FilesState>(id, '$.files.state', ['$.files.changed', '$.access.changed']);
  const [tab, setTab] = useState<'settings' | 'access'>('settings');
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [editing, setEditing] = useState<{name?: string; key: OwnKey} | null>(null);
  const [source, setSource] = useState('');
  const parsed = parseText(setting.text);
  const form = parsed.ok ? filesForm(parsed.value as FilesValue) : null;
  // A lease's files may be `true` (everything the lessor opened): only the JSON view edits that.
  const lend = parsed.ok && parsed.value === true;
  if (setting.error && !setting.loaded) return <p role="alert">{setting.error}</p>;
  if (setting.text === undefined) return <p role="status">Loading files…</p>;
  const update = (next: FilesForm) => setting.setText(formatJSON(filesValue(next)));
  const rows = form && state.data ? keyRows(form, state.data.received) : [];
  const warnings = [...(state.data?.warnings ?? []).map(describeWarning), ...rowWarnings(rows)];
  const showForm = mode === 'form' && !!form && !lend;
  const sources = state.data ? keySources(id, node.parentId, state.data.received) : [];
  return <section className="setting-editor">
    <h2>Files</h2>
    <div role="tablist" className="setting-tabs">
      <button type="button" role="tab" aria-selected={tab === 'settings'} onClick={() => setTab('settings')}>Settings{warnings.length ? ' ⚠️' : ''}</button>
      <button type="button" role="tab" aria-selected={tab === 'access'} onClick={() => setTab('access')}>Access</button>
    </div>
    {tab === 'access' ? <>
      {!state.data ? <p role="status">{state.error ?? 'Loading…'}</p> : <div className="setting-table"><table>
        <thead><tr><th>Path</th><th>Mode</th></tr></thead>
        <tbody>{state.data.tree.map(row => <tr key={row.path} onClick={() => setSource(row.source
          ? `${row.path}: ${row.mode === 'none' ? 'no access' : modeText(row.mode)} from key ${row.source.key} of ${nodes.find(n => n.id === row.source!.origin)?.name ?? row.source.origin}`
          : row.mode === 'none' ? `${row.path}: no access` : `${row.path}: ${modeText(row.mode)}, the lessor's ${row.path}`)} className="setting-clickable">
          <td><code>{row.path}</code></td><td className="setting-mode-cell" data-mode={row.mode}>{modeText(row.mode)}</td></tr>)}</tbody>
      </table>{!state.data.tree.length && <p className="setting-help">This node has no file access.</p>}</div>}
      <p className="setting-status-line" role="status">{source || 'Select a path to see where its access comes from.'}</p>
    </> : <>
      <div className="setting-heading-row"><span/><ModeSwitch mode={showForm ? 'form' : 'json'} setMode={setMode} formAvailable={!!form && !lend}/></div>
      {!form && !lend && mode === 'form' && <p className="setting-help">These rules use selectors the form cannot show. Edit them as JSON.</p>}
      {warnings.length > 0 && <ul className="setting-warnings">{warnings.map((text, i) => <li key={i}>⚠️ {text}</li>)}</ul>}
      {showForm ? <>
        <h3>Received keys</h3>
        <div className="setting-table"><table>
          <thead><tr><th>Key</th><th>Path</th><th>Access</th><th/></tr></thead>
          <tbody>
            {rows.map(row => <tr key={row.origin + '/' + row.key} data-missing={row.received ? undefined : ''}>
              <td><strong>{row.key}</strong> <small><NodeReference id={row.origin} nodes={nodes} choose={choose}/></small></td>
              <td>{row.received ? <><code>{row.received.root}</code>{row.readOnly && <small> (readonly)</small>}{row.exclude && <span title="Has exclusions"> *</span>}</>
                : <small className="setting-warning-text">not received</small>}</td>
              <td><select aria-label={`Access to ${row.key}`} value={row.action}
                onChange={event => update(setRow(form, row.origin, row.key, event.target.value as KeyAction | 'default'))}>
                {(['default', 'open', 'open-r', 'ignore'] as const).map(action => <option key={action} value={action}>{actionLabel[action]}</option>)}
              </select></td>
              <td>{!row.received && <button type="button" className="overview-icon-button" aria-label={`Remove the rule for ${row.key}`}
                title="Remove the rule" onClick={() => update(setRow(form, row.origin, row.key, 'remove'))}><X size={15}/></button>}</td>
            </tr>)}
            <tr className="setting-default-row"><td><strong>Default</strong></td><td><small>every other received key</small></td>
              <td><select aria-label="Default access" value={form.fallback} onChange={event => update({...form, fallback: event.target.value as FilesForm['fallback']})}>
                {(['open', 'open-r', 'none'] as const).map(action => <option key={action} value={action}>{actionLabel[action]}</option>)}
              </select></td><td/></tr>
          </tbody>
        </table></div>
        {!rows.length && state.data && <p className="setting-help">This node receives no keys.</p>}
        <h3>Own keys</h3>
        <div className="setting-table"><table>
          <thead><tr><th>Name</th><th>Source</th><th>Path</th><th>Mode</th><th/></tr></thead>
          <tbody>{Object.entries(form.keys).map(([name, key]) => {
            const own = state.data?.own.find(o => o.name === name);
            return <tr key={name}>
              <td><strong>{name}</strong>{own?.error && <small className="setting-warning-text"> ⚠️ {own.error.replaceAll('_', ' ')}</small>}</td>
              <td>{key.origin ? <>{key.key} <small>{key.origin === '..' ? '(parent)' : key.origin === '.' ? '(own)' : key.origin}</small></> : <small>absolute</small>}</td>
              <td><code>{key.path || '/'}</code>{key.exclude?.length ? <span title={key.exclude.join(', ')}> *</span> : null}</td>
              <td>{key.access}</td>
              <td className="setting-row-actions">
                <button type="button" className="overview-icon-button" aria-label={`Edit ${name}`} title="Edit" onClick={() => setEditing({name, key})}><Pencil size={14}/></button>
                <button type="button" className="overview-icon-button" aria-label={`Delete ${name}`} title="Delete" onClick={() => {
                  const keys = {...form.keys}; delete keys[name]; update({...form, keys});
                }}><Trash2 size={14}/></button>
              </td>
            </tr>;
          })}</tbody>
        </table></div>
        <button type="button" className="secondary" onClick={() => setEditing({key: {path: '', access: 'R'}})}><Plus size={14}/> Add key</button>
      </> : <JsonInput label="Files" value={setting.text} change={setting.setText}/>}
      <SettingActions setting={setting} save={() => {
        const value = parseText(setting.text);
        if (!value.ok) setting.setMessage('Enter valid JSON.'); else void setting.save(value.value);
      }}/>
    </>}
    {editing && form && <OwnKeyDialog initial={editing} names={Object.keys(form.keys)} sources={sources} close={() => setEditing(null)}
      apply={(name, key) => { const keys = {...form.keys}; if (editing.name && editing.name !== name) delete keys[editing.name]; keys[name] = key; update({...form, keys}); setEditing(null); }}/>}
  </section>;
}

function OwnKeyDialog({initial, names, sources, close, apply}: {
  initial: {name?: string; key: OwnKey}; names: string[]; sources: {origin: string; key: string; label: string; root: string}[];
  close: () => void; apply: (name: string, key: OwnKey) => void;
}) {
  const [name, setName] = useState(initial.name ?? '');
  const [from, setFrom] = useState(initial.key.origin ? initial.key.origin + '\0' + initial.key.key : '');
  const [path, setPath] = useState(initial.key.path);
  const [access, setAccess] = useState(initial.key.access);
  const [exclude, setExclude] = useState(excludeText(initial.key.exclude));
  const [error, setError] = useState('');
  const chosen = sources.find(s => s.origin + '\0' + s.key === from);
  return <Dialog id="own-key-dialog" labelledBy="own-key-title" close={close}>
    <h2 id="own-key-title">{initial.name ? 'Edit key ' + initial.name : 'Add a key'}</h2>
    <form onSubmit={event => {
      event.preventDefault();
      if (!initial.name && (!/^[A-Za-z0-9_.-]+$/.test(name) || names.includes(name))) { setError('Enter a new name of letters, digits, ".", "_" or "-".'); return; }
      if (!from && !path.startsWith('/')) { setError('An absolute key needs an absolute path.'); return; }
      const [origin, key] = from ? from.split('\0') : [];
      const list = parseExclude(exclude);
      apply(initial.name ?? name, {...(origin ? {origin, key} : {}), path, access, ...(list.length ? {exclude: list} : {})});
    }}>
      {!initial.name && <label>Name<input value={name} onChange={event => setName(event.target.value)} required autoFocus/></label>}
      <label>Source<select value={from} onChange={event => setFrom(event.target.value)}>
        <option value="">Absolute path</option>
        {sources.map(s => <option key={s.origin + s.key} value={s.origin + '\0' + s.key}>{s.label}</option>)}
        {from && !chosen && <option value={from}>{from.replace('\0', ' · ')}</option>}
      </select></label>
      <label>{from ? `Path inside ${chosen?.root ?? 'the source'}` : 'Path'}<input value={path} onChange={event => setPath(event.target.value)}
        placeholder={from ? '"" for the whole key, or /sub/path' : '/workspace/…'}/></label>
      <label>Mode<select value={access} onChange={event => setAccess(event.target.value as OwnKey['access'])}>
        <option value="R">Read-only</option><option value="RW">Read & Write</option></select></label>
      <label>Exclude (one sub-path per line)<textarea rows={3} value={exclude} onChange={event => setExclude(event.target.value)}/></label>
      <p role="alert">{error}</p>
      <div className="app-actions"><button type="button" className="secondary" onClick={close}>Cancel</button><button type="submit">Apply</button></div>
      <small>The change is saved with the other settings.</small>
    </form>
  </Dialog>;
}

// ---- Environment ----

type EnvState = {vars: Record<string, string>; errors: {name: string; reason: string}[]; parent: Record<string, string>};

export function EnvironmentEditor({id}: {id: string}) {
  const setting = useVersionedSetting<EnvSetting>({id, get: '$.env.get', set: '$.env.set', field: 'env', events: ['$.env.changed'], fallback: {inherit: true, vars: {}}});
  const state = useNodeData<EnvState>(id, '$.env.state', ['$.env.changed', '$.access.changed']);
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  if (setting.error && !setting.loaded) return <p role="alert">{setting.error}</p>;
  if (setting.text === undefined) return <p role="status">Loading environment…</p>;
  const parsed = parseText(setting.text);
  const env = parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value as EnvSetting : null;
  const vars = env?.vars ?? {};
  const update = (next: EnvSetting) => setting.setText(formatJSON(next));
  const setVar = (key: string, value: EnvValue | undefined) => {
    const next = {...vars};
    if (value === undefined) delete next[key]; else next[key] = value;
    update({...env, vars: next});
  };
  const parent = state.data?.parent ?? {};
  const errors = new Map((state.data?.errors ?? []).map(e => [e.name, e.reason]));
  return <section className="setting-editor">
    <h2>Environment</h2>
    <div className="setting-heading-row"><p className="setting-help">Write <code>{'{{env.NAME}}'}</code> for the parent’s value and <code>{'{{key:NAME}}'}</code> for the root of an open key.</p>
      <ModeSwitch mode={env && mode === 'form' ? 'form' : 'json'} setMode={setMode} formAvailable={!!env}/></div>
    {env && mode === 'form' ? <>
      <div className="setting-table"><table className="env-table">
        <thead><tr><th>Name</th><th>Value</th><th/></tr></thead>
        <tbody>{Object.entries(vars).map(([key, value]) => <EnvRow key={key} name={key} value={value} parent={parent} error={errors.get(key)}
          change={next => setVar(key, next)}/>)}</tbody>
      </table></div>
      <form className="env-add" onSubmit={event => {
        event.preventDefault();
        const key = name.trim();
        if (!validName(key)) { setNameError('Use letters, digits and _, not starting with a digit or PAPPAI_.'); return; }
        if (Object.hasOwn(vars, key)) { setNameError(key + ' is already in the table.'); return; }
        setNameError(''); setName('');
        setVar(key, Object.hasOwn(parent, key) ? overrideValue(key) : '');
      }}>
        <input aria-label="New variable name" placeholder="NAME" value={name} onChange={event => setName(event.target.value)}/>
        <button type="submit" className="secondary" aria-label="Add variable" title="Add variable"><Plus size={15}/></button>
        <span role="alert">{nameError}</span>
      </form>
      <label className="checkbox env-inherit"><input type="checkbox" checked={env.inherit !== false} onChange={event => update({...env, inherit: event.target.checked})}/>Inherit the parent’s variables</label>
      {env.inherit !== false && <div className="setting-table"><table className="env-table env-inherited">
        <tbody>{inheritedRows(env, parent).map(row => <tr key={row.name}>
          <td><code>{row.name}</code></td><td><code className="env-value">{row.value}</code></td>
          <td className="setting-row-actions">
            <button type="button" className="overview-icon-button" title="Set here" aria-label={`Set ${row.name} here`} onClick={() => setVar(row.name, overrideValue(row.name))}><Pencil size={14}/></button>
            <button type="button" className="overview-icon-button" title="Unset" aria-label={`Unset ${row.name}`} onClick={() => setVar(row.name, null)}><Ban size={14}/></button>
          </td></tr>)}</tbody>
      </table></div>}
    </> : <JsonInput label="Environment" value={setting.text} change={setting.setText}/>}
    <SettingActions setting={setting} save={() => {
      const value = parseText(setting.text);
      if (!value.ok) setting.setMessage('Enter valid JSON.'); else void setting.save(value.value);
    }}/>
  </section>;
}

function EnvRow({name, value, parent, error, change}: {name: string; value: EnvValue; parent: Record<string, string>; error?: string; change: (value: EnvValue | undefined) => void}) {
  const [text, setText] = useState(valueText(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(valueText(value)); }, [value, editing]);
  const commit = () => { setEditing(false); const next = parseValue(text); if (JSON.stringify(next) !== JSON.stringify(value)) change(next); };
  const preview = previewValue(editing ? parseValue(text) : value, parent);
  const unset = value === null;
  return <tr data-unset={unset ? '' : undefined}>
    <td><code>{name}</code></td>
    <td>{unset ? <small className="setting-help">unset</small> : <>
      <textarea className="env-input" rows={1} aria-label={`Value of ${name}`} value={text} spellCheck={false}
        onFocus={() => setEditing(true)} onChange={event => setText(event.target.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); (event.target as HTMLTextAreaElement).blur(); }
          if (event.key === 'Escape') { setText(valueText(value)); setEditing(false); (event.target as HTMLTextAreaElement).blur(); }
        }}/>
      {typeof (editing ? parseValue(text) : value) !== 'string' && <small className="env-preview">= {preview.text}{preview.missing.length ? ` (missing ${preview.missing.join(', ')})` : ''}</small>}
      {error && <small className="setting-warning-text">⚠️ {error.replaceAll('_', ' ')}</small>}
    </>}</td>
    <td className="setting-row-actions">
      <button type="button" className="overview-icon-button" title={unset ? 'Give a value' : 'Unset'} aria-label={unset ? `Give ${name} a value` : `Unset ${name}`}
        onClick={() => change(unset ? '' : null)}>{unset ? <Undo2 size={14}/> : <Ban size={14}/>}</button>
      <button type="button" className="overview-icon-button" title="Inherit again" aria-label={`Remove ${name} from this node`} onClick={() => change(undefined)}><Trash2 size={14}/></button>
    </td>
  </tr>;
}

// ---- Limits ----

function SizeInput({label, field, change, error}: {label: string; field: SizeField; change: (field: SizeField) => void; error?: string}) {
  return <div className="limit-row">
    <label htmlFor={'limit-' + label}>{label}</label>
    <div className="size-input">
      <input id={'limit-' + label} inputMode="decimal" value={field.text} placeholder="No limit" aria-invalid={!!error || undefined}
        onChange={event => change({...field, text: event.target.value})}/>
      <select aria-label={label + ' unit'} value={field.unit} onChange={event => change({...field, unit: event.target.value as SizeUnit})}>
        {sizeUnits.map(unit => <option key={unit}>{unit}</option>)}
      </select>
    </div>
    {error && <small role="alert">{error}</small>}
  </div>;
}

// Plain numbers on the controller (bytes, cores, a count); the form shows sizes in units. An empty field is no limit
// at this node. The parent's limit is not shown: parents limit their whole subtree in sum.
export function LimitsEditor({id}: {id: string; catalog?: Catalog}) {
  const setting = useVersionedSetting<Limits>({id, get: '$.limits.get', set: '$.limits.set', field: 'limits', events: ['$.limits.changed'], fallback: {}});
  const usage = useNodeData<{usage: {memory?: number; pids?: number; cpuUsec?: number} | null}>(id, '$.limits.state', ['$.limits.changed']);
  const [form, setForm] = useState<LimitsForm>();
  const [errors, setErrors] = useState<Partial<Record<keyof LimitsForm, string>>>({});
  const loadedText = setting.loaded ? JSON.stringify(setting.loaded.value) : undefined;
  useEffect(() => { if (setting.loaded && !setting.dirty) { setForm(limitsForm(setting.loaded.value)); setErrors({}); } }, [loadedText]);
  if (setting.error && !setting.loaded) return <p role="alert">{setting.error}</p>;
  if (!form) return <p role="status">Loading limits…</p>;
  const change = (next: LimitsForm) => {
    setForm(next);
    const result = limitsValue(next);
    setErrors(result.ok ? {} : result.errors);
    // An invalid form still counts as an edit: keep the draft different from the stored value.
    setting.setText(result.ok ? formatJSON(result.value) : JSON.stringify({invalid: next}));
  };
  const used = usage.data?.usage;
  return <section className="setting-editor limits-editor">
    <h2>Limits</h2>
    <p className="setting-help">A limit covers this node and everything below it. An empty field sets no limit here.</p>
    <SizeInput label="Memory" field={form.memory} change={memory => change({...form, memory})} error={errors.memory}/>
    <div className="limit-row">
      <label htmlFor="limit-cpu">CPU</label>
      <div className="size-input"><input id="limit-cpu" inputMode="decimal" value={form.cpu} placeholder="No limit" aria-invalid={!!errors.cpu || undefined}
        onChange={event => change({...form, cpu: event.target.value})}/><span className="limit-unit">cores</span></div>
      {errors.cpu && <small role="alert">{errors.cpu}</small>}
    </div>
    <div className="limit-row">
      <label htmlFor="limit-processes">Processes</label>
      <div className="size-input"><input id="limit-processes" inputMode="numeric" value={form.processes} placeholder="No limit" aria-invalid={!!errors.processes || undefined}
        onChange={event => change({...form, processes: event.target.value})}/><span className="limit-unit">at most</span></div>
      {errors.processes && <small role="alert">{errors.processes}</small>}
    </div>
    <SizeInput label="/tmp" field={form.tmp} change={tmp => change({...form, tmp})} error={errors.tmp}/>
    <SettingActions setting={setting} save={() => {
      const result = limitsValue(form);
      if (result.ok) void setting.save(result.value); else { setErrors(result.errors); setting.setMessage('Correct the marked fields.'); }
    }}/>
    {used && <><h3>Usage now</h3><dl className="lease-facts">
      {typeof used.memory === 'number' && <><dt>Memory</dt><dd>{(({text, unit}) => `${text} ${unit}`)(formatSize(used.memory))}</dd></>}
      {typeof used.pids === 'number' && <><dt>Processes</dt><dd>{used.pids}</dd></>}
      {typeof used.cpuUsec === 'number' && <><dt>CPU time</dt><dd>{(used.cpuUsec / 1e6).toFixed(1)} s</dd></>}
    </dl></>}
  </section>;
}

// ---- Members ----

export function MembersEditor({id, nodes, choose}: {id: string; nodes: DirectoryNode[]; choose: Choose}) {
  const members = useNodeData<{members: string[]}>(id, '$.members.get', ['$.members.changed']);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const list = members.data?.members ?? [];
  const suggestions = suggestNodes(nodes.filter(node => node.type === 'team' || node.type === 'user' || node.type === 'app'), query, [id, ...list]);
  const add = async (node: string) => {
    setMessage('');
    try { await call(id, '$.members.add', {node}); setQuery(''); await members.reload(); }
    catch (reason) { setMessage(errorMessage(reason)); }
  };
  return <section className="setting-editor">
    <h2>Members</h2>
    <p className="setting-help">Members get this TEAM’s rights through it when they and their ancestors accept the membership.</p>
    {members.error && !members.data ? <p role="alert">{members.error}</p> : <div className="setting-table"><table><tbody>
      {list.map(member => <tr key={member}><td><NodeReference id={member} nodes={nodes} choose={choose}/></td>
        <td className="setting-row-actions"><Action className="overview-icon-button" aria-label="Remove member" title="Remove member" feedback={setMessage}
          run={async () => { await call(id, '$.members.remove', {node: member}); await members.reload(); }}><X size={15}/></Action></td></tr>)}
    </tbody></table>{!list.length && members.data && <p className="setting-help">No members.</p>}</div>}
    <form className="member-add" onSubmit={event => { event.preventDefault(); if (query.trim()) void add(suggestions.length === 1 ? suggestions[0].id : query.trim()); }}>
      <input aria-label="Find a node" placeholder="Name or ID" value={query} onChange={event => setQuery(event.target.value)} autoComplete="off"/>
      <button type="submit" className="secondary" aria-label="Add member" title="Add member"><Plus size={15}/></button>
    </form>
    {suggestions.length > 0 && <ul className="member-suggestions">{suggestions.map(node => <li key={node.id}>
      <button type="button" className="secondary" onClick={() => void add(node.id)}>{node.name} <small>{node.type} · {node.id}</small></button></li>)}</ul>}
    <p role="status">{message}</p>
  </section>;
}

// ---- Secrets ----

export function SecretsEditor({id}: {id: string}) {
  const secrets = useNodeData<{secrets: {key: string; updatedAt: number}[]}>(id, '$.secrets.list', ['$.secrets.changed']);
  const [message, setMessage] = useState('');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  return <section className="setting-editor">
    <h2>Secrets</h2>
    <p className="setting-help">Only a launch substitution reads a secret’s value; nobody can read it back.</p>
    <div className="setting-table"><table><thead><tr><th>Key</th><th>Changed</th><th/></tr></thead><tbody>
      {(secrets.data?.secrets ?? []).map(secret => <tr key={secret.key}><td><code>{secret.key}</code></td>
        <td><small>{new Date(secret.updatedAt).toLocaleString()}</small></td>
        <td className="setting-row-actions"><Action className="overview-icon-button" aria-label={`Delete ${secret.key}`} title="Delete" feedback={setMessage}
          run={async () => { await call(id, '$.secrets.set', {key: secret.key, value: null}); setMessage('Deleted ' + secret.key + '.'); await secrets.reload(); }}><Trash2 size={14}/></Action></td></tr>)}
    </tbody></table>{secrets.data && !secrets.data.secrets.length && <p className="setting-help">No secrets.</p>}</div>
    <form onSubmit={async event => {
      event.preventDefault();
      try { await call(id, '$.secrets.set', {key, value}); setMessage('Saved ' + key + '.'); setKey(''); setValue(''); await secrets.reload(); }
      catch (reason) { setMessage(errorMessage(reason)); }
    }}>
      <label>Key<input value={key} onChange={event => setKey(event.target.value)} required autoComplete="off"/></label>
      <label>Value<input type="password" value={value} onChange={event => setValue(event.target.value)} required autoComplete="new-password"/></label>
      <button type="submit">Set secret</button>
    </form>
    <p role="status">{message}</p>
  </section>;
}

// ---- Lease ----

export function LeaseEditor({id, nodes, choose, refresh}: {id: string; nodes: DirectoryNode[]; choose: Choose; refresh: () => Promise<void>}) {
  const lease = useNodeData<LeaseInfo & {createdBy: unknown; clientHost?: string | null}>(id, '$.lease.get', ['$.lease.changed', '$.lifecycle.changed']);
  const [message, setMessage] = useState('');
  const [holder, setHolder] = useState('');
  const [closing, setClosing] = useState(false);
  const [form, setForm] = useState<{exec: string; delegate: string; expires: string}>();
  const l = lease.data;
  useEffect(() => { if (l) setForm({exec: l.exec === true ? 'yes' : l.exec ? 'nonet' : 'no', delegate: JSON.stringify(l.delegate ?? false), expires: toLocalInput(l.expires)}); }, [l]);
  if (lease.error && !l) return <p role="alert">{lease.error}</p>;
  if (!l || !form) return <p role="status">Loading lease…</p>;
  const changes = (() => {
    let delegate: unknown;
    try { delegate = JSON.parse(form.delegate); } catch { return null; }
    return leaseChanges(l, {exec: form.exec === 'yes' ? true : form.exec === 'nonet' ? {network: false} : false, delegate, expires: form.expires});
  })();
  return <section className="setting-editor">
    <h2>Lease</h2>
    <p className="setting-help">{leaseSummary(l).split(" · ").slice(1).join(" · ") || "No extra rights beyond the rules."}</p>
    <dl className="lease-facts">
      <dt>Holders</dt><dd>{l.to.map(h => <span key={h} className="lease-holder"><NodeReference id={h} nodes={nodes} choose={choose}/></span>)}</dd>
      <dt>Created by</dt><dd>{typeof l.createdBy === 'string' ? <NodeReference id={l.createdBy} nodes={nodes} choose={choose}/> : <code>{JSON.stringify(l.createdBy)}</code>}</dd>
      {l.clientHost && <><dt>Application</dt><dd>{l.clientHost}</dd></>}
      <dt>State</dt><dd>{l.suspended ? 'Suspended' : 'Active'}</dd>
    </dl>
    <div className="app-actions">
      {l.suspended ? <Action className="secondary" feedback={setMessage} run={async () => { await call(id, '$.lifecycle.start'); await lease.reload(); await refresh(); }}>Resume</Action>
        : <Action className="secondary" feedback={setMessage} run={async () => { await call(id, '$.lifecycle.stop'); await lease.reload(); await refresh(); }}>Suspend</Action>}
      <button type="button" className="secondary tree-danger" onClick={() => setClosing(true)}>Revoke…</button>
    </div>
    <h3>Add a holder</h3>
    <form className="member-add" onSubmit={async event => {
      event.preventDefault();
      const match = suggestNodes(nodes, holder, l.to);
      try { await call(id, '$.lease.holders.add', {node: match.length === 1 ? match[0].id : holder.trim()}); setHolder(''); setMessage('Holder added.'); await lease.reload(); }
      catch (reason) { setMessage(errorMessage(reason)); }
    }}>
      <input aria-label="Holder name or ID" placeholder="Name or ID of an APP or USER" value={holder} onChange={event => setHolder(event.target.value)}/>
      <button type="submit" className="secondary" aria-label="Add holder" title="Add holder"><Plus size={15}/></button>
    </form>
    <h3>Settings</h3>
    <label>Processes<select value={form.exec} onChange={event => setForm({...form, exec: event.target.value})}>
      <option value="no">No</option><option value="yes">Yes</option><option value="nonet">Yes, without network</option></select></label>
    <label>Who may add holders<input value={form.delegate} onChange={event => setForm({...form, delegate: event.target.value})}/>
      <small>false, true, a depth (1, 2…) or a selector in JSON</small></label>
    <label>Expires<input type="datetime-local" value={form.expires} onChange={event => setForm({...form, expires: event.target.value})}/></label>
    <div className="app-actions">
      <Action disabled={!changes || !Object.keys(changes).length} feedback={setMessage}
        run={async () => { await call(id, '$.lease.set', changes!); setMessage('Saved.'); await lease.reload(); }}>Save</Action>
      {!changes && <span role="alert">Enter valid JSON for who may add holders.</span>}
    </div>
    <p role="status">{message}</p>
    {closing && <Dialog id="lease-revoke" labelledBy="lease-revoke-title" close={() => setClosing(false)}>
      <h2 id="lease-revoke-title">Revoke this lease?</h2>
      <p>Everything working through it ends now, for every holder.</p>
      <div className="app-actions"><button type="button" className="secondary" onClick={() => setClosing(false)}>Cancel</button>
        <Action className="tree-danger-action" feedback={setMessage} run={async () => { await call(id, '$.node.delete'); setClosing(false); await refresh(); }}>Revoke</Action></div>
    </Dialog>}
  </section>;
}

// ---- APP ----

export function AppEditor({id, status, start, stop, restart, catalog}: {id: string; status?: Status; start?: () => Promise<void>; stop?: () => Promise<void>; restart?: () => Promise<void>; catalog?: Catalog}) {
  const schema = helpSchema(catalog, '$.app.configure', 'manifest', manifestSchema);
  const setting = useVersionedSetting<unknown>({id, get: '$.app.manifest.get', set: '$.app.configure', field: 'manifest', events: ['$.app.manifest.changed'], fallback: emptyManifest});
  const app = useNodeData<{status: Status; reason?: string | null; manifestVersion: number}>(id, '$.app.get', ['$.lifecycle.changed', '$.app.manifest.changed']);
  const http = useNodeData<{url: string | null}>(id, '$.app.http.get', ['$.permissions.changed', '$.access.changed']);
  const [message, setMessage] = useState('');
  const current = app.data?.status ?? status;
  return <section className="setting-editor">
    <h2>Application</h2>
    <dl className="lease-facts">
      <dt>Status</dt><dd>{current ?? '…'}{app.data?.reason ? ` — ${app.data.reason}` : ''}</dd>
      <dt>Public address</dt><dd>{http.data?.url ? <a href={http.data.url} target="_blank" rel="noopener noreferrer">{http.data.url}</a>
        : <small>Not published. It needs a handler with <code>http: true</code>, the <code>http</code> permit and <code>apps.host</code> in the configuration.</small>}</dd>
    </dl>
    <div className="app-actions">
      {start && current !== 'running' && current !== 'unconfigured' && <Action feedback={setMessage} run={start}>Start</Action>}
      {restart && current === 'running' && <Action className="secondary" feedback={setMessage} run={restart}>Restart</Action>}
      {stop && current === 'running' && <Action className="secondary" feedback={setMessage} run={stop}>Stop</Action>}
      <span role="status">{message}</span>
    </div>
    {setting.error && !setting.loaded ? <p role="alert">{setting.error}</p> : setting.text === undefined ? <p role="status">Loading manifest…</p> : <>
      <SchemaInput label="Manifest" schema={schema} value={setting.text} change={setting.setText} seedOptional={false}/>
      <SettingActions setting={setting} save={() => {
        try { void setting.save(readSchemaInput(setting.text ?? '', schema)); } catch (reason) { setting.setMessage(errorMessage(reason)); }
      }}/>
      <p className="setting-help">A new manifest restarts a running APP. Restart it yourself after granting it the network or changing a secret that a running handler uses.</p>
    </>}
  </section>;
}

