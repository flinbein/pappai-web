// The terminal socket takes only argv (docs/transports.md): a working directory and variables from the launch form
// are applied by a small shell prefix. Arguments stay separate words; nothing is expanded.
export function terminalArgv(command: {argv: string[]; env?: Record<string, string>; cwd?: string}): string[] | undefined {
  const env = Object.entries(command.env ?? {}).map(([name, value]) => `${name}=${value}`);
  const argv = command.argv.length ? command.argv : undefined;
  if (!command.cwd && !env.length) return argv;
  const program = [...(env.length ? ['env', ...env] : []), ...(argv ?? ['/bin/sh', '-l'])];
  if (!command.cwd) return program;
  return ['/bin/sh', '-c', 'cd -- "$1" || exit; shift; exec "$@"', 'sh', command.cwd, ...program];
}
