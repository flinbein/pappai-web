import {splitWords, type TerminalStart} from './launch-input.ts';

export type FileTerminalRequest = {action:'shell'|'run'|'edit'; path:string; stdin?:File|string};

export function fileTerminalCommand(request:FileTerminalRequest, env:Record<string,string> = {}): Extract<TerminalStart,{argv:string[]}> {
  const {action,path} = request;
  const cwd = action === 'shell' ? path : path.slice(0,path.lastIndexOf('/')) || '/';
  const argv = action === 'shell' ? [env.SHELL?.trim() ? env.SHELL : '/bin/sh'] :
    action === 'edit' ? [...splitWords(env.EDITOR?.trim() || 'nano'),path] : [path];
  if (!argv[0]) throw Error('Enter a nonempty terminal command.');
  return {argv,env:{},cwd};
}

export function terminalDropText(text:string) {
  return text && !/[\x00-\x1f\x7f-\x9f]/.test(text) ? text : undefined;
}

export function isTreeTextDrag(data:DataTransfer) {
  return data.types.includes('application/x-pappai-file-tree') || data.types.includes('application/x-pappai-node');
}
