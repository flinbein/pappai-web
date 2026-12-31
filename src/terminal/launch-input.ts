import {compileSchema, draft2020, type JsonSchema, type SchemaNode} from 'json-schema-library';
import {addFormats} from 'json-schema-library/formats';
import type {Feature} from '../panel/api';
import type {CallModes} from '../panel/call-mode-field';
import type {Offer} from './transfers';

addFormats([draft2020]);

export interface CliInput {
  args?: string[];
  env?: Record<string, string>;
}
export interface CliAction {
  node: string;
  method: string;
  feature?: Feature;
  input?: unknown;
  // The ways to run the method, and the one in use: a terminal or stdio.
  modes?: CallModes;
}
export type Stdio = {stdin:'keyboard'|'file'|'server';stdout:'screen'|'download'|'server';inputPath?:string;outputPath?:string};
// An empty argv starts the identity's shell; `typed` is typed at its prompt and not run.
export type TerminalStart = ({argv: string[]; env: Record<string, string>; cwd?:string; typed?:string; offer?:Offer} | {cli: {node: string; method: string; input: unknown; mode?: "pipe" | "terminal"; stdin?: "keyboard" | "file"; stdout?: "screen" | "download"; streams?: Record<string, "optional" | "required">; lease?: unknown; version?: string}})
  & {stdio?:Stdio;upload?:File;destination?:FileSystemFileHandle};


// Words use POSIX-style quoting. Input is never passed to a shell for expansion.
export function splitWords(text: string) {
  const words: string[] = [];
  let word = '', quote = '', started = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (!quote && /\s/u.test(ch)) {
      if (started) words.push(word);
      word = ''; started = false;
      continue;
    }
    started = true;
    if ((ch === '"' || ch === "'") && (!quote || quote === ch)) {
      quote = quote ? '' : ch;
    } else if (ch === '\\' && quote !== "'") {
      const next = text[i + 1];
      if (next === undefined) throw Error('Finish the escape or quote a literal backslash.');
      if (quote === '"' && next !== '"' && next !== '\\') word += ch;
      else { word += next; i++; }
    } else word += ch;
  }
  if (quote) throw Error('Close the ' + (quote === "'" ? 'single' : 'double') + ' quote.');
  if (started) words.push(word);
  return words;
}

export function joinWords(words: string[]) {
  return words.map(word => /^[\w./:@%+=,-]+$/u.test(word) ? word : "'" + word.replaceAll("'", "'\\''") + "'").join(' ');
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Hide a field only when the unconditional object schema rules exclude it.
export function forbidsField(schema: unknown, key: string): boolean {
  if (!record(schema)) return schema === false;
  if (Array.isArray(schema.allOf) && schema.allOf.some(part => forbidsField(part, key))) return true;
  if (record(schema.properties) && Object.hasOwn(schema.properties, key)) return schema.properties[key] === false;
  if (schema.additionalProperties !== false) return false;
  return !record(schema.patternProperties) ||
    !Object.keys(schema.patternProperties).some(pattern => new RegExp(pattern, 'u').test(key));
}

export interface Issue {path: string; message: string}

const emptyObject=1, nonemptyObject=2, otherValue=4;
const anyValue=emptyObject|nonemptyObject|otherValue;

function valueKind(value:unknown):number {
  return record(value) ? Object.keys(value).length ? nonemptyObject : emptyObject : otherValue;
}

// Compute an upper bound on the accepted kinds. Unsupported constraints cannot narrow it.
function possibleKinds(schema:unknown):number {
  if (schema===false) return 0;
  if (!record(schema)) return anyValue;
  const types=Array.isArray(schema.type)?schema.type:[schema.type];
  let kinds=types.includes('object') ? emptyObject|nonemptyObject : 0;
  if (types.some(type=>type!=='object')) kinds|=otherValue;
  if (schema.type===undefined) kinds=anyValue;
  if (Object.hasOwn(schema,'const')) kinds&=valueKind(schema.const);
  if (Array.isArray(schema.enum)) kinds&=schema.enum.reduce((mask,value)=>mask|valueKind(value),0);
  const prohibitsProperties=schema.additionalProperties===false &&
    [schema.properties,schema.patternProperties].every(fields=>!record(fields) || Object.values(fields).every(value=>value===false));
  if (schema.maxProperties===0 || schema.propertyNames===false || prohibitsProperties) kinds&=~nonemptyObject;
  if (Array.isArray(schema.allOf)) for (const part of schema.allOf) kinds&=possibleKinds(part);
  for (const alternatives of [schema.anyOf,schema.oneOf]) {
    if (Array.isArray(alternatives)) kinds&=alternatives.reduce((mask,part)=>mask|possibleKinds(part),0);
  }
  return kinds;
}

export function onlyEmptyObject(schema:unknown, validate?:(data:unknown)=>Issue[]):boolean {
  if (possibleKinds(schema)!==emptyObject) return false;
  try {return (validate ?? inputValidator(schema))({}).length===0;}
  catch {return false;}
}

const compiledInputs = new WeakMap<object,SchemaNode>();
export function compileInputSchema(schema: unknown): SchemaNode {
  const key=schema && typeof schema==='object' ? schema : undefined;
  const cached=key && compiledInputs.get(key);
  if (cached) return cached;
  const compiled=compileSchema(schema as JsonSchema, {drafts:[draft2020], formatAssertion:true, throwOnInvalidSchema:true});
  if (key) compiledInputs.set(key,compiled);
  return compiled;
}

export function inputValidator(schema: unknown): (data: unknown) => Issue[] {
  if (schema === undefined) return () => [];
  try {
    const compiled = compileInputSchema(schema);
    return data => compiled.validate(data).errors.map(error => {
      const {pointer, key, property} = error.data;
      let path = String(pointer ?? '#');
      const field = error.code === 'required-property-error' ? key : error.code === 'invalid-property-name-error' ? property : undefined;
      if (typeof field === 'string') path += '/' + pointerKey(field);
      return {path, message:error.message};
    });
  } catch (error) {
    return () => [{path:'#', message:'Invalid launch schema: ' + String(error)}];
  }
}

export function pointerKey(key: string) {
  return key.replaceAll('~', '~0').replaceAll('/', '~1');
}
