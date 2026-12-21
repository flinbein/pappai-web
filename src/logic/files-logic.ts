// URLs and paths of the file browser.
export function fileUrl(path: string, as: string, elevation?: string, extra: Record<string, string> = {}): string {
  const p = path === '/' ? '/' : path.split('/').map(encodeURIComponent).join('/');
  const q = new URLSearchParams({as, ...(elevation ? {elevation} : {}), ...extra});
  return `/api/files${p}?${q.toString().replace(/%7E/g, '~')}`;
}
export function zipUrl(paths: string[], as: string, elevation?: string): string {
  const q = new URLSearchParams({as, ...(elevation ? {elevation} : {})});
  for (const p of paths) q.append('path', p);
  return `/api/files-zip?${q.toString().replace(/%7E/g, '~')}`;
}
export const joinPath = (dir: string, name: string) => dir === '/' ? `/${name}` : `${dir}/${name}`;
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
