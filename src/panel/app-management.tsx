import {useCallback,useEffect,useMemo,useState} from 'react';
import {AppConfiguration,type Options} from './app-configuration';
import {call,errorMessage,getCatalog,statusLabel,type Catalog,type DirectoryNode,type Status} from './api';
import {Action,useMounted,type Feedback} from './controls';
import {NodeActionLink,type NodeNavigation} from './node-action-link';
import {snapshotReader} from './refresh-snapshot';
import {usePappaiEvent} from './use-pappai-event';
import type {Template} from './app-manifest';

interface AppState {profile?:string;lastIssue:string|null;manifestChanged:boolean}
interface Pool {limit:number|null;active:number;queued:number;restarting:boolean}
interface Props {
  nodes:DirectoryNode[];id:string;status?:Status;changeLifecycle?:(command:'start'|'stop')=>Promise<void>;
  onCatalog:(catalog:Catalog)=>void;feedback:Feedback;refresh:()=>Promise<void>;navigation:NodeNavigation;
  revision:number;templates:Template[];options?:Options;
}
export function AppManagement({id,nodes,status,changeLifecycle,onCatalog,feedback,refresh,navigation,revision,templates,options}:Props) {
  const [state,setState]=useState<AppState>();
  const [pool,setPool]=useState<Pool>();
  const mounted=useMounted();
  const readState=useMemo(()=>snapshotReader(()=>Promise.all([
    call<AppState>(id,'$.app.get'),call<Pool>(id,'$.app.executors.get'),
  ]),([appState,executors])=>{if(mounted.current){setState(appState);setPool(executors);}}),[id,mounted]);
  const synchronize=useCallback(()=>{
    void readState().catch(error=>{if(mounted.current)feedback(errorMessage(error));});
  },[readState,mounted,feedback]);
  usePappaiEvent({node:id,events:['$.lifecycle.statusChanged','$.app.restarted','$.app.lastIssueChanged']},
    synchronize,{onSubscribed:synchronize,onError:synchronize});
  useEffect(synchronize,[revision,synchronize]);
  async function restart(){await call(id,'$.app.restart');if(mounted.current)await Promise.all([readState(),refresh()]);}
  const count=options && Object.values(options).filter(field=>field.declared && (field.invalid || field.required && !field.set)).length;
  return <section id="app-management"><h2>APP status</h2><dl className="app-state">
    <div><dt>Status</dt><dd id="app-status">{status && statusLabel[status]}</dd></div>
    <div><dt>Slots in use</dt><dd id="app-active">{pool && (pool.limit===null?pool.active:pool.active+' / '+pool.limit)}</dd></div>
    <div><dt>Queued</dt><dd id="app-queued">{pool?.queued}</dd></div></dl>
    <p id="app-issue" hidden={!state?.lastIssue}>{state?.lastIssue}</p><div className="app-actions">
    {changeLifecycle && <><Action id="app-start" disabled={status==='working'||status==='stopping'} feedback={feedback} run={()=>changeLifecycle('start')}>Start</Action>
    <Action id="app-stop" className="secondary" disabled={status==='stopped'||status==='stopping'} feedback={feedback} run={()=>changeLifecycle('stop')}>Stop</Action></>}
    <Action id="app-restart" className="secondary" disabled={status!=='working'||pool?.restarting} feedback={feedback} run={restart}>Restart</Action>
    <Action id="app-refresh" className="secondary" feedback={feedback} run={async()=>{await readState();await refresh();}}>Refresh status</Action></div>
    <p id="manifest-changed" hidden={!state?.manifestChanged}>The new manifest will take effect when the persistent process exits.</p>
    <details id="manifest-details"><summary>Manifest</summary><ul className="action-list">
    <li><NodeActionLink {...navigation} path="manifest/file">From file</NodeActionLink></li>
    <li><NodeActionLink {...navigation} path="manifest/json">Custom JSON</NodeActionLink></li>
    {templates.map(t=><li key={JSON.stringify([t.runner,t.template])}><NodeActionLink {...navigation}
      path={['template',encodeURIComponent(t.runner),encodeURIComponent(t.template)].join('/')}>{t.name} · {t.runner}</NodeActionLink></li>)}</ul></details>
    <NodeActionLink {...navigation} path="options">Options{count!==undefined?' ('+count+')':''}</NodeActionLink>
    <AppConfiguration id={id} revision={revision} nodes={nodes} profile={state?.profile} onChange={async()=>{
      await readState();onCatalog(await getCatalog(id));}}/></section>;
}
