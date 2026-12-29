import {joinWords, splitWords, type TerminalStart} from './launch-input.ts';

// stdin: a server file for the input of the program to run; file: one of the computer.
export type FileTerminalRequest = {action:'shell'|'run'|'edit'; path:string; stdin?:string; file?:File};

export function fileTerminalCommand(request:FileTerminalRequest, env:Record<string,string> = {}): Extract<TerminalStart,{argv:string[]}> {
  const {action,path} = request;
  const cwd = action === 'shell' ? path : path.slice(0,path.lastIndexOf('/')) || '/';
  if (action === 'shell') return {argv:[],env:{},cwd};
  if (action === 'run') {
    // A control character would act as a key before the shell sees the quotes, so such a path is not typed at all.
    const {file} = request;
    // Unguessable, so a program in the terminal cannot ask for the file itself.
    const id = file && Array.from(crypto.getRandomValues(new Uint8Array(16)),byte => byte.toString(16).padStart(2,'0')).join('');
    const typed = terminalDropText((id ? 'upload --id ' + id + ' | ' : '') + joinWords(['./' + path.slice(path.lastIndexOf('/') + 1)]) +
      (request.stdin === undefined ? '' : ' < ' + joinWords([request.stdin])) + ' ');
    return {argv:[],env:{},cwd,...(typed && {typed}),...(typed && file && {offer:{id:id!,file}})};
  }
  const argv = [...splitWords(env.EDITOR?.trim() || 'nano'),path];
  if (!argv[0]) throw Error('Enter a nonempty terminal command.');
  return {argv,env:{},cwd};
}

export function terminalDropText(text:string) {
  return text && !/[\x00-\x1f\x7f-\x9f]/.test(text) ? text : undefined;
}

function isTreeTextDrag(data:DataTransfer) {
  return data.types.includes('application/x-pappai-file-tree') || data.types.includes('application/x-pappai-node');
}

// A row of the trees dropped on a terminal, in the page and in Picture-in-Picture: its path or node ID is pasted.
type TerminalDrag = Pick<DragEvent,'preventDefault'|'stopPropagation'> & {dataTransfer:DataTransfer|null};

export function dragOverTerminal(event:TerminalDrag, ready:boolean) {
  if (!event.dataTransfer || !isTreeTextDrag(event.dataTransfer)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = ready ? 'copy' : 'none';
}

export function dropOnTerminal(event:TerminalDrag, ready:boolean, paste:(text:string)=>void, report:(message:string)=>void) {
  if (!event.dataTransfer || !isTreeTextDrag(event.dataTransfer)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!ready) return;
  const text = terminalDropText(event.dataTransfer.getData('text/plain'));
  if (text) paste(text);
  else report('This filename contains characters that cannot be pasted into a terminal.');
}
