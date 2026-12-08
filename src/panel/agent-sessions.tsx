import { useEffect, useState } from 'react';
import { call, errorMessage, streamed } from './api';
import type { Catalog } from './api';
import { chatCapabilities } from './chat-capabilities';
import { Action, Dialog } from './controls';

interface SessionInfo { sessionId: string; startedAt: string; sizeBytes: number }
interface Props {
  id: string;
  catalog: Catalog;
  sessions?: string[];
  error?: string;
  selected?: string;
  select: (session: string) => void;
  newChat: () => void;
  open: (session: string) => void;
  refresh: () => Promise<void>;
}

export function AgentSessions({id,catalog,sessions,error,selected,select,newChat,open,refresh}: Props) {
  const [info,setInfo] = useState<SessionInfo | null>();
  const [message,setMessage] = useState('');
  const [confirm,setConfirm] = useState<'clear' | 'delete'>();
  const [revision,setRevision] = useState(0);
  const capabilities = chatCapabilities(catalog);
  const target = selected ?? sessions?.[0];
  const getVersion = capabilities.session ? catalog['agent.session.get'].version : undefined;
  const remove = catalog['agent.session.delete'];
  const deleteVersion = remove?.type === 'method' && remove.version === '1' && !streamed(remove) ? remove.version : undefined;
  useEffect(()=>{
    setInfo(undefined);
    if (target === undefined || !getVersion) return;
    let active = true;
    void call<SessionInfo | null>(id,'agent.session.get',{session:target},getVersion)
      .then(result=>{if(active)setInfo(result);},reason=>{if(active)setMessage(errorMessage(reason));});
    return ()=>{active=false;};
  },[id,target,getVersion,revision]);

  return <section><h2>Manage sessions</h2>
    <button type="button" className="secondary" onClick={newChat}>New chat</button>
    {sessions === undefined && capabilities.list && !error && <p role="status">Loading sessions…</p>}
    {error && <p role="alert">{error}</p>}
    {!!sessions?.length && <ul className="overview-session-list" aria-label="Sessions">{sessions.map(session=>
      <li key={session}><button type="button" className="secondary" aria-pressed={session === target}
        onClick={()=>{select(session);setMessage('');}}>{session}</button></li>)}</ul>}
    {target !== undefined && <>
      <h3>Session information</h3>
      <dl className="app-state">
        <div><dt>Name</dt><dd>{target}</dd></div>
        {info && <><div><dt>Started</dt><dd>{new Date(info.startedAt).toLocaleString()}</dd></div>
          <div><dt>Size</dt><dd>{info.sizeBytes.toLocaleString()} B</dd></div></>}
      </dl>
      <div className="app-actions">
        <button type="button" onClick={()=>open(target)}>Open chat</button>
        {capabilities.clearSession && <button type="button" className="secondary" onClick={()=>setConfirm('clear')}>Clear session</button>}
        {deleteVersion && <button type="button" className="secondary tree-danger-action" onClick={()=>setConfirm('delete')}>Delete session</button>}
      </div>
      {confirm && <Dialog id="session-operation" labelledBy="session-operation-title" close={()=>setConfirm(undefined)}>
        <h3 id="session-operation-title">{confirm === 'clear' ? 'Clear session' : 'Delete session'}</h3>
        <p>{confirm === 'clear' ? 'Reset the conversation in ' : 'Delete the session and its queued work for '}<strong>{target}</strong>?</p>
        <div className="app-actions">
          <button type="button" className="secondary" onClick={()=>setConfirm(undefined)}>Cancel</button>
          <Action feedback={setMessage} run={async()=>{
            const version = confirm === 'clear' ? catalog['agent.session.clear'].version : deleteVersion;
            const result = await call<{accepted:boolean}>(id,'agent.session.'+confirm,{session:target},version);
            if (!result.accepted) throw Error('The agent did not accept the request.');
            setConfirm(undefined);
            setMessage(confirm === 'clear' ? 'Reset requested.' : 'Session deleted.');
            setRevision(value=>value+1);
            await refresh();
          }}>{confirm === 'clear' ? 'Clear session' : 'Delete session'}</Action>
        </div>
        <p role="alert">{message}</p>
      </Dialog>}
    </>}
    {!confirm && message && <p role="status">{message}</p>}
  </section>;
}
