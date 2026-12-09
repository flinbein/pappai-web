import {useEffect,useState} from 'react';
import {call,errorMessage,type DirectoryNode} from './api';
import {Form,Submit} from './controls';

export interface Pair {configuration:string; runner:string}
export interface Option {
  label?:string; type?:string; values?:string[]; default?:string; value?:string;
  declared:boolean; required:boolean; set:boolean; secret:boolean; invalid:boolean;
}
export type Options=Record<string,Option>;
export function optionsNeedingAttention(options: Options) {
  return Object.values(options).filter(field => field.declared && (field.invalid || field.required && !field.set)).length;
}
export async function preferTemplateRunner(id:string,runner:string) {
  const [{pairs},{selected}]=await Promise.all([call<{pairs:Pair[]}>(id,'$.app.runnerConfiguration.list'),
    call<{selected:Pair|null}>(id,'$.app.runnerConfiguration.get')]);
  if (selected && pairs.some(p=>p.runner===selected.runner && p.configuration===selected.configuration)) return;
  const matches=pairs.filter(p=>p.runner===runner);
  if(matches.length===1) await call(id,'$.app.runnerConfiguration.set',matches[0]);
}
export function OptionsEditor({id,options,saved}:{id:string;options:Options;saved:()=>void}) {
  const [draft,setDraft]=useState<Record<string,string|null>>({});
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  function edit(key:string,value:string|null) {setDraft(old=>({...old,[key]:value}));setMessage('');}
  return <section><h2>Options</h2><Form id="app-options" feedback={setMessage} submit={async()=>{
    setBusy(true);
    try {
      const entries=Object.entries(draft);
      await call(id,'$.app.options.update',{set:Object.fromEntries(entries.filter(([,v])=>v!==null)),remove:entries.filter(([,v])=>v===null).map(([k])=>k)});
      setDraft({});setMessage('Changes saved.');saved();
    } finally {setBusy(false);}
  }}><fieldset disabled={busy}>{Object.entries(options).map(([key,option])=>{
    const dirty=Object.hasOwn(draft,key);
    const chosen=dirty?draft[key]:undefined;
    const value=chosen===null ? option.default??'' : chosen??(option.secret?'':option.value??'');
    const valueIndex=option.values?.indexOf(value)??-1;
    return <div key={key} className="option-row"><label>{option.label||key}{option.required?' (required)':''}
      {option.values && !option.secret ? <select value={dirty || option.value!==undefined ? valueIndex : -1} onChange={e=>edit(key,option.values![Number(e.target.value)])}>
        <option disabled value={-1}>Choose value</option>{option.values.map((v,i)=><option key={v} value={i}>{v||'(empty)'}</option>)}
      </select>:<input type={option.secret?'password':'text'} autoComplete="off" value={value} disabled={!option.declared}
        placeholder={option.secret && option.set?'Saved secret':''} onChange={e=>edit(key,e.target.value)}/>}</label>
      <small>{chosen===null ? 'Will clear saved value' : dirty ? 'Edited' : option.invalid?'Invalid saved value':option.set?'Value set':option.default!==undefined?'Using default':'Unset'}</small>
      {(option.set || dirty) && <button className="secondary" type="button" onClick={()=>edit(key,null)}>{option.default===undefined?'Clear value':'Use default'}</button>}
    </div>;
  })}</fieldset>{!Object.keys(options).length && <p>No options declared.</p>}
    <Submit disabled={!Object.keys(draft).length}>Save changes</Submit></Form><p role="status">{message}</p></section>;
}
export function AppConfiguration({id,nodes,profile,onChange,revision}:{
  id:string;nodes:DirectoryNode[];profile?:string;onChange:()=>Promise<void>;revision:number;
}) {
  const [pairs,setPairs]=useState<Pair[]>([]);
  const [choice,setChoice]=useState('');
  const [message,setMessage]=useState('');
  useEffect(()=>{
    let current=true;
    Promise.all([call<{pairs:Pair[]}>(id,'$.app.runnerConfiguration.list'),call<{selected:Pair|null}>(id,'$.app.runnerConfiguration.get')])
      .then(([list,{selected}])=>{
        if(!current)return;
        setPairs(list.pairs);const index=list.pairs.findIndex(p=>p.runner===selected?.runner && p.configuration===selected.configuration);
        setChoice(index<0?'':String(index));
      }).catch(e=>{if(current)setMessage(errorMessage(e));});
    return ()=>{current=false;};
  },[id,revision]);
  return <section><Form id="runner-configuration" feedback={setMessage} submit={async()=>{
    await call(id,'$.app.runnerConfiguration.set',pairs[Number(choice)]);await onChange();
  }}><label>Configuration and runner<select value={choice} onChange={e=>setChoice(e.target.value)}>
    <option value="">{pairs.length?'Select a configuration':'No compatible runner'}</option>
    {pairs.map((p,i)=><option key={i} value={i}>{p.configuration} · {p.runner}</option>)}
  </select></label><Submit disabled={!choice}>Apply selection</Submit></Form>
  <Form id="app-profile" feedback={setMessage} submit={async form=>{
    await call(id,'$.app.profile.set',{profile:new FormData(form).get('profile')||null});await onChange();
  }}><label>Authentication profile<select key={profile??''} name="profile" defaultValue={profile??''}>
    <option value="">None</option>{profile && !nodes.some(n=>n.id===profile) && <option>{profile}</option>}
    {nodes.filter(n=>n.type==='profile').map(n=><option key={n.id} value={n.id}>{n.name} · {n.id}</option>)}
    </select></label><Submit>Save profile</Submit></Form><p role="status">{message}</p></section>;
}
