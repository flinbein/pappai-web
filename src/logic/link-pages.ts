// The pages behind emailed links: /enroll?token= creates a passkey, /confirm-email?token= confirms a new address. The
// token leaves the address bar at once (it lands in history otherwise); the sign-in page then shows what happened.
export function takeToken(href: string): {token: string | null; clean: string} {
  const url = new URL(href);
  const token = url.searchParams.get('token');
  url.searchParams.delete('token');
  return {token: token && /^[A-Za-z0-9_-]{16,}$/.test(token) ? token : null, clean: url.pathname + url.search + url.hash};
}

// The token of a link page, taken once per document. React may render a component from scratch again before it
// commits (calling a state initializer twice); the first call already removed the token from the address.
export function tokenReader() {
  let taken: {token: string | null} | undefined;
  return (href: () => string, replace: (clean: string) => void): string | null => {
    if (!taken) {
      const {token, clean} = takeToken(href());
      taken = {token};
      replace(clean);
    }
    return taken.token;
  };
}

type Store ={getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void};
const KEY = 'pappai.signInNotice';
// A message for the sign-in page after a link page sends the person there; read once.
export function leaveNotice(store: Store, text: string) {
  try { store.setItem(KEY, text); } catch { /* The sign-in page then shows no message. */ }
}
export function takeNotice(store: Store): string {
  try {
    const text = store.getItem(KEY) ?? '';
    store.removeItem(KEY);
    return text;
  } catch { return ''; }
}

// A passkey's default name: the browser and system it was created on.
export function passkeyName(agent: string): string {
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows'
    : /Mac OS X|Macintosh/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
