import type { CallMode } from '../logic/method-streams';

export interface CallModes { all: CallMode[]; mode: CallMode; choose(mode: CallMode): void }

const labels: Record<CallMode, [string, string]> = {
  call: ['Call', 'Call the method and show its result here'],
  terminal: ['Terminal', 'Run the method on a terminal'],
  stdio: ['Stdio', 'Run the method with its stdin and stdout'],
};

export function CallModeField({ modes }: { modes?: CallModes }) {
  if (!modes || modes.all.length < 2) return null;
  return <div className="call-modes">
    <span>Run as</span>
    <div role="group" aria-label="Run as">{modes.all.map(mode => <button key={mode} type="button" className="secondary" title={labels[mode][1]}
      aria-pressed={mode === modes.mode} onClick={() => modes.choose(mode)}>{labels[mode][0]}</button>)}</div>
  </div>;
}
