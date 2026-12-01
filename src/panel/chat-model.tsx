import { useEffect, useMemo, useRef, useState } from 'react';
import { call, errorMessage, observePanelConnection, rpc, subscribePanelEvent, type Catalog } from './api';
import {
  editableModelFields, effortsFor, modelCatalog, modelChange, modelContracts, modelFields, modelMethods, modelSnapshot,
  type ModelCatalog, type ModelChange, type ModelField, type ModelSnapshot,
} from './chat-model-contract';
import { useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';

type Decision = 'allowed' | 'denied' | 'dependsOnData';
type Action = {type:'call'; method:string} | {type:'event'; event:string};

async function exact(node: string, method: string, data: ModelChange = {}) {
  const result = await rpc<{allowed:boolean}>('checkPermissions', {action:{type:'call', node, method, data}});
  return result?.allowed === true;
}

async function withoutData(node: string, action: Action) {
  const result = await rpc<{decision:Decision}>('checkPermissions', {mode:'withoutData', action:{node, ...action}});
  return result?.decision;
}

export function useChatModel(id: string, catalog: Catalog, unavailable: boolean, permissionRevision: number, closeContext: () => void) {
  const methods = useMemo(() => modelContracts(catalog), [catalog]);
  const enabled = !unavailable && !!methods.get;
  const mounted = useMounted();
  const [connection, setConnection] = useState<number | null>();
  const observed = useRef<number | null | undefined>(undefined);
  const scope = useRef(0);
  const writeRevision = useRef(0);
  const refresh = useRef<() => void>(() => {});
  const [snapshot, setSnapshot] = useState<ModelSnapshot>();
  const [options, setOptions] = useState<ModelCatalog>();
  const [setDecision, setSetDecision] = useState<Decision>();
  const [liveConnection, setLiveConnection] = useState<number>();
  const [draft, setDraft] = useState<ModelChange>();
  const [checked, setChecked] = useState<{key:string; allowed:boolean}>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');

  useEffect(() => {
    if (!enabled) return;
    return observePanelConnection(next => {
      observed.current = next;
      setConnection(next);
    });
  }, [enabled]);

  useEffect(() => {
    if (connection !== observed.current) return;
    const activeScope = ++scope.current;
    const active = () => scope.current === activeScope;
    const {get, list, set} = methods;
    setLiveConnection(undefined);
    setSetDecision(undefined);
    setOptions(undefined);
    if (!enabled || !get) {
      setSnapshot(undefined);
      setDraft(undefined);
      return;
    }
    if (connection === null) return;

    const read = snapshotReader(async () => {
      const revision = writeRevision.current;
      if (!await exact(id, modelMethods.get) || !active()) return {revision};
      const result = await call(id, modelMethods.get, {}, get.version);
      if (!get.output(result)) throw Error('The agent returned invalid model settings.');
      return {revision, snapshot:modelSnapshot(result)};
    }, result => {
      if (active() && result.revision === writeRevision.current) setSnapshot(result.snapshot);
    });
    const refreshSettings = () => {
      void read().catch(() => { if (active()) setSnapshot(undefined); });
    };
    refresh.current = refreshSettings;
    refreshSettings();

    if (list) void (async () => {
      if (!await exact(id, modelMethods.list) || !active()) return;
      const result = await call(id, modelMethods.list, {}, list.version);
      if (active() && list.output(result)) setOptions(modelCatalog(result));
    })().catch(() => {});

    if (set) void withoutData(id, {type:'call', method:modelMethods.set}).then(decision => {
      if (active()) setSetDecision(decision);
    }).catch(() => {});

    let unsubscribe: (() => void) | undefined;
    if (methods.updated) void withoutData(id, {type:'event', event:modelMethods.updated}).then(decision => {
      if (!active() || decision !== 'allowed' || connection === undefined) return;
      unsubscribe = subscribePanelEvent(
        {node:id, events:modelMethods.updated},
        refreshSettings,
        () => {
          if (!active()) return;
          setLiveConnection(connection);
          refreshSettings();
        },
        () => { if (active()) setLiveConnection(undefined); },
        connection,
      );
    }).catch(() => {});

    return () => {
      ++scope.current;
      unsubscribe?.();
      refresh.current = () => {};
    };
  }, [id, methods, enabled, connection, permissionRevision]);

  const editable = useMemo(() => snapshot && options && methods.set && setDecision && setDecision !== 'denied' ?
    editableModelFields(snapshot, options, methods.set.input) : new Set<ModelField>(), [snapshot, options, setDecision, methods.set]);
  const visible = enabled && snapshot && modelFields.some(field => Object.hasOwn(snapshot, field));
  const open = !!visible && !!draft && editable.size > 0;
  const nextModel = draft?.model ?? snapshot?.model;
  const nextEffort = draft?.effort ?? snapshot?.effort;
  const effortOptions = options && effortsFor(options, nextModel);
  const availableEfforts = effortOptions?.efforts ?? [];
  const change = open && snapshot && draft ? modelChange(snapshot, draft, editable) : {};
  const incompatibleEffort = change.model !== undefined && effortOptions?.known &&
    typeof nextEffort === 'string' && !availableEfforts.includes(nextEffort);
  const valid = Object.keys(change).length > 0 && !!methods.set?.input(change) &&
    (change.model === undefined || options?.models?.some(item => item.id === change.model)) &&
    !incompatibleEffort && (change.effort === undefined || availableEfforts.includes(change.effort));
  const conditionalKey = valid && setDecision === 'dependsOnData' ? JSON.stringify(change) : '';

  useEffect(() => {
    setChecked(undefined);
    if (!conditionalKey) return;
    let current = true;
    void exact(id, modelMethods.set, JSON.parse(conditionalKey)).then(allowed => {
      if (current) setChecked({key:conditionalKey, allowed});
    }).catch(() => {
      if (current) setChecked({key:conditionalKey, allowed:false});
    });
    return () => { current = false; };
  }, [id, conditionalKey, connection, methods.set, permissionRevision]);

  const allowed = valid && connection !== null &&
    (setDecision === 'allowed' || (checked?.key === conditionalKey && checked.allowed));
  function close() {
    setDraft(undefined);
    setIssue('');
  }
  async function apply() {
    if (!allowed || busy || !methods.set) return;
    setBusy(true);
    setIssue('');
    const activeScope = scope.current;
    try {
      const result = await call(id, modelMethods.set, change, methods.set.version);
      if (!mounted.current || activeScope !== scope.current) return;
      if (!methods.set.output(result)) throw Error('The agent returned invalid model settings.');
      const updated = modelSnapshot(result);
      ++writeRevision.current;
      setSnapshot(current => {
        if (!current) return current;
        const next = {...current};
        for (const field of modelFields) {
          if (Object.hasOwn(current, field) && Object.hasOwn(updated, field)) next[field] = updated[field];
        }
        return next;
      });
      close();
    } catch (error) {
      if (mounted.current && activeScope === scope.current) setIssue(errorMessage(error));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const editableModel = editable.has('model');
  const editableEffort = editable.has('effort');
  const modelOptions = options?.models ?? [];
  const applyButton = <button type="submit" disabled={!allowed || busy}>{busy ? 'Applying…' : 'Apply'}</button>;
  const cancelButton = <button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</button>;
  const editor = open && <form id="chat-model-settings" aria-label="Model settings" onSubmit={event => {
    event.preventDefault();
    void apply();
  }}>
    {editableModel && <div className="chat-model-row">
      <label htmlFor="chat-model">Model</label>
      <select id="chat-model" aria-label="Model" value={nextModel ?? ''} disabled={busy} onChange={event => {
        const model = event.target.value;
        const next: ModelChange = {...draft, model};
        if (editableEffort && options) {
          const {efforts, defaultEffort} = effortsFor(options, model);
          if (!nextEffort || !efforts.includes(nextEffort)) {
            if (defaultEffort) next.effort = defaultEffort;
            else delete next.effort;
          }
        }
        setDraft(next);
        setIssue('');
      }}>
        {!modelOptions.some(item => item.id === nextModel) && <option value={nextModel ?? ''} disabled>{nextModel || 'Unknown'}</option>}
        {modelOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <div className="chat-model-actions">{applyButton}{!editableEffort && cancelButton}</div>
    </div>}
    {editableEffort && <div className="chat-model-row">
      <label htmlFor="chat-effort">Effort</label>
      <select id="chat-effort" aria-label="Effort" value={nextEffort ?? ''} disabled={busy || !availableEfforts.length}
        onChange={event => { setDraft({...draft, effort:event.target.value}); setIssue(''); }}>
        {!nextEffort || !availableEfforts.includes(nextEffort) ? <option value={nextEffort ?? ''} disabled>{nextEffort || 'Unknown'}</option> : null}
        {availableEfforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
      </select>
      <div className="chat-model-actions">{!editableModel && applyButton}{cancelButton}</div>
    </div>}
    {issue && <small role="alert">{issue}</small>}
    {!issue && incompatibleEffort && <small role="status">This model requires a different effort.</small>}
    {!issue && checked?.key === conditionalKey && !checked.allowed && <small role="status">You don’t have permission to apply these settings.</small>}
  </form>;

  const shown = snapshot ? modelFields.filter(field => Object.hasOwn(snapshot, field)) : [];
  const modelName = modelOptions.find(option => option.id === snapshot?.model)?.name ?? snapshot?.model;
  const summary = shown.every(field => snapshot?.[field] === null) ? 'Unknown' :
    shown.map(field => (field === 'model' ? modelName : snapshot?.effort) ?? 'Unknown').join(' • ');
  const modelStatus = visible && <>
    {editable.size > 0 ?
      <button type="button" className="chat-model-summary" aria-expanded={open} aria-controls={open ? 'chat-model-settings' : undefined}
        title="Model settings" disabled={busy || connection === null} onClick={() => {
          if (open) close();
          else { closeContext(); setDraft({}); }
        }}>{summary}</button> :
      <span className="chat-model-summary">{summary}</span>}
    {(liveConnection === undefined || liveConnection !== connection) &&
      <button type="button" className="chat-model-refresh" disabled={connection === null}
        aria-label="Refresh model settings" title="Refresh model settings" onClick={() => refresh.current()}>↻</button>}
  </>;
  return {open, editor, modelStatus, close};
}
