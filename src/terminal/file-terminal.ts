import {joinWords, splitWords, type TerminalStart} from './launch-input.ts';

// stdin: a server file for the input of the program to run.
export type FileTerminalRequest = {action:'shell'|'run'|'edit'; path:string; stdin?:string};

export function fileTerminalCommand(request:FileTerminalRequest, env:Record<string,string> = {}): Extract<TerminalStart,{argv:string[]}> {
  const {action,path} = request;
  const cwd = action === 'shell' ? path : path.slice(0,path.lastIndexOf('/')) || '/';
  if (action === 'shell') return {argv:[],env:{},cwd};
  if (action === 'run') {
    // A control character would act as a key before the shell sees the quotes, so such a path is not typed at all.
    const typed = terminalDropText(joinWords(['./' + path.slice(path.lastIndexOf('/') + 1)]) +
      (request.stdin === undefined ? '' : ' < ' + joinWords([request.stdin])) + ' ');
    return {argv:[],env:{},cwd,...(typed && {typed})};
  }
  const argv = [...splitWords(env.EDITOR?.trim() || 'nano'),path];
  if (!argv[0]) throw Error('Enter a nonempty terminal command.');
  return {argv,env:{},cwd};
}

export function terminalDropText(text:string) {
  return text && !/[\x00-\x1f\x7f-\x9f]/.test(text) ? text : undefined;
}

export function isTreeTextDrag(data:DataTransfer) {
  return data.types.includes('application/x-pappai-file-tree') || data.types.includes('application/x-pappai-node');
}
