import {useCallback,useEffect,useMemo,useState} from 'react';
import {AppConfiguration,type Options} from './app-configuration';
import {call,errorMessage,statusLabel,type DirectoryNode,type Status} from './api';
import {Action,useMounted,type Feedback} from './controls';
import {NodeActionLink,type NodeNavigation} from './node-action-link';
import {useNodeCatalog} from './node-catalog';
import {snapshotReader} from './refresh-snapshot';
import {usePappaiEvent} from './use-pappai-event';
import type { ManifestSource, Template } from './app-manifest';

interface RunPair {configuration:string;runner:string}
interface AppState {profile?:string;lastIssue:string|null;manifestChanged:boolean;
  selected?:RunPair|null;applied?:RunPair|null;manifestUpdateError?:string|null}
interface Pool {limit?:number|null;active:number;queued:number;restarting:boolean}
interface Props {
  nodes:DirectoryNode[];id:string;status?:Status;changeLifecycle?:(command:'start'|'stop')=>Promise<void>;
  feedback:Feedback;refresh:()=>Promise<void>;navigation:NodeNavigation;
  revision:number;templates:Template[];options?:Options;
}
export function AppManagement({id,nodes,status,changeLifecycle,feedback,refresh,navigation,revision,templates,options}:Props) {
  const {reload}=useNodeCatalog();
  const [state,setState]=useState<AppState>();
  const [pool,setPool]=useState<Pool>();
  const [manifest,setManifest]=useState<ManifestSource>();
  const [configuration,setConfiguration]=useState<string>();
  const mounted=useMounted();
  const readState=useMemo(()=>snapshotReader(()=>Promise.all([
    call<AppState>(id,'$.app.get'),call<Pool>(id,'$.app.executors.get'),
  ]),([appState,executors])=>{if(mounted.current){setState(appState);setPool(executors);}}),[id,mounted]);
  const synchronize=useCallback(()=>{
    void readState().catch(error=>{if(mounted.current)feedback(errorMessage(error));});
  },[readState,mounted,feedback]);
  usePappaiEvent({node:id,events:['$.lifecycle.statusChanged','$.app.restarted','$.app.lastIssueChanged','$.node.contractChanged']},
    synchronize,{onSubscribed:synchronize,onError:synchronize});
  useEffect(synchronize,[revision,synchronize]);
  useEffect(()=>{
    let active=true;
    void call<ManifestSource>(id,'$.app.manifest.get').then(source=>{
      if (active) setManifest(source);
    }).catch(()=>{if (active) setManifest(undefined);});
    void call<{selected:{configuration:string}|null}>(id,'$.app.runnerConfiguration.get').then(result=>{
      if (active) setConfiguration(result.selected?.configuration);
    }).catch(()=>{if (active) setConfiguration(undefined);});
    return ()=>{active=false;};
  },[id,revision]);
  async function restart(){await call(id,'$.app.restart');if(mounted.current)await Promise.all([readState(),refresh()]);}
  const count=options && Object.values(options).filter(field=>field.declared && (field.invalid || field.required && !field.set)).length;
  const origin=configuration && manifest?.templates?.[configuration];
  const templatePath=(template:Template)=>['template',encodeURIComponent(template.runner),encodeURIComponent(template.template)].join('/');
  const currentTemplate=origin ? templates.find(template=>template.runner===origin.runner && template.template===origin.template) : undefined;
  const currentManifest=manifest?.file ? 'manifest/file' : currentTemplate ? templatePath(currentTemplate) : 'manifest/json';
  const differentPair=state?.selected && (state.selected.configuration!==state.applied?.configuration ||
    state.selected.runner!==state.applied.runner);
  return <section id="app-management"><h2>APP status</h2><dl className="app-state">
    <div><dt>Status</dt><dd id="app-status">{status && statusLabel[status]}</dd></div>
    <div><dt>Active executors</dt><dd id="app-active">{pool && (pool.limit==null?pool.active:pool.active+' / '+pool.limit)}</dd></div>
    <div><dt>Queued</dt><dd id="app-queued">{pool?.queued}</dd></div></dl>
    <p id="app-issue" hidden={!state?.lastIssue}>{state?.lastIssue}</p><div className="app-actions">
    {changeLifecycle && <><Action id="app-start" disabled={status==='working'||status==='stopping'} feedback={feedback} run={()=>changeLifecycle('start')}>Start</Action>
    <Action id="app-stop" className="secondary" disabled={status==='stopped'||status==='stopping'} feedback={feedback} run={()=>changeLifecycle('stop')}>Stop</Action></>}
    <Action id="app-restart" className="secondary" disabled={status!=='working'||pool?.restarting} feedback={feedback} run={restart}>Restart</Action>
    <Action id="app-refresh" className="secondary" feedback={feedback} run={async()=>{await readState();await refresh();}}>Refresh status</Action></div>
    <p id="manifest-changed" hidden={!state?.manifestChanged}>Restart the APP to apply the remaining manifest changes.</p>
    {state?.manifestUpdateError && <p role="status">{state.manifestUpdateError}</p>}
    {differentPair && <dl className="app-state">
      <div><dt>Selected</dt><dd>{state.selected?.configuration} · {state.selected?.runner}</dd></div>
      <div><dt>Applied</dt><dd>{state.applied ? state.applied.configuration+' · '+state.applied.runner : '—'}</dd></div>
    </dl>}
    <div id="manifest-details" className="app-actions">
      <label>Manifest <select aria-label="Manifest source" value={currentManifest}
        onChange={event=>navigation.chooseAction(event.target.value)}>
        <option value="manifest/file">{manifest?.file ?? 'From file'}</option>
        <option value="manifest/json">Custom JSON</option>
        {templates.map(template=><option key={templatePath(template)} value={templatePath(template)}>{template.name} · {template.runner}</option>)}
      </select></label>
      <button type="button" className="secondary" aria-label="Edit manifest" title="Edit manifest"
        onClick={()=>navigation.chooseAction(currentManifest)}>⚙️</button>
    </div>
    <NodeActionLink {...navigation} path="options">Options{count!==undefined?' ('+count+')':''}</NodeActionLink>
    <AppConfiguration id={id} revision={revision} nodes={nodes} profile={state?.profile} onChange={async()=>{
      await readState();reload();}}/></section>;
}
