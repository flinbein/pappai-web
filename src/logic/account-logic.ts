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
type PasskeyIo = {usePasskey: (options: unknown) => Promise<unknown>; askCode: () => Promise<string | null>; createPasskey: (options: unknown) => Promise<unknown>; name: string};
// Adding a passkey needs a fresh proof: account.passkeys.add answers which one ({confirm: "passkey"} with options for an
// existing passkey, or {confirm: "email"} after sending a code); with the proof it answers the registration options.
export async function addPasskey(request: Request, io: PasskeyIo): Promise<void> {
  let r = await request('account.passkeys.add', {});
  if (r?.confirm === 'passkey') r = await request('account.passkeys.add', {challengeId: r.challengeId, response: await io.usePasskey(r.options)});
  else if (r?.confirm === 'email') {
    const code = await io.askCode();
    if (!code) throw Object.assign(new Error('No code was entered'), {code: 'pappai.cancelled'});
    r = await request('account.passkeys.add', {code});
  }
  await request('account.passkeys.register', {challengeId: r.challengeId, response: await io.createPasskey(r.options), name: io.name});
}
