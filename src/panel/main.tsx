import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { errorMessage, getSession, login, logout, recover, register, startPanelConnection, stopPanelConnection } from './api';
import type { Session } from './api';
import { Action, field, Form, Submit } from './controls';
import type { Feedback } from './controls';
import { McpConsent } from './mcp-consent';
import { Workspace } from './workspace';
import './theme';
import './style.css';

function readRecoveryLink() {
  const url = new URL(location.href);
  const code = url.searchParams.get('otp');
  if (code !== null) {
    url.searchParams.delete('otp');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  return code || undefined;
}

function SignIn({ reload, feedback }: { reload: () => Promise<void>; feedback: Feedback }) {
  return <section id="signin">
    <h1>Sign in to your workspace</h1>
    <Action id="login" feedback={feedback} run={async () => { await login(); await reload(); }}>Sign in with a passkey</Action>
    <details><summary>Register a passkey</summary>
      <Form id="activate" feedback={feedback} submit={async form => {
        await register(field(form, 'code').trim());
        form.reset();
        await reload();
      }}>
        <label>One-time code<input name="code" autoComplete="one-time-code" required /></label>
        <Submit>Register</Submit>
      </Form>
    </details>
    <details><summary>Get recovery links by email</summary>
      <Form id="recovery" feedback={feedback} submit={async form => {
        await recover(field(form, 'email'));
        feedback('If recovery is available, you’ll receive an email with registration links.');
      }}>
        <label>Recovery email address<input name="email" type="email" autoComplete="email" required /></label>
        <Submit>Send recovery email</Submit>
      </Form>
    </details>
  </section>;
}

function Panel() {
  const [recoveryCode, setRecoveryCode] = useState(initialRecoveryCode);
  const [registering, setRegistering] = useState(false);
  const [session, setSession] = useState<Session>();
  const [notice, setNotice] = useState('');
  const revision = useRef(0);
  const reload = useCallback(async () => {
    const attempt = ++revision.current;
    const next = await getSession();
    if (attempt !== revision.current) return;
    if (next.user) {
      startPanelConnection(next.user, reason => {
        revision.current++;
        stopPanelConnection();
        setSession({ user: null, canChooseSandbox: false, canManageApps: false });
        setNotice(reason ?? 'Your session has ended. Sign in again.');
      }, next.browserSession);
    } else {
      stopPanelConnection();
    }
    setSession(next);
    setNotice('');
  }, []);
  useEffect(() => {
    const load = () => void reload().catch(error => setNotice(errorMessage(error)));
    const leave = () => { revision.current++; stopPanelConnection(); };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        flushSync(() => setSession(undefined));
        load();
      }
    };
    load();
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
      leave();
    };
  }, [reload]);

  return <>
    <main>
      {session && (recoveryCode
        ? <section id="signin">
          <h1>Register a passkey</h1>
          <div className="app-actions">
            <Action id="register-link" feedback={setNotice} run={async () => {
              setRegistering(true);
              try {
                await register(recoveryCode);
                setRecoveryCode(undefined);
                await reload();
              } finally {
                setRegistering(false);
              }
            }}>Continue registration</Action>
            <button type="button" className="secondary" disabled={registering} onClick={() => {
              setRecoveryCode(undefined);
              setNotice('');
            }}>Cancel</button>
          </div>
        </section>
        : session.user
        ? location.pathname==='/connect/mcp' ? <McpConsent key={session.browserSession ?? session.user} /> : <Workspace key={session.browserSession ?? session.user} session={session} feedback={setNotice} signOut={async () => { await logout(); await reload(); }} />
        : <SignIn reload={reload} feedback={setNotice} />)}
      <p id="notice" role="status">{notice}</p>
    </main>
  </>;
}

const initialRecoveryCode = readRecoveryLink();
const router = createBrowserRouter([{ path: '*', element: <Panel /> }]);
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);
