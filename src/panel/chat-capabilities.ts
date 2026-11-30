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
  const id = 'f0123456-1234-4567-89ab-123456789abc';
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
    statusEvents:catalog?.['agent.status.updated']?.type === 'event',
  };
}
