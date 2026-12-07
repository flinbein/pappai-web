function lastChatKey(user: string, app: string) {
  return 'pappai:last-chat:' + JSON.stringify([user, app]);
}

export function lastChat(user: string, app: string) {
  try { return localStorage.getItem(lastChatKey(user, app)) ?? undefined; }
  catch { return undefined; }
}

export function rememberChat(user: string, app: string, session: string) {
  try { localStorage.setItem(lastChatKey(user, app), session); }
  catch { /* Chat remains available without browser storage. */ }
}

export function defaultChat(sessions: string[], previous?: string) {
  if (previous !== undefined && sessions.includes(previous)) return previous;
  return sessions.length === 1 ? sessions[0] : undefined;
}

export function chatAction(session: string) {
  // URL parsers resolve standalone dots as directory navigation.
  const segment = session === '.' || session === '..' || session.startsWith('~') ? '~' + session : session;
  return 'chat/' + encodeURIComponent(segment);
}

export function chatSession(segment: string) {
  return segment === '~.' || segment === '~..' || segment.startsWith('~~') ? segment.slice(1) : segment;
}

export function eventSession(data: unknown, session: string) {
  return data !== null && typeof data === 'object' && 'session' in data && data.session === session;
}
