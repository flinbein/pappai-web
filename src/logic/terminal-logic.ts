// Frames of /api/ws/terminal: text frames for control, binary frames for the terminal's bytes.
export function terminalFrames() {
  return {
    start: (rows: number, cols: number, argv?: string[]) => JSON.stringify({start: {rows, cols, ...(argv ? {argv} : {})}}),
    resize: (rows: number, cols: number) => JSON.stringify({resize: {rows, cols}}),
    control(text: string): {kind: 'exit' | 'error'; text: string} | null {
      let m: any;
      try { m = JSON.parse(text); } catch { return null; }
      if (m.exit) return {kind: 'exit', text: m.exit.exitCode !== null ? `Process exited with status ${m.exit.exitCode}` : `Process killed by ${m.exit.signal}`};
      if (m.error) return {kind: 'error', text: m.error.message ?? m.error.code};
      return null;
    },
  };
}

// Why a terminal socket closed. A refused upgrade reaches the browser without its reason, so the panel asks the
// identity check (the same request the workspace connection makes) and shows its answer.
export function closeReason(o: {opened: boolean; check: {ok: boolean; status: number; message?: string} | null}): string {
  if (o.opened) return 'Disconnected.';
  if (o.check && !o.check.ok) return o.check.message ? `Refused: ${o.check.message}` : o.check.status === 401 ? 'Refused: you are signed out.' : `Refused (${o.check.status}).`;
  return 'Could not connect.';
}
