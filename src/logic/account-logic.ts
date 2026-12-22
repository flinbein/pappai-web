// Logic behind the account pages.
export function sessionLabel(s: {agent: string | null; current: boolean; createdAt: number}): string {
  const a = s.agent ?? '';
  const browser = /Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : null;
  const os = /iPhone|iPad/.test(a) ? 'iOS' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac OS X|Macintosh/.test(a) ? 'macOS' : /Linux/.test(a) ? 'Linux' : null;
  const label = browser ? `${browser}${os ? ` on ${os}` : ''}` : 'Unknown browser';
  return s.current ? `${label} (this browser)` : label;
}

export function filterAccounts<T extends {id: string; email: string}>(list: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  return q ? list.filter(a => a.email.includes(q) || a.id.toLowerCase().startsWith(q)) : list;
}

// $.accounts.list searches by a part of the email on the controller.
export function accountsQuery(text: string): {email?: string} {
  const q = text.trim().toLowerCase();
  return q ? {email: q} : {};
}
export const lastSignIn = (at: number | null) => at ? `last signed in ${new Date(at).toLocaleString()}` : 'never signed in';

type Request = (method: string, params?: unknown) => Promise<any>;
type PasskeyIo = {usePasskey: (options: unknown) => Promise<unknown>; createPasskey: (options: unknown) => Promise<unknown>; name: string};
// Adding a passkey needs a fresh confirmation with an existing passkey: account.passkeys.add answers {confirm: "passkey"}
// with options to confirm, then the registration options. An account without passkeys cannot confirm: the controller
// emails it an enroll link instead ({confirm: "email"}) and the passkey is created on the link's page.
export async function addPasskey(request: Request, io: PasskeyIo): Promise<'added' | 'emailed'> {
  let r = await request('account.passkeys.add', {});
  if (r?.confirm === 'email') return 'emailed';
  if (r?.confirm === 'passkey') r = await request('account.passkeys.add', {challengeId: r.challengeId, response: await io.usePasskey(r.options)});
  await request('account.passkeys.register', {challengeId: r.challengeId, response: await io.createPasskey(r.options), name: io.name});
  return 'added';
}

type UsePasskey = (options: unknown) => Promise<unknown>;
// A method that confirms a passkey first: the first call answers {confirm: "passkey", challengeId, options}; the same
// call again with the assertion does the work. Other answers are returned as they are.
async function withPasskey(request: Request, method: string, params: Record<string, unknown>, usePasskey: UsePasskey) {
  const r = await request(method, params);
  if (r?.confirm !== 'passkey') return r;
  return request(method, {...params, challengeId: r.challengeId, response: await usePasskey(r.options)});
}

// Changing the email: after the confirmation a link goes to the new address. An account without passkeys cannot
// confirm; the controller sends an enroll link to its current address instead ({confirm: "email"}).
export async function changeEmail(request: Request, email: string, usePasskey: UsePasskey): Promise<'sent' | 'enroll'> {
  const r = await withPasskey(request, 'account.email.change', {email}, usePasskey);
  return r?.confirm === 'email' ? 'enroll' : 'sent';
}

export async function deletePasskey(request: Request, id: string, usePasskey: UsePasskey): Promise<void> {
  await withPasskey(request, 'account.passkeys.delete', {id}, usePasskey);
}
