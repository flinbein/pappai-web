import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage, getCatalog, getFeatureHelp, observePanelConnection, type Catalog } from './api';
import { snapshotReader } from './refresh-snapshot';
import type { PappaiEvent } from './transport';
import { usePappaiEvent } from './use-pappai-event';

// Events of the selected node that its overview follows.
export const overviewEvents = [
  '$.node.changed', '$.lifecycle.changed', '$.access.changed', '$.app.contract.changed', '$.app.manifest.changed',
  '$.permissions.changed', '$.files.changed', '$.env.changed', '$.limits.changed', '$.members.changed',
  '$.memberships.changed', '$.lease.changed',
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

// help({node}): the system methods of the node's type and an APP's features. A new manifest changes the contract.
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
      return {catalog: await getCatalog(id), generation};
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
    if (event.name === '$.app.contract.changed' || event.name === '$.access.changed') reload();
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

// The catalog for the tree (true), or one feature with its documentation and schema, read when it opens.
export function useFeatureHelp(feature: true | string | undefined) {
  const {id, catalog, error, epoch} = useNodeCatalog();
  const [detail, setDetail] = useState<{name: string; epoch: number; data?: Catalog; error?: string}>();
  useEffect(() => {
    if (typeof feature !== 'string' || !catalog || !Object.hasOwn(catalog, feature)) return;
    let active = true;
    getFeatureHelp(id, feature).then(entry => { if (active) setDetail({name: feature, epoch, data: {...catalog, ...(entry ? {[feature]: entry} : {})}}); },
      reason => { if (active) setDetail({name: feature, epoch, error: errorMessage(reason)}); });
    return () => { active = false; };
  }, [id, feature, catalog, epoch]);
  if (feature === undefined) return undefined;
  if (feature === true) return catalog ? {feature, data: catalog} : error ? {feature, error} : undefined;
  if (detail?.name === feature && detail.epoch === epoch) return detail;
  // Until the documentation arrives, show what the catalog already has.
  return catalog ? {feature, data: catalog} : error ? {feature, error} : undefined;
}
