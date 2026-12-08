import { AppConfiguration } from './app-configuration';
import type { Options } from './app-configuration';
import type { DirectoryNode } from './api';
import { NodeActionLink } from './node-action-link';
import type { NodeNavigation } from './node-action-link';
import type { ManifestSource, Template } from './app-manifest';
import type { AppSummary } from './node-overview';

interface Props {
  id: string;
  nodes: DirectoryNode[];
  navigation: NodeNavigation;
  revision: number;
  templates: Template[];
  options?: Options;
  summary?: AppSummary;
  manifest?: ManifestSource;
  saved: () => void;
}

export function AppManagement({id,nodes,navigation,revision,templates,options,summary,manifest,saved}: Props) {
  const count = options && Object.values(options).filter(field => field.declared && (field.invalid || field.required && !field.set)).length;
  const configuration = summary?.selected?.configuration;
  const origin = configuration && manifest?.templates?.[configuration];
  const templatePath = (template: Template) => ['template',encodeURIComponent(template.runner),encodeURIComponent(template.template)].join('/');
  const currentTemplate = origin ? templates.find(template=>template.runner===origin.runner && template.template===origin.template) : undefined;
  const currentManifest = manifest?.file ? 'manifest/file' : currentTemplate ? templatePath(currentTemplate) : 'manifest/json';
  const differentPair = summary?.selected && (summary.selected.configuration !== summary.applied?.configuration ||
    summary.selected.runner !== summary.applied?.runner);
  return <section id="app-management"><h2>Configuration</h2>
    {summary?.manifestChanged && <p id="manifest-changed">Restart the APP to apply the remaining manifest changes.</p>}
    {summary?.manifestUpdateError && <p role="status">{summary.manifestUpdateError}</p>}
    {differentPair && <dl className="app-state">
      <div><dt>Selected</dt><dd>{summary.selected?.configuration} · {summary.selected?.runner}</dd></div>
      <div><dt>Applied</dt><dd>{summary.applied ? summary.applied.configuration+' · '+summary.applied.runner : '—'}</dd></div>
    </dl>}
    <div id="manifest-details" className="app-actions">
      <label>Manifest <select aria-label="Manifest source" value={currentManifest}
        onChange={event=>navigation.chooseAction(event.target.value)}>
        <option value="manifest/file">{manifest?.file ?? 'From file'}</option>
        <option value="manifest/json">Custom JSON</option>
        {templates.map(template=><option key={templatePath(template)} value={templatePath(template)}>{template.name} · {template.runner}</option>)}
      </select></label>
      <button type="button" className="secondary" aria-label="Edit manifest" title="Edit manifest"
        onClick={()=>navigation.chooseAction(currentManifest)}>⚙️</button>
    </div>
    <NodeActionLink {...navigation} path="options">Options{count!==undefined?' ('+count+')':''}</NodeActionLink>
    <AppConfiguration id={id} revision={revision} nodes={nodes} profile={summary?.profile}
      onChange={async()=>{saved();}}/>
  </section>;
}
