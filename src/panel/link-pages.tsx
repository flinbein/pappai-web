// The pages behind emailed links (docs/accounts.md): /enroll creates a passkey, /confirm-email confirms a new address.
import { useEffect, useState } from 'react';
import { KeyRound, MailCheck } from 'lucide-react';
import { confirmEmail, enroll, enrollOptions } from './auth';
import { errorMessage } from './api';
import { Action } from './controls';
import { leaveNotice, passkeyName, tokenReader } from '../logic/link-pages';

// The token leaves the address bar before anything else happens. Every link page is a document load of its own.
const readToken = tokenReader();
function useToken() {
  const [token] = useState(() => readToken(() => location.href, clean => history.replaceState(history.state, '', clean)));
  return token;
}
const toSignIn = (text: string) => { leaveNotice(sessionStorage, text); location.assign('/'); };

export function EnrollPage() {
  const token = useToken();
  const [start, setStart] = useState<{challengeId: string; options: unknown; email: string}>();
  const [error, setError] = useState(token ? '' : 'This link is incomplete. Ask for a new one on the sign-in page.');
  const [name, setName] = useState(() => passkeyName(navigator.userAgent));
  useEffect(() => { if (token) enrollOptions(token).then(setStart, reason => setError(errorMessage(reason))); }, [token]);
  return <section id="signin" className="link-page">
    <h1><KeyRound size={26} aria-hidden="true"/> Create a passkey</h1>
    {start ? <>
      <p>For <strong>{start.email}</strong>. The passkey stays on this device or in your password manager; you sign in with it next.</p>
      <label>Passkey name<input value={name} onChange={event => setName(event.target.value)} maxLength={100}/></label>
      <div className="app-actions">
        <Action id="create-passkey" feedback={setError} run={async () => {
          // A failed or cancelled attempt leaves the link usable: ask for fresh options for the next try.
          try { await enroll(token!, start, name.trim() || 'Passkey'); }
          catch (reason) { void enrollOptions(token!).then(setStart, () => {}); throw reason; }
          toSignIn('Passkey created — sign in with it');
        }}>Create passkey</Action>
        <a className="secondary-link" href="/">Back to sign-in</a>
      </div>
    </> : !error && <p role="status">Checking the link…</p>}
    {error && <><p role="alert">{error}</p><p><a href="/">Back to sign-in</a></p></>}
  </section>;
}

export function ConfirmEmailPage() {
  const token = useToken();
  const [state, setState] = useState<{done?: boolean; error?: string}>(token ? {} : {error: 'This link is incomplete.'});
  useEffect(() => { if (token) confirmEmail(token).then(() => setState({done: true}), reason => setState({error: errorMessage(reason)})); }, [token]);
  return <section id="signin" className="link-page">
    <h1><MailCheck size={26} aria-hidden="true"/> Confirm your email address</h1>
    {state.done ? <><p>Your account now uses the new address. The old address was told about the change.</p><p><a href="/">Open the workspace</a></p></>
      : state.error ? <><p role="alert">{state.error}</p><p><a href="/">Open the workspace</a></p></>
      : <p role="status">Confirming…</p>}
  </section>;
}
