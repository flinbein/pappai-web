import {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import type {DragEvent, FormEvent, MouseEvent, ReactNode} from 'react';
import {errorMessage, observePanelConnection, panelConnectionKey, rpc} from './api';
import {Dialog, field, useMounted} from './controls';
import {useFileBatches} from './file-batches';
import {fileUrl, zipUrl} from '../logic/files-logic';
import {fromDataTransfer, fromFileList} from '../logic/files-upload';
import {canTransferTo, chooseFile, fileChild, fileDragPaths, fileInputFor, fileName, fileParent, isHiddenFilePath} from './files-tree-state';
import type {FileKind} from './files-tree-state';
import {treeBranch, useTreeExpansion} from './tree-expansion';
import {TreeMenu, useTreeContextMenu} from './tree-menu';
import {TreeHiddenToggle} from './tree-controls';
import {TreeChevron} from './tree-chevron';
import type {FileTerminalRequest} from '../terminal/file-terminal';
import './tree-entry.css';
import './files-tree.css';

export const filesTreeDragType = 'application/x-pappai-file-tree';
type Entry = {name: string; type: FileKind; executable?: boolean};
type Listing = {entries?: Entry[]; error?: string};
type Menu = {path: string; entry: Entry; row: HTMLDivElement; x: number; y: number};
type Prompt = {action: 'mkdir' | 'rename'; path: string} | {action: 'delete'; paths: string[]} | {action: 'move' | 'copy'; paths: string[]};
type Transfer = {type: FileKind; paths: string[]};
type Hover = {path: string; effect: 'move' | 'copy'; input: boolean};

// Downloads go through /api/files as the tab's identity (an elevated owner passes its token in the URL, which the
// controller accepts for downloads only).
function save(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}
function download(path: string) {
  const key = panelConnectionKey();
  if (key) save(fileUrl(path, key.identity, key.elevation), fileName(path));
}
function downloadZip(paths: string[]) {
  const key = panelConnectionKey();
  if (key) save(zipUrl(paths, key.identity, key.elevation), 'files.zip');
}

const icons = {
  directory: 'M3 6h7l2 2h9v12H3z',
  file: 'M6 3h7l5 5v13H6z M13 3v5h5',
  executable: 'M6 3h7l5 5v13H6z M13 3v5h5 M10 11l5 3-5 3z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  copy: 'M9 8h11v13H9z M15 8V3H4v13h5',
  rename: 'M4 16v4h4L20 8l-4-4z M14 6l4 4',
  delete: 'M4 6h16M9 6V3h6v3m3 0-1 14H7L6 6m4 4v6m4-6v6',
  refresh: 'M20 5v5h-5m5 0A8 8 0 1 0 19 17',
  mkdir: 'M3 6h7l2 2h9v12H3z M9 14h6m-3-3v6',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  terminal: 'M3 5h18v14H3z M6 9l3 3-3 3m6 0h5',
};

function Icon({name}: {name: keyof typeof icons}) {
  return <svg className="file-tree-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={icons[name]}/></svg>;
}

function MenuButton({icon, children, run, danger, quick}: {
  icon?: keyof typeof icons; children: ReactNode; run: () => void; danger?: boolean; quick?: boolean;
}) {
  return <button type="button" role="menuitem" tabIndex={-1} onClick={run}
    className={[danger && 'tree-danger', quick && 'files-menu-quick-button'].filter(Boolean).join(' ')}>
    {icon && <Icon name={icon}/>}<span>{children}</span>
  </button>;
}

function FileMenu({menu, selection, close, prompt, refresh, upload, run, transfer, copyPath}: {
  menu: Menu; selection: string[]; close: (restoreFocus: boolean) => void; prompt: (prompt: Prompt) => void;
  refresh: (path: string) => void; upload: (path: string) => void; run?: (request: FileTerminalRequest) => void;
  transfer: (operation: 'copy' | 'move', paths: string[], directory: string) => void; copyPath: (path: string) => void;
}) {
  const {path, entry, x, y} = menu;
  const directory = entry.type === 'directory';
  const root = path === '/';
  const group = selection.length > 1 && selection.includes(path);
  const destination = directory && canTransferTo(selection, path);
  const doAction = (action: () => void, restoreFocus = true) => () => {close(restoreFocus); action();};
  return <TreeMenu id="files-tree-menu" x={x} y={y} label={'Actions for ' + entry.name} close={close}>
    {group ? <>
      <p className="files-menu-selection">{selection.length} selected items</p>
      <MenuButton icon="download" run={doAction(() => downloadZip(selection))}>Download as zip</MenuButton>
      <MenuButton run={doAction(() => prompt({action: 'move', paths: selection}), false)}>Move to…</MenuButton>
      <MenuButton run={doAction(() => prompt({action: 'copy', paths: selection}), false)}>Copy to…</MenuButton>
      <MenuButton icon="delete" danger run={doAction(() => prompt({action: 'delete', paths: selection}), false)}>Delete items…</MenuButton>
    </> : <>
      <div className="files-menu-quick" role="group" aria-label="Quick actions">
        {directory ? <>
          <MenuButton quick icon="refresh" run={doAction(() => refresh(path))}>Refresh</MenuButton>
          <MenuButton quick icon="mkdir" run={doAction(() => prompt({action: 'mkdir', path}), false)}>New folder…</MenuButton>
          <MenuButton quick icon="upload" run={doAction(() => upload(path))}>Upload…</MenuButton>
        </> : <>
          <MenuButton quick icon="download" run={doAction(() => download(path))}>Download</MenuButton>
          <MenuButton quick icon="copy" run={doAction(() => copyPath(path))}>Copy path</MenuButton>
          <MenuButton quick icon="rename" run={doAction(() => prompt({action: 'rename', path}), false)}>Rename…</MenuButton>
          <MenuButton quick icon="delete" danger run={doAction(() => prompt({action: 'delete', paths: [path]}), false)}>Delete…</MenuButton>
        </>}
      </div>
      {run && <div className="files-menu-section" role="group" aria-label="Terminal actions">
        {directory ? <MenuButton icon="terminal" run={doAction(() => run({action: 'shell', path}), false)}>Open shell here</MenuButton> : <>
          {entry.executable && <MenuButton icon="terminal" run={doAction(() => run({action: 'run', path}), false)}>Run</MenuButton>}
          <MenuButton icon="terminal" run={doAction(() => run({action: 'edit', path}), false)}>Edit</MenuButton>
        </>}
      </div>}
      {!root && <div className="files-menu-section" role="group" aria-label="Transfer">
        {directory && <MenuButton icon="download" run={doAction(() => downloadZip([path]))}>Download as zip</MenuButton>}
        <MenuButton run={doAction(() => prompt({action: 'move', paths: [path]}), false)}>Move to…</MenuButton>
        <MenuButton run={doAction(() => prompt({action: 'copy', paths: [path]}), false)}>Copy to…</MenuButton>
      </div>}
      {directory && !root && <div className="files-menu-section" role="group" aria-label="Folder actions">
        <MenuButton icon="rename" run={doAction(() => prompt({action: 'rename', path}), false)}>Rename…</MenuButton>
        <MenuButton icon="delete" danger run={doAction(() => prompt({action: 'delete', paths: [path]}), false)}>Delete…</MenuButton>
      </div>}
      {destination && <div className="files-menu-selection files-menu-section" role="group" aria-label="Selected items">
        <p title={selection.length === 1 ? selection[0] : undefined}>{selection.length === 1 ? fileName(selection[0]) : `${selection.length} selected items`}</p>
        <MenuButton run={doAction(() => transfer('copy', selection, path), false)}>Copy here</MenuButton>
        <MenuButton run={doAction(() => transfer('move', selection, path), false)}>Move here</MenuButton>
      </div>}
    </>}
  </TreeMenu>;
}

function FilePrompt({prompt, close, submit}: {prompt: Prompt; close: () => void; submit: (name: string) => void}) {
  const [error, setError] = useState('');
  const deleting = prompt.action === 'delete';
  const renaming = prompt.action === 'rename';
  const transfer = prompt.action === 'move' || prompt.action === 'copy';
  const items = 'paths' in prompt ? prompt.paths : [];
  const what = items.length > 1 ? `${items.length} items` : fileName(items[0] ?? '');
  const title = deleting ? `Delete ${what}?` : transfer ? `${prompt.action === 'move' ? 'Move' : 'Copy'} ${what} to…`
    : renaming ? `Rename ${fileName((prompt as {path: string}).path)}` : 'New folder';
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = field(event.currentTarget, 'name');
    if (transfer) {
      const folder = name.trim().replace(/(.)\/+$/, '$1');
      if (!folder.startsWith('/')) { setError('Enter an absolute folder path.'); return; }
      submit(folder);
      return;
    }
    if (!deleting && (!name.trim() || name === '.' || name === '..' || name.includes('/'))) {
      setError('Enter a name without slashes.');
      return;
    }
    submit(name);
  }
  return <Dialog id="files-prompt" labelledBy="files-prompt-title" close={close}>
    <h2 id="files-prompt-title">{title}</h2>
    <form onSubmit={confirm}>
      {deleting ? <p>This permanently deletes the selected items and their contents.</p>
        : transfer ? <label>Destination folder <input name="name" required defaultValue={fileParent(items[0] ?? '/')} autoFocus spellCheck={false} onChange={() => setError('')}/></label>
        : <label>Name <input name="name" required defaultValue={renaming ? fileName((prompt as {path: string}).path) : ''} autoFocus onChange={() => setError('')}/></label>}
      {error && <p role="alert">{error}</p>}
      <div className="app-actions">
        <button type="button" className="secondary" onClick={close} autoFocus={deleting}>Cancel</button>
        <button className={deleting ? 'files-replace' : undefined} type="submit">{deleting ? 'Delete' : renaming ? 'Rename' : transfer ? (prompt.action === 'move' ? 'Move' : 'Copy') : 'Create'}</button>
      </div>
    </form>
  </Dialog>;
}

type Tree = {
  branches: Set<string>;
  listings: ReadonlyMap<string, Listing>;
  selection: string[];
  showHidden: boolean;
  toggleHidden: () => void;
  hover?: Hover;
  choose: (event: MouseEvent<HTMLButtonElement>, path: string, entry: Entry) => void;
  toggleSelection: (path: string) => void;
  toggleBranch: (path: string) => void;
  load: (path: string) => void;
  openMenu: (path: string, entry: Entry, row: HTMLDivElement, point?: {x: number; y: number}) => void;
  startDrag: (event: DragEvent<HTMLDivElement>, path: string, entry: Entry) => void;
  endDrag: () => void;
  dragOver: (event: DragEvent<HTMLDivElement>, path: string, entry: Entry) => void;
  leaveDrag: (event: DragEvent<HTMLDivElement>, path: string) => void;
  drop: (event: DragEvent<HTMLDivElement>, path: string, entry: Entry) => void;
};
const FilesContext = createContext<Tree | null>(null);

function FileRow({path, entry}: {path: string; entry: Entry}) {
  const tree = useContext(FilesContext)!;
  const contextHandlers = useTreeContextMenu();
  const directory = entry.type === 'directory';
  const root = path === '/';
  const expanded = directory && tree.branches.has(path);
  const selected = tree.selection.includes(path);
  const siblings = tree.selection.length > 0 && fileParent(tree.selection[0]) === fileParent(path);
  const drop = tree.hover?.path === path ? tree.hover : undefined;
  return <li>
    <div className="tree-row tree-entry" data-file-path={path} data-selected={selected} data-executable={entry.executable || undefined}
      data-drop-state={drop ? 'allowed' : undefined}
      draggable={!root} onDragStart={event => tree.startDrag(event, path, entry)} onDragEnd={tree.endDrag}
      onDragOver={event => tree.dragOver(event, path, entry)} onDragLeave={event => tree.leaveDrag(event, path)}
      onDrop={event => tree.drop(event, path, entry)} {...contextHandlers((row, point) => tree.openMenu(path, entry, row, point))}>
      {directory ? <button className="tree-entry-disclosure" type="button" aria-expanded={expanded}
        aria-label={(expanded ? 'Collapse ' : 'Expand ') + entry.name} onClick={() => tree.toggleBranch(path)}>
        <TreeChevron/><Icon name="directory"/>
      </button> : <span className="tree-entry-disclosure" aria-hidden="true"><Icon name={entry.executable ? 'executable' : 'file'}/></span>}
      <button className="tree-entry-name" type="button" aria-pressed={!root ? selected : undefined}
        title={path} onClick={event => tree.choose(event, path, entry)}><span className="tree-entry-label">{entry.name}</span></button>
      {!root && siblings && <label className="tree-entry-actions files-selection-toggle">
        <input type="checkbox" aria-label={'Select ' + entry.name} checked={selected} onChange={() => tree.toggleSelection(path)}/>
      </label>}
      {root && <TreeHiddenToggle pressed={tree.showHidden} label="Show hidden files" toggle={tree.toggleHidden}/>}
      {drop && <span className="tree-drop-preview">{drop.input ? 'Use as stdin' : drop.effect === 'move' ? 'Move here' : 'Copy here'}</span>}
    </div>
    {expanded && <FileBranch path={path}/>}
  </li>;
}

function FileBranch({path}: {path: string}) {
  const {load, listings, showHidden} = useContext(FilesContext)!;
  useEffect(() => load(path), [load, path]);
  const listing = listings.get(path);
  if (listing?.error) return <p className="files-branch-message" role="status" title={listing.error}>Could not list this folder: {listing.error} <button type="button" onClick={() => load(path)}>Retry</button></p>;
  if (!listing?.entries) return <p className="files-branch-message" role="status">Loading files…</p>;
  const visible = listing.entries.filter(entry => showHidden || !isHiddenFilePath(fileChild(path, entry.name)));
  if (!visible.length) return <p className="files-branch-message">{listing.entries.length ? 'No visible files.' : 'No files.'}</p>;
  return <ul className="tree-entry-list">{visible.map(entry => <FileRow key={entry.name} path={fileChild(path, entry.name)} entry={entry}/>)}</ul>;
}


export function FilesTree(props: {user: string | null; onTerminal?: (request: FileTerminalRequest) => void}) {
  return <FilesSidebar key={props.user} {...props}/>;
}

function FilesSidebar({user, onTerminal}: {user: string | null; onTerminal?: (request: FileTerminalRequest) => void}) {
  const [branches, setBranches] = useTreeExpansion(user, 'files');
  const [listings, setListings] = useState(new Map<string, Listing>());
  const [selection, setSelection] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState<Menu>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [notice, setNotice] = useState('');
  const [hover, setHover] = useState<Hover>();
  const mounted = useMounted();
  const loads = useRef(new Map<string, symbol>());
  const drag = useRef<Transfer | undefined>(undefined);
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadPath = useRef('/');

  const load = useCallback((path: string) => {
    const attempt = Symbol(path);
    loads.current.set(path, attempt);
    setListings(previous => {
      if (!previous.get(path)?.error) return previous;
      const next = new Map(previous);
      next.delete(path);
      return next;
    });
    const accept = (listing: Listing) => {
      if (!mounted.current || loads.current.get(path) !== attempt) return;
      loads.current.delete(path);
      setListings(previous => new Map(previous).set(path, listing));
      if (listing.entries) {
        const available = new Set(listing.entries.map(entry => fileChild(path, entry.name)));
        setSelection(previous => fileParent(previous[0] ?? '/') === path ? previous.filter(item => available.has(item)) : previous);
      }
    };
    void rpc<{entries: Entry[]}>('files.list', {path}).then(
      listing => accept({entries: listing.entries}), reason => accept({error: errorMessage(reason)}),
    );
  }, [mounted]);

  // Batches reload the folders they touched (those the tree has listed).
  const listed = useRef(listings);
  listed.current = listings;
  // A folder that could not be listed is read again when the connection comes back (after an outage or a deploy).
  useEffect(() => observePanelConnection(connection => {
    if (connection === null) return;
    for (const [path, listing] of listed.current) if (listing.error) load(path);
  }), [load]);
  const batches = useFileBatches(paths => {for (const path of new Set(paths)) if (listed.current.has(path)) load(path);});

  function closeMenu(restoreFocus: boolean) {
    if (restoreFocus) menu?.row.querySelector<HTMLButtonElement>('.tree-entry-name')?.focus({preventScroll: true});
    setMenu(undefined);
  }

  function openMenu(path: string, entry: Entry, row: HTMLDivElement, point?: {x: number; y: number}) {
    const fallback = row.getBoundingClientRect();
    setMenu({path, entry, row, x: point?.x ?? fallback.left, y: point?.y ?? fallback.bottom});
  }

  function select(event: MouseEvent<HTMLButtonElement>, path: string, entry: Entry) {
    if (event.ctrlKey && entry.type === 'file') {
      download(path);
      return;
    }
    if (path === '/') setSelection([]);
    else setSelection(previous => chooseFile(previous, path, event.shiftKey ? 'add' : 'select'));
  }

  function transfer(operation: 'copy' | 'move', paths: string[], directory: string) {
    if (!canTransferTo(paths, directory)) return;
    void batches.plan(operation, paths, directory);
  }

  function upload(directory: string, picked: ReturnType<typeof fromFileList>) {
    if (picked.length) batches.upload(picked, directory);
  }

  async function single(run: () => Promise<unknown>, folder: string) {
    try { await run(); } catch (reason) { setNotice(errorMessage(reason)); }
    load(folder);
  }

  function chooseUploads(path: string) {
    uploadPath.current = path;
    uploadInput.current?.click();
  }

  function submitPrompt(name: string) {
    if (!prompt) return;
    setPrompt(undefined);
    switch (prompt.action) {
      case 'mkdir':
        void single(() => rpc('files.mkdir', {path: fileChild(prompt.path, name)}), prompt.path);
        break;
      case 'rename':
        if (name !== fileName(prompt.path)) void single(() => rpc('files.move', {from: prompt.path, to: fileChild(fileParent(prompt.path), name)}), fileParent(prompt.path));
        break;
      case 'delete':
        void batches.plan('remove', prompt.paths);
        break;
      case 'move':
      case 'copy':
        transfer(prompt.action, prompt.paths, name);
    }
  }

  function startDrag(event: DragEvent<HTMLDivElement>, path: string, entry: Entry) {
    if (path === '/') return;
    setMenu(undefined);
    const source = {type: entry.type, paths: fileDragPaths(selection, path)};
    drag.current = source;
    event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData(filesTreeDragType, JSON.stringify(source));
    event.dataTransfer.setData('text/plain', path);
  }

  function endDrag() {
    drag.current = undefined;
    setHover(undefined);
  }

  function dragOver(event: DragEvent<HTMLDivElement>, path: string, entry: Entry) {
    const source = drag.current;
    const external = event.dataTransfer.types.includes('Files');
    const executable = !!entry.executable && !!onTerminal && entry.type === 'file';
    const input = executable && (source ? !!fileInputFor(path, source.paths, source.type)
      : external && Array.from(event.dataTransfer.items).filter(item => item.kind === 'file').length === 1);
    const directory = entry.type === 'directory' && (source ? canTransferTo(source.paths, path) : external);
    if (!input && !directory) {
      // The browser would open a dropped computer file in place of the panel.
      if (external) {event.preventDefault(); event.dataTransfer.dropEffect = 'none';}
      return;
    }
    event.preventDefault();
    const effect = directory && source && !event.ctrlKey ? 'move' : 'copy';
    event.dataTransfer.dropEffect = effect;
    setHover(previous => previous?.path === path && previous.effect === effect && previous.input === input ? previous : {path, effect, input});
  }

  function drop(event: DragEvent<HTMLDivElement>, path: string, entry: Entry) {
    const source = drag.current;
    const external = event.dataTransfer.types.includes('Files');
    if (!source && !external) return;
    event.preventDefault();
    // Folders dropped from the system keep their structure (read before the event ends).
    const picked = external && entry.type === 'directory' ? fromDataTransfer(event.dataTransfer) : undefined;
    const items = external ? Array.from(event.dataTransfer.items).filter(item => item.kind === 'file') : [];
    const computer = !source && items.length === 1 && !items[0].webkitGetAsEntry()?.isDirectory ? items[0].getAsFile() : null;
    endDrag();
    if (entry.type === 'directory') {
      if (source) transfer(event.ctrlKey ? 'copy' : 'move', source.paths, path);
      else void picked?.then(list => upload(path, list), reason => setNotice(errorMessage(reason)));
    } else if (entry.executable) {
      const stdin = source && fileInputFor(path, source.paths, source.type);
      if (stdin) onTerminal?.({action: 'run', path, stdin});
      else if (computer) onTerminal?.({action: 'run', path, file: computer});
    }
  }

  async function copyPath(path: string) {
    try { await navigator.clipboard.writeText(path); setNotice('Path copied.'); }
    catch (reason) { setNotice(errorMessage(reason)); }
  }

  const tree: Tree = {
    branches, listings, selection, hover, showHidden, choose: select, openMenu, load, startDrag, endDrag, dragOver, drop,
    toggleHidden: () => {
      if (showHidden) setSelection(previous => previous.filter(path => !isHiddenFilePath(path)));
      setShowHidden(!showHidden);
    },
    toggleSelection: path => setSelection(previous => chooseFile(previous, path, 'toggle')),
    toggleBranch: path => setBranches(previous => treeBranch(previous, path)),
    leaveDrag: (event, path) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
        setHover(previous => previous?.path === path ? undefined : previous);
      }
    },
  };
  return <FilesContext.Provider value={tree}>
    <div className="files-tree" aria-label="Files">
      {notice && <p className="tree-notice" role="status" onClick={() => setNotice('')}>{notice}</p>}
      <ul className="tree-entry-list tree-entry-root"><FileRow path="/" entry={{name: '/', type: 'directory'}}/></ul>
      <input ref={uploadInput} type="file" hidden multiple onChange={event => {
        upload(uploadPath.current, fromFileList(event.currentTarget.files ?? []));
        event.currentTarget.value = '';
      }}/>
      {menu && <FileMenu menu={menu} selection={selection} close={closeMenu} prompt={setPrompt} refresh={load} upload={chooseUploads}
        run={onTerminal} transfer={transfer} copyPath={path => void copyPath(path)}/>}
      {prompt && <FilePrompt prompt={prompt} close={() => setPrompt(undefined)} submit={submitPrompt}/>}
      {batches.view}
    </div>
  </FilesContext.Provider>;
}
