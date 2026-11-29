import {useEffect,useState} from 'react';
import {call,errorMessage} from './api';
import {Action,Form,Submit} from './controls';

function Variable({id,name,value,refresh,feedback}:{id:string;name:string;value:string;refresh:()=>Promise<void>;feedback:(s:string)=>void}) {
  const [draft,setDraft]=useState(value);
  return <Form id={'env-'+name} feedback={feedback} submit={async()=>{
    await call(id,'$.user.env.set',{key:name,value:draft});await refresh();
  }}><label>{name}<input value={draft} onChange={e=>setDraft(e.target.value)}/></label>
  <div className="app-actions"><Submit>Save</Submit><Action className="secondary" feedback={feedback} run={async()=>{
    await call(id,'$.user.env.set',{key:name,value:null});await refresh();
  }}>Remove</Action></div></Form>;
}
export function UserEnv({id}:{id:string}) {
  const [env,setEnv]=useState<Record<string,string>>({});
  const [message,setMessage]=useState('');
  const list=()=>call<{env:Record<string,string>}>(id,'$.user.env.list');
  async function refresh(){setEnv((await list()).env);}
  useEffect(()=>{
    let active=true;
    list().then(r=>{if(active)setEnv(r.env);}).catch(e=>{if(active)setMessage(errorMessage(e));});
    return ()=>{active=false;};
  },[id]);
  return <section><h2>Terminal environment</h2><p>Changes apply to new shell terminals.</p>
    {Object.entries(env).map(([name,value])=><Variable key={name+':'+value} id={id} name={name} value={value} refresh={refresh} feedback={setMessage}/>)}
    <Form id="env-new" feedback={setMessage} submit={async form=>{
      const fields=new FormData(form), key=String(fields.get('key'));
      if(Object.hasOwn(env,key)) throw Error('This variable already exists.');
      await call(id,'$.user.env.set',{key,value:fields.get('value')});await refresh();form.reset();
    }}><label>Variable name<input name="key" required/></label><label>Value<input name="value"/></label><Submit>Add variable</Submit></Form>
    <p role="status">{message}</p></section>;
}
