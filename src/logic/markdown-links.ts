// Images and links in documents that name a path under /workspace open through the file API, as the tab's identity
// (an owner tab passes its elevation in the URL, as downloads do: an <img> cannot send headers).
import { fileUrl } from './files-logic.ts';

export function workspaceFileUrl(target: unknown, key: {identity: string; elevation?: string} | null | undefined): string | undefined {
  const prefix = '/workspace/';
  if (!key || typeof target !== 'string' || !target.startsWith(prefix) || /[?#]/.test(target)) return;
  try {
    const parts = target.slice(prefix.length).split('/').map(decodeURIComponent);
    if (parts.some(part => !part || part === '.' || part === '..' || /[/\\\u0000-\u001f\u007f]/.test(part))) return;
    return fileUrl('/workspace/' + parts.join('/'), key.identity, key.elevation);
  } catch {
    return;
  }
}
