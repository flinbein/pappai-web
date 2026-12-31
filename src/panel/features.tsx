import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeftRight, BookOpen, ChevronDown, ChevronRight, Code2, RotateCw, Terminal, Zap } from 'lucide-react';
import { callFeature, errorMessage, formatJSON, rpc } from './api';
import { CallModeField, type CallModes } from './call-mode-field';
import { callModes, type CallMode } from '../logic/method-streams';
import { hintedLayout } from '../logic/hint-schema';
import { TerminalSlot } from './terminal-slot';
import { ancestorNames, featureBranches } from '../logic/feature-tree';
import { FileAccess, type FileAccessRow } from './file-access';
import { ALL_ACCESS, acceptedLease, callLease, type Source } from '../logic/call-lease';
import { LendAll } from './lend-all';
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
  // The name of the app, when the person has rights to lend it.
  lendAllTo?: string;
  modes?: CallModes;
}

function FeatureSchema({ feature }: { feature: Feature }) {
  const inForm = useMemo(() => !!hintedLayout(feature.schema?.input, feature.hints), [feature]);
  return <>
    {feature.schema !== undefined && <details id="schema-block">
      <summary>JSON schema</summary><pre id="feature-schema">{formatJSON(feature.schema)}</pre>
    </details>}
    {/* What pappai does not check: the method does. It is open when the input form could not take it. */}
    {Object.entries(feature.hints ?? {}).map(([part,{format,content}]) => <details key={part} className="feature-hint" open={part.split('.')[0]==='input' && !inForm}>
      <summary>{part} · {format}</summary><pre>{typeof content === 'string' ? content : formatJSON(content)}</pre>
    </details>)}
  </>;
}

export function FeatureReference({ feature }: { feature: Feature }) {
  return <>
    <p id="feature-description">{feature.type} · v{feature.version}{feature.readOnly && <span className="feature-readonly">readonly</span>}{feature.description ? ' · ' + feature.description : ''}</p>
    {feature.doc && <MarkdownContent id="feature-doc" text={feature.doc} />}
    <FeatureSchema feature={feature} />
  </>;
}

// A method with the ways to run it. The arguments stay when the way changes: both forms keep them in one draft.
export function MethodPage(props: MethodProps) {
  const {id, name, feature} = props;
  const streams = JSON.stringify(feature.streams ?? {});
  const [chosen, choose] = useState<CallMode>();
  const modes = useMemo(() => {
    const all = callModes(JSON.parse(streams));
    return {all, mode: chosen && all.includes(chosen) ? chosen : all[0], choose};
  }, [streams, chosen]);
  return modes.mode === 'call' ? <Method {...props} modes={modes}/> :
    <TerminalSlot node={id} method={name} feature={feature} modes={modes}/>;
}

function Method({ user, id, name, feature, refresh, lendAllTo, modes }: MethodProps) {
  const [result, setResult] = useState('');
  const [files, setFiles] = useState<FileAccessRow[]>([]);
  const schema=feature.schema?.input;
  const hinted=useMemo(()=>hintedLayout(schema,feature.hints),[schema,feature.hints]);
  const storesDraft=!(schema && typeof schema==='object' && 'writeOnly' in schema && schema.writeOnly===true);
  const [draft, setDraft] = useSessionDraft<MethodInputDraft>(storesDraft ? draftKey(user,id,name) : undefined);
  const mounted = useMounted();
  const accepted = acceptedLease(feature);
  const [running, setRunning] = useState(false);
  async function run(lend: () => Promise<unknown>) {
    const data = readSchemaInput(draft?.text ?? initialSchemaText(hinted ?? schema,!hinted),schema);
    setRunning(true);
    try {
      const lease = await lend();
      setResult('Running…');
      const value = await callFeature(id, name, data, feature.version, lease ? {lease} : {});
      setResult(formatJSON(value));
      if (!storesDraft) setDraft(undefined);
      if (mounted.current && name.startsWith('$.') && !feature.readOnly) await refresh();
    } finally { if (mounted.current) setRunning(false); }
  }
  return <>
    <h2>{name}</h2>
    <FeatureReference feature={feature} />
    <CallModeField modes={modes}/>
    <Form id="method-call" feedback={setResult} submit={() =>
      // File access for this call: an ephemeral lease whose keys name the chosen paths (only for a method that accepts one).
      run(async () => accepted && callLease(files, path => rpc<{sources: Source[]}>('files.access', {path})))}>
      <SchemaInput id="arguments" label="Method arguments" schema={schema} layout={hinted ?? schema} hinted={!!hinted} seedOptional={!hinted} value={draft?.text}
        change={(text,form)=>setDraft({text,form})} compactJson saveForm savedForm={draft?.form}
        afterInput={!accepted ? undefined : values=><FileAccess hint={accepted.hint} values={values} rows={files} change={setFiles}/>}/>
      <div className="app-actions"><Submit disabled={running}>Call method</Submit>
        {lendAllTo !== undefined && <LendAll label="Call with your permissions" app={lendAllTo} disabled={running} run={() => {
          void run(async () => ALL_ACCESS).catch(error => { if (mounted.current) setResult(errorMessage(error)); });
        }}/>}
      </div>
    </Form>
    <pre id="method-result" role="status">{result}</pre>
  </>;
}
