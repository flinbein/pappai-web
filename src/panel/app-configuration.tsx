import {useEffect, useState} from 'react';
import {call, errorMessage, type DirectoryNode} from './api';
import {Form, Submit} from './controls';

interface Pair {configuration:string; runner:string}
interface Option {
  label?:string; type?:string; values?:string[]; default?:string; value?:string;
  required?:boolean; set?:boolean; secret?:boolean; invalid?:boolean;
}
function OptionEditor({id, name, option, saved}: {id:string; name:string; option:Option; saved:()=>void}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  return <Form id={'option-' + name} feedback={setError} submit={async form => {
    const reset = form.dataset.operation === 'unset';
    if (reset) await call(id, '$.app.options.unset', {keys:[name]});
    else await call(id, '$.app.options.set', {values:{[name]:value}});
    setValue(''); saved();
  }}>
    <label>{option.label || name}{option.required && ' (required)'}
      {option.values ? <select value={value} onChange={e => setValue(e.target.value)}>
        <option value="">Choose value</option>{option.values.filter(Boolean).map(v => <option key={v}>{v}</option>)}
      </select> : <input type={option.secret ? 'password' : 'text'} autoComplete="off" value={value}
        placeholder={option.secret ? undefined : option.value ?? option.default} onChange={e => setValue(e.target.value)}/>}
    </label>
    <small>{option.invalid ? 'Invalid saved value' : option.set ? 'Value set' : option.default !== undefined ? 'Using default' : 'Unset'}</small>
    <button type="submit" onClick={e => {e.currentTarget.form!.dataset.operation = 'set';}}>Save value</button>
    {option.set && <button type="submit" onClick={e => {e.currentTarget.form!.dataset.operation = 'unset';}}>Clear value</button>}
    <span role="status">{error}</span>
  </Form>;
}
export function AppConfiguration({id,nodes,profile,onChange}: {
  id:string; nodes: DirectoryNode[]; profile?:string; onChange:()=>Promise<void>;
}) {
  const [pairs,setPairs] = useState<Pair[]>([]);
  const [choice,setChoice] = useState('');
  const [options,setOptions] = useState<Record<string,Option>>({});
  const [revision,setRevision] = useState(0);
  const [message,setMessage] = useState('');
  useEffect(() => {
    let current = true;
    Promise.all([
      call<{pairs:Pair[]}>(id,'$.app.runnerConfiguration.list'),
      call<{selected:Pair|null}>(id,'$.app.runnerConfiguration.get'),
    ]).then(([list,{selected}]) => {
      if (!current) return;
      setPairs(list.pairs);
      const index = selected ? list.pairs.findIndex(p => p.runner === selected.runner && p.configuration === selected.configuration) : -1;
      setChoice(index < 0 ? '' : String(index));
    }).catch(e => {if (current) setMessage(errorMessage(e));});
    call<{options:Record<string,Option>}>(id,'$.app.options.get').then(result => {if (current) setOptions(result.options);})
      .catch(e => {if (current) setMessage(errorMessage(e));});
    return () => {current = false;};
  }, [id,revision]);
  return <section><h3>Execution</h3>
    <Form id="runner-configuration" feedback={setMessage} submit={async () => {
      await call(id,'$.app.runnerConfiguration.set',pairs[Number(choice)]);
      await onChange(); setRevision(n => n+1);
    }}><label>Configuration and runner<select value={choice} onChange={e => setChoice(e.target.value)}>
      <option value="">{pairs.length ? 'Select a configuration' : 'No compatible runner'}</option>
      {pairs.map((p,i) => <option key={i} value={i}>{p.configuration} · {p.runner}</option>)}
    </select></label><Submit disabled={!choice}>Apply selection</Submit></Form>
    <Form id="app-profile" feedback={setMessage} submit={async form => {
      await call(id,'$.app.profile.set',{profile:new FormData(form).get('profile') || null});
      await onChange();
    }}><label>Authentication profile<select key={profile ?? ''} name="profile" defaultValue={profile ?? ''}>
      <option value="">None</option>
      {profile && !nodes.some(n => n.id === profile) && <option>{profile}</option>}
      {nodes.filter(n => n.type === 'profile').map(n => <option key={n.id} value={n.id}>{n.name} · {n.id}</option>)}
    </select></label><Submit>Save profile</Submit></Form>
    {Object.entries(options).map(([name,option]) => <OptionEditor key={name} id={id} name={name} option={option} saved={() => setRevision(n=>n+1)}/>)}
    <p role="status">{message}</p>
  </section>;
}
