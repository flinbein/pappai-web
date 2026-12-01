import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {forbidsField, inputValidator, joinWords, pointerKey, splitWords} from './launch-input';
import type {CliAction, CliInput, Issue, TerminalStart} from './launch-input';
import {ThemeChoices, type ThemeName} from './themes';
import {FeatureReference} from '../panel/features';
import {call} from '../panel/api';

const defaultShell = '/bin/sh';

interface Props {
  action?: CliAction;
  startLabel: 'Start' | 'Run';
  visible: boolean;
  user: string | null;
  theme: ThemeName;
  chooseTheme(theme: ThemeName): void;
  canRunAsAdministrator: boolean;
  start(request: TerminalStart, sandbox: boolean): void;
}

export function LaunchForm({action, startLabel, visible, user, theme, chooseTheme, canRunAsAdministrator, start}: Props) {
  const [commandDraft, setCommand] = useState<string>();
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
    }, () => { if (active) setUserShell(undefined); });
    return () => { active = false; };
  }, [shellUser, visible]);
  const [structured, setStructured] = useState(false);
  const [args, setArgs] = useState<string[]>([]);
  const [env, setEnv] = useState<{key:string; value:string}[]>([]);
  const [argsTouched, setArgsTouched] = useState(false);
  const [envTouched, setEnvTouched] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const schema = action?.feature?.schema?.input;
  const validate = useMemo(() => inputValidator(schema), [schema]);
  const stream = action?.feature?.type === 'method';
  const [draft, setDraft] = useState(()=>JSON.stringify(action?.input??{},null,2));
  const [usePipe, setUsePipe] = useState(false);
  const [upload, setUpload] = useState<File>();
  const [download, setDownload] = useState(false);
  const [launchError, setLaunchError] = useState('');
  const pipe = stream && action.feature?.pipe && (usePipe || !action.feature.terminal);
  const showArgs = !stream && !forbidsField(schema, 'args');
  const showEnv = !!action && !stream && !forbidsField(schema, 'env');
  const issues: Issue[] = [];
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
  if (stream) {
    try { methodInput = JSON.parse(draft); }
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
  return <form ref={form} onSubmit={async event => {
    event.preventDefault();
    if (issues.length) return;
    const administrator = !action && canRunAsAdministrator && (event.nativeEvent as SubmitEvent).submitter?.id === 'start-admin-terminal';
    setLaunchError('');
    try {
      const picker = (window as Window & {showSaveFilePicker?: () => Promise<FileSystemFileHandle>}).showSaveFilePicker;
      const destination = pipe && download && picker ? await picker.call(window) : undefined;
      start(action ? {cli:{node:action.node, method:action.method, input:methodInput,
        ...(stream && {mode:pipe ? 'pipe' : 'terminal'}),
        ...(pipe && {stdin:upload ? 'file' : 'keyboard', stdout:download ? 'download' : 'screen'})},
        ...(pipe && upload && {upload}), ...(destination && {destination})} :
        {argv:administrator && commandDraft === undefined ? [defaultShell] : words, env:variables}, !action && !administrator);
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setLaunchError(String(error)); }
  }}>
    {action && <header className="cli-launch-context"><strong>{action.method}</strong><code>{action.node}</code></header>}
    {action?.feature && <details className="cli-reference">
      <summary>Documentation</summary>
      <FeatureReference feature={action.feature}/>
    </details>}
    {stream && <label>Method input (JSON)<textarea value={draft} rows={4} spellCheck={false} onChange={e => setDraft(e.target.value)}/></label>}
    {stream && action.feature?.pipe && action.feature.terminal &&
      <label>Mode<select value={pipe ? 'pipe' : 'terminal'} onChange={e => setUsePipe(e.target.value === 'pipe')}>
        <option value="terminal">Terminal</option><option value="pipe">Pipes</option>
      </select></label>}
    {pipe && <>
      <label>Standard input (keyboard when empty)<input type="file" onChange={e => setUpload(e.target.files?.[0])}/></label>
      <label><input type="checkbox" checked={download} onChange={e => setDownload(e.target.checked)}/>Save standard output to file</label>
    </>}
    {launchError && <p role="alert">{launchError}</p>}
    {showArgs && <fieldset className="launch-fields" aria-invalid={invalid('#/args')}>
      <legend>{label}</legend>
      {!structured && <textarea id="terminal-command" name="command" aria-label={label} rows={1} value={command}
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
    <details className="launch-themes">
      <summary>Theme: {theme}</summary>
      <ThemeChoices value={theme} choose={chooseTheme}/>
    </details>
    {issues.length > 0 && <ul className="launch-issues" role="status">{issues.map((issue,i) => <li key={i}>{issue.message}</li>)}</ul>}
    <div className="terminal-launch-actions">
      <button id="start-terminal" type="submit" disabled={issues.length > 0}>{startLabel}</button>
      {!action && canRunAsAdministrator && <button id="start-admin-terminal" type="submit" disabled={issues.length > 0}
        title="Saved user environment variables are not applied. Uses /bin/sh unless you edit the command.">Run as administrator</button>}
    </div>
  </form>;
}
