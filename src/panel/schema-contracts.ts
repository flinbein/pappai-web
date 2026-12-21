// Parameter schemas of the connection's own operations (docs/protocol.md) for the console's RPC form.
const string={type:'string'};
const flag={type:'boolean'};
export const rpcInputSchemas={
  call:{type:'object',required:['node','method'],properties:{node:string,method:string,input:{},version:string,lease:{}}},
  help:{type:'object',required:['node'],properties:{node:string,features:{anyOf:[{const:true},string,{type:'array',items:string}]},schema:flag,doc:flag,description:flag},additionalProperties:false},
  discover:{type:'object',properties:{node:string,description:flag,home:flag},additionalProperties:false},
  me:{type:'object',properties:{},additionalProperties:false},
  checkPermissions:{type:'object',required:['action'],properties:{action:{type:'object'},mode:{enum:['exact','withoutData']},as:string}},
};
