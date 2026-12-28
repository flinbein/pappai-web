import type {TerminalStart} from './launch-input';

// What a command adds to the {start: …} frame of /api/ws/terminal: without argv the controller starts the identity's shell.
export function startFields(command: TerminalStart): {argv?: string[]; cwd?: string} {
  if (!('argv' in command)) return {};
  return {...(command.argv.length && {argv:command.argv}), ...(command.cwd && {cwd:command.cwd})};
}
