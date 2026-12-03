export const fileGrantModes = ['read','write','create'] as const;
export type FileGrantMode = typeof fileGrantModes[number];
export type FileGrants = Partial<Record<FileGrantMode,string[]>>;
export interface FileGrantRow {path:string; modes:FileGrantMode[]}

const utf8 = new TextEncoder();
function isGrantPath(path:string) {
  return path.startsWith('/') && !path.includes('\0') && !path.includes('//') &&
    !/(?:^|\/)\.{1,2}(?:\/|$)/.test(path) && utf8.encode(path).length<=4096;
}

export function suggestedFilePaths(values:unknown):string[] {
  const paths=new Set<string>();
  const pending=[values];
  while (pending.length) {
    const value=pending.pop();
    if (typeof value==='string') {
      if (value.startsWith('/workspace/') && isGrantPath(value)) paths.add(value);
    } else if (value!==null && typeof value==='object') {
      const children=Object.values(value);
      for (let i=children.length-1;i>=0;i--) pending.push(children[i]);
    }
  }
  return [...paths];
}

export function fileGrantsForCall(rows:FileGrantRow[]):FileGrants {
  const paths={read:new Set<string>(),write:new Set<string>(),create:new Set<string>()};
  for (const {path,modes} of rows) {
    if (!modes.length) continue;
    if (!isGrantPath(path)) throw Error('Enter a normalized absolute path for each enabled file grant.');
    for (const mode of modes) paths[mode].add(path);
  }
  const grants:FileGrants={};
  for (const mode of fileGrantModes) {
    if (paths[mode].size>128) throw Error(`A call can include up to 128 ${mode} paths.`);
    if (paths[mode].size) grants[mode]=[...paths[mode]];
  }
  return grants;
}
