import type { Catalog, Feature } from './api';
import { compileSchema, type JsonSchema } from 'json-schema-library';

// Probe the shapes that the panel actually sends and displays. Runners may
// use their own method versions, optional fields and schema composition.
function accepts(schema: unknown, samples: unknown[]) {
  if (typeof schema !== 'boolean' && (!schema || typeof schema !== 'object' || Array.isArray(schema))) return false;
  try {
    const validator = compileSchema(schema as JsonSchema, {throwOnInvalidSchema:true});
    return samples.every(sample => validator.validate(sample).errors.length === 0);
  } catch {
    return false;
  }
}

function rpcMethod(feature?: Feature) {
  return feature?.type === 'method' && !feature.pipe && !feature.terminal;
}

export function chatCapabilities(catalog?: Catalog) {
  const send = catalog?.['agent.session.sendMessage'];
  const history = catalog?.['agent.session.getHistory'];
  const list = catalog?.['agent.session.list'];
  const status = catalog?.['agent.session.status.get'];
  const interrupt = catalog?.['agent.session.interrupt'];
  const context = catalog?.['agent.session.context.get'];
  const contextUpdate = catalog?.['agent.session.context.updated'];
  const compact = catalog?.['agent.session.context.compact'];
  const session = catalog?.['agent.session.get'];
  const sessionUpdate = catalog?.['agent.session.updated'];
  const clearSession = catalog?.['agent.session.clear'];
  const statusUpdate = catalog?.['agent.session.status.updated'];
  const sample = {usedTokens:25,windowTokens:100,ratio:0.25};
  const id = 'f0123456-1234-4567-89ab-123456789abc';
  const target = {session:'example'};
  const sessionSample = {sessionId:id,startedAt:'2026-01-25T13:00:00Z',sizeBytes:32 * 1024 ** 2};
  const page = {messages:[{id, role:'assistant', text:'Hello'}], hasMoreBefore:false, hasMoreAfter:false};
  const chat = rpcMethod(send) && rpcMethod(history) &&
    accepts(send?.schema?.input, [{...target,input:'test message'}]) &&
    (accepts(send?.schema?.output, [{accepted:true, messageId:id}]) || accepts(send?.schema?.output, [{accepted:true}])) &&
    accepts(history?.schema?.input, [{...target,limit:20}, {...target,limit:20,before:id}, {...target,limit:20,after:id}]) &&
    accepts(history?.schema?.output, [page]);
  return {
    chat,
    list:rpcMethod(list) && accepts(list?.schema?.input,[{}]) && accepts(list?.schema?.output,[{sessions:[]},{sessions:[target.session]}]),
    interrupt:rpcMethod(interrupt) && accepts(interrupt?.schema?.input, [target]),
    status:rpcMethod(status) && accepts(status?.schema?.input, [target]) &&
      accepts(status?.schema?.output, [{status:'idle'}, {status:'working'}]),
    historyEvents:catalog?.['agent.session.historyChanged']?.type === 'event',
    statusEvents:statusUpdate?.type === 'event' &&
      accepts(statusUpdate.schema?.data,[{...target,status:'idle'},{...target,status:'working'}]),
    context:rpcMethod(context) && accepts(context?.schema?.input,[target]) &&
      accepts(context?.schema?.output,[sample]),
    contextEvents:contextUpdate?.type === 'event' &&
      accepts(contextUpdate.schema?.data,[{...target,previous:sample,current:{...sample,usedTokens:30,ratio:0.3}}]),
    compact:rpcMethod(compact) && accepts(compact?.schema?.input,[target]) &&
      accepts(compact?.schema?.output,[{accepted:true}]),
    session:rpcMethod(session) && accepts(session?.schema?.input,[target]) &&
      accepts(session?.schema?.output,[sessionSample]),
    sessionEvents:sessionUpdate?.type === 'event' &&
      accepts(sessionUpdate.schema?.data,[{...target,previous:sessionSample,current:{...sessionSample,sizeBytes:sessionSample.sizeBytes+1}}]),
    clearSession:rpcMethod(clearSession) && accepts(clearSession?.schema?.input,[target]) &&
      accepts(clearSession?.schema?.output,[{accepted:true}]),
  };
}
