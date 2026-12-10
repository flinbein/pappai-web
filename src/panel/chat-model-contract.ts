import { compileSchema, type JsonSchema } from 'json-schema-library';
import type { Catalog, Feature } from './api';

export const modelMethods = {
  get:'agent.session.model.get', list:'agent.model.list', set:'agent.session.model.set', updated:'agent.session.model.updated',
} as const;

export type ModelField = 'model' | 'effort';
export const modelFields: ModelField[] = ['model','effort'];
export type ModelSnapshot = Record<ModelField, string | null>;
export type ModelChange = Partial<Record<ModelField, string>>;
type EffortOptions = {efforts?:string[]; defaultEffort?:string};
type ModelOption = EffortOptions & {id:string; name:string};
export type ModelCatalog = {models: ModelOption[]};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function compile(schema: unknown) {
  if (!record(schema) && typeof schema !== 'boolean') return undefined;
  try {
    return compileSchema(schema as JsonSchema, {throwOnInvalidSchema:true});
  } catch {
    return undefined;
  }
}

function method(feature?: Feature) {
  if (feature?.type !== 'method' || feature.pipe || feature.terminal) return undefined;
  const input = compile(feature.schema?.input);
  const output = compile(feature.schema?.output);
  return input && output ? {
    version:feature.version,
    input:(data:unknown) => input.validate(data).valid,
    output:(data:unknown) => output.validate(data).valid,
    declares:(field:ModelField, data:unknown) =>
      feature.schema?.input === true || !!input.getNode('#/' + field, data).node,
  } : undefined;
}

export function modelContracts(catalog: Catalog, session: string) {
  const get = method(catalog[modelMethods.get]);
  const list = method(catalog[modelMethods.list]);
  const set = method(catalog[modelMethods.set]);
  const updated = catalog[modelMethods.updated];
  const snapshot = {model:'example',effort:'medium'};
  const efforts = {efforts:['medium'],defaultEffort:'medium'};
  const model = {id:'example',name:'Example'};
  const listSamples = [{models:[{...model,...efforts}]}, {models:[model]}, {models:[]}];
  const snapshots = [snapshot, {model:null,effort:null}, {model:null,effort:'medium'}];
  const updateSamples = [
    {session, previous:snapshot, current:{model:null,effort:null}, changed:modelFields},
    {session, previous:snapshot, current:{...snapshot,effort:null}, changed:['effort']},
  ];
  const eventSchema = updated?.type === 'event' ? compile(updated.schema?.data) : undefined;
  return {
    get:get?.input({session}) && snapshots.some(get.output) ? get : undefined,
    list:list?.input({}) && listSamples.some(list.output) ? list : undefined,
    set:set && snapshots.some(set.output) ? {
      ...set, input:(change:ModelChange) => {
        const data = {session, ...change};
        return set.input(data) &&
          modelFields.every(field => !Object.hasOwn(change, field) || set.declares(field, data));
      },
    } : undefined,
    updated:!!eventSchema && updateSamples.some(sample => eventSchema.validate(sample).valid),
  };
}

export function modelSnapshot(value: unknown): ModelSnapshot {
  if (!record(value) || (typeof value.model !== 'string' && value.model !== null) ||
      (typeof value.effort !== 'string' && value.effort !== null)) throw Error('The agent returned invalid model settings.');
  return {model:value.model, effort:value.effort};
}

function choice(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function effortOptions(value: Record<string, unknown>): EffortOptions {
  return {
    efforts:Array.isArray(value.efforts) ? [...new Set(value.efforts.filter(choice))] : undefined,
    defaultEffort:choice(value.defaultEffort) ? value.defaultEffort : undefined,
  };
}

export function modelCatalog(value: unknown): ModelCatalog {
  if (!record(value) || !Array.isArray(value.models)) throw Error('The agent returned an invalid model list.');
  const models = new Map<string, ModelOption>();
  for (const option of value.models) {
    if (record(option) && choice(option.id) && typeof option.name === 'string' && !models.has(option.id)) {
      models.set(option.id, {id:option.id, name:option.name || option.id, ...effortOptions(option)});
    }
  }
  return {models:[...models.values()]};
}

export function effortsFor(catalog: ModelCatalog, model: string | null | undefined) {
  const option = catalog.models.find(item => item.id === model);
  const knownEfforts = option?.efforts;
  const efforts = knownEfforts ?? [];
  const defaultEffort = option?.defaultEffort;
  return {efforts, known:!!knownEfforts, defaultEffort:defaultEffort && efforts.includes(defaultEffort) ? defaultEffort : undefined};
}

export function modelChange(snapshot: ModelSnapshot, draft: ModelChange, editable: ReadonlySet<ModelField>) {
  const change: ModelChange = {};
  for (const field of modelFields) {
    if (editable.has(field) && draft[field] !== undefined && draft[field] !== snapshot[field]) change[field] = draft[field];
  }
  return change;
}

export function editableModelFields(snapshot: ModelSnapshot, catalog: ModelCatalog, accepts: (data: ModelChange) => boolean) {
  const editable = new Set<ModelField>();
  const currentEfforts = effortsFor(catalog, snapshot.model).efforts;
  for (const effort of currentEfforts) {
    if (accepts({effort})) editable.add('effort');
  }
  for (const {id:model} of catalog.models) {
    if (accepts({model})) editable.add('model');
    for (const effort of effortsFor(catalog, model).efforts) {
      if (accepts({model,effort})) { editable.add('model'); editable.add('effort'); }
    }
  }
  return editable;
}
