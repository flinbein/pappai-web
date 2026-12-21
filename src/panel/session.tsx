// The tab's session: the signed-in account, the identity this tab acts as and the connection made with it
// (docs/accounts.md, "Choosing an identity"). The identity is per tab: sessionStorage, then localStorage, then the only
// USER, otherwise the person chooses. An owner's elevation is never restored; when it lapses the tab returns to the
// last ordinary identity and says so.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { checkIdentity, elevate, getSession, signOut as endSession, type Account, type Elevation } from './auth';
import { errorMessage, onPanelNotification, rpc, startPanelConnection, stopPanelConnection } from './api';
import { type ConnectionKey } from './connection-key';
import { takeNotice } from '../logic/link-pages';
import { activeLeaseIds, chooseIdentity, identityKind, rememberIdentity, stoppedNotice, storedIdentity, switcherChoices, touchElevation,
  usableUsers, type Choice, type HeldLease, type UserStatus } from '../logic/identity';
import { subscribePanelEvent } from './api';

// The names of the account's USERs, remembered: a stopped USER cannot be asked for its name (the identity check refuses it).
const NAMES = 'pappai.userNames';
function rememberedNames(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(NAMES) ?? '{}') ?? {}; } catch { return {}; }
}
function rememberNames(names: Record<string, string>) {
  try { localStorage.setItem(NAMES, JSON.stringify({...rememberedNames(), ...names})); } catch { /* Names are a convenience. */ }
}
async function namedUsers(account: Account) {
  const known = rememberedNames();
  const users = await Promise.all(account.users.map(async id => {
    const status: UserStatus = account.userStatus?.[id] ?? 'running';
    const check = status === 'running' ? await checkIdentity(id).catch(() => null) : null;
    return {id, status, name: check?.ok ? check.name : known[id] ?? id.slice(0, 8)};
  }));
  rememberNames(Object.fromEntries(users.filter(u => u.status === 'running').map(u => [u.id, u.name])));
  return users;
}

export type { Choice, HeldLease };
export interface Me { id: string; type: string; name: string; lease?: string; holder?: string }
export interface Session {
  account: Account;
  identity: string;
  key: ConnectionKey;
  kind: 'owner' | 'user' | 'lease';
  users: {id: string; name: string}[];
  choices: Choice[];
  elevation: Elevation | null;
  actingAs: string | null;
  me: Me | null;
  choose: (identity: string) => void;
  actAsOwner: () => Promise<void>;
  // An elevated owner acts as any node: the owner connection switches with `as` (never stored).
  actAs: (node: string | null) => void;
  signOut: () => Promise<void>;
}
export type SessionState =
  | {phase: 'loading'}
  | {phase: 'signedOut'}
  | {phase: 'noUsers'; account: Account}
  | {phase: 'choose'; account: Account; choices: Choice[]; choose: (identity: string) => void; signOut: () => Promise<void>}
  | {phase: 'ready'; session: Session};

export function usePanelSession() {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [users, setUsers] = useState<{id: string; name: string; status: UserStatus}[]>([]);
  const [leases, setLeases] = useState<HeldLease[]>([]);
  const [identity, setIdentity] = useState<string | null>(null);
  const [elevation, setElevation] = useState<Elevation | null>(null);
  const [actingAs, setActingAs] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  // A link page (/enroll) may have left a message for the sign-in page.
  const [notice, setNotice] = useState(() => takeNotice(sessionStorage));
  // Identity changes the tab made by itself (an elevation ended, an identity went away), shown as a banner.
  const [banner, setBanner] = useState('');
  const [connected, setConnected] = useState<string>();
  // The identity to return to when an owner elevation ends.
  const lastOrdinary = useRef<string | null>(null);
  const revision = useRef(0);

  const load = useCallback(async () => {
    const attempt = ++revision.current;
    const session = await getSession();
    if (attempt !== revision.current) return;
    if (!session) { stopPanelConnection(); setAccount(null); return; }
    const named = await namedUsers(session.account);
    if (attempt !== revision.current) return;
    setUsers(named);
    setLeases(session.leases);
    setAccount(session.account);
    const {tab, last} = storedIdentity();
    // A lease chosen before is restored while the session lists it as active.
    const chosen = chooseIdentity({users: usableUsers(named), leases: activeLeaseIds(session.leases), tab, last});
    if (chosen) lastOrdinary.current = chosen;
    setIdentity(current => current === '~' ? current : chosen);
  }, []);

  useEffect(() => {
    const run = () => void load().catch(error => { setAccount(null); setNotice(errorMessage(error)); });
    const leave = () => { revision.current++; stopPanelConnection(); setConnected(undefined); };
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      flushSync(() => setAccount(undefined));
      run();
    };
    run();
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
      leave();
    };
  }, [load]);

  const key = useMemo<ConnectionKey | undefined>(() => account && identity ? {
    account: account.id, identity,
    ...(identity === '~' && elevation ? {elevation: elevation.elevation} : {}),
    ...(identity === '~' && actingAs ? {actingAs} : {}),
  } : undefined, [account, identity, elevation?.elevation, actingAs]);

  // The connection follows the key; the expiry handler decides where the tab goes next.
  useEffect(() => {
    if (!key) { stopPanelConnection(); setConnected(undefined); return; }
    const owner = key.identity === '~';
    startPanelConnection(key, async reason => {
      setConnected(undefined);
      // The shared worker itself failed: say why and let the person choose again (a reload usually helps).
      if (reason) { setElevation(null); setActingAs(null); setIdentity(null); setBanner(reason); return; }
      if (owner) {
        setElevation(null); setActingAs(null); setIdentity(lastOrdinary.current);
        setBanner('Your owner session ended. You are back to your usual identity.');
        return;
      }
      // The identity went away (a lease suspended, a USER in error) but the session may be fine: choose again.
      const session = await getSession().catch(() => null);
      if (session) {
        setLeases(session.leases);
        setUsers(await namedUsers(session.account));
        setAccount(session.account);
        setIdentity(null);
        setBanner(stoppedNotice(session.account.userStatus?.[key.identity]) ?? 'That identity is no longer available. Choose another.');
        return;
      }
      setAccount(null);
      setNotice('Your session has ended. Sign in again.');
    }, owner ? () => setElevation(current => touchElevation(current)) : undefined);
    setConnected(JSON.stringify(key));
  }, [key]);

  useEffect(() => {
    if (!connected) return;
    let live = true;
    setMe(null);
    rpc<Me>('me', {}).then(value => { if (live) setMe(value); }, () => {});
    // Names of USERs the identity check cannot name (stopped or in error) come from discover when the identity sees them.
    void rpc<{nodes: {id: string; type: string; name: string}[]}>('discover', {}).then(({nodes}) => {
      const names = Object.fromEntries(nodes.filter(node => node.type === 'user' && account?.users.includes(node.id)).map(node => [node.id, node.name]));
      rememberNames(names);
      if (live) setUsers(previous => previous.map(user => names[user.id] ? {...user, name: names[user.id]} : user));
    }, () => {});
    // A holder is told when a lease is added, suspended, resumed or revoked: read the leases again.
    const refresh = () => getSession().then(async session => {
      if (!live || !session) return;
      setLeases(session.leases);
      const named = await namedUsers(session.account);
      if (live) setUsers(named);
    }, () => {});
    const stop = onPanelNotification('$.event', event => {
      if (typeof event?.name === 'string' && event.name.startsWith('pappai.lease.')) void refresh();
    });
    // A USER of the account started or stopped elsewhere: the switcher follows (when the identity may see its events).
    let unsubscribe: (() => void) | undefined;
    try { if (account?.users.length) unsubscribe = subscribePanelEvent({node: account.users, events: '$.lifecycle.changed'}, () => void refresh(), undefined, () => {}); }
    catch { /* No live updates of the switcher. */ }
    return () => { live = false; stop(); unsubscribe?.(); };
  }, [connected]);

  const choices = useMemo(() => switcherChoices(users, leases), [users, leases]);
  const choose = useCallback((id: string) => {
    rememberIdentity(id);
    lastOrdinary.current = id;
    setNotice('');
    setBanner('');
    setActingAs(null);
    setElevation(null);
    setIdentity(id);
  }, []);
  const signOut = useCallback(async () => {
    await endSession().catch(() => {});
    revision.current++;
    stopPanelConnection();
    setConnected(undefined);
    setElevation(null); setActingAs(null); setIdentity(null);
    setAccount(null);
  }, []);

  let state: SessionState;
  if (account === undefined) state = {phase: 'loading'};
  else if (!account) state = {phase: 'signedOut'};
  else if (!account.users.length) state = {phase: 'noUsers', account};
  else if (!identity || !key) state = {phase: 'choose', account, choices, choose, signOut};
  // Screens call the connection as soon as they mount: wait until the effect above started it for this key.
  else if (connected !== JSON.stringify(key)) state = {phase: 'loading'};
  else state = {phase: 'ready', session: {
    account, identity, key, kind: identityKind(identity, account.users), users, choices, elevation, actingAs, me, choose, signOut,
    actAs: node => { if (identity === '~') { setActingAs(node); setMe(null); } },
    actAsOwner: async () => {
      try {
        const granted = await elevate();
        if (identity !== '~') lastOrdinary.current = identity;
        setActingAs(null);
        setElevation(granted);
        setIdentity('~');
        setNotice('');
        setBanner('');
      } catch (error) { setNotice(errorMessage(error)); }
    },
  }};
  return {state, notice, setNotice, banner, setBanner, reload: load};
}
