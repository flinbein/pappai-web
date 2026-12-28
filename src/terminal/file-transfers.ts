import type {TerminalStart} from './launch-input';

// Files and handles can cross a MessagePort using structured clone. Only the
// method request may cross the network. The worker owns the HTTP transfers.
export function browserDownload(url:string, name = 'stdout.bin') {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}
export function launchPayload(command: TerminalStart) {
  const {upload:_upload,destination:_destination,offer:_offer,...request}={offer:undefined,...command};
  return request;
}
export function redirects(command:TerminalStart) {
  return !!command.stdio && (command.stdio.stdin!=='keyboard' || command.stdio.stdout!=='screen');
}
export function terminalKeyboard(command:TerminalStart) {
  return (command.stdio?.stdin ?? ('cli' in command ? command.cli.stdin : undefined) ?? 'keyboard')==='keyboard';
}

export function fileTransfers(command: TerminalStart, report: (message:string) => void, saveInBrowser: (url:string) => void) {
  const upload = new AbortController();
  const download = new AbortController();
  const pending = new Set<Promise<void>>();
  let inputStarted = false, outputStarted = false;
  function url(path: unknown, direction: string) {
    if (typeof path !== 'string' || !/^\/api\/streams\/[a-zA-Z0-9-]+\/(stdin|stdout)$/.test(path) || !path.endsWith('/' + direction))
      throw Error('Invalid stream address');
    return path;
  }
  async function transfer(info: Record<string,unknown>) {
    if (info.stdinClosed === true) upload.abort();
    if (info.stdinUrl && command.upload && !inputStarted) {
      inputStarted = true;
      const response = await fetch(url(info.stdinUrl,'stdin'), {method:'POST', redirect:'error', signal:upload.signal,
        headers:{'Content-Type':'application/octet-stream'}, body:command.upload});
      if (!response.ok) throw Error('Upload failed (HTTP ' + response.status + ')');
    }
    if (info.stdoutUrl && (command.stdio?.stdout ?? ('cli' in command ? command.cli.stdout : undefined)) === 'download' && !outputStarted) {
      outputStarted = true;
      const path = url(info.stdoutUrl,'stdout');
      if (!command.destination) { saveInBrowser(path); return; }
      const response = await fetch(path, {redirect:'error', signal:download.signal});
      if (!response.ok || !response.body) throw Error('Download failed (HTTP ' + response.status + ')');
      const writable = await command.destination.createWritable();
      await response.body.pipeTo(writable, {signal:download.signal});
    }
  }
  return {
    receive(info: Record<string,unknown>) {
      const current = transfer(info).catch(error => { if (error?.name !== 'AbortError') report(String(error)); })
        .finally(() => pending.delete(current));
      pending.add(current);
    },
    async settled() { await Promise.all([...pending]); },
    abort() { upload.abort(); download.abort(); },
  };
}
