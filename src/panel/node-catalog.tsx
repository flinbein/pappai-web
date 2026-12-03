import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { errorMessage, getCatalog, observePanelConnection, type Catalog } from './api';
import { useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';
import { usePappaiEvent } from './use-pappai-event';
import { pruneMethodDrafts } from './session-drafts';

interface NodeCatalog {
  catalog?: Catalog;
  error: string;
  reload: () => void;
}

const NodeCatalogContext = createContext<NodeCatalog | null>(null);

export function useNodeCatalog() {
  const context = useContext(NodeCatalogContext);
  if (!context) throw Error('Node catalog provider is missing');
  return context;
}

export function NodeCatalogProvider({ id, user, revision, children }: { id: string; user: string; revision: number; children: ReactNode }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState('');
  const mounted = useMounted();
  const read = useMemo(() => snapshotReader(() => getCatalog(id), value => {
    if (!mounted.current) return;
    pruneMethodDrafts(user, id, value);
    setCatalog(previous => JSON.stringify(previous) === JSON.stringify(value) ? previous : value);
    setError('');
  }), [id, user, mounted]);
  const reload = useCallback(() => {
    void read().catch(reason => { if (mounted.current) setError(errorMessage(reason)); });
  }, [read, mounted]);
  useEffect(() => observePanelConnection(connection => {
    if (connection !== null) reload();
  }), [reload, revision]);
  usePappaiEvent({ node:id, events:'$.node.contractChanged' }, reload, {onSubscribed:reload});
  return <NodeCatalogContext.Provider value={{catalog,error,reload}}>{children}</NodeCatalogContext.Provider>;
}
