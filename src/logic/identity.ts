// The identity of a tab: what it chose before in this tab, then the last one chosen in this browser, then the only USER
// of the account; otherwise the person chooses. The owner identity (~) is never restored: it needs a fresh elevation.
export function chooseIdentity(o: {users: string[]; leases: string[]; tab: string | null; last: string | null}): string | null {
  const usable = (id: string | null) => !!id && id !== '~' && (o.users.includes(id) || o.leases.includes(id));
  if (usable(o.tab)) return o.tab;
  if (usable(o.last)) return o.last;
  return o.users.length === 1 ? o.users[0] : null;
}

// Seconds of elevation left (the controller extends it on activity; the panel shows the last known value).
export function elevationLeft(e: {idleUntil: number} | null, now = Date.now()): number {
  return e ? Math.max(0, Math.round((e.idleUntil - now) / 1000)) : 0;
}

const TAB_KEY = 'pappai.identity';
export const storedIdentity = () => ({tab: sessionStorage.getItem(TAB_KEY), last: localStorage.getItem(TAB_KEY)});
export function rememberIdentity(id: string) {
  sessionStorage.setItem(TAB_KEY, id);
  if (id !== '~') localStorage.setItem(TAB_KEY, id);
}

// What account.leases answers for each lease one of the account's USERs holds.
export type HeldLease = {id: string; name: string; lessor: string; lessorName: string | null; holder: string; holderStatus?: UserStatus; active: boolean; reason?: string};
export type UserStatus = 'running' | 'stopped' | 'error';
// A USER of the account; one that is stopped or in error is shown but cannot be chosen.
export type Choice = {id: string; name: string; inactive?: 'stopped' | 'error'; lease?: {of: string; lessorName: string | null; active: boolean; reason?: string}};
const REASON: Record<string, string> = {suspended: 'suspended', lessorStopped: 'lessor stopped', lessorUnavailable: 'lessor unavailable'};

// The switcher: each USER, then the leases it holds.
export function switcherChoices(users: {id: string; name: string; status?: UserStatus}[], leases: HeldLease[]): Choice[] {
  return users.flatMap(u => {
    const holderDown = (u.status ?? 'running') !== 'running';
    return [{id: u.id, name: u.name, ...(holderDown ? {inactive: u.status as 'stopped' | 'error'} : {})},
      ...leases.filter(l => l.holder === u.id).map(l => {
        const active = l.active && !holderDown;
        const reason = holderDown ? 'holder ' + u.status : REASON[l.reason ?? ''] ?? l.reason ?? 'inactive';
        return {id: l.id, name: l.name, lease: {of: u.id, lessorName: l.lessorName, active, ...(active ? {} : {reason})}};
      })];
  });
}

export const usableUsers = (users: {id: string; status?: UserStatus}[]) => users.filter(u => (u.status ?? 'running') === 'running').map(u => u.id);
export const stoppedNotice = (status: UserStatus | undefined) => status === 'stopped' ? 'This user was stopped.' : status === 'error' ? 'This user is in error.' : null;

// The leases a tab may act through: the active ones the session lists (a stored lease that went inactive is not restored).
export const activeLeaseIds = (leases: HeldLease[]): string[] => leases.filter(l => l.active && (l.holderStatus ?? 'running') === 'running').map(l => l.id);

export const identityKind = (identity: string, users: string[]): 'owner' | 'user' | 'lease' =>
  identity === '~' ? 'owner' : users.includes(identity) ? 'user' : 'lease';

// The controller extends an elevation to 15 idle minutes on each request; the panel follows without asking. Changes under
// 5 seconds keep the same object, so a burst of requests does not re-render the shell for each.
export const ELEVATION_IDLE_MS = 15 * 60_000;
export function touchElevation<E extends {idleUntil: number}>(e: E | null, now = Date.now()): E | null {
  if (!e) return e;
  const idleUntil = now + ELEVATION_IDLE_MS;
  return idleUntil - e.idleUntil < 5000 ? e : {...e, idleUntil};
}
