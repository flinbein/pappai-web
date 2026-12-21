// The consent page of OAuth Connect (/connect?request=ID, docs/transports.md): who gets access (the redirect host), as
// which USER, with which template. Approving creates a lease; the browser then returns to the application.
import { useEffect, useState } from 'react';
import { getSession } from './auth';
import { hostLabel } from '../logic/connect-logic';
import { SessionScreens } from './sign-in';

type Info = {clientName: string; clientNameVerified: boolean; redirectHost: string; users: string[]; templates: string[]};
const TEMPLATE_LABEL: Record<string, string> = {full: 'Full access', readOnly: 'Read-only', isolated: 'Isolated'};

export function ConnectPage() {
  const request = new URLSearchParams(location.search).get('request') ?? '';
  const [info, setInfo] = useState<Info | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = async () => {
    const session = await getSession().catch(() => null);
    setSignedIn(!!session);
    if (!session) return;
    const response = await fetch(`/api/oauth/request?id=${encodeURIComponent(request)}`, {credentials: 'same-origin'});
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setError(body.message ?? 'This connection request is no longer valid.'); return; }
    setInfo(body);
    const pairs = await Promise.all(body.users.map(async (user: string) => {
      const res = await fetch(`/api/auth/identity?as=${encodeURIComponent(user)}`, {credentials: 'same-origin'});
      return [user, res.ok ? (await res.json()).name : user];
    }));
    setNames(Object.fromEntries(pairs));
  };
  useEffect(() => { void load(); }, []);
  const decide = async (approve: boolean, form?: HTMLFormElement) => {
    const fields = form ? new FormData(form) : null;
    const response = await fetch('/api/oauth/consent', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json'},
      body: JSON.stringify({request, approve, ...(fields ? {as: fields.get('as'), template: fields.get('template'), name: fields.get('name') || undefined} : {})})});
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setError(body.message ?? 'The consent failed.'); return; }
    location.href = body.redirect;
  };
  if (signedIn === false) return <><SessionScreens state={{phase: 'signedOut'}} reload={load} feedback={setNotice} title="Sign in to connect an application"/>
    <p id="notice" role="status">{notice}</p></>;
  return <section id="signin" className="connect-page">
    {error ? <><h1>Connect an application</h1><p role="alert">{error}</p></>
      : !info ? <p role="status">Loading…</p>
      : <>
        <h1>Allow <span className="connect-host">{hostLabel(info.redirectHost)}</span> to use your workspace?</h1>
        <p><small>It calls itself “{info.clientName}” (not verified).</small></p>
        <form onSubmit={event => { event.preventDefault(); void decide(true, event.currentTarget); }}>
          <label>Act as<select name="as" required>{info.users.map(user => <option key={user} value={user}>{names[user] ?? user}</option>)}</select></label>
          <label>Access<select name="template" defaultValue="readOnly">{info.templates.map(template => <option key={template} value={template}>{TEMPLATE_LABEL[template] ?? template}</option>)}</select></label>
          <label>Lease name<input name="name" placeholder={info.clientName} /></label>
          <div className="app-actions"><button type="submit">Allow</button>
            <button type="button" className="secondary" onClick={() => void decide(false)}>Deny</button></div>
        </form>
      </>}
  </section>;
}
