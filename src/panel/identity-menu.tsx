// The account menu at the bottom left: who the tab acts as (the account's USERs, under each the leases it holds,
// inactive ones grey with the reason; owners also "Act as owner…"), the theme, the console and Sign out.
import { useEffect, useRef, useState } from 'react';
import { Check, KeyRound, ShieldAlert } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { checkCall } from './api';
import { Action, type Feedback } from './controls';
import { ThemeSetting } from './theme-setting';
import { elevationLeft } from '../logic/identity';
import type { Session } from './session';

export const clockText = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

export function identityLabel(session: Session) {
  if (session.kind === 'owner') return session.actingAs ? session.me?.name ?? session.actingAs : 'Owner';
  return session.choices.find(choice => choice.id === session.identity)?.name ?? session.me?.name ?? session.identity;
}

export function IdentityMenu({ session, feedback, hidden, beforeConsole }: {
  session: Session; feedback: Feedback; hidden?: boolean; beforeConsole?: () => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const location = useLocation();
  useEffect(() => { if (menu.current) menu.current.open = false; }, [location.key]);
  const [left, setLeft] = useState(elevationLeft(session.elevation));
  useEffect(() => {
    setLeft(elevationLeft(session.elevation));
    if (!session.elevation) return;
    const timer = setInterval(() => setLeft(elevationLeft(session.elevation)), 1000);
    return () => clearInterval(timer);
  }, [session.elevation]);
  const owner = session.kind === 'owner';
  // Accounts are administered by owners and by USERs whose permits allow $.accounts.list.
  const [accounts, setAccounts] = useState(false);
  useEffect(() => {
    let live = true;
    if (session.kind === 'owner') setAccounts(true);
    else if (session.kind === 'user') void checkCall('~', '$.accounts.list').then(value => { if (live) setAccounts(value); }, () => {});
    return () => { live = false; };
  }, [session.kind, session.key]);
  const label = identityLabel(session);
  const close = () => { if (menu.current) menu.current.open = false; };
  return <details ref={menu} className="account-menu" data-identity={session.kind} hidden={hidden}>
    <summary aria-label={'Act as ' + label} title={session.identity}>
      <span className="avatar" aria-hidden="true">{owner ? <ShieldAlert size={17}/> : session.kind === 'lease' ? <KeyRound size={16}/> : label.slice(0, 1).toUpperCase()}</span>
      <span className="account-label">
        <strong>{label}</strong>
        {owner && <small className="owner-time" aria-live="off">{session.actingAs ? 'Owner as this node · ' : 'Owner · '}{clockText(left)}</small>}
        {session.kind === 'lease' && <small>Lease</small>}
      </span>
      <span className="chevron" aria-hidden="true">⌃</span>
    </summary>
    <div className="account-items">
      <p className="account-section">Act as</p>
      <div className="identity-options" role="group" aria-label="Act as">
        {session.choices.map(choice => {
          const current = choice.id === session.identity;
          const inactive = (!!choice.lease && !choice.lease.active) || !!choice.inactive;
          return <button key={choice.id} type="button" className="identity-option" data-lease={choice.lease ? '' : undefined}
            aria-pressed={current} disabled={inactive} title={choice.lease?.lessorName ? 'Lent by ' + choice.lease.lessorName : choice.id}
            onClick={() => { close(); if (!current) session.choose(choice.id); }}>
            {choice.lease ? <KeyRound size={14} aria-hidden="true"/> : <span className="identity-initial" aria-hidden="true">{choice.name.slice(0, 1).toUpperCase()}</span>}
            <span className="identity-name">{choice.name}</span>
            {inactive && <small>{choice.inactive ?? choice.lease?.reason}</small>}
            {current && <Check className="identity-check" size={15} aria-label="Current"/>}
          </button>;
        })}
        {session.account.owner && !owner && <Action className="identity-option identity-owner" feedback={feedback}
          run={async () => { close(); await session.actAsOwner(); }}><ShieldAlert size={14} aria-hidden="true"/>
          <span className="identity-name">Act as owner…</span></Action>}
        {owner && session.actingAs && <button type="button" className="identity-option identity-owner" onClick={() => { close(); session.actAs(null); }}>
          <ShieldAlert size={14} aria-hidden="true"/><span className="identity-name">Act as the workspace again</span></button>}
      </div>
      <hr/>
      {session.kind !== 'lease' && <Link id="nav-account" to={'/nodes/' + encodeURIComponent(owner ? '~' : session.identity) + '/account'} onClick={close}>Account</Link>}
      {accounts && <Link id="nav-accounts" to="/nodes/~/accounts" onClick={close}>Accounts</Link>}
      <ThemeSetting />
      <a id="nav-rpc" href="/console" target="_blank" rel="noopener" onClick={() => { close(); beforeConsole?.(); }}>Console</a>
      <Action id="logout" feedback={feedback} run={session.signOut}>Sign out</Action>
    </div>
  </details>;
}
