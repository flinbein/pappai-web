// Your account (account.*) and the administration of accounts on the workspace ($.accounts.*, docs/accounts.md).
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Mail, MonitorSmartphone, Pencil, Plus, Trash2, UserCog, Users } from 'lucide-react';
import { call, errorMessage, rpc, type DirectoryNode } from './api';
import { Action, Dialog, useMounted, type Feedback } from './controls';
import { confirmPasskey, createPasskey } from './auth';
import { usePappaiEvent } from './use-pappai-event';
import { NodeReference } from './node-overview';
import { accountsQuery, addPasskey, changeEmail, deletePasskey, lastSignIn, sessionLabel } from '../logic/account-logic';
import { passkeyName } from '../logic/link-pages';
import type { Session } from './session';

type Choose = (id: string) => void;
type AccountInfo = {id: string; email: string; owner: boolean; users: string[]; lastSignInAt?: number | null; createdAt?: number; createdBy?: {user?: string} | null};

function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{data?: T; error?: string}>({});
  const mounted = useMounted();
  const reload = useCallback(() => load().then(data => { if (mounted.current) setState({data}); },
    reason => { if (mounted.current) setState(previous => ({...previous, error: errorMessage(reason)})); }), deps);
  useEffect(() => { void reload(); }, [reload]);
  return {...state, reload};
}

const when = (at?: number | null) => at ? new Date(at).toLocaleString() : 'never';

export function AccountPage({session, nodes, choose}: {session: Session; nodes: DirectoryNode[]; choose: Choose}) {
  if (session.kind === 'lease') return <section className="account-page"><h2>Your account</h2>
    <p>This tab acts through a lease, which has no account. Choose one of your users in the menu at the bottom left to manage your account.</p></section>;
  return <OwnAccount nodes={nodes} choose={choose}/>;
}

function OwnAccount({nodes, choose}: {nodes: DirectoryNode[]; choose: Choose}) {
  const account = useLoad(() => rpc<AccountInfo>('account.get', {}), []);
  const passkeys = useLoad(() => rpc<{passkeys: {id: string; name: string; createdAt: number; lastUsedAt: number | null}[]}>('account.passkeys.list', {}), []);
  const sessions = useLoad(() => rpc<{sessions: {id: string; agent: string | null; current: boolean; createdAt: number; lastSeenAt?: number}[]}>('account.sessions.list', {}), []);
  const [message, setMessage] = useState('');
  const [renaming, setRenaming] = useState<{id: string; name: string}>();
  const [changingEmail, setChangingEmail] = useState(false);
  if (account.error && !account.data) return <section className="account-page"><p role="alert">{account.error}</p></section>;
  if (!account.data) return <section className="account-page"><p role="status">Loading account…</p></section>;
  const a = account.data;
  return <section className="account-page" aria-labelledby="account-title">
    <div className="overview-heading">
      <span className="overview-emblem" aria-hidden="true"><UserCog size={44} strokeWidth={1.5}/></span>
      <div className="overview-identity">
        <h2 id="account-title">Your account</h2>
        <div className="overview-identity-line"><span className="overview-type">{a.owner ? 'OWNER' : 'ACCOUNT'}</span><code>{a.id}</code></div>
      </div>
    </div>
    <ul className="overview-rows">
      <li className="overview-row"><div><Mail className="overview-row-icon" size={18}/><span>Email</span><span className="overview-value">{a.email}</span></div>
        <button type="button" className="overview-row-retry overview-icon-button" aria-label="Change email" title="Change email" onClick={() => setChangingEmail(true)}><Pencil size={14}/></button></li>
      <li className="overview-row"><div><Check className="overview-row-icon" size={18}/><span>Sign-in</span><span className="overview-value">{lastSignIn(a.lastSignInAt ?? null)}</span></div></li>
    </ul>

    <h2 className="account-section-title"><KeyRound size={18}/> Passkeys</h2>
    <div className="setting-table"><table><thead><tr><th>Name</th><th>Created</th><th>Last used</th><th/></tr></thead><tbody>
      {(passkeys.data?.passkeys ?? []).map(key => <tr key={key.id}><td>{key.name}</td><td><small>{when(key.createdAt)}</small></td><td><small>{when(key.lastUsedAt)}</small></td>
        <td className="setting-row-actions">
          <button type="button" className="overview-icon-button" aria-label={`Rename ${key.name}`} title="Rename" onClick={() => setRenaming({id: key.id, name: key.name})}><Pencil size={14}/></button>
          <Action className="overview-icon-button" aria-label={`Remove ${key.name}`} title="Remove" feedback={setMessage}
            run={async () => { await deletePasskey((method, params) => rpc(method, params ?? {}), key.id, confirmPasskey); setMessage('Removed ' + key.name + '.'); await passkeys.reload(); }}><Trash2 size={14}/></Action>
        </td></tr>)}
    </tbody></table></div>
    <Action className="secondary" feedback={setMessage} run={async () => {
      const result = await addPasskey((method, params) => rpc(method, params ?? {}), {usePasskey: confirmPasskey, createPasskey, name: passkeyName(navigator.userAgent)});
      setMessage(result === 'added' ? 'Passkey added.' : `A link to create a passkey was sent to ${a.email}.`);
      await passkeys.reload();
    }}><Plus size={14}/> Add a passkey</Action>
    <small className="setting-help"> You confirm with one of your passkeys first.</small>

    <h2 className="account-section-title"><MonitorSmartphone size={18}/> Sessions</h2>
    <div className="setting-table"><table><thead><tr><th>Browser</th><th>Since</th><th/></tr></thead><tbody>
      {(sessions.data?.sessions ?? []).map(s => <tr key={s.id}><td>{sessionLabel(s)}</td><td><small>{when(s.createdAt)}</small></td>
        <td className="setting-row-actions">{!s.current && <Action className="secondary" feedback={setMessage}
          run={async () => { await rpc('account.sessions.end', {id: s.id}); await sessions.reload(); }}>End</Action>}</td></tr>)}
    </tbody></table></div>

    <h2 className="account-section-title"><Users size={18}/> Users</h2>
    <ul className="account-users">{a.users.map(user => <li key={user}><NodeReference id={user} nodes={nodes} choose={choose}/></li>)}</ul>
    <p role="status">{message}</p>

    {renaming && <Dialog id="passkey-rename" labelledBy="passkey-rename-title" close={() => setRenaming(undefined)}>
      <h2 id="passkey-rename-title">Rename passkey</h2>
      <form onSubmit={async event => {
        event.preventDefault();
        try { await rpc('account.passkeys.rename', {id: renaming.id, name: renaming.name.trim()}); setRenaming(undefined); await passkeys.reload(); }
        catch (reason) { setMessage(errorMessage(reason)); }
      }}>
        <label>Name<input value={renaming.name} onChange={event => setRenaming({...renaming, name: event.target.value})} required autoFocus/></label>
        <div className="app-actions"><button type="button" className="secondary" onClick={() => setRenaming(undefined)}>Cancel</button><button type="submit">Save</button></div>
      </form>
    </Dialog>}
    {changingEmail && <EmailDialog current={a.email} close={() => setChangingEmail(false)} feedback={setMessage}/>}
  </section>;
}

function EmailDialog({current, close, feedback}: {current: string; close: () => void; feedback: Feedback}) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<'sent' | 'enroll'>();
  const [error, setError] = useState('');
  return <Dialog id="email-change" labelledBy="email-change-title" close={close}>
    <h2 id="email-change-title">Change email</h2>
    {sent === 'enroll' ? <><p>Changing the email is confirmed with a passkey, and this account has none. A link to create one was sent to {current}: create a passkey with it, then change the email.</p>
      <div className="app-actions"><button type="button" onClick={close}>Close</button></div></>
      : sent ? <><p>A confirmation link is on its way to <strong>{email}</strong>. Open it within 10 minutes; until then {current} stays in use.</p>
      <div className="app-actions"><button type="button" onClick={close}>Close</button></div></>
      : <form onSubmit={async event => {
        event.preventDefault();
        try {
          const result = await changeEmail((method, params) => rpc(method, params ?? {}), email.trim(), confirmPasskey);
          setSent(result);
          feedback(result === 'sent' ? 'A confirmation link was sent to ' + email.trim() + '.' : 'A link to create a passkey was sent to ' + current + '.');
        }
        catch (reason) { setError(errorMessage(reason)); }
      }}>
        <p>Now {current}. You confirm the change with one of your passkeys.</p>
        <label>New email address<input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoFocus autoComplete="email"/></label>
        <p role="alert">{error}</p>
        <div className="app-actions"><button type="button" className="secondary" onClick={close}>Cancel</button><button type="submit">Send confirmation link</button></div>
      </form>}
  </Dialog>;
}

// ---- Accounts (on ~) ----

export function AccountsPage({session, nodes, choose, selected, select}: {
  session: Session; nodes: DirectoryNode[]; choose: Choose; selected?: string; select: (id?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { const timer = setTimeout(() => setSearch(query), 300); return () => clearTimeout(timer); }, [query]);
  const list = useLoad(() => call<{accounts: AccountInfo[]}>('~', '$.accounts.list', accountsQuery(search)), [search]);
  usePappaiEvent({node: '~', events: '$.accounts.changed'}, () => void list.reload());
  const owner = session.kind === 'owner';
  const card = list.data?.accounts.find(a => a.id === selected);
  if (card) return <AccountCard key={card.id} account={card} owner={owner} nodes={nodes} choose={choose} close={() => select(undefined)}
    changed={() => void list.reload()}/>;
  if (selected && list.data) return <section className="account-page"><p role="status">This account no longer exists.</p>
    <button type="button" className="secondary" onClick={() => select(undefined)}>All accounts</button></section>;
  return <>
    <section className="account-page" aria-labelledby="accounts-title">
      <div className="setting-heading-row"><h2 id="accounts-title">Accounts</h2>
        <button type="button" className="secondary" onClick={() => setCreating(true)}><Plus size={14}/> New account</button></div>
      <input type="search" aria-label="Search accounts by email" placeholder="Search by email" value={query} onChange={event => setQuery(event.target.value)}/>
      {list.error && !list.data ? <p role="alert">{list.error}</p> : !list.data ? <p role="status">Loading…</p> :
        <div className="setting-table"><table className="accounts-table"><thead><tr><th>Email</th><th>Users</th><th>Last sign-in</th></tr></thead><tbody>
          {list.data.accounts.map(a => <tr key={a.id} data-selected={a.id === selected || undefined} className="setting-clickable" onClick={() => select(a.id)}>
            <td><button type="button" className="console-row-link">{a.email}</button>{a.owner && <span className="account-owner-badge">Owner</span>}</td>
            <td>{a.users.length}</td><td><small>{a.lastSignInAt ? new Date(a.lastSignInAt).toLocaleDateString() : 'never signed in'}</small></td></tr>)}
        </tbody></table>{!list.data.accounts.length && <p className="setting-help">No accounts match.</p>}</div>}
      <p role="status">{message}</p>
    </section>
    {creating && <CreateAccountDialog owner={owner} close={() => setCreating(false)} created={id => { setMessage('Account created.'); void list.reload(); select(id); }}/>}
  </>;
}

function CreateAccountDialog({owner, close, created}: {owner: boolean; close: () => void; created: (id: string) => void}) {
  const [email, setEmail] = useState('');
  const [makeOwner, setMakeOwner] = useState(false);
  const [error, setError] = useState('');
  return <Dialog id="account-create" labelledBy="account-create-title" close={close}>
    <h2 id="account-create-title">New account</h2>
    <form onSubmit={async event => {
      event.preventDefault();
      try { const {id} = await call<{id: string}>('~', '$.accounts.create', {email: email.trim(), ...(owner && makeOwner ? {owner: true} : {})}); close(); created(id); }
      catch (reason) { setError(errorMessage(reason)); }
    }}>
      <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoFocus/></label>
      {owner && <label className="checkbox"><input type="checkbox" checked={makeOwner} onChange={event => setMakeOwner(event.target.checked)}/>Owner</label>}
      <small>No email is sent now. The person asks for a sign-in link on the sign-in page, or you send one from the account’s card.</small>
      <p role="alert">{error}</p>
      <div className="app-actions"><button type="button" className="secondary" onClick={close}>Cancel</button><button type="submit">Create</button></div>
    </form>
  </Dialog>;
}

function AccountCard({account: a, owner, nodes, choose, close, changed}: {
  account: AccountInfo; owner: boolean; nodes: DirectoryNode[]; choose: Choose; close: () => void; changed: () => void;
}) {
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [dialog, setDialog] = useState<'email' | 'revoke' | 'delete'>();
  const [typed, setTyped] = useState('');
  const [newEmail, setNewEmail] = useState(a.email);
  const run = async (method: string, input: Record<string, unknown>, done: string) => {
    await call('~', method, {account: a.id, ...input});
    setMessage(done);
    setDialog(undefined);
    changed();
  };
  return <section className="account-card" aria-labelledby="account-card-title">
    <button type="button" className="secondary account-back" onClick={close}>‹ All accounts</button>
    <h2 id="account-card-title">{a.email}</h2>
    <div className="overview-identity-line"><code>{a.id}</code>
      <Action className="overview-icon-button" aria-label="Copy ID" title="Copy ID" feedback={setMessage}
        run={async () => { await navigator.clipboard.writeText(a.id); setCopied(true); }}>{copied ? <Check size={15}/> : <Copy size={15}/>}</Action></div>
    <dl className="lease-facts">
      <dt>Owner</dt><dd>{owner ? <label className="checkbox account-owner-toggle"><input type="checkbox" checked={a.owner}
        onChange={event => void run('$.accounts.setOwner', {owner: event.target.checked}, event.target.checked ? 'Now an owner.' : 'No longer an owner.').catch(reason => setMessage(errorMessage(reason)))}/>Owner</label>
        : a.owner ? 'Yes' : 'No'}</dd>
      <dt>Sign-in</dt><dd>{lastSignIn(a.lastSignInAt ?? null)}</dd>
      {a.createdBy !== undefined && <><dt>Created by</dt><dd><small>{a.createdBy?.user ? <NodeReference id={a.createdBy.user} nodes={nodes} choose={choose}/> : 'an owner'}</small></dd></>}
    </dl>
    <h3>Users</h3>
    {a.users.length ? <ul className="account-users">{a.users.map(user => <li key={user}><NodeReference id={user} nodes={nodes} choose={choose}/></li>)}</ul> : <p className="setting-help">No users.</p>}
    <div className="app-actions account-actions">
      <Action className="secondary" feedback={setMessage} run={() => run('$.accounts.link', {}, `A sign-in link was sent to ${a.email}.`)}><Mail size={14}/> Send sign-in link</Action>
      {owner && <button type="button" className="secondary" onClick={() => setDialog('email')}>Change email</button>}
      <button type="button" className="secondary" onClick={() => setDialog('revoke')}>Revoke passkeys and sessions</button>
      <button type="button" className="secondary tree-danger" onClick={() => { setTyped(''); setDialog('delete'); }}>Delete account…</button>
    </div>
    <p role="status">{message}</p>
    {dialog === 'email' && <Dialog id="account-email" labelledBy="account-email-title" close={() => setDialog(undefined)}>
      <h2 id="account-email-title">Change the email of {a.email}</h2>
      <form onSubmit={event => { event.preventDefault(); void run('$.accounts.setEmail', {email: newEmail.trim()}, 'Email changed.').catch(reason => setMessage(errorMessage(reason))); }}>
        <label>New email<input type="email" value={newEmail} onChange={event => setNewEmail(event.target.value)} required autoFocus/></label>
        <small>Links sent before stop working, and the old address is told.</small>
        <div className="app-actions"><button type="button" className="secondary" onClick={() => setDialog(undefined)}>Cancel</button><button type="submit">Change</button></div>
      </form>
    </Dialog>}
    {dialog === 'revoke' && <Dialog id="account-revoke" labelledBy="account-revoke-title" close={() => setDialog(undefined)}>
      <h2 id="account-revoke-title">Revoke passkeys and sessions?</h2>
      <p>{a.email} is signed out everywhere and loses every passkey. They can get a new one with a sign-in link.</p>
      <div className="app-actions"><button type="button" className="secondary" onClick={() => setDialog(undefined)}>Cancel</button>
        <Action className="tree-danger-action" feedback={setMessage} run={() => run('$.accounts.revoke', {}, 'Passkeys and sessions revoked.')}>Revoke</Action></div>
    </Dialog>}
    {dialog === 'delete' && <Dialog id="account-delete" labelledBy="account-delete-title" close={() => setDialog(undefined)}>
      <h2 id="account-delete-title">Delete {a.email}?</h2>
      <p>{a.users.length ? <>These users stay, in error: {a.users.map(user => nodes.find(n => n.id === user)?.name ?? user).join(', ')}.</> : 'It has no users.'}</p>
      <label>Type the email to confirm<input value={typed} onChange={event => setTyped(event.target.value)} autoFocus autoComplete="off"/></label>
      <div className="app-actions"><button type="button" className="secondary" onClick={() => setDialog(undefined)}>Cancel</button>
        <Action className="tree-danger-action" disabled={typed.trim().toLowerCase() !== a.email.toLowerCase()} feedback={setMessage}
          run={async () => { await run('$.accounts.delete', {}, 'Deleted.'); close(); }}>Delete account</Action></div>
    </Dialog>}
  </section>;
}
