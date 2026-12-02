import { useEffect, useState } from 'react';
import { call } from './api';
import type { Catalog, DirectoryNode } from './api';
import { field, Form, Submit } from './controls';
import type { Refresh } from './workspace';

export const choices = [
  ['team', 'TEAM'], ['profile', 'PROFILE'], ['app', 'APP'], ['user', 'USER'], ['client', 'CLIENT'],
] as const;
type Choice = typeof choices[number][0];

export const createMethods = {
  team: '$.children.createTeam', user: '$.children.createUser', app: '$.children.createApp',
  profile: '$.children.createProfile', client: '$.user.createClient',
} as const;

export function canCreate(type: Choice, catalog: Catalog) {
  return catalog[createMethods[type]]?.type === 'method';
}

interface Props {
  parent: DirectoryNode;
  catalog: Catalog;
  type: Choice;
  chooseType: (type: Choice) => void;
  close: () => void;
  refresh: Refresh;
}
export function CreateNode({ parent, catalog, type, chooseType, close, refresh }: Props) {
  const [error, setError] = useState('');
  const [created, setCreated] = useState(false);
  useEffect(() => {
    setError('');
    setCreated(false);
  }, [type]);
  return <Form id="create-node" feedback={setError} submit={async form => {
    if (created) return;
    const name = field(form, type === 'user' ? 'email' : 'name').trim();
    const data = { name, ...(type === 'user' && {email: name}) };
    const method = createMethods[type];
    const result = await call<{ id: string }>(parent.id, method, data, catalog[method].version);
    setCreated(true);
    await refresh(result.id);
  }}>
    <h2>Create node</h2><p id="parent-name">Parent: {parent.name}</p>
    <label>Node type<select id="create-type" value={type} onChange={event => chooseType(event.target.value as Choice)}>
      {choices.map(([value, label]) => <option key={value} value={value} disabled={!canCreate(value, catalog)}>{label}</option>)}
    </select></label>
    {type === 'user'
      ? <label key="email">User email<input id="create-email" name="email" type="email" maxLength={255} required /></label>
      : <label key="name">Name<input id="create-name" name="name" maxLength={255} required /></label>}
    <p id="create-error" role="alert">{error}</p>
    <div className="app-actions"><Submit disabled={created}>Create</Submit><button className="secondary" type="button" data-close onClick={close}>Cancel</button></div>
  </Form>;
}
