import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeftRight, BookOpen, ChevronDown, ChevronRight, Code2, RotateCw, Terminal, Zap } from 'lucide-react';
import { callFeature, formatJSON, rpc } from './api';
import { ancestorNames, featureBranches } from '../logic/feature-tree';
import { FileAccess, type FileAccessRow } from './file-access';
import { acceptedLease, callLease, type Source } from '../logic/call-lease';
import type { Catalog, Feature } from './api';
import { Form, Submit, useMounted } from './controls';
import { initialSchemaText, readSchemaInput, SchemaInput, type MethodInputDraft } from './schema-input';
import { MarkdownContent } from './markdown-content';
import { NodeActionLink } from './node-action-link';
import { useFeatureHelp, useNodeCatalog } from './node-catalog';
import { draftKey, useSessionDraft } from './session-drafts';
import type { NodeNavigation } from './node-action-link';
import type { Refresh } from './workspace';

const typeIcons = { document:BookOpen, method:Code2, event:Zap, terminal:Terminal, stream:ArrowLeftRight };

function featureBadge(feature: Feature) {
  if (feature.type==='method' && feature.terminal) return {icon:typeIcons.terminal, label:feature.pipe ? 'TTY and stream method' : 'TTY method'};
  if (feature.type==='method' && feature.pipe) return {icon:typeIcons.stream,label:'Stream method'};
  return {icon:typeIcons[feature.type],label:feature.type};
}

export function FeatureLinks(navigation: NodeNavigation) {
  const {reload} = useNodeCatalog();
  const [visible, setVisible] = useState(false);
  const index = useFeatureHelp(true);
  const catalog = index?.data;
  const branches = useMemo(() => catalog ? featureBranches(catalog) : new Map<string, string[]>(), [catalog]);
  const [expanded, setExpanded] = useState(new Set<string>());
  useEffect(() => {
    if (!catalog) return;
    const name = Object.keys(catalog).find(key => navigation.action === 'features/' + encodeURIComponent(key));
    if (name) {
      setVisible(true);
      setExpanded(previous => new Set([...previous, ...ancestorNames(name)]));
    }
  }, [navigation.action, catalog]);

  function rows(parent: string): ReactNode {
    if (!catalog) return null;
    return <ul>{branches.get(parent)?.map(name => {
      const feature = catalog[name];
      const {icon: Icon,label} = featureBadge(feature);
      const open = expanded.has(name);
      return <li key={name}>
        <div className="feature-row">
          {branches.has(name) && <button type="button" className="disclosure" aria-expanded={open}
            aria-label={(open ? 'Collapse ' : 'Expand ') + name} onClick={() => setExpanded(previous => {
              const next = new Set(previous);
              if (!next.delete(name)) next.add(name);
              return next;
            })}>{open ? <ChevronDown size={14} aria-hidden="true"/> : <ChevronRight size={14} aria-hidden="true"/>}</button>}
          <NodeActionLink {...navigation} path={'features/' + encodeURIComponent(name)}>
            <span className="feature-type" role="img" aria-label={label} title={label}><Icon size={16} aria-hidden="true"/></span>
            <code title={name}>{parent ? name.slice(parent.length + 1) : name}</code>
            <span className="feature-version">v{feature.version}{feature.readOnly && <span className="feature-readonly">readonly</span>}</span>
            <span className="feature-summary">{feature.description}</span>
          </NodeActionLink>
        </div>
        {open && branches.has(name) && rows(name)}
      </li>;
    })}</ul>;
  }
  return <nav id="feature-panel" aria-labelledby="feature-title">
    <div className="feature-heading">
      <h2><button id="feature-title" type="button" aria-expanded={visible} aria-controls="feature-tree"
        onClick={() => setVisible(open => !open)}>{visible ? <ChevronDown size={18} aria-hidden="true"/> : <ChevronRight size={18} aria-hidden="true"/>} Features</button></h2>
      <button type="button" className="secondary" aria-label="Refresh features" title="Refresh features" onClick={reload}><RotateCw size={16} aria-hidden="true"/></button>
    </div>
    <div id="feature-tree" hidden={!visible}>
      {branches.size ? rows('') : <p>{catalog ? 'No features available.' : index?.error || 'Loading features…'}</p>}
    </div>
  </nav>;
}

interface MethodProps {
  user: string;
  id: string;
  name: string;
  feature: Feature;
  refresh: Refresh;
}

function FeatureSchema({ feature }: { feature: Feature }) {
  return feature.schema !== undefined && <details id="schema-block">
    <summary>JSON schema</summary><pre id="feature-schema">{formatJSON(feature.schema)}</pre>
  </details>;
}

export function FeatureReference({ feature }: { feature: Feature }) {
  return <>
    <p id="feature-description">{feature.type} · v{feature.version}{feature.readOnly && <span className="feature-readonly">readonly</span>}{feature.description ? ' · ' + feature.description : ''}</p>
    {feature.doc && <MarkdownContent id="feature-doc" text={feature.doc} />}
    <FeatureSchema feature={feature} />
  </>;
}

export function Method({ user, id, name, feature, refresh }: MethodProps) {
  const [result, setResult] = useState('');
  const [files, setFiles] = useState<FileAccessRow[]>([]);
  const schema=feature.schema?.input;
  const storesDraft=!(schema && typeof schema==='object' && 'writeOnly' in schema && schema.writeOnly===true);
  const [draft, setDraft] = useSessionDraft<MethodInputDraft>(storesDraft ? draftKey(user,id,name) : undefined);
  const mounted = useMounted();
  const accepted = acceptedLease(feature);
  return <>
    <h2>{name}</h2>
    <FeatureReference feature={feature} />
    <Form id="method-call" feedback={setResult} submit={async () => {
      const data = readSchemaInput(draft?.text ?? initialSchemaText(schema),schema);
      // File access for this call: an ephemeral lease whose keys name the chosen paths (only for a method that accepts one).
      const lease = !accepted ? undefined : await callLease(files, path => rpc<{sources: Source[]}>('files.access', {path}));
      setResult('Running…');
      const value = await callFeature(id, name, data, feature.version, lease ? {lease} : {});
      setResult(formatJSON(value));
      if (!storesDraft) setDraft(undefined);
      if (mounted.current && name.startsWith('$.') && !feature.readOnly) await refresh();
    }}>
      <SchemaInput id="arguments" label="Method arguments" schema={schema} value={draft?.text}
        change={(text,form)=>setDraft({text,form})} compactJson saveForm savedForm={draft?.form}
        afterInput={!accepted ? undefined : values=><FileAccess hint={accepted.hint} values={values} rows={files} change={setFiles}/>}/>
      <Submit>Call method</Submit>
    </Form>
    <pre id="method-result" role="status">{result}</pre>
  </>;
}
