import {propsOf,record} from './schema-draft';
import schemas from './system-input-schemas.json';

// Snapshot of the controller system contract for entry points without a node catalog.
export const permissionSchema:unknown=schemas.permissions;
export const scopeSchema:unknown=schemas.scope;
export const inlineManifestSchema:unknown=schemas.manifest;

function branches(schema:unknown):unknown[] {
  return record(schema) && Array.isArray(schema.anyOf)?schema.anyOf:[schema];
}
export function permissionLayout(schema:unknown) {
  return branches(schema).find(branch=>record(branch) && branch.type==='array') ?? schema;
}
export function manifestInputSchema(setInput:unknown):unknown {
  const source=propsOf(setInput).source;
  return branches(source).map(branch=>propsOf(branch).manifest).find(value=>value!==undefined) ?? inlineManifestSchema;
}
const string={type:'string'};
const flag={type:'boolean'};
const restrictions={restrictPermissions:{type:'array',items:string},permissions:permissionSchema};
export const rpcInputSchemas={
  call:{type:'object',required:['node','method'],properties:{node:string,method:string,version:string,data:{},
    timeoutMs:{type:'integer',minimum:1},...restrictions}},
  help:{type:'object',required:['node'],properties:{node:string,features:{anyOf:[{const:true},string,{type:'array',items:string}]},
    description:flag,doc:flag,schema:flag,...restrictions},additionalProperties:false},
  discover:{type:'object',properties:restrictions},
};
