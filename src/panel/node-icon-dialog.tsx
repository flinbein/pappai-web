import { useState } from 'react';
import { call, errorMessage, type DirectoryNode } from './api';
import { Dialog, useMounted } from './controls';
import { TreeNodeIcon } from './tree-node-icon';

export type OpenNodeIcon = (node: DirectoryNode, trigger: HTMLElement) => void;

// The icon is a field of $.node.set: an emoji, or null for the type's default.
export function NodeIconDialog({node, close, refresh, feedback}: {
  node: DirectoryNode;
  close: () => void;
  refresh: () => Promise<void>;
  feedback: (error: string) => void;
}) {
  const [value, setValue] = useState(node.icon ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useMounted();
  const icon = value.trim();

  async function save(next: string | null) {
    setBusy(true);
    setError('');
    try {
      await call(node.id, '$.node.set', {icon: next});
    } catch (reason) {
      if (mounted.current) {
        setError(errorMessage(reason));
        setBusy(false);
      }
      return;
    }
    try {
      await refresh();
    } catch (reason) {
      feedback('The icon was saved. Could not refresh the tree. ' + errorMessage(reason));
    }
    if (mounted.current) close();
  }

  return <Dialog id="node-icon-dialog" labelledBy="node-icon-dialog-title" busy={busy} close={close}>
    <h2 id="node-icon-dialog-title">Change icon for {node.name}</h2>
    <form onSubmit={event => {
      event.preventDefault();
      if (icon && !busy) void save(icon);
    }}>
      <label>Emoji<input type="text" value={value} onChange={event => setValue(event.target.value)}
        aria-describedby="node-icon-hint" autoFocus autoComplete="off" spellCheck={false} disabled={busy}/></label>
      <small id="node-icon-hint">Enter one emoji.</small>
      <p className="node-icon-preview">Preview <TreeNodeIcon type={node.type} icon={icon}/></p>
      <p role="alert">{error}</p>
      <div className="app-actions">
        <button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
        <button type="button" className="secondary" disabled={busy || !node.icon}
          onClick={() => void save(null)}>Use default icon</button>
        <button type="submit" disabled={busy || !icon}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  </Dialog>;
}
