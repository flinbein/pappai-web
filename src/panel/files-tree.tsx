import {createContext, useContext, useEffect, useState} from 'react';
import {rpc} from './api';
import {treeBranch, useTreeExpansion} from './tree-expansion';

const FileExpansion = createContext<ReturnType<typeof useTreeExpansion> | null>(null);

type Entry = {name: string; type: 'directory' | 'file'};

function contentsPath(path: string, name: string) {
  return path === '/' ? '/' + name : path + '/' + name;
}

function FileBranch({path}: {path: string}) {
  const [entries, setEntries] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void rpc<{entries: Entry[]}>('files.list', {path}).then(
      listing => { if (active) setEntries(listing.entries); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [path, attempt]);

  if (failed) return <p role="status">Could not list this folder. <button onClick={() => setAttempt(value => value + 1)}>Retry</button></p>;
  if (!entries) return <p role="status">Loading files…</p>;
  if (!entries.length) return <p>No files.</p>;
  return <ul>{entries.map(entry => <FileEntry key={entry.name} path={contentsPath(path, entry.name)} entry={entry}/>)}</ul>;
}

function FileEntry({path, entry}: {path: string; entry: Entry}) {
  const [branches, setBranches] = useContext(FileExpansion)!;
  const expanded = branches.has(path);
  const [visited, setVisited] = useState(expanded);
  if (entry.type === 'file') {
    const url = '/files' + path.split('/').map(encodeURIComponent).join('/');
    return <li><a href={url} download>{entry.name}</a></li>;
  }
  return <li>
    <button type="button" aria-expanded={expanded} onClick={() => {setVisited(true); setBranches(previous => treeBranch(previous, path));}}>
      <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {entry.name}
    </button>
    {visited && <div hidden={!expanded}><FileBranch path={path}/></div>}
  </li>;
}

export function FilesTree({user}: {user: string | null}) {
  const expansion = useTreeExpansion(user, 'files');
  return <FileExpansion.Provider value={expansion}>
    <div className="files-tree" aria-label="Files"><FileBranch path="/"/></div>
  </FileExpansion.Provider>;
}
