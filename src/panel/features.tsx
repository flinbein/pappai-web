import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { call, formatJSON } from './api';
import type { Feature } from './api';
import { Form, Submit, useMounted } from './controls';
import { initialSchemaText, readSchemaInput, SchemaInput } from './schema-input';
import { FileAccess, type FileAccessRow } from './file-access';
import { fileGrantsForCall } from './file-grants';
import { MarkdownContent } from './markdown-content';
import { NodeActionLink } from './node-action-link';
import { useNodeCatalog } from './node-catalog';
import type { NodeNavigation } from './node-action-link';
import type { Refresh } from './workspace';

function ancestorNames(name: string) {
  const parents: string[] = [];
  while (name.includes('.')) {
    name = name.slice(0, name.lastIndexOf('.'));
    parents.push(name);
  }
  return parents;
}

const typeIcons = { document:'▤', method:'ƒ', event:'↯', terminal:'>_', stream:'⇄' };

function featureBadge(feature: Feature) {
  if (feature.type==='cli' || feature.type==='method' && feature.terminal)
    return {icon:typeIcons.terminal, label:feature.pipe ? 'TTY and stream method' : 'TTY method'};
  if (feature.type==='method' && feature.pipe) return {icon:typeIcons.stream,label:'Stream method'};
  return {icon:typeIcons[feature.type],label:feature.type};
}

export function FeatureLinks(navigation: NodeNavigation) {
  const {catalog,error,reload} = useNodeCatalog();
  const [visible, setVisible] = useState(false);
  const branches = useMemo(() => {
    const tree = new Map<string, string[]>();
    if (!catalog) return tree;
    for (const name of Object.keys(catalog).sort()) {
      const parent = ancestorNames(name).find(prefix => Object.hasOwn(catalog, prefix)) ?? '';
      if (!tree.has(parent)) tree.set(parent, []);
      tree.get(parent)!.push(name);
    }
    return tree;
  }, [catalog]);
  const [expanded, setExpanded] = useState(new Set<string>());
  useEffect(() => {
    if (!catalog) return;
    const name = Object.keys(catalog).find(key => navigation.action === 'methods/' + encodeURIComponent(key));
    if (name) setExpanded(previous => new Set([...previous, ...ancestorNames(name)]));
  }, [navigation.action, catalog]);

  function rows(parent: string): ReactNode {
    if (!catalog) return null;
    return <ul>{branches.get(parent)?.map(name => {
      const feature = catalog[name];
      const {icon,label} = featureBadge(feature);
      const open = expanded.has(name);
      return <li key={name}>
        <div className="feature-row">
          {branches.has(name) && <button type="button" className="disclosure" aria-expanded={open}
            aria-label={(open ? 'Collapse ' : 'Expand ') + name} onClick={() => setExpanded(previous => {
              const next = new Set(previous);
              if (!next.delete(name)) next.add(name);
              return next;
            })}>{open ? '▾' : '▸'}</button>}
          <NodeActionLink {...navigation} path={'methods/' + encodeURIComponent(name)}>
            <span className="feature-type" role="img" aria-label={label} title={label}>{icon}</span>
            <code title={name}>{parent ? name.slice(parent.length + 1) : name}</code>
            <span className="feature-version">v{feature.version}</span>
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
        onClick={() => setVisible(open => !open)}><span aria-hidden="true">{visible ? '▾' : '▸'}</span> Features</button></h2>
      <button type="button" className="secondary" aria-label="Refresh features" title="Refresh features" onClick={reload}>↻</button>
    </div>
    <div id="feature-tree" hidden={!visible}>
      {branches.size ? rows('') : <p>{catalog ? 'No features available.' : error || 'Loading features…'}</p>}
    </div>
  </nav>;
}

interface MethodProps {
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
    <p id="feature-description">{feature.type} · v{feature.version} · {feature.description}</p>
    {feature.doc && <MarkdownContent id="feature-doc" text={feature.doc} />}
    <FeatureSchema feature={feature} />
  </>;
}

export function Method({ id, name, feature, refresh }: MethodProps) {
  const [result, setResult] = useState('');
  const [draft, setDraft] = useState<string>();
  const [files, setFiles] = useState<FileAccessRow[]>([]);
  const schema=feature.schema?.input;
  const mounted = useMounted();
  if (feature.type !== 'method') return <><h2>{name}</h2><FeatureReference feature={feature} /></>;
  return <>
    <h2>{name}</h2>
    <FeatureSchema feature={feature} />
    <Form id="method-call" feedback={setResult} submit={async () => {
      const data = readSchemaInput(draft ?? initialSchemaText(schema),schema);
      const grants = fileGrantsForCall(files);
      setResult('Running…');
      const value = await call(id, name, data, feature.version, grants);
      setResult(formatJSON(value));
      if (mounted.current && name.startsWith('$.')) await refresh();
    }}>
      <SchemaInput id="arguments" label="Method arguments" schema={schema} value={draft} change={setDraft} compactJson
        afterInput={values=><FileAccess values={values} rows={files} change={setFiles}/>}/>
      <Submit>Call method</Submit>
    </Form>
    <pre id="method-result" role="status">{result}</pre>
  </>;
}
