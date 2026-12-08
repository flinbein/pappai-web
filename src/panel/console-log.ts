import type { EventFilter, PappaiEvent } from './transport';

export type ConsoleStatus = 'pending' | 'active' | 'done' | 'error';
export type ConsoleType = 'initialization' | 'call' | 'help' | 'discover' | 'checkPermissions' | 'files.list' | 'files.cancel' | 'subscription' | 'event' | 'terminal' | string;
export interface ConsoleRecord {
  id: string;
  time: number;
  end?: number;
  initiator: string;
  type: ConsoleType;
  node?: string;
  info?: string;
  status: ConsoleStatus;
  details?: Record<string, unknown>;
}
export type Delivery = { window:string; initiator:string; subscription:string };
export type ConsoleWindow = {
  id:string; path?:string; initiator:string;
  subscriptions: Array<{id:string;filter:EventFilter;status:'pending'|'active'|'error'}>;
};
export type ConsoleTerminal = { id:string; initiator:string; owner?:string; node?:string; info:string; status:'pending'|'active' };
export type ConsoleState = { connected:boolean; windows:ConsoleWindow[]; terminals:ConsoleTerminal[] };
export type ConsoleMessage = {type:'console.state'; state:ConsoleState} | {type:'console.record'; record:ConsoleRecord};

export function eventRecord(id:string,time:number,event:PappaiEvent,deliveries:Delivery[]):ConsoleRecord {
  const windows = new Set(deliveries.map(item=>item.window));
  return {id,time,type:'event',initiator:windows.size>1 ? windows.size+' windows' : deliveries[0]?.initiator ?? '—',
    node:event.from,info:event.event,status:windows.size ? 'done' : 'error',
    details:{data:event.data,deliveries,subscriptionIds:event.subscriptionIds,...(!windows.size && {error:'No matching local subscription'})}};
}

export function upsertLog(rows:ConsoleRecord[], record:ConsoleRecord) {
  const position=rows.findIndex(row=>row.id===record.id);
  if (position<0) return [...rows,record];
  const next=rows.slice();
  next[position]=record;
  return next;
}

export function subscriptionNode(filter:EventFilter) {
  const node=filter.node;
  return typeof node==='string' ? node : Array.isArray(node) ? `${node.length} items` : undefined;
}

export function subscriptionInfo(filter:EventFilter) {
  const events=filter.events;
  return typeof events==='string' ? events : Array.isArray(events) ? `${events.length} events` : undefined;
}

export function matchesFilterValue(value:unknown,query:string):boolean {
  if (!query) return true;
  if (value===true) return true;
  const needle=query.trim().toLowerCase();
  if (Array.isArray(value)) return value.some(item=>matchesFilterValue(item,query));
  return typeof value==='string' && value.toLowerCase().includes(needle);
}
