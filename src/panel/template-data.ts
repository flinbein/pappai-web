import {compileSchema,draft2020,draft07,type JsonSchema} from 'json-schema-library';
import {onlyEmptyObject} from '../terminal/launch-input';
export type Data = Record<string,unknown>;
interface Condition {select:string; in:unknown[]}
export interface Element {
  type:string; key?:string; label?:string; description?:string; text?:string; level?:string;
  choices?:{value:unknown;label?:string;visibleWhen?:Condition}[]; visibleWhen?:Condition; required?:boolean;
  elements?:Element[]; item?:Element; newItem?:unknown; addLabel?:string; schema?:unknown;
  minimum?:number; maximum?:number; filters?:string[]; placeholder?:string;
}
export interface TemplateForm {elements:Element[]; formData:Data; schema:unknown}
export function visible(condition:Condition|undefined, data:Data) {
  if (!condition) return true;
  let value:unknown=data;
  for(const part of condition.select.split('/').slice(1)) {
    const key=part.replaceAll('~1','/').replaceAll('~0','~');
    if (!value || typeof value!=='object' || !Object.hasOwn(value,key)) return false;
    value=(value as Data)[key];
  }
  return condition.in.includes(value);
}
export class JsonDraft {constructor(readonly text:string) {}}
export class EnvDraft {constructor(readonly rows:{key:string; value:string; secret:boolean}[]) {}}
const standardDrafts=new Map([
  ['https://json-schema.org/draft/2020-12/schema',draft2020],
  ['http://json-schema.org/draft-07/schema',draft07],
]);
export function validate(schema:unknown,value:unknown,path:string) {
  if (schema===undefined) return;
  if (typeof schema==='string') {
    const draft=standardDrafts.get(schema.replace(/#$/,''));
    if (!draft) throw Error(path+' uses an unknown schema: '+schema);
    const errors=compileSchema(value as JsonSchema,{drafts:[draft]}).schemaErrors;
    if (errors?.length) throw Error(path+' '+errors[0].message);
    return;
  }
  const check=compileSchema(schema as JsonSchema,{throwOnInvalidSchema:true});
  const {errors}=check.validate(value);
  if(errors.length) throw Error(errors.map(e=>path+String(e.data.pointer??'').replace(/^#/,'')+' '+e.message).join('\n'));
}
function collectField(field:Element, value:unknown,path:string):unknown {
  if (field.type==='json') {
    if (onlyEmptyObject(field.schema)) return value===undefined && !field.required ? undefined : {};
    if (value instanceof JsonDraft) {
      if (!value.text.trim()) return undefined;
      try {value=JSON.parse(value.text);} catch {throw Error(path+' must contain valid JSON.');}
    }
    if (value!==undefined) validate(field.schema,value,path);
  }
  if (value instanceof EnvDraft) {
    const entries:Data=Object.create(null);
    for(const row of value.rows) {
      if (!row.key || /[=\0]/u.test(row.key) || Object.hasOwn(entries,row.key)) throw Error(path+' requires unique, nonempty environment names without = or NUL.');
      if(row.secret && !row.value) throw Error(path+'/'+row.key+' needs a secret name.');
      entries[row.key]=row.secret ? {secret:row.value} : row.value;
    }
    return entries;
  }
  if (field.type==='block' || field.type==='object') return collect(field.elements??[],(value??{}) as Data,path);
  if (field.type==='array' && field.item && Array.isArray(value)) return value.map((v,i)=>collectField(field.item!,v,path+'/'+i));
  return value;
}
export function collect(elements:Element[],data:Data,path=''):Data {
  const result={...data};
  for(const field of elements) {
    if (!field.key) continue;
    if (!visible(field.visibleWhen,data)) {delete result[field.key];continue;}
    const key=field.key;
    const location=path+'/'+key.replaceAll('~','~0').replaceAll('/','~1');
    const value=collectField(field,data[key],location);
    if(field.required && (value===undefined || value==='')) throw Error(location+' is required.');
    if(value===undefined) delete result[key];else Object.defineProperty(result,key,{value,writable:true,enumerable:true,configurable:true});
  }
  return result;
}
