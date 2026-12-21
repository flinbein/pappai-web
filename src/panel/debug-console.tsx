import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, formatJSON, rpc } from './api';
import { Form, Submit, type Feedback } from './controls';
import { initialSchemaText, readSchemaInput, SchemaInput } from './schema-input';
import { rpcInputSchemas } from './schema-contracts';
import { consoleChannel, matchesFilterValue, mergeStates, subscriptionInfo, subscriptionNode, upsertLog, type ConsoleMessage, type ConsoleRecord, type ConsoleState } from './console-log';
import './debug-console.css';

const tabs = ['Log','Windows','Terminals','RPC'] as const;
type Tab = typeof tabs[number];
const tabId = (tab:Tab) => 'console-tab-'+tab.toLowerCase();
const clock = (time:number) => new Date(time).toLocaleTimeString('en-GB',{
  hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,
});
const elapsed = (ms:number) => (Math.max(0,ms)/1000).toFixed(2)+' s';

function RpcForm({refresh,feedback}:{refresh:()=>Promise<void>;feedback:Feedback}) {
  const [output,setOutput]=useState('');
  const [operation,setOperation]=useState<keyof typeof rpcInputSchemas>('call');
  const [drafts,setDrafts]=useState<Partial<Record<keyof typeof rpcInputSchemas,string>>>({});
  const schema=rpcInputSchemas[operation];
  return <div className="console-rpc">
    <Form id="invoke" feedback={feedback} submit={async () => {
      setOutput('');
      try {
        const input=readSchemaInput(drafts[operation] ?? initialSchemaText(schema,false),schema);
        setOutput(formatJSON(await rpc(operation,input)));
      } catch (error) {
        setOutput(errorMessage(error));
        return;
      }
      await refresh();
    }}>
      <label>Operation<select id="operation" value={operation} onChange={event=>setOperation(event.target.value as keyof typeof rpcInputSchemas)}>
        {Object.keys(rpcInputSchemas).map(name=><option key={name}>{name}</option>)}</select></label>
      <SchemaInput key={operation} id="params" label="Parameters" schema={schema} value={drafts[operation]}
        change={value=>setDrafts(previous=>({...previous,[operation]:value}))} compactJson seedOptional={false}/>
      <Submit>Run</Submit>
    </Form>
    <div><h2>Result</h2><pre id="output" aria-live="polite">{output}</pre></div>
  </div>;
}

const timeFields = new Set(['createdAt','acknowledgedAt','removalStartedAt','removedAt']);
const durationFields = new Set(['creationDuration','removalDuration','activeDuration']);
const detailNames:Record<string,string> = {
  createdAt:'Subscription requested',subscriptionId:'Subscription ID',acknowledgedAt:'Subscription confirmed',creationDuration:'Time to subscribe',
  removalStartedAt:'Unsubscribe requested',removedAt:'Unsubscribe finished',removalDuration:'Time to unsubscribe',
  activeDuration:'Time active',data:'Data',input:'Input',output:'Output',error:'Error',
  deliveries:'Delivery targets',filter:'Filter',socketState:'WebSocket ready state',
};
function LogDetails({row}:{row?:ConsoleRecord}) {
  if (!row) return <p className="console-hint">Select a log entry to view its details.</p>;
  const fields={...row.details};
  if (row.type==='subscription' && row.status==='active' && typeof fields.acknowledgedAt==='number')
    fields.activeDuration=Date.now()-fields.acknowledgedAt;
  return <aside aria-label="Log entry details" className="console-details">
    <h2>{row.info || row.type}</h2>
    <dl><dt>Time</dt><dd>{clock(row.time)}</dd><dt>Initiator</dt><dd>{row.initiator}</dd>
      {row.identity && <><dt>Identity</dt><dd>{row.identity}</dd></>}
      {row.node && <><dt>Node</dt><dd>{row.node}</dd></>}
      <dt>Status</dt><dd>{row.status}</dd>
      {row.end!==undefined && <><dt>Duration</dt><dd>{elapsed(row.end-row.time)}</dd></>}</dl>
    {Object.entries(fields).map(([field,value])=><section key={field}>
      <h3>{detailNames[field] ?? field}</h3>
      <pre>{typeof value==='number' && timeFields.has(field) ? clock(value)
        : typeof value==='number' && durationFields.has(field) ? elapsed(value)
        : typeof value==='string' ? value : formatJSON(value)}</pre>
    </section>)}
  </aside>;
}

function LogPanel({rows,clear}:{rows:ConsoleRecord[];clear:()=>void}) {
  const [type,setType]=useState('');
  const [status,setStatus]=useState('');
  const [node,setNode]=useState('');
  const [info,setInfo]=useState('');
  const [initiator,setInitiator]=useState('');
  const [identity,setIdentity]=useState('');
  const [marked,setMarked]=useState<string>();
  const [follow,setFollow]=useState(true);
  const viewport=useRef<HTMLDivElement>(null);
  const shown=rows.filter(row=>(!type||row.type===type) && (!status||row.status===status) &&
    (row.type==='subscription' ? matchesFilterValue((row.details?.filter as any)?.node,node) : matchesFilterValue(row.node,node)) &&
    (row.type==='subscription' ? matchesFilterValue((row.details?.filter as any)?.events,info) : matchesFilterValue(row.info,info)) &&
    matchesFilterValue(row.initiator,initiator) && matchesFilterValue(row.identity,identity));
  useEffect(()=>{
    if (follow && viewport.current) viewport.current.scrollTop=viewport.current.scrollHeight;
  },[rows,follow]);
  const selected=shown.find(row=>row.id===marked);
  return <>
    <div className="console-filters">
      <label>Operation type<select value={type} onChange={e=>setType(e.target.value)}>
        <option value="">All</option>{['initialization','call','help','discover','checkPermissions','me','files.list','files.batch.plan','files.batch.start','subscription','event','notification','terminal'].map(name=><option key={name}>{name}</option>)}
      </select></label>
      <label>Node ID<input value={node} onChange={e=>setNode(e.target.value)}/></label>
      <label>Info<input value={info} onChange={e=>setInfo(e.target.value)} placeholder="Method, event, or ID"/></label>
      <label>Initiator<input value={initiator} onChange={e=>setInitiator(e.target.value)}/></label>
      <label>Identity<input value={identity} onChange={e=>setIdentity(e.target.value)} placeholder="Node ID or ~"/></label>
      <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}>
        <option value="">All</option>{['pending','active','done','error'].map(name=><option key={name}>{name}</option>)}
      </select></label>
      <label className="console-follow"><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/>Follow latest</label>
      <button type="button" className="secondary" disabled={!rows.length} onClick={()=>{setMarked(undefined);clear();}}>Clear log</button>
    </div>
    <div className={'console-split'+(selected ? ' console-selected' : '')}>
      <div className="console-table" ref={viewport}>
        <table>
          <thead><tr>{['Time','Initiator','Identity','Operation type','Node','Info','Duration'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{shown.map(row=><tr key={row.id} data-status={row.status} data-selected={row.id===marked} onClick={()=>setMarked(row.id)}>
            <td>{clock(row.time)}</td><td>{row.initiator}</td><td className="console-id" title={row.identity}>{row.identity ?? '—'}</td><td>{row.type}</td><td title={row.node}>{row.type==='subscription' ? subscriptionNode((row.details?.filter ?? {}) as any) ?? '—' : row.node ?? '—'}</td>
            <td><button className="console-row-link" type="button" aria-pressed={row.id===marked}>{row.type==='subscription' ? subscriptionInfo((row.details?.filter ?? {}) as any) ?? '—' : row.info ?? '—'}</button></td>
            <td>{row.type!=='event' && row.end!==undefined ? elapsed(row.end-row.time) : '—'}</td>
          </tr>)}</tbody>
        </table>
        {!shown.length && <p className="console-hint">{rows.length ? 'No entries match the filters.' : 'Waiting for browser operations…'}</p>}
      </div>
      <div className="console-selection">
        {selected && <button className="console-back secondary" type="button" onClick={()=>setMarked(undefined)}>Back to log</button>}
        <LogDetails row={selected}/>
      </div>
    </div>
  </>;
}

type Window = ConsoleState['windows'][number] & {worker:string};
function WindowsPanel({windows}:{windows:Window[]}) {
  const [selected,setSelected]=useState<string>();
  const keyOf=(window:Window)=>window.worker+' '+window.id;
  const current=windows.find(window=>keyOf(window)===selected) ?? windows[0];
  return <div className="console-split">
    <div className="console-table"><table><thead><tr><th>Window</th><th>Identity</th><th>Page</th><th>Subscriptions</th></tr></thead>
      <tbody>{windows.map(window=><tr key={keyOf(window)} data-selected={window===current}>
        <td><button type="button" className="console-row-link" aria-pressed={window===current} onClick={()=>setSelected(keyOf(window))}>{window.id}</button></td>
        <td className="console-id" title={window.identity}>{window.identity ?? '—'}</td>
        <td>{window.path ?? '—'}</td><td>{window.subscriptions.length}</td>
      </tr>)}</tbody></table>
      {!windows.length && <p className="console-hint">No windows connected.</p>}</div>
    {current && <section className="console-details"><h2>{current.id}</h2>
      <p className="console-hint">Acts as <code>{current.identity}</code></p>
      <table><thead><tr><th>Subscription ID</th><th>Status</th><th>Filter</th></tr></thead>
        <tbody>{current.subscriptions.map(subscription=><tr key={subscription.id}>
          <td>{subscription.id}</td><td>{subscription.status}</td><td><pre>{formatJSON(subscription.filter)}</pre></td>
        </tr>)}</tbody></table>
      {!current.subscriptions.length && <p className="console-hint">No subscriptions.</p>}
    </section>}
  </div>;
}

function TerminalsPanel({terminals}:{terminals:ConsoleState['terminals']}) {
  return <div className="console-table">
    <table><thead><tr>{['Connection','Identity','Initiator','Owner','Node','Command or method','Status'].map(label=><th key={label}>{label}</th>)}</tr></thead>
      <tbody>{terminals.map(terminal=><tr key={terminal.identity+' '+terminal.id}><td>{terminal.id}</td><td className="console-id">{terminal.identity ?? '—'}</td><td>{terminal.initiator}</td>
        <td>{terminal.owner ?? '—'}</td><td>{terminal.node ?? '—'}</td><td>{terminal.info}</td><td>{terminal.status}</td></tr>)}</tbody>
    </table>
    {!terminals.length && <p className="console-hint">No active terminal connections.</p>}
  </div>;
}

// Every shared worker (one per identity) reports to the BroadcastChannel; the console pings them and merges their states.
function useConsoleChannel() {
  const [states,setStates]=useState(new Map<string,{state:ConsoleState;seen:number}>());
  const [rows,setRows]=useState<ConsoleRecord[]>([]);
  const [waited,setWaited]=useState(false);
  useEffect(()=>{
    if (typeof BroadcastChannel==='undefined') { setWaited(true); return; }
    const channel=new BroadcastChannel(consoleChannel);
    channel.onmessage=({data}:MessageEvent<ConsoleMessage>)=>{
      if (data.type==='console.state') setStates(previous=>new Map(previous).set(data.state.worker,{state:data.state,seen:Date.now()}));
      else if (data.type==='console.closed') setStates(previous=>{ const next=new Map(previous); next.delete(data.worker); return next; });
      else if (data.type==='console.record') setRows(current=>upsertLog(current,data.record));
    };
    const ping=()=>{
      channel.postMessage({type:'console.ping'});
      // A worker that missed three pings is gone (closed without saying so).
      setStates(previous=>{
        const stale=[...previous].filter(([,entry])=>Date.now()-entry.seen>10_000);
        if (!stale.length) return previous;
        const next=new Map(previous);
        for (const [worker] of stale) next.delete(worker);
        return next;
      });
    };
    ping();
    const timer=setInterval(ping,3000);
    const waiting=setTimeout(()=>setWaited(true),3000);
    return ()=>{clearInterval(timer);clearTimeout(waiting);channel.close();};
  },[]);
  const merged=useMemo(()=>mergeStates(new Map([...states].map(([worker,entry])=>[worker,entry.state]))),[states]);
  return {merged,rows,setRows,waited};
}

export function DebugConsole({initial,refresh,feedback}:{initial:Tab;refresh:()=>Promise<void>;feedback:Feedback}) {
  const [tab,setTab]=useState(initial);
  const {merged,rows,setRows,waited}=useConsoleChannel();
  const workers=merged.workers.length;
  const windows=merged.workers.flatMap(state=>state.windows.map(window=>({...window,identity:window.identity ?? state.identity,worker:state.worker})));
  return <div className="debug-console">
    <header className="console-header"><h1>Console</h1>
      <div aria-live="polite"><span>Workers <b>{workers ? workers : waited ? 'None' : 'Looking…'}</b></span>
        <span>pappai <b>{workers ? merged.connected + ' of ' + workers + ' connected' : '—'}</b></span>
        <span>{windows.length} windows</span><span>{merged.terminals.length} terminal connections</span>
      </div>
    </header>
    {waited && !workers && <p className="console-hint">No workspace tab is open. Each identity used by open tabs has its own worker; they appear here.</p>}
    <div role="tablist" aria-label="Console views" className="console-tabs" onKeyDown={event=>{
      const current=tabs.indexOf(tab);
      const next=event.key==='ArrowRight' ? (current+1)%tabs.length : event.key==='ArrowLeft' ? (current+tabs.length-1)%tabs.length
        : event.key==='Home' ? 0 : event.key==='End' ? tabs.length-1 : -1;
      if (next<0) return;
      event.preventDefault();
      setTab(tabs[next]);
      document.getElementById(tabId(tabs[next]))?.focus();
    }}>{tabs.map(name=><button type="button" key={name} id={tabId(name)} role="tab" aria-selected={tab===name}
      aria-controls={tabId(name)+'-panel'} tabIndex={tab===name ? 0 : -1} onClick={()=>setTab(name)}>{name}</button>)}</div>
    {tabs.map(name=><section key={name} id={tabId(name)+'-panel'} role="tabpanel" aria-labelledby={tabId(name)} hidden={tab!==name}>
      {name==='Log' ? <LogPanel rows={rows} clear={()=>setRows([])}/> :
        name==='Windows' ? <WindowsPanel windows={windows}/> :
        name==='Terminals' ? <TerminalsPanel terminals={merged.terminals}/> :
        <RpcForm refresh={refresh} feedback={feedback}/>}
    </section>)}
  </div>;
}
