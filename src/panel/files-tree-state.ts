export type FileKind = 'directory' | 'file';

export function fileParent(path: string) {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

export function fileName(path: string) {
  return path.split('/').at(-1) || '/';
}

export function fileChild(parent: string, name: string) {
  return (parent === '/' ? '' : parent) + '/' + name;
}

export function isHiddenFilePath(path: string) {
  if (path === '/') return false;
  const [root, ...parts] = path.slice(1).split('/');
  return (root !== 'tmp' && root !== 'workspace') || parts.some(name => name.startsWith('.'));
}

export function chooseFile(selection: string[], path: string, mode: 'select' | 'add' | 'toggle') {
  if (mode === 'select' || !selection.length) return [path];
  if (fileParent(selection[0]) !== fileParent(path)) return selection;
  if (selection.includes(path)) return mode === 'toggle' ? selection.filter(selected => selected !== path) : selection;
  return [...selection, path];
}

export function fileDragPaths(selection: string[], path: string) {
  return selection.includes(path) ? selection : [path];
}

export function canTransferTo(paths: string[], directory: string) {
  return paths.length > 0 && paths.every(path => path !== directory && fileParent(path) !== directory && !directory.startsWith(path + '/'));
}

export function fileInputFor(executable: string, paths: string[], type: FileKind) {
  if (paths.length === 1 && type === 'file' && paths[0] !== executable) return paths[0];
}
