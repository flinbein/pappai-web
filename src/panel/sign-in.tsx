// Screens before the workspace: sign-in, an account without USERs, and choosing the tab's identity.
import { KeyRound, X } from 'lucide-react';
import { requestLink, signIn } from './auth';
import { Action, field, Form, Submit, type Feedback } from './controls';
import type { SessionState } from './session';

function SignIn({ reload, feedback, title }: { reload: () => Promise<void>; feedback: Feedback; title: string }) {
  return <section id="signin">
    <h1>{title}</h1>
    <Action id="login" feedback={feedback} run={async () => { await signIn(); await reload(); }}>Sign in with a passkey</Action>
    <details><summary>Email me a sign-in link</summary>
      <Form id="sign-in-link" feedback={feedback} submit={async form => {
        await requestLink(field(form, 'email').trim());
        feedback('If an account uses this address, a sign-in link is on its way.');
      }}>
        <label>Email address<input name="email" type="email" autoComplete="email" required /></label>
        <Submit>Send link</Submit>
        <small>The link lets you create a passkey on this device. You then sign in with it.</small>
      </Form>
    </details>
  </section>;
}

export function SessionScreens({ state, reload, feedback, title }: {
  state: Exclude<SessionState, {phase: 'ready'}>; reload: () => Promise<void>; feedback: Feedback; title: string;
}) {
  if (state.phase === 'loading') return <p className="session-loading" role="status">Loading…</p>;
  if (state.phase === 'signedOut') return <SignIn reload={reload} feedback={feedback} title={title}/>;
  if (state.phase === 'noUsers') return <section id="signin">
    <h1>You don't have access to any node yet</h1>
    <p>Ask an administrator to create a USER for {state.account.email}.</p>
  </section>;
  return <section id="signin" className="identity-chooser">
    <h1>Act as</h1>
    <p>Choose who this tab acts as. You can change it later in the menu at the bottom left.</p>
    <ul className="identity-list">{state.choices.map(choice => <li key={choice.id}>
      <button type="button" className="identity-choice" data-lease={choice.lease ? '' : undefined}
        disabled={(!!choice.lease && !choice.lease.active) || !!choice.inactive} onClick={() => state.choose(choice.id)}>
        {choice.lease ? <KeyRound className="identity-lease-icon" size={15} aria-hidden="true"/>
          : <span className="avatar" aria-hidden="true">{choice.name.slice(0, 1).toUpperCase()}</span>}
        <span className="identity-name">{choice.name}</span>
        {choice.inactive && <small>{choice.inactive}</small>}
        {choice.lease && <small>{choice.lease.active ? choice.lease.lessorName ? 'lent by ' + choice.lease.lessorName : 'lease' : choice.lease.reason}</small>}
      </button>
    </li>)}</ul>
    <Action className="secondary" feedback={feedback} run={state.signOut}>Sign out</Action>
  </section>;
}

export function IdentityBanner({ text, dismiss }: { text: string; dismiss: () => void }) {
  if (!text) return null;
  return <div className="identity-banner" role="status">
    <span>{text}</span>
    <button type="button" className="overview-icon-button" aria-label="Dismiss" title="Dismiss" onClick={dismiss}><X size={15} aria-hidden="true"/></button>
  </div>;
}
