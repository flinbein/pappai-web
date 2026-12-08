import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage, formatJSON } from './api';
import {readSchemaInput,SchemaInput} from './schema-input';
import {scopeSchema} from './schema-contracts';
import type { DirectoryNode, Status } from './api';
import { Action, field, Form, NodeOptions, Submit, useMounted } from './controls';
import type { Feedback } from './controls';

interface Props {
  id: string;
  nodes: DirectoryNode[];
  canImport: boolean;
  status?: Status;
  changeLifecycle?: (command: 'start' | 'stop') => Promise<void>;
  feedback: Feedback;
  schema?: unknown;
  saved?: () => Promise<void>;
}
export function Profile({ id, nodes, canImport, status, changeLifecycle, feedback, schema=scopeSchema, saved }: Props) {
  const [scope, setScope] = useState<string>();
  const [subject, setSubject] = useState('');
  const [result, setResult] = useState('');
  const mounted = useMounted();
  const readProfile = useCallback(async () => {
    const profile = await call<{ scope: unknown }>(id, '$.profile.scope.get');
    if (!mounted.current) return;
    setScope(formatJSON(profile.scope));
  }, [id, mounted]);

  useEffect(() => {
    void readProfile().catch(error => { if (mounted.current) feedback(errorMessage(error)); });
  }, [readProfile, mounted, feedback]);

  return <section id="profile-controls"><h2>Profile settings</h2>
    <Form id="profile-import" hidden={!canImport} feedback={setResult} submit={async form => {
      await call(id, 'codex.setup', { authFile: field(form, 'authFile') });
      setResult('Codex credentials imported.');
    }}>
      <label>Path to auth.json on the server<input id="auth-file" name="authFile" placeholder="/tmp/codex-auth.json" required /></label>
      <Submit>Import Codex credentials</Submit>
    </Form>
    <Form id="profile-scope" feedback={setResult} submit={async () => {
      const value = readSchemaInput(scope ?? '',schema);
      if (!Array.isArray(value)) throw new Error('The access scope must be an array.');
      if (subject && !value.includes(subject)) value.push(subject);
      await call(id, '$.profile.scope.set', { scope: value });
      setScope(formatJSON(value));
      setSubject('');
      setResult('Access scope saved.');
      await saved?.();
    }}>
      {scope===undefined ? <p>Loading access scope…</p> :
        <SchemaInput id="scope" label="Access scope" schema={schema} value={scope} change={setScope} compactJson/>}
      <label>Append an APP or USER to the access scope<select id="scope-app" value={subject} onChange={event => setSubject(event.target.value)}>
        <NodeOptions nodes={nodes} type={['app','user']} placeholder="None" />
      </select></label>
      <Submit disabled={scope === undefined}>Save access scope</Submit>
    </Form>
    {changeLifecycle && <div className="app-actions">
      <Action id="enable-profile" feedback={setResult} disabled={status === 'working'} run={() => changeLifecycle('start')}>Enable profile</Action>
      <Action id="disable-profile" className="secondary" feedback={setResult} disabled={status === 'stopped'} run={() => changeLifecycle('stop')}>Disable profile</Action>
    </div>}
    <p id="profile-result" role="status">{result}</p>
  </section>;
}
