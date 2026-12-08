import { useEffect, useRef, useState } from 'react';
import { call, observePanelConnection, subscribePanelEvent } from './api';
import { exact, withoutData } from './chat-permissions';
import { snapshotReader } from './refresh-snapshot';
import { eventSession } from './chat-selection';

const methods = {
  session:{get:'agent.session.get', updated:'agent.session.updated', action:'agent.session.clear'},
  context:{get:'agent.session.context.get', updated:'agent.session.context.updated', action:'agent.session.context.compact'},
} as const;

export function useChatMeasurement<T>(node: string, session: string, feature: keyof typeof methods, version: string | undefined,
  events: boolean, action: boolean, permissionRevision: number, parse: (value: unknown) => T | null) {
  const [connection, setConnection] = useState<number | null>();
  const [live, setLive] = useState<number>();
  const [snapshot, setSnapshot] = useState<T | null>();
  const [canAct, setCanAct] = useState(false);
  const refresh = useRef<()=>void>(()=>{});
  const {get, updated, action:actionName} = methods[feature];

  useEffect(() => {
    if (version) return observePanelConnection(setConnection);
  }, [version]);

  useEffect(() => {
    setLive(undefined);
    setCanAct(false);
    if (!version) { setSnapshot(undefined); return; }
    if (connection === null) return;
    let active = true;
    let unsubscribe: (()=>void) | undefined;
    const read = snapshotReader(async () => {
      if (!await exact(node, get, {session}) || !active) return undefined;
      return parse(await call(node, get, {session}, version));
    }, value => { if (active) setSnapshot(value); });
    const readSnapshot = () => { void read().catch(()=>{}); };
    refresh.current = readSnapshot;
    if (action) void exact(node, actionName, {session}).then(allowed => {
      if (active) setCanAct(allowed);
    }).catch(()=>{});
    const subscribeThenRead = async () => {
      if (events && connection !== undefined &&
          await withoutData(node, {type:'event',event:updated}) === 'allowed') {
        if (!active) return;
        unsubscribe = subscribePanelEvent({node,events:updated}, event => {
          if (eventSession(event.data, session)) readSnapshot();
        }, () => {
          if (active) setLive(connection);
        }, () => { if (active) setLive(undefined); }, connection);
      }
      if (active) readSnapshot();
    };
    void subscribeThenRead().catch(() => { if (active) readSnapshot(); });
    return () => {
      active = false;
      unsubscribe?.();
      refresh.current = ()=>{};
    };
  }, [node, session, version, events, action, permissionRevision, connection, get, updated, actionName, parse]);

  const visible = !!version && snapshot !== undefined;
  return {visible, snapshot, canAct, refresh:()=>refresh.current(),
    needsRefresh:visible && (live === undefined || live !== connection)};
}

type SessionMeasurement = {sessionId:string; sizeBytes:number | null; startedAt:string | null};

export function sessionMeasurement(value: unknown): SessionMeasurement | null {
  const session = value as SessionMeasurement | null;
  if (!session || typeof session.sessionId !== 'string' ||
      (session.sizeBytes !== null && (!Number.isSafeInteger(session.sizeBytes) || session.sizeBytes < 0)) ||
      (session.startedAt !== null && (typeof session.startedAt !== 'string' || !Number.isFinite(Date.parse(session.startedAt))))) return null;
  return session;
}

export function sessionSize(bytes: number) {
  const units = ['B','KiB','MiB','GiB','TiB','PiB'];
  let unit = 0;
  let amount = bytes;
  while (Math.round(amount) >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit++;
  }
  return Math.round(amount).toLocaleString() + ' ' + units[unit];
}
