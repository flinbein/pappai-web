// What a method terminal needs from its surroundings: the identity's connection, stream and file URLs, downloads.
import { socketUrl, type ConnectionKey } from '../panel/connection-key';
import { fileUrl } from '../logic/files-logic';
import { MethodSocket, type MethodDeps, type MethodLaunch } from './method-socket';
import type { TerminalStart } from './launch-input';

type Request = (method: string, params: unknown, signal: AbortSignal) => {id: number; result: Promise<unknown>};

export function methodDeps(key: ConnectionKey, request: Request, download: (blob: Blob, name: string) => void,
  transfers?: MethodDeps['transfers']): MethodDeps {
  return {
    request: (method, params, signal) => { const r = request(method, params, signal); return {id: Promise.resolve(r.id), result: r.result}; },
    streamUrl: () => socketUrl(key, location.href),
    fileUrl: (path, extra) => fileUrl(path, key.identity, key.elevation, extra),
    headers: (): Record<string, string> => key.elevation ? {'x-pappai-elevation': key.elevation} : {},
    download, transfers,
  };
}

export function methodLaunch(command: Extract<TerminalStart, {cli: unknown}>): MethodLaunch {
  const {cli} = command;
  return {node: cli.node, method: cli.method, input: cli.input, mode: cli.mode === 'pipe' ? 'pipe' : 'terminal',
    declared: cli.streams ?? {terminal: 'optional'}, stdio: command.stdio, upload: command.upload, destination: command.destination,
    ...(cli.lease ? {lease: cli.lease} : {}), ...(cli.version ? {version: cli.version} : {})};
}

export const openMethod = (command: Extract<TerminalStart, {cli: unknown}>, deps: MethodDeps) => new MethodSocket(methodLaunch(command), deps);
