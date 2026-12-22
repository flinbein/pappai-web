// Sign-in over /api/auth (docs/accounts.md): passkeys, a sign-in link by email, the session and owner elevation.
import { RpcError } from './transport.ts';
import type { HeldLease, UserStatus } from '../logic/identity';

export type Account = {id: string; email: string; owner: boolean; users: string[]; userStatus?: Record<string, UserStatus>};
export type Elevation = {elevation: string; idleUntil: number};

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(path, {method: 'POST', credentials: 'same-origin',
    headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new RpcError(data.message ?? `Request failed (${response.status})`, data.code ?? 'pappai.failed');
  return data as T;
}

// The account and the leases its USERs hold (as account.leases answers, which a tab acting through a lease cannot ask).
export async function getSession(): Promise<{account: Account; leases: HeldLease[]} | null> {
  const response = await fetch('/api/auth/session', {credentials: 'same-origin', cache: 'no-store'});
  if (response.status === 401) return null;
  if (!response.ok) throw new RpcError('Cannot read the session', 'pappai.failed');
  const body = await response.json();
  return {account: body.account, leases: body.leases ?? []};
}

// Sends a sign-in link when the address belongs to an account; the answer is the same either way.
export const requestLink = (email: string) => post<{sent: true}>('/api/auth/link', {email});

async function usePasskey(options: unknown): Promise<unknown> {
  const credential = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options as PublicKeyCredentialRequestOptionsJSON),
  });
  if (!(credential instanceof PublicKeyCredential)) throw new RpcError('Passkey sign-in was canceled.', 'pappai.cancelled');
  return credential.toJSON();
}

export async function signIn(): Promise<Account> {
  const start = await post<{challengeId: string; options: unknown}>('/api/auth/passkey/options');
  return (await post<{account: Account}>('/api/auth/passkey/login', {challengeId: start.challengeId, response: await usePasskey(start.options)})).account;
}

export const signOut = () => post('/api/auth/logout');

// Owner elevation for this tab: a fresh passkey confirmation.
export async function elevate(): Promise<Elevation> {
  const start = await post<{challengeId: string; options: unknown}>('/api/auth/elevate/options');
  return post('/api/auth/elevate', {challengeId: start.challengeId, response: await usePasskey(start.options)});
}

// The controller's identity check: the node's name when the tab may act as it, otherwise the refusal.
export async function checkIdentity(identity: string, elevation?: string): Promise<{ok: true; name: string} | {ok: false; status: number; message?: string}> {
  const response = await fetch('/api/auth/identity?as=' + encodeURIComponent(identity), {credentials: 'same-origin', cache: 'no-store',
    headers: elevation ? {'x-pappai-elevation': elevation} : {}});
  const body = await response.json().catch(() => ({}));
  return response.ok ? {ok: true, name: body.name ?? identity} : {ok: false, status: response.status, message: body.message};
}

export async function createPasskey(options: unknown): Promise<unknown> {
  const credential = await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options as PublicKeyCredentialCreationOptionsJSON),
  });
  if (!(credential instanceof PublicKeyCredential)) throw new RpcError('No passkey was created.', 'pappai.cancelled');
  return credential.toJSON();
}
export { usePasskey as confirmPasskey };

// An emailed enroll link: check it (without using it), create the passkey, store it. No session is opened.
export const enrollOptions = (token: string) => post<{challengeId: string; options: unknown; email: string}>('/api/auth/enroll/options', {token});
export async function enroll(token: string, start: {challengeId: string; options: unknown}, name: string) {
  await post('/api/auth/enroll/verify', {token, challengeId: start.challengeId, response: await createPasskey(start.options), name});
}
export const confirmEmail = (token: string) => post<{email?: string}>('/api/auth/email/confirm', {token});
