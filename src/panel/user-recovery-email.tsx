import { useEffect, useState } from 'react';
import { call, errorMessage } from './api';
import { field, Form, Submit } from './controls';

const getEmail = '$.user.recovery.email.get';
const setEmail = '$.user.recovery.email.set';

export function UserRecoveryEmail({ id, getVersion, setVersion, saved }: {
  id: string;
  getVersion?: string;
  setVersion?: string;
  saved?: () => Promise<void>;
}) {
  const [email, setAddress] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getVersion) return;
    let active = true;
    setLoaded(false);
    void call<{email: string | null}>(id, getEmail, {}, getVersion).then(result => {
      if (!active) return;
      setAddress(result.email ?? '');
      setLoaded(true);
    }, reason => {
      if (active) setError(errorMessage(reason));
    });
    return () => { active = false; };
  }, [id, getVersion]);

  async function save(address: string | null) {
    await call(id, setEmail, {email: address}, setVersion);
    setAddress(address ?? '');
    setMessage(address ? 'Recovery email saved.' : 'Recovery email removed.');
    await saved?.();
  }

  return <section aria-labelledby="recovery-email-heading">
    <h2 id="recovery-email-heading">Recovery email</h2>
    {getVersion && !loaded && !error && <p role="status">Loading recovery email…</p>}
    {setVersion && <Form id="recovery-email" feedback={setError} submit={async form => {
      setMessage('');
      await save(field(form, 'email').trim() || null);
    }}>
      <label>Email address<input name="email" type="email" maxLength={255} autoComplete="email"
        value={email} onChange={event => setAddress(event.target.value)} disabled={Boolean(getVersion && !loaded && !error)} /></label>
      <small>Leave blank to remove the recovery email address.</small>
      <div className="app-actions">
        <Submit disabled={Boolean(getVersion && !loaded && !error)}>Save</Submit>
      </div>
    </Form>}
    {!setVersion && loaded && <p>{email || 'No recovery email configured.'}</p>}
    <p role="status">{message}</p>
    <p role="alert">{error}</p>
  </section>;
}
