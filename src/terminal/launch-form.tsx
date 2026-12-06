import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {forbidsField, inputValidator, joinWords, onlyEmptyObject, pointerKey, splitWords} from './launch-input';
import type {CliAction, CliInput, Issue, Stdio, TerminalStart} from './launch-input';
import {StdioFields} from './stdio-fields';
import {ThemeChoices, type ThemeName} from './themes';
import {FeatureReference} from '../panel/features';
import {call,getCatalog,type Feature} from '../panel/api';
import {usePappaiEvent} from '../panel/use-pappai-event';
import {reconcileMcpSelection} from './mcp-selection';
import {initialSchemaText, SchemaInput, type MethodInputDraft} from '../panel/schema-input';
import {draftKey, useSessionDraft} from '../panel/session-drafts';

const defaultShell = '/bin/sh';
const defaultCwd = '/workspace';
const absoluteDirectory = (path:string) => path === '/' ||
  path.startsWith('/') && !path.endsWith('/') && !/\0|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path);

interface Props {
  action?: CliAction;
  preset?: {argv:string[];cwd?:string;stdin?:File|string};
  idPrefix?: string;
  startLabel: 'Start' | 'Run';
  visible: boolean;
  user: string | null;
  theme: ThemeName;
  chooseTheme(theme: ThemeName): void;
  canRunAsAdministrator: boolean;
  start(request: TerminalStart, sandbox: boolean): void;
}

export function LaunchForm({action, preset, idPrefix = '', startLabel, visible, user, theme, chooseTheme, canRunAsAdministrator, start}: Props) {
  const [commandDraft, setCommand] = useState(() => preset && joinWords(preset.argv));
  const [cwdDraft, setCwd] = useState<string>();
  const [home, setHome] = useState<string>();
  const cwd = cwdDraft ?? preset?.cwd ?? home ?? defaultCwd;
  const [userShell, setUserShell] = useState<string>();
  const shellUser = action ? null : user;
  const command = commandDraft ?? (action ? '' : userShell ?? defaultShell);
  useEffect(() => {
    if (!shellUser || !visible) return;
    let active = true;
    void call<{env?: Record<string, string>}>(shellUser, '$.user.env.list').then(result => {
      if (!active) return;
      const shell = result?.env?.SHELL;
      setUserShell(typeof shell === 'string' && shell.trim() && !shell.includes('\0') ? joinWords([shell]) : undefined);
      const directory = result?.env?.HOME;
      setHome(typeof directory === 'string' && absoluteDirectory(directory) ? directory : undefined);
    }, () => { if (active) {setUserShell(undefined); setHome(undefined);} });
    return () => { active = false; };
  }, [shellUser, visible]);
  const [structured, setStructured] = useState(false);
  const [args, setArgs] = useState<string[]>([]);
  const [env, setEnv] = useState<{key:string; value:string}[]>([]);
  const [argsTouched, setArgsTouched] = useState(false);
  const [envTouched, setEnvTouched] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const [feature,setFeature]=useState<Feature>();
  const [removedMcp,setRemovedMcp]=useState<string[]>([]);
  const refreshNumber=useRef(0);
  const profileTerminal=!!action && startLabel==='Start' && action.method.endsWith('.terminal');
  const currentFeature=feature ?? action?.feature;
  const schema = currentFeature?.schema?.input;
  const validate = useMemo(() => inputValidator(schema), [schema]);
  const fixedInput = useMemo(() => onlyEmptyObject(schema,validate), [schema,validate]);
  const stream = action?.feature?.type === 'method';
  const inputDraftKey = user && action && stream && action.input === undefined ? draftKey(user, action.node, action.method) : undefined;
  const [draft, setDraft] = useSessionDraft<MethodInputDraft>(inputDraftKey,
    action?.input === undefined ? undefined : {text:JSON.stringify(action.input, null, 2)});
  useEffect(()=>{
    if (!profileTerminal) return;
    const updated=reconcileMcpSelection(draft?.text ?? '{}',schema);
    if (!updated) return;
    setDraft({text:updated.text});
    if (updated.removed.length) setRemovedMcp(updated.removed);
  },[draft?.text,profileTerminal,schema,setDraft]);
  function refreshTerminalSchema() {
    if (!action || !profileTerminal || !visible) return;
    const revision=++refreshNumber.current;
    void getCatalog(action.node).then(catalog=>{
      const updated=catalog[action.method];
      if (revision===refreshNumber.current && updated) setFeature(previous=>
        JSON.stringify(previous)===JSON.stringify(updated) ? previous : updated);
    },()=>{});
  }
  usePappaiEvent({node:action?.node ?? '~',events:'$.node.contractChanged'},refreshTerminalSchema,
    {disabled:!visible || !profileTerminal,onSubscribed:refreshTerminalSchema});
  const [usePipe, setUsePipe] = useState(false);
  const [upload, setUpload] = useState<File | undefined>(typeof preset?.stdin === 'object' ? preset.stdin : undefined);
  const [stdio,setStdio]=useState<Stdio>(() => typeof preset?.stdin === 'string'
    ? {stdin:'server',inputPath:preset.stdin,stdout:'screen'}
    : {stdin:preset?.stdin ? 'file' : 'keyboard',stdout:'screen'});
  const redirected=stdio.stdin!=='keyboard' || stdio.stdout!=='screen';
  const supportsPipes=!action || !!(stream && action.feature?.pipe);
  const pipe=stream && supportsPipes && (redirected || usePipe || !action.feature?.terminal);
  const showArgs = !stream && !fixedInput && !forbidsField(schema, 'args');
  const showEnv = !!action && !stream && !fixedInput && !forbidsField(schema, 'env');
  const issues: Issue[] = [];
  if (!action && cwd && !absoluteDirectory(cwd))
    issues.push({path:'#/cwd',message:'Enter an absolute working directory.'});
  if (supportsPipes) {
    for (const [mode,path,label] of [[stdio.stdin,stdio.inputPath,'input'],[stdio.stdout,stdio.outputPath,'output']] as const)
      if (mode==='server' && (!path?.startsWith('/') || path.endsWith('/') || /\0|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path)))
        issues.push({path:'#/stdio/'+label,message:'Enter an absolute server '+label+' file path.'});
  }
  let words = args;
  if (!structured) {
    try { words = splitWords(command); }
    catch (error) { issues.push({path:'#/args', message:(error as Error).message}); }
  }
  if (!action && !words[0]) issues.push({path:'#/args/0', message:'Enter a command.'});
  const variables: Record<string,string> = Object.create(null);
  env.forEach(({key, value}, index) => {
    const path = '#/env-row/' + index;
    if (!key || /[=\0]/u.test(key)) issues.push({path, message:'Enter a nonempty environment name without = or NUL.'});
    else if (Object.hasOwn(variables,key)) issues.push({path, message:'Environment names must be unique.'});
    if (value.includes('\0')) issues.push({path, message:'Environment values cannot contain NUL.'});
    variables[key] = value;
  });
  words.forEach((word, index) => {
    if (word.includes('\0')) issues.push({path:'#/args/' + index, message:'Arguments cannot contain NUL.'});
  });
  const input: CliInput = {};
  if (showArgs && (words.length || argsTouched)) input.args = words;
  if (showEnv && (env.length || envTouched)) input.env = variables;
  let methodInput: unknown = input;
  if (stream && !fixedInput) {
    try { methodInput = JSON.parse(draft?.text ?? initialSchemaText(schema)); }
    catch { issues.push({path:'#', message:'Enter valid JSON.'}); }
  }
  if (action) issues.push(...validate(methodInput));
  function invalid(path: string) {
    return issues.some(issue => issue.path === path || issue.path.startsWith(path + '/')) || undefined;
  }
  useLayoutEffect(() => {
    if (visible && !matchMedia('(pointer: coarse)').matches) {
      form.current?.querySelector<HTMLElement>('textarea, input:not([type=checkbox]), button')?.focus({preventScroll:true});
    }
  }, [visible]);
  const label = action ? 'Arguments' : 'Command';
  return <form ref={form} onSubmit={event => {
    event.preventDefault();
    if (issues.length) return;
    const administrator = !action && canRunAsAdministrator && (event.nativeEvent as SubmitEvent).submitter?.id === 'start-admin-terminal';
    const routing=supportsPipes && redirected ? {stdio:{stdin:stdio.stdin,stdout:stdio.stdout,
      ...(stdio.stdin==='server' && {inputPath:stdio.inputPath}),...(stdio.stdout==='server' && {outputPath:stdio.outputPath})},
      ...(stdio.stdin==='file' && {upload})} : {};
    const command:TerminalStart=action ? {cli:{node:action.node,method:action.method,input:methodInput,
      ...(stream && {mode:pipe?'pipe':'terminal'})},...routing} :
      {argv:administrator && commandDraft===undefined?[defaultShell]:words,env:variables,...(cwd && {cwd}),
        ...(administrator && preset && {fileView:'sandbox'}),...routing};
    start(command,!action && !administrator);
  }}>
    {action && <header className="cli-launch-context"><h2>{action.method}</h2><code>{action.node}</code></header>}
    {currentFeature && <details className="cli-reference">
      <summary>Documentation</summary>
      <FeatureReference feature={currentFeature}/>
    </details>}
    {removedMcp.length>0 && <p role="status">Removed MCP servers: {removedMcp.join(', ')}</p>}
    {stream && <SchemaInput label="Method input" schema={schema} value={draft?.text}
      change={(text,form)=>setDraft({text,form})} compactJson saveForm={!!inputDraftKey} savedForm={draft?.form}/>}
    {stream && action.feature?.pipe && action.feature.terminal &&
      <label>Mode<select value={pipe ? 'pipe' : 'terminal'} disabled={redirected} onChange={e => setUsePipe(e.target.value === 'pipe')}>
        <option value="terminal">Terminal</option><option value="pipe">Pipes</option>
      </select></label>}
    {showArgs && <fieldset className="launch-fields" aria-invalid={invalid('#/args')}>
      <legend>{label}</legend>
      {!structured && <textarea id={idPrefix + 'terminal-command'} name="command" aria-label={label} rows={1} value={command}
        autoComplete="off" spellCheck={false} autoCapitalize="off" aria-invalid={invalid('#/args')}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault(); form.current?.requestSubmit();
        } }} onChange={event => {setCommand(event.target.value); setArgsTouched(true);}}/>}
      {structured && <div className="launch-rows">{args.map((arg, index) => <div className="launch-row" key={index}>
        <textarea rows={1} aria-label={'Argument ' + index} value={arg} spellCheck={false} aria-invalid={invalid('#/args/' + index)}
          onChange={event => setArgs(args.map((value,i) => i === index ? event.target.value : value))}/>
        <button type="button" aria-label={'Remove argument ' + index} onClick={() => {setArgsTouched(true); setArgs(args.filter((_,i) => i !== index));}}>×</button>
      </div>)}
      <button type="button" onClick={() => {setArgsTouched(true); setArgs([...args,'']);}}>Add argument</button></div>}
      {action && <button type="button" id="terminal-arguments-mode" aria-pressed={structured} onClick={() => {
        if (structured) setCommand(joinWords(args));
        else { try {setArgs(splitWords(command));} catch { return; } }
        setStructured(!structured);
      }}>{structured ? 'Compact input' : 'Edit as rows'}</button>}
    </fieldset>}
    {showEnv && <details className="launch-environment"><summary aria-invalid={invalid('#/env') || invalid('#/env-row')}>Environment</summary>
      <div className="launch-rows">{env.map(({key, value}, index) => {
        const bad = invalid('#/env/' + pointerKey(key)) || invalid('#/env-row/' + index);
        return <div key={index} className="launch-row">
          <input placeholder="Name" aria-label={'Environment name ' + (index + 1)} value={key} aria-invalid={bad} spellCheck={false}
            onChange={event => setEnv(env.map((row,i) => i === index ? {...row,key:event.target.value} : row))}/>
          <textarea rows={1} placeholder="Value" aria-label={'Environment value ' + (index + 1)} value={value} aria-invalid={bad} spellCheck={false}
            onChange={event => setEnv(env.map((row,i) => i === index ? {...row,value:event.target.value} : row))}/>
          <button type="button" aria-label={'Remove environment row ' + (index + 1)} onClick={() => {setEnvTouched(true); setEnv(env.filter((_,i) => i !== index));}}>×</button>
        </div>;
      })}<button type="button" onClick={() => {setEnvTouched(true); setEnv([...env,{key:'',value:''}]);}}>Add variable</button></div>
    </details>}
    {!action && <details className="terminal-stdio launch-cwd"><summary>cwd</summary>
      <label>Working directory<input aria-invalid={invalid('#/cwd')} value={cwd} spellCheck={false}
        onChange={event => setCwd(event.target.value)}/></label>
    </details>}
    {supportsPipes && <StdioFields stdio={stdio} change={setStdio} upload={upload} changeUpload={setUpload} initiallyOpen={!!preset?.stdin}/>}
    <details className="terminal-stdio launch-themes">
      <summary>theme: {theme}</summary>
      <ThemeChoices value={theme} choose={chooseTheme}/>
    </details>
    {issues.length > 0 && <ul className="launch-issues" role="status">{issues.map((issue,i) => <li key={i}>{issue.message}</li>)}</ul>}
    <div className={action ? "app-actions" : "terminal-launch-actions"}>
      <button id={idPrefix + 'start-terminal'} type="submit" disabled={issues.length > 0}>{startLabel}</button>
      {!action && canRunAsAdministrator && <button id="start-admin-terminal" type="submit" disabled={issues.length > 0}
        title={preset ? 'Run the specified command with administrator rights.' : 'Saved user environment variables are not applied. Uses /bin/sh unless you edit the command.'}>Run as administrator</button>}
    </div>
  </form>;
}
