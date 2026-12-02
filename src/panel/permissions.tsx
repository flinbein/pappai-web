import { useEffect, useState } from 'react';
import { call, errorMessage, formatJSON } from './api';
import {permissionLayout,permissionSchema} from './schema-contracts';
import {readSchemaInput,SchemaInput} from './schema-input';
import { Form, NoRestrictions, Submit, useMounted } from './controls';
import type { Refresh } from './workspace';

export function Permissions({ id, getVersion, setVersion, refresh, schema=permissionSchema }: {
  id: string;
  getVersion?: string;
  setVersion: string;
  refresh: Refresh;
  schema?:unknown;
}) {
  const [draft, setDraft] = useState<string>();
  const [message, setMessage] = useState('');
  const mounted = useMounted();
  useEffect(() => {
    if (!getVersion) return;
    let current = true;
    void call<{ permissions: unknown }>(id, '$.permissions.get', {}, getVersion).then(result => {
      if (current) setDraft(previous => previous ?? formatJSON(result.permissions));
    }).catch(error => { if (current) setMessage(errorMessage(error)); });
    return () => { current = false; };
  }, [id, getVersion]);
  return <>
    <h2>Edit permissions</h2>
    <Form id="edit-permissions" feedback={setMessage} submit={async () => {
      const permissions = readSchemaInput(draft ?? '',schema);
      await call(id, '$.permissions.set', { permissions }, setVersion);
      if (mounted.current) {
        setMessage('Permissions saved.');
        await refresh();
      }
    }}>
      {draft===undefined || draft.trim()==='null' ? <p>
        {draft?.trim()==='null' && <>No restrictions. </>}
        <button type="button" className="secondary" onClick={()=>setDraft('[]')}>Edit rules</button>
      </p> : <SchemaInput label="Permission rules" schema={schema} layout={permissionLayout(schema)} value={draft}
        change={setDraft} compactJson seedOptional={false}/>}
      <NoRestrictions onSelect={() => setDraft('null')} />
      <p><Submit disabled={!draft?.trim()}>Save permissions</Submit></p>
    </Form>
    <p role="status">{message}</p>
  </>;
}
