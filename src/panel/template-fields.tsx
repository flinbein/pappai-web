import {formatJSON} from './api';
import {onlyEmptyObject} from '../terminal/launch-input';
import {SchemaInput} from './schema-input';
import {ServerPath} from './server-path';
import {EnvDraft,JsonDraft,validate,visible,type Data,type Element} from './template-data';

interface FieldProps {field:Element; value:unknown; scope:Data; path:string; change:(value:unknown)=>void; user:string}
export function Fields({elements,data,change,user,path=''}:{elements:Element[];data:Data;change:(value:Data)=>void;user:string;path?:string}) {
  function update(key:string,value:unknown) {
    const next={...data,[key]:value};
    for(const field of elements) {
      if(!field.key || !field.choices || !visible(field.visibleWhen,next)) continue;
      const allowed=field.choices.filter(choice=>visible(choice.visibleWhen,next));
      if(allowed.length && !allowed.some(choice=>choice.value===next[field.key!])) next[field.key]=allowed[0].value;
    }
    change(next);
  }
  return <>{elements.map((field,index)=>visible(field.visibleWhen,data) &&
    <Field key={field.key??index} path={field.key?path+'/'+field.key.replaceAll('~','~0').replaceAll('/','~1'):path} field={field} value={field.key?data[field.key]:undefined} scope={data}
      user={user} change={value=>field.key && update(field.key,value)}/>)}</>;
}
function Field(props:FieldProps) {
  if (props.field.type==='json' && onlyEmptyObject(props.field.schema)) return null;
  return <div data-field-path={props.path}><FieldControl {...props}/></div>;
}
function FieldControl({field,value,scope,change,user,path}:FieldProps) {
  const label=field.label??field.key??'Value';
  const text=typeof value==='string'?value:'';
  const description=field.description && <small>{field.description}</small>;
  switch(field.type) {
    case 'paragraph': return <p className={field.level==='warning'?'template-warning':undefined}>{field.text}</p>;
    case 'block': case 'object': return <fieldset>{field.label && <legend>{field.label}</legend>}
      <Fields elements={field.elements??[]} path={path} user={user} data={(value??{}) as Data} change={change}/>{description}</fieldset>;
    case 'array': {
      const items=Array.isArray(value)?value:[];
      const item=field.item??{type:'text'};
      return <fieldset><legend>{label}</legend>{description}{items.map((entry,i)=><div className="array-item" key={i}>
        <Field field={item} path={path+'/'+i} value={entry} user={user} scope={scope} change={v=>change(items.map((old,j)=>i===j?v:old))}/>
        <button type="button" className="secondary" onClick={()=>change(items.filter((_,j)=>i!==j))}>Remove</button></div>)}
        <button type="button" className="secondary" onClick={()=>change([...items,structuredClone(field.newItem??(item.type==='object'?{}:''))])}>{field.addLabel??'Add item'}</button></fieldset>;
    }
    case 'command': {
      const command=(value??{}) as {command?:string;args?:string[]};
      return <fieldset><legend>{label}</legend><label>Command<input value={command.command??''} required={field.required}
        onChange={e=>change({...command,command:e.target.value})}/></label>
        <Field path={path+'/args'} field={{type:'array',label:'Arguments',addLabel:'Add argument',item:{type:'text',label:'Argument'},newItem:''}}
          scope={scope} value={command.args??[]} user={user} change={args=>change({...command,args})}/>{description}</fieldset>;
    }
    case 'env': {
      const rows=value instanceof EnvDraft ? value.rows : Object.entries((value??{}) as Data).map(([key,v])=>
        ({key,secret:typeof v==='object',value:typeof v==='string'?v:String((v as Data)?.secret??'')}));
      return <fieldset><legend>{label}</legend>{description}{rows.map((row,i)=>{
        function replace(patch:Partial<typeof row>) {change(new EnvDraft(rows.map((r,j)=>i===j?{...r,...patch}:r)));}
        return <div key={i} className="array-item" data-field-path={path+'/'+row.key.replaceAll('~','~0').replaceAll('/','~1')}><label>Name<input value={row.key} onChange={e=>replace({key:e.target.value})}/></label>
          <label>{row.secret?'Secret name':'Value'}<input value={row.value} placeholder={row.secret?'Secret name':'Value'} onChange={e=>replace({value:e.target.value})}/></label>
          <label><input type="checkbox" checked={row.secret} onChange={e=>replace({secret:e.target.checked,value:''})}/> Secret</label>
          <button className="secondary" type="button" onClick={()=>change(new EnvDraft(rows.filter((_,j)=>i!==j)))}>Remove</button></div>;
      })}<button type="button" className="secondary" onClick={()=>change(new EnvDraft([...rows,{key:'',value:'',secret:false}]))}>Add variable</button></fieldset>;
    }
    case 'checkbox':return <label><input type="checkbox" checked={value===true} onChange={e=>change(e.target.checked)}/> {label}{description}</label>;
    case 'select': {
      const options=(field.choices??[]).filter(c=>visible(c.visibleWhen,scope));
      const index=options.findIndex(c=>c.value===value);
      return <label>{label}<select value={index} onChange={e=>change(options[Number(e.target.value)].value)}>
        {index<0 && <option value={-1}>Choose a value</option>}{options.map((c,i)=><option key={i} value={i}>{c.label??String(c.value)}</option>)}</select>{description}</label>;
    }
    case 'json': {
      let issue='';
      if(typeof field.schema==='string' && value instanceof JsonDraft && value.text.trim()) {
        try {validate(field.schema,JSON.parse(value.text),label);}
        catch(e){issue=e instanceof SyntaxError?'Enter valid JSON.':String(e);}
      }
      return <><SchemaInput label={label} schema={field.schema} value={value instanceof JsonDraft?value.text:formatJSON(value)}
        emptyAllowed={!field.required} change={s=>change(new JsonDraft(s))}/>{description}{issue && <small role="alert">{issue}</small>}</>;
    }
    case 'path':case 'directory':case 'file':return <><ServerPath label={label} value={text} change={change} user={user} directory={field.type==='directory'} filters={field.filters}/>{description}</>;
    case 'textarea':return <label>{label}<textarea rows={6} value={text} required={field.required} onChange={e=>change(e.target.value)}/>{description}</label>;
    case 'number':case 'integer':return <label>{label}<input type="number" value={typeof value==='number'?value:''} required={field.required}
      step={field.type==='number' ? 'any' : 1} min={field.minimum} max={field.maximum} onChange={e=>change(e.target.value===''?undefined:e.target.valueAsNumber)}/>{description}</label>;
    case 'text':case 'string':return <label>{label}<input value={text} placeholder={field.placeholder} required={field.required} onChange={e=>change(e.target.value)}/>{description}</label>;
    default:return <p role="alert">Unsupported field type: {field.type}</p>;
  }
}
