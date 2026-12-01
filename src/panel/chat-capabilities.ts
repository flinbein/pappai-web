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
  const send = catalog?.['agent.sendMessage'];
  const history = catalog?.['agent.getHistory'];
  const status = catalog?.['agent.status.get'];
  const interrupt = catalog?.['agent.interrupt'];
  const context = catalog?.['agent.context.get'];
  const contextUpdate = catalog?.['agent.context.updated'];
  const compact = catalog?.['agent.context.compact'];
  const session = catalog?.['agent.session.get'];
  const sessionUpdate = catalog?.['agent.session.updated'];
  const clearSession = catalog?.['agent.session.clear'];
  const statusUpdate = catalog?.['agent.status.updated'];
  const sample = {usedTokens:25,windowTokens:100,ratio:0.25};
  const id = 'f0123456-1234-4567-89ab-123456789abc';
  const sessionSample = {sessionId:id,startedAt:'2026-01-25T13:00:00Z',sizeBytes:32 * 1024 ** 2};
  const page = {messages:[{id, role:'assistant', text:'Hello'}], hasMoreBefore:false, hasMoreAfter:false};
  const chat = rpcMethod(send) && rpcMethod(history) &&
    accepts(send?.schema?.input, [{input:'test message'}]) &&
    (accepts(send?.schema?.output, [{accepted:true, messageId:id}]) || accepts(send?.schema?.output, [{accepted:true}])) &&
    accepts(history?.schema?.input, [{limit:20}, {limit:20, before:id}, {limit:20, after:id}]) &&
    accepts(history?.schema?.output, [page]);
  return {
    chat,
    interrupt:rpcMethod(interrupt) && accepts(interrupt?.schema?.input, [{}]),
    status:rpcMethod(status) && accepts(status?.schema?.input, [{}]) &&
      accepts(status?.schema?.output, [{status:'idle'}, {status:'working'}]),
    historyEvents:catalog?.['agent.historyChanged']?.type === 'event',
    statusEvents:statusUpdate?.type === 'event' &&
      accepts(statusUpdate.schema?.data,[{status:'idle'},{status:'working'}]),
    context:rpcMethod(context) && accepts(context?.schema?.input,[{}]) &&
      accepts(context?.schema?.output,[sample]),
    contextEvents:contextUpdate?.type === 'event' &&
      accepts(contextUpdate.schema?.data,[{previous:sample,current:{...sample,usedTokens:30,ratio:0.3}}]),
    compact:rpcMethod(compact) && accepts(compact?.schema?.input,[{}]) &&
      accepts(compact?.schema?.output,[{accepted:true}]),
    session:rpcMethod(session) && accepts(session?.schema?.input,[{}]) &&
      accepts(session?.schema?.output,[sessionSample]),
    sessionEvents:sessionUpdate?.type === 'event' &&
      accepts(sessionUpdate.schema?.data,[{previous:sessionSample,current:{...sessionSample,sizeBytes:sessionSample.sizeBytes+1}}]),
    clearSession:rpcMethod(clearSession) && accepts(clearSession?.schema?.input,[{}]) &&
      accepts(clearSession?.schema?.output,[{accepted:true}]),
  };
}
