// Files to upload, with their paths relative to the target folder: dropped from the system (folders through
// webkitGetAsEntry) or picked with an input (webkitRelativePath for a folder input). And the PUT of one file.
export type Picked = {file: File; path: string};

type EntryLike = {isFile: boolean; isDirectory: boolean; name: string;
  file?: (ok: (f: File) => void, fail?: (e: unknown) => void) => void;
  createReader?: () => {readEntries: (ok: (entries: EntryLike[]) => void, fail?: (e: unknown) => void) => void}};

export async function collectEntries(entries: EntryLike[], prefix = ''): Promise<Picked[]> {
  const out: Picked[] = [];
  for (const e of entries) {
    const path = prefix + e.name;
    if (e.isFile && e.file) out.push({file: await new Promise<File>((ok, fail) => e.file!(ok, fail)), path});
    else if (e.isDirectory && e.createReader) {
      const reader = e.createReader();
      // A reader answers in chunks; an empty one ends the folder.
      for (;;) {
        const chunk = await new Promise<EntryLike[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!chunk.length) break;
        out.push(...await collectEntries(chunk, `${path}/`));
      }
    }
  }
  return out;
}

export const fromFileList = (files: ArrayLike<File>): Picked[] =>
  Array.from(files).map(file => ({file, path: (file as File & {webkitRelativePath?: string}).webkitRelativePath || file.name}));

// Dropped items: entries first (they keep folders), files otherwise.
export async function fromDataTransfer(dt: DataTransfer): Promise<Picked[]> {
  const entries = Array.from(dt.items ?? []).map(i => (i as any).webkitGetAsEntry?.() as EntryLike | null).filter((e): e is EntryLike => !!e);
  return entries.length ? collectEntries(entries) : fromFileList(dt.files);
}

// PUT with upload progress (fetch has none). The elevation travels as a header: the controller ignores it in the URL
// of anything but a download.
export function putFile(url: string, file: File, headers: Record<string, string>, onProgress: (sent: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.withCredentials = true;
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = e => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { resolve(); return; }
      let body: any = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      reject(Object.assign(new Error(body.message ?? `Upload failed (${xhr.status})`), {code: body.code ?? 'pappai.failed'}));
    };
    xhr.onerror = () => reject(Object.assign(new Error('The upload was interrupted'), {code: 'pappai.disconnected'}));
    xhr.onabort = () => reject(Object.assign(new Error('Cancelled'), {code: 'pappai.cancelled'}));
    signal.addEventListener('abort', () => xhr.abort(), {once: true});
    xhr.send(file);
  });
}
