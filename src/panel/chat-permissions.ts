import { rpc } from './api';

type Decision = 'allowed' | 'denied' | 'dependsOnData';
type Action = {type:'call'; method:string} | {type:'event'; event:string};

export async function exact(node: string, method: string, data: unknown = {}) {
  const result = await rpc<{allowed:boolean}>('checkPermissions', {action:{type:'call', node, method, data}});
  return result?.allowed === true;
}

export async function withoutData(node: string, action: Action) {
  const result = await rpc<{decision:Decision}>('checkPermissions', {mode:'withoutData', action:{node, ...action}});
  return result?.decision;
}

export type { Decision };
