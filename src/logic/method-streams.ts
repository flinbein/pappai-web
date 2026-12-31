// The streams of a method call from the panel (docs/apps.md, "Calls, streams and events"): a feature declares
// `streams: {stdin?, stdout?, terminal?}` as optional or required; the caller opens one socket per stream it names.
export type Declared = {stdin?: 'optional' | 'required'; stdout?: 'optional' | 'required'; terminal?: 'optional' | 'required'};
export type Routing = {stdin: 'keyboard' | 'file' | 'server'; stdout: 'screen' | 'download' | 'server'};

// In terminal mode the PTY carries both directions; in pipe mode stdin and stdout are separate. A required stream is
// always connected; an optional one when the form routes it (stdout always shows somewhere, stdin only when it has input).
export function methodStreams(declared: Declared, mode: 'terminal' | 'pipe', routing: Routing): ('stdin' | 'stdout' | 'terminal')[] {
  if (mode === 'terminal') {
    if (!declared.terminal) throw Error('This method has no terminal.');
    return ['terminal', ...(declared.stdin === 'required' ? ['stdin' as const] : []), ...(declared.stdout === 'required' ? ['stdout' as const] : [])];
  }
  if (declared.terminal === 'required') throw Error('This method needs a terminal.');
  const out: ('stdin' | 'stdout')[] = [];
  if (declared.stdin === 'required' || (declared.stdin && routing.stdin !== 'keyboard') || (declared.stdin && !declared.stdout)) out.push('stdin');
  if (declared.stdout) out.push('stdout');
  return out;
}

// Pipe output shown on a terminal screen: a bare LF becomes CRLF (a terminal's line discipline does this for a PTY).
export function screenBytes(bytes: Uint8Array, previousWasCR: boolean): {bytes: Uint8Array; lastCR: boolean} {
  const out: number[] = [];
  let cr = previousWasCR;
  for (const b of bytes) {
    if (b === 10 && !cr) out.push(13);
    out.push(b);
    cr = b === 13;
  }
  return {bytes: Uint8Array.from(out), lastCR: cr};
}

// A random stream key (at least 16 characters).
export const streamKey = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');

// How a person can run a method, the usual way first: for its result (as any call), on a terminal, or with its
// stdin and stdout. A call opens no stream, so a method that requires one has no such way.
export type CallMode = 'call' | 'terminal' | 'stdio';
export function callModes(declared: Declared = {}): CallMode[] {
  const {stdin, stdout, terminal} = declared;
  if (terminal === 'required') return ['terminal'];
  const needed = stdin === 'required' || stdout === 'required';
  return [...(terminal ? ['terminal' as const] : []), ...(needed ? [] : ['call' as const]), ...(stdin || stdout ? ['stdio' as const] : [])];
}
