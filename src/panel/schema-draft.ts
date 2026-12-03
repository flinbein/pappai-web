import {inputValidator} from '../terminal/launch-input.ts';

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const structural = ['allOf','oneOf','not','if','then','else','$ref','$dynamicRef','$recursiveRef',
  'patternProperties','dependentSchemas','dependentRequired','dependencies','unevaluatedProperties','prefixItems',
  'contains','additionalItems','unevaluatedItems'];
const primitive = ['string','number','integer','boolean','null'];
type Kind = 'object'|'array'|'anyOf'|'json'|'enum'|'const'|'string'|'number'|'integer'|'boolean'|'null';

export function editorKind(schema: unknown): Kind {
  if (!record(schema) || structural.some(key=>Object.hasOwn(schema,key)) || Array.isArray(schema.items)) return 'json';
  if (Array.isArray(schema.anyOf) && schema.anyOf.length) return 'anyOf';
  if (Object.hasOwn(schema,'const')) return 'const';
  if (Array.isArray(schema.enum)) return schema.enum.length && schema.enum.every(v=>typeof v==='boolean') ? 'boolean' : 'enum';
  if (schema.type==='object' || schema.type==='array') return schema.type;
  if (primitive.includes(String(schema.type)) && typeof schema.type==='string') return schema.type as Kind;
  return 'json';
}

interface Base {id:number; schema:unknown; depth:number}
interface ObjectDraft extends Base {kind:'object';fields:Field[]}
export interface Field {name:string; required:boolean; value:Draft}
type ArrayDraft = Base & {kind:'array';items:Draft[]};
type AnyOfDraft = Base & {kind:'anyOf';choices:unknown[];selected:number;value:Draft;previous:ReadonlyMap<number,Draft>};
type TextDraft = Base & {kind:'number'|'integer'|'json';text:string};
type ScalarDraft = Base & {kind:'const'|'enum'|'boolean'|'string'|'null';value:unknown};
export type Draft = ObjectDraft | ArrayDraft | AnyOfDraft | TextDraft | ScalarDraft;
export interface DraftIssue {path:string;message:string}
const omitted = Symbol('omitted');
let nextId=0;

export function stringify(value:unknown) {return JSON.stringify(value,null,2) ?? '';}
export function childPath(path:string,key:string|number) {return path+'/'+String(key).replaceAll('~','~0').replaceAll('/','~1');}
export function propsOf(schema:unknown) {return record(schema) && record(schema.properties) ? schema.properties : {};}
export function childSchema(schema:unknown,name:string) {
  const properties=propsOf(schema);
  return Object.hasOwn(properties,name) ? properties[name] : record(schema) ? schema.additionalProperties : undefined;
}

function fits(kind:Kind,value:unknown,schema:Record<string,unknown>) {
  if (value===undefined) return true;
  switch(kind) {
    case 'object': return record(value);
    case 'array': return Array.isArray(value);
    case 'const': return equal(schema.const,value);
    case 'null': return value===null;
    case 'number': case 'integer': return typeof value==='number';
    case 'string': case 'boolean': return typeof value===kind;
    default: return true;
  }
}
export function equal(a:unknown,b:unknown):boolean {
  if (a===b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length===b.length && a.every((v,i)=>equal(v,b[i]));
  if (record(a) && record(b)) return Object.keys(a).length===Object.keys(b).length && Object.keys(a).every(k=>Object.hasOwn(b,k) && equal(a[k],b[k]));
  return false;
}

export function branchLabels(choices:unknown[]):string[] {
  const labels=choices.map(choice=>{
    if (!record(choice)) return '';
    if (typeof choice.title==='string' && choice.title.trim()) return choice.title.trim();
    if (Object.hasOwn(choice,'const')) return stringify(choice.const);
    if (typeof choice.type==='string') return choice.type;
    return '';
  });
  return labels.map((label,index)=>label && labels.indexOf(label)===labels.lastIndexOf(label) ? label : `Option ${index+1}`);
}

const branchValidators = new WeakMap<object,ReturnType<typeof inputValidator>>();
function acceptsBranch(branch:unknown,value:unknown) {
  if (!record(branch) || editorKind(branch)==='json' || !fits(editorKind(branch),value,branch)) return false;
  let validate=branchValidators.get(branch);
  if (!validate) {
    validate=inputValidator(branch);
    branchValidators.set(branch,validate);
  }
  try {return validate(value).length===0;}
  catch {return false;}
}

export function selectBranch(draft:AnyOfDraft,selected:number,all:boolean):AnyOfDraft {
  if (selected===draft.selected) return draft;
  const previous=new Map(draft.previous);
  const value=previous.get(selected) ?? draftFor(draft.choices[selected],undefined,{all,depth:draft.depth+1});
  previous.delete(selected);
  previous.set(draft.selected,draft.value);
  return {...draft,selected,value,previous};
}

export function draftFor(schema:unknown,value:unknown=undefined,options:{all?:boolean; depth?:number}={}):Draft {
  const {all=true,depth=0}=options;
  let budget=400;
  function build(schema:unknown,value:unknown,level:number):Draft {
    const spec=record(schema)?schema:{};
    const base={id:++nextId,schema,depth:level};
    let kind=editorKind(schema);
    const fresh=value===undefined;
    if (fresh && kind!=='const' && Object.hasOwn(spec,'default')) value=spec.default;
    if (level>=16 || --budget<0 || !fits(kind,value,spec)) kind='json';
    switch(kind) {
      case 'anyOf': {
        const choices=spec.anyOf as unknown[];
        const first=choices.findIndex(choice=>editorKind(choice)!=='json');
        const selected=value===undefined?Math.max(0,first):choices.findIndex(choice=>acceptsBranch(choice,value));
        const child=build(choices[selected],value,level+1);
        return {...base,kind,choices,selected,value:child,previous:new Map()};
      }
      case 'object': {
        const existing=record(value)?value:{};
        const required=Array.isArray(spec.required)?spec.required.filter((v):v is string=>typeof v==='string'):[];
        const known=Object.keys(propsOf(spec));
        const keys=new Set([...known,...required,...Object.keys(existing)]);
        const fields=[...keys].filter(name=>Object.hasOwn(existing,name) || fresh && (required.includes(name) || all) && childSchema(schema,name)!==false)
          .map(name=>({name,required:required.includes(name),value:build(childSchema(schema,name),Object.hasOwn(existing,name)?existing[name]:undefined,level+1)}));
        return {...base,kind,fields};
      }
      case 'array': {
        const min=typeof spec.minItems==='number'?Math.max(0,Math.min(20,Math.floor(spec.minItems))):0;
        return {...base,kind,items:(Array.isArray(value)?value:Array.from({length:min})).map(item=>build(spec.items,item,level+1))};
      }
      case 'json': return {...base,kind,text:stringify(value)};
      case 'number': case 'integer': return {...base,kind,text:value===undefined?'':String(value)};
      case 'const': return {...base,kind,value:spec.const};
      case 'null': return {...base,kind,value:null};
      case 'boolean': return {...base,kind,value:value ?? false};
      case 'string': return {...base,kind,value:value ?? ''};
      case 'enum': return {...base,kind,value};
    }
  }
  return build(schema,value,depth);
}

export function collectDraft(root:Draft) {
  const issues:DraftIssue[]=[];
  function read(draft:Draft,path:string):unknown {
    switch(draft.kind) {
      case 'anyOf': return read(draft.value,path);
      case 'object': return Object.fromEntries(draft.fields.map(field=>[field.name,read(field.value,childPath(path,field.name))]));
      case 'array': return draft.items.map((item,index)=>read(item,childPath(path,index)));
      case 'json':
        try {return JSON.parse(draft.text);}
        catch {issues.push({path,message:draft.text.trim()?'Enter valid JSON.':'Enter a JSON value.'});return omitted;}
      case 'number': case 'integer': {
        const number=Number(draft.text);
        if (draft.text.trim() && Number.isFinite(number)) return number;
        issues.push({path,message:'Enter a number.'});return omitted;
      }
      default:
        if (draft.value===undefined) {issues.push({path,message:'Choose a value.'});return omitted;}
        return draft.value;
    }
  }
  const data=read(root,'#');
  return {data:issues.length?undefined:data,issues};
}
