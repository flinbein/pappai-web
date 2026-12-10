import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage, observePanelConnection, rpc, type Catalog } from './api';
import { snapshotReader } from './refresh-snapshot';
import type { PappaiEvent } from './transport';
import { usePappaiEvent } from './use-pappai-event';
import { pruneMethodDrafts } from './session-drafts';

const overviewEvents = [
  '$.node.contractChanged', '$.effectivePermissions.invalidated', '$.lifecycle.statusChanged',
  '$.app.restarted', '$.app.lastIssueChanged', '$.app.manifest.sourceChanged',
  '$.permissions.changed', '$.memberships.changed', '$.user.recovery.email.changed',
  'agent.session.historyChanged', 'agent.session.deleted',
];
type Listener = (event: PappaiEvent) => void;

interface NodeCatalog {
  id: string;
  user: string;
  catalog?: Catalog;
  error: string;
  subscriptionError: string;
  connection: number | null;
  epoch: number;
  reload: () => void;
  listen: (listener: Listener) => () => void;
}

const NodeCatalogContext = createContext<NodeCatalog | null>(null);

export function useNodeCatalog() {
  const context = useContext(NodeCatalogContext);
  if (!context) throw Error('Node catalog provider is missing');
  return context;
}

export function useNodeOverviewEvent(listener: Listener) {
  const {listen} = useNodeCatalog();
  const current = useRef(listener);
  useLayoutEffect(() => { current.current = listener; });
  useLayoutEffect(() => listen(event => current.current(event)), [listen]);
}

export function NodeCatalogProvider({ id, user, revision, children }: { id: string; user: string; revision: number; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<{catalog: Catalog; connection: number; epoch: number}>();
  const [error, setError] = useState('');
  const [subscriptionError, setSubscriptionError] = useState('');
  const connection = useRef<number | null>(null);
  const active = useRef(false);
  const listeners = useRef(new Set<Listener>());
  const listen = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  const read = useMemo(() => snapshotReader(async () => {
    const generation = connection.current;
    if (generation === null) return;
    try {
      const catalog = await rpc<Catalog>('help', {
        node:id, features:['$.**','agent.session.**','agent.model.list','codex.setup'], description:false, schema:true,
      });
      return {catalog, generation};
    } catch (reason) {
      if (connection.current === generation) throw reason;
    }
  }, result => {
    if (!active.current || !result || result.generation !== connection.current) return;
    const {catalog, generation} = result;
    setSnapshot(previous => ({
      catalog: previous && JSON.stringify(previous.catalog) === JSON.stringify(catalog) ? previous.catalog : catalog,
      connection:generation,
      epoch:(previous?.epoch ?? 0) + 1,
    }));
    setError('');
  }), [id]);
  const reload = useCallback(() => {
    void read().catch(reason => {
      if (active.current && connection.current !== null) setError(errorMessage(reason));
    });
  }, [read]);
  usePappaiEvent({node:id, events:overviewEvents}, event => {
    if (event.event === '$.node.contractChanged' || event.event === '$.effectivePermissions.invalidated') reload();
    for (const listener of listeners.current) listener(event);
  }, {onError: reason => setSubscriptionError(errorMessage(reason)), onSubscribed: () => setSubscriptionError('')});
  useEffect(() => {
    active.current = true;
    const stop = observePanelConnection(generation => {
      connection.current = generation;
      if (generation !== null) reload();
    });
    return () => { active.current = false; connection.current = null; stop(); };
  }, [reload, revision]);
  return <NodeCatalogContext.Provider value={{
    id, user, catalog:snapshot?.catalog, error, subscriptionError,
    connection:snapshot?.connection ?? null, epoch:snapshot?.epoch ?? 0, reload, listen,
  }}>{children}</NodeCatalogContext.Provider>;
}

export function useFeatureHelp(feature: true | string | undefined) {
  const {id, user, epoch, catalog} = useNodeCatalog();
  const [snapshot,setSnapshot] = useState<{feature: true | string; epoch: number; data?: Catalog; error?: string}>();
  useEffect(() => {
    if (feature === undefined || !catalog || !Object.keys(catalog).length) return;
    let active = true;
    const requestedAt = Date.now();
    const detail = feature !== true;
    void rpc<Catalog>('help', {node:id, features:feature, doc:detail, schema:detail}).then(data => {
      if (!active) return;
      if (!detail) pruneMethodDrafts(user,id,data,requestedAt);
      setSnapshot({feature,epoch,data});
    }, reason => {
      if (active) setSnapshot({feature,epoch,error:errorMessage(reason)});
    });
    return () => {active = false;};
  }, [id, user, feature, epoch, catalog]);
  return feature !== undefined && snapshot?.feature === feature
    && (feature === true || snapshot.epoch === epoch) ? snapshot : undefined;
}
