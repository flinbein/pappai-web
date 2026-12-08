import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from './api';
import { Action, field, Form, Submit } from './controls';

function Variable({name, value, save, feedback}: {
  name: string; value: string; save?: (value: string | null) => Promise<void>; feedback: (message: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return <tr>
    <th scope="row"><code>{name}</code></th>
    <td>{save ? <input aria-label={name} value={draft} onChange={event=>setDraft(event.target.value)}/> : value}</td>
    {save && <td>
      <div className="app-actions">
        <Action disabled={draft === value} feedback={feedback} run={()=>save(draft)} aria-label={'Save '+name}>Save</Action>
        <Action className="secondary" feedback={feedback} run={()=>save(null)} aria-label={'Remove '+name}>Remove</Action>
      </div>
    </td>}
  </tr>;
}

export function UserEnv({id, getVersion, setVersion, updated}: {
  id: string; getVersion: string; setVersion?: string; updated: () => Promise<void>;
}) {
  const [env,setEnv] = useState<Record<string,string>>();
  const [message,setMessage] = useState('');
  const list = useCallback(()=>call<{env:Record<string,string>}>(id,'$.user.env.list',{},getVersion), [id,getVersion]);
  useEffect(()=>{
    let active=true;
    void list().then(result=>{if(active)setEnv(result.env);}, reason=>{if(active)setMessage(errorMessage(reason));});
    return ()=>{active=false;};
  },[list]);
  async function save(key: string, value: string | null) {
    await call(id,'$.user.env.set',{key,value},setVersion);
    setEnv((await list()).env);
    await updated();
  }
  return <section><h2>Terminal environment</h2><p>Changes apply to new shell terminals.</p>
    <table className="overview-environment" aria-label="Terminal environment">
      <thead><tr><th scope="col">Variable</th><th scope="col">Value</th>{setVersion && <th scope="col">Actions</th>}</tr></thead>
      <tbody>{Object.entries(env ?? {}).map(([name,value])=><Variable key={JSON.stringify([name,value])} name={name}
        value={value} save={setVersion ? next=>save(name,next) : undefined} feedback={setMessage}/>)}</tbody>
    </table>
    {setVersion && <Form id="env-new" feedback={setMessage} submit={async form=>{
      const key=field(form,'key').trim();
      if (Object.hasOwn(env ?? {},key)) throw Error('This variable already exists.');
      await save(key,field(form,'value'));
      form.reset();
    }}>
      <label>Variable name<input name="key" pattern="(?!PAPPAI_)[A-Za-z_][A-Za-z0-9_]*" required/></label>
      <label>Value<input name="value"/></label>
      <Submit disabled={!env}>Add variable</Submit>
    </Form>}
    <p role="status">{message}</p>
  </section>;
}
