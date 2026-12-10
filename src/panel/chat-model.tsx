import { useEffect, useMemo, useRef, useState } from 'react';
import { call, errorMessage, observePanelConnection, subscribePanelEvent, type Catalog } from './api';
import { exact, withoutData, type Decision } from './chat-permissions';
import { eventSession } from './chat-selection';
import {
  editableModelFields, effortsFor, modelCatalog, modelChange, modelContracts, modelMethods, modelSnapshot,
  type ModelCatalog, type ModelChange, type ModelField, type ModelSnapshot,
} from './chat-model-contract';
import { useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';

export function useChatModel(id: string, session: string, catalog: Catalog, unavailable: boolean, permissionRevision: number, closeContext: () => void) {
  const methods = useMemo(() => modelContracts(catalog, session), [catalog, session]);
  const enabled = !unavailable && !!methods.get;
  const target = useMemo(() => ({id, session, enabled, methods, permissionRevision}),
    [id, session, enabled, methods, permissionRevision]);
  const mounted = useMounted();
  const [connection, setConnection] = useState<number | null>();
  const observed = useRef<number | null | undefined>(undefined);
  const scope = useRef(0);
  const writeRevision = useRef(0);
  const readRequests = useRef(0);
  const refresh = useRef<() => void>(() => {});
  const [saved, setSaved] = useState<{target: typeof target; snapshot: ModelSnapshot}>();
  const snapshot = saved?.target === target ? saved.snapshot : undefined;
  const [options, setOptions] = useState<ModelCatalog>();
  const [setDecision, setSetDecision] = useState<Decision>();
  const [liveConnection, setLiveConnection] = useState<number>();
  const [draft, setDraft] = useState<ModelChange>();
  const [checked, setChecked] = useState<{key:string; allowed:boolean}>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');

  useEffect(() => {
    setDraft(undefined);
    setIssue('');
  }, [target]);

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
    const {id, session, enabled, methods} = target;
    const {get, list, set} = methods;
    setBusy(false);
    setLiveConnection(undefined);
    setSetDecision(undefined);
    setOptions(undefined);
    if (!enabled || !get) {
      setSaved(undefined);
      return;
    }
    if (connection === null) return;

    const read = snapshotReader(async () => {
      const revision = writeRevision.current;
      if (!await exact(id, modelMethods.get, {session}) || !active()) return {revision};
      const result = await call(id, modelMethods.get, {session}, get.version);
      if (!get.output(result)) throw Error('The agent returned invalid model settings.');
      return {revision, snapshot:modelSnapshot(result)};
    }, result => {
      if (active() && result.revision === writeRevision.current) {
        setSaved(result.snapshot && {target, snapshot:result.snapshot});
      }
    });
    const refreshSettings = () => {
      const revision = writeRevision.current;
      ++readRequests.current;
      void read().catch(() => { if (active() && revision === writeRevision.current) setSaved(undefined); });
    };
    refresh.current = refreshSettings;

    if (list) void (async () => {
      if (!await exact(id, modelMethods.list) || !active()) return;
      const result = await call(id, modelMethods.list, {}, list.version);
      if (active() && list.output(result)) setOptions(modelCatalog(result));
    })().catch(() => {});

    if (set) void withoutData(id, {type:'call', method:modelMethods.set}).then(decision => {
      if (active()) setSetDecision(decision);
    }).catch(() => {});

    let unsubscribe: (() => void) | undefined;
    const subscribeThenRead = async () => {
      if (methods.updated && connection !== undefined &&
          await withoutData(id, {type:'event', event:modelMethods.updated}) === 'allowed') {
        if (!active()) return;
        unsubscribe = subscribePanelEvent(
          {node:id, events:modelMethods.updated},
          event => { if (eventSession(event.data, session)) refreshSettings(); },
          () => { if (active()) setLiveConnection(connection); },
          () => { if (active()) setLiveConnection(undefined); },
          connection,
        );
      }
      if (active()) refreshSettings();
    };
    void subscribeThenRead().catch(() => { if (active()) refreshSettings(); });

    return () => {
      ++scope.current;
      unsubscribe?.();
      refresh.current = () => {};
    };
  }, [target, connection]);

  const editable = useMemo(() => snapshot && options && methods.set && setDecision && setDecision !== 'denied' ?
    editableModelFields(snapshot, options, methods.set.input) : new Set<ModelField>(), [snapshot, options, setDecision, methods.set]);
  const visible = enabled && !!snapshot;
  const open = !!visible && !!draft && editable.size > 0;
  const nextModel = draft?.model ?? snapshot?.model;
  const nextEffort = draft?.effort ?? snapshot?.effort;
  const effortOptions = options && effortsFor(options, nextModel);
  const availableEfforts = effortOptions?.efforts ?? [];
  const change = open && snapshot && draft ? modelChange(snapshot, draft, editable) : {};
  const data = {session, ...change};
  const incompatibleEffort = change.model !== undefined && effortOptions?.known &&
    typeof nextEffort === 'string' && !availableEfforts.includes(nextEffort);
  const valid = Object.keys(change).length > 0 && !!methods.set?.input(change) &&
    (change.model === undefined || options?.models.some(item => item.id === change.model)) &&
    !incompatibleEffort && (change.effort === undefined || availableEfforts.includes(change.effort));
  const conditionalKey = valid && setDecision === 'dependsOnData' ? JSON.stringify(data) : '';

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
    const readsBeforeWrite = readRequests.current;
    try {
      const result = await call(id, modelMethods.set, data, methods.set.version);
      if (!mounted.current || activeScope !== scope.current) return;
      if (!methods.set.output(result)) throw Error('The agent returned invalid model settings.');
      const updated = modelSnapshot(result);
      ++writeRevision.current;
      setSaved({target, snapshot:updated});
      // An update can request a newer snapshot before the write response arrives.
      if (readRequests.current !== readsBeforeWrite) refresh.current();
      close();
    } catch (error) {
      if (mounted.current && activeScope === scope.current) setIssue(errorMessage(error));
    } finally {
      if (mounted.current && activeScope === scope.current) setBusy(false);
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
            if (snapshot?.effort && !efforts.includes(snapshot.effort) && defaultEffort) next.effort = defaultEffort;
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
        {!nextEffort || !availableEfforts.includes(nextEffort) ? <option value={nextEffort ?? ''} disabled>
          {nextEffort || (change.model && effortOptions?.defaultEffort ? 'Default (' + effortOptions.defaultEffort + ')' : 'Unknown')}
        </option> : null}
        {availableEfforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
      </select>
      <div className="chat-model-actions">{!editableModel && applyButton}{cancelButton}</div>
    </div>}
    {issue && <small role="alert">{issue}</small>}
    {!issue && incompatibleEffort && <small role="status">This model requires a different effort.</small>}
    {!issue && checked?.key === conditionalKey && !checked.allowed && <small role="status">You don’t have permission to apply these settings.</small>}
  </form>;

  const modelName = modelOptions.find(option => option.id === snapshot?.model)?.name ?? snapshot?.model;
  const summary = !snapshot?.model && !snapshot?.effort ? 'Unknown' :
    (modelName ?? 'Unknown') + ' • ' + (snapshot.effort ?? 'Unknown');
  const modelStatus = visible && (editable.size > 0 ?
      <button type="button" className="chat-model-summary" aria-expanded={open} aria-controls={open ? 'chat-model-settings' : undefined}
        title="Model settings" disabled={busy || connection === null} onClick={() => {
          if (open) close();
          else { closeContext(); setDraft({}); }
        }}>{summary}</button> :
      <span className="chat-model-summary">{summary}</span>);
  return {open, editor, modelStatus, close, refresh:()=>refresh.current(),
    needsRefresh:!!visible && (liveConnection === undefined || liveConnection !== connection)};
}
