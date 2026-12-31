import {useId,useMemo,useState,type ReactNode} from 'react';
import {inputValidator,onlyEmptyObject} from '../terminal/launch-input';
import {JsonInput} from './json-input';
import {childNode,childPath,childSchema,collectDraft,draftBranchLabels,draftFor,editorKind,equal,propsOf,record,saveDraft,selectBranch,stringify,type Draft,type DraftIssue,type SavedDraft} from './schema-draft';

// Invalid field drafts must also be rejected by callers that submit JSON text.
const incomplete='[';
function textFor(draft:Draft) {
  const {data,issues}=collectDraft(draft);
  return issues.length?incomplete:stringify(data);
}
export function initialSchemaText(schema:unknown,all=true) {
  return editorKind(schema)==='json'?'{}':textFor(draftFor(schema,undefined,{all}));
}
function syntax(text:string):{data:unknown;issues:DraftIssue[]} {
  try {return {data:JSON.parse(text),issues:[]};}
  catch {return {data:undefined,issues:[{path:'#',message:'Enter valid JSON.'}]};}
}
export function readSchemaInput(text:string, schema:unknown) {
  const validate=inputValidator(schema);
  if (onlyEmptyObject(schema,validate)) return {};
  const {data,issues}=syntax(text);
  if (issues.length) throw Error('Invalid JSON. Complete the visible fields or enter valid JSON.');
  const errors=validate(data);
  if (errors.length) throw Error(errors.map(issue=>`${issue.path.replace(/^#/,'') || '/'} ${issue.message}`).join('\n'));
  return data;
}

export interface MethodInputDraft {
  text: string;
  form?: {schema:string; draft:SavedDraft};
}

interface Props {
  id?:string;label:string;value:string|undefined;change(text:string, form?:MethodInputDraft['form']):void;
  saveForm?:boolean; savedForm?:MethodInputDraft['form'];
  schema?:unknown; layout?:unknown; compactJson?:boolean; emptyAllowed?:boolean; seedOptional?:boolean;
  // The layout says more than the schema, from hints: what breaks only the layout is a warning.
  hinted?:boolean;
  afterInput?:(preview:unknown)=>ReactNode;
}
export function SchemaInput(props:Props) {
  const fixed=useMemo(()=>onlyEmptyObject(props.schema),[props.schema]);
  return fixed ? props.afterInput?.({}) ?? null : <EditableSchemaInput {...props}/>;
}

function EditableSchemaInput({id,label,value,change,schema,layout=schema,compactJson=false,emptyAllowed=false,seedOptional=true,hinted=false,saveForm=false,savedForm,afterInput}:Props) {
  // An equal schema in a new object (a method's schema from the catalog, then from its documentation) keeps the form:
  // a new root would replace every input, losing what was typed meanwhile.
  const layoutKey=typeof layout==='string'?'':stringify(layout);
  const editorSchema=useMemo(()=>typeof layout==='string'?undefined:layout,[layoutKey]);
  const supportsForm=editorKind(editorSchema)!=='json';
  const schemaKey=useMemo(()=>saveForm?stringify(editorSchema):'', [editorSchema,saveForm]);
  const [mode,setMode]=useState<'form'|'json'>('form');
  const [draft,setDraft]=useState<{schema:unknown;text:string;root:Draft}>();
  const initial=useMemo(()=>value ?? initialSchemaText(editorSchema,seedOptional),[value,editorSchema,seedOptional]);
  const parsed=useMemo(()=>syntax(initial),[initial]);
  const root=useMemo(()=>{
    if (!supportsForm) return undefined;
    if (draft && draft.schema===editorSchema && draft.text===initial) return draft.root;
    if (savedForm?.schema===schemaKey) {
      try {return draftFor(editorSchema,undefined,{all:seedOptional,saved:savedForm.draft});}
      catch { /* Fall back to the saved JSON text. */ }
    }
    if (value===undefined || emptyAllowed && !initial.trim()) return draftFor(editorSchema,undefined,{all:seedOptional});
    if (parsed.issues.length) return undefined;
    return draftFor(editorSchema,parsed.data,{all:seedOptional});
  },[supportsForm,draft,editorSchema,initial,value,emptyAllowed,parsed,seedOptional,savedForm,schemaKey]);
  const validating=useMemo(()=>inputValidator(typeof schema==='string'?undefined:schema),[schema]);
  const advising=useMemo(()=>hinted?inputValidator(editorSchema):()=>[],[hinted,editorSchema]);
  const inForm=mode==='form' && root!==undefined;
  const draftResult=inForm?collectDraft(root):undefined;
  const formResult=draftResult??parsed;
  const issues:DraftIssue[]=emptyAllowed && !initial.trim() ? [] : formResult.issues.length ? formResult.issues : validating(formResult.data);
  if (!issues.length && formResult.data!==undefined) issues.push(...advising(formResult.data).map(issue=>({...issue,warning:true})));
  const raw=initial===incomplete && root ? '' : initial;
  function update(root:Draft) {
    const text=textFor(root);
    setDraft({schema:editorSchema,text,root});
    change(text,saveForm?{schema:schemaKey,draft:saveDraft(root)}:undefined);
  }
  function editJson(text:string) {
    setMode('json');setDraft(undefined);change(text);
  }
  return <><div className="schema-input">
    {supportsForm && <div className="schema-heading">
      <strong>{label}</strong>
      <div role="group" aria-label={`${label} editing mode`}>
        <button type="button" className="secondary" aria-pressed={inForm} disabled={!root} onClick={()=>setMode('form')}>Form</button>
        <button type="button" className="secondary" aria-pressed={!inForm} onClick={()=>setMode('json')}>JSON</button>
      </div>
    </div>}
    {inForm ? <Editor key={root.id} node={root} label={label} path="#" root issues={issues} change={update} all={seedOptional}/> :
      compactJson ? <label>{!supportsForm && label}<textarea id={id} aria-label={label} rows={5} spellCheck={false}
        autoCapitalize="off" value={raw} onChange={event=>editJson(event.target.value)}/></label> :
        <JsonInput label={label} value={raw} change={editJson}/>}
    {!inForm && issues.length>0 && <ul className="schema-errors">{issues.map((issue,index)=><li key={index} className={issue.warning?'schema-warning':undefined}>{issue.path.replace(/^#/,'') || '/'} {issue.message}</li>)}</ul>}
  </div>{afterInput?.(draftResult?draftResult.preview:parsed.data)}</>;
}

function fieldName(schema:unknown,name:string) {
  return record(schema) && typeof schema.title==='string' && schema.title ? schema.title : name;
}
function rangeOf(schema:unknown,key:string,defaultValue:number) {
  return record(schema) && typeof schema[key]==='number'?schema[key]:defaultValue;
}
interface EditorProps {
  node:Draft;label:string;path:string;issues:DraftIssue[];change(node:Draft):void;
  root?:boolean;required?:boolean;remove?:()=>void;removeDisabled?:boolean;all:boolean;newItem?:boolean;
}
function Editor({node,label,path,issues,change,root,required,remove,removeDisabled,all,newItem}:EditorProps) {
  const id=useId();
  const [open,setOpen]=useState(Boolean(required || newItem));
  const [lastItem,setLastItem]=useState<number>();
  const [removedFields]=useState(()=>new Map<string,Draft>());
  const spec=record(node.schema)?node.schema:{};
  const description=typeof spec.description==='string'?spec.description:undefined;
  const title=<>{label}{required && <span className="schema-required" title="Required"> *</span>}</>;
  const exact=issues.filter(issue=>issue.path===path);
  const descendants=issues.filter(issue=>issue.path.startsWith(path+'/'));
  const unnamed=descendants.filter(issue=>{
    if (node.kind==='object') return !node.fields.some(field=>issue.path===childPath(path,field.name) || issue.path.startsWith(childPath(path,field.name)+'/'));
    if (node.kind==='array') return !node.items.some((_,i)=>issue.path===childPath(path,i) || issue.path.startsWith(childPath(path,i)+'/'));
    return true;
  });
  const errors=[...exact,...unnamed].map((issue,i)=><small key={i} className={issue.warning?'schema-error schema-warning':'schema-error'}>{issue.path!==path && issue.path.replace(path,'')+' '}{issue.message}</small>);
  const removeButton=remove && <button className="secondary schema-remove" type="button" title={`Remove ${label}`} aria-label={`Remove ${label}`}
    disabled={removeDisabled} onClick={remove}>×</button>;
  if (node.kind==='anyOf' || node.kind==='oneOf') {
    const labels=draftBranchLabels(node);
    return <>
      <div className="schema-row" data-field-path={path.slice(1)}>
        <label htmlFor={id} title={description}>{title}</label>
        <select id={id} aria-label={`${label} variant`} value={node.selected}
          onChange={event=>change(selectBranch(node,Number(event.target.value),all))}>
          {(node.selected===-1 || node.previous.has(-1)) && <option value={-1}>JSON value</option>}
          {labels.map((text,index)=><option key={index} value={index}>{text}</option>)}
        </select>
        {removeButton}
      </div>
      <div className="schema-group-body">
        <Editor key={node.value.id} node={node.value} label={labels[node.selected] ?? 'JSON value'} path={path} root issues={issues} all={all}
          change={value=>change({...node,value})}/>
      </div>
    </>;
  }
  if (node.kind==='object' || node.kind==='array') {
    let body:ReactNode;
    let summary:string;
    if (node.kind==='object') {
      const object=node;
      body=<>{object.fields.map((field,index)=><Editor key={field.value.id} node={field.value} label={fieldName(field.value.schema,field.name)}
        path={childPath(path,field.name)} issues={issues} required={field.required} all={all}
        remove={field.required?undefined:()=>{
          if (Object.hasOwn(propsOf(object.schema),field.name)) removedFields.set(field.name,field.value);
          change({...object,fields:object.fields.filter((_,i)=>i!==index)});
        }}
        change={value=>change({...object,fields:object.fields.map((old,i)=>i===index?{...old,value}:old)})}/>)}
        <AddField node={object} change={change} all={all} previous={removedFields}/></>;
      const name=object.fields.find(field=>field.name==='name')?.value;
      summary=name?.kind==='string' && name.value?String(name.value):`${object.fields.length} ${object.fields.length===1?'field':'fields'}`;
    } else {
      const array=node;
      const min=rangeOf(node.schema,'minItems',0),max=rangeOf(node.schema,'maxItems',Infinity);
      body=<>{array.items.map((item,index)=><Editor key={item.id} node={item} label={`Item ${index+1}`} newItem={item.id===lastItem}
        path={childPath(path,index)} issues={issues} all={all} removeDisabled={array.items.length<=min}
        remove={()=>change({...array,items:array.items.filter((_,i)=>i!==index)})}
        change={value=>change({...array,items:array.items.map((old,i)=>i===index?value:old)})}/>)}
        <button className="secondary schema-add" type="button" disabled={array.items.length>=max} onClick={()=>{
          const item=draftFor(spec.items,undefined,{depth:array.depth+1,all,node:array.node?.items});
          setLastItem(item.id);
          change({...array,items:[...array.items,item]});
        }}>+ Add item</button></>;
      summary=`${array.items.length} ${array.items.length===1?'item':'items'}`;
    }
    if (root) return <>{description && <small>{description}</small>}{body}{errors}</>;
    const count=exact.length+descendants.length;
    const onlyWarnings=[...exact,...descendants].every(issue=>issue.warning);
    return <div className="schema-row schema-group">
      <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
        <summary title={description}>{title} <small>{summary}</small>{count>0 && <small className={onlyWarnings?'schema-error schema-warning':'schema-error'}>{count} {onlyWarnings?'warning':'issue'}{count===1?'':'s'}</small>}</summary>
        <div className="schema-group-body">{body}{errors}</div>
      </details>{removeButton}
    </div>;
  }
  const invalid=[...exact,...unnamed].some(issue=>!issue.warning) || undefined;
  let control:ReactNode;
  switch(node.kind) {
    case 'const': case 'null': control=<output id={id}><code>{JSON.stringify(node.value)}</code></output>;break;
    case 'enum': {
      const values=Array.isArray(spec.enum)?spec.enum:[];
      const index=values.findIndex(value=>equal(value,node.value));
      control=<select id={id} aria-label={label} aria-invalid={invalid} value={index<0?'':String(index)} onChange={event=>change({...node,value:values[Number(event.target.value)]})}>
        {index<0 && <option value="" disabled hidden>{node.value===undefined?'':JSON.stringify(node.value)}</option>}
        {values.map((value,i)=><option key={i} value={i}>{typeof value==='string'?value:JSON.stringify(value)}</option>)}
      </select>;
      break;
    }
    case 'boolean': control=<div className="schema-checkbox"><input id={id} aria-label={label} type="checkbox" aria-invalid={invalid}
      checked={node.value===true} onChange={event=>change({...node,value:event.target.checked})}/></div>;break;
    case 'string': control=<input id={id} aria-label={label} aria-invalid={invalid} value={String(node.value)} onChange={event=>change({...node,value:event.target.value})}/>;break;
    case 'number': case 'integer': control=<input id={id} aria-label={label} aria-invalid={invalid} type="number" step={node.kind==='integer'?1:'any'}
      value={node.text} onChange={event=>change({...node,text:event.target.value})}/>;break;
    case 'json': control=<textarea id={id} aria-label={label} aria-invalid={invalid} rows={3} spellCheck={false} autoCapitalize="off" placeholder="JSON value"
      value={node.text} onChange={event=>change({...node,text:event.target.value})}/>;break;
    default: control=null;
  }
  return <div className={`schema-row${node.kind==='json'?' schema-wide':''}`} data-field-path={path.slice(1)}>
    <label htmlFor={id} title={description}>{title}</label>{control}{removeButton}
    {node.kind==='json' && description && <small className="schema-hint">{description}</small>}{errors}
  </div>;
}
function AddField({node,change,all,previous}:{node:Extract<Draft,{kind:'object'}>;change(node:Draft):void;all:boolean;previous:Map<string,Draft>}) {
  const [open,setOpen]=useState(false);
  const [custom,setCustom]=useState(false);
  const [name,setName]=useState('');
  const [error,setError]=useState('');
  const properties=propsOf(node.schema);
  const requiredNames=record(node.schema) && Array.isArray(node.schema.required)?node.schema.required:[];
  const choices=new Set([...Object.keys(properties),...requiredNames.filter((key):key is string=>typeof key==='string')]);
  const missing=[...choices].filter(key=>!node.fields.some(field=>field.name===key) && childSchema(node.schema,key)!==false);
  const canCustom=!record(node.schema) || node.schema.additionalProperties!==false;
  if (!missing.length && !canCustom) return null;
  function add(key:string) {
    if (node.fields.some(field=>field.name===key)) {setError('That property already exists.');return;}
    const value=previous.get(key) ?? draftFor(childSchema(node.schema,key),undefined,{all,depth:node.depth+1,node:childNode(node.node,key)});
    change({...node,fields:[...node.fields,{name:key,required:requiredNames.includes(key),value}]});
    setOpen(false);setCustom(false);setName('');setError('');
  }
  return <details className="schema-add-menu" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>+ Add field</summary>
    {!custom ? <div className="schema-add-options">{missing.map(key=><button type="button" className="secondary" key={key} onClick={()=>add(key)}>{fieldName(childSchema(node.schema,key),key)}</button>)}
      {canCustom && <button type="button" className="secondary" onClick={()=>setCustom(true)}>Custom property…</button>}</div> :
      <div className="schema-add-options"><input autoFocus aria-label="Property name" placeholder="Property name" value={name} onChange={event=>setName(event.target.value)}
        onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();add(name);} if(event.key==='Escape'){event.preventDefault();setCustom(false);setError('');}}}/>
        <button type="button" className="secondary" onClick={()=>add(name)}>Add</button><button type="button" className="secondary" onClick={()=>{setCustom(false);setError('');}}>Cancel</button>
        {error && <small className="schema-error">{error}</small>}</div>}
  </details>;
}
