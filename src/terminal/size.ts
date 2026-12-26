import type {FitAddon, ITerminalDimensions} from '@xterm/addon-fit';
import type {Terminal} from '@xterm/xterm';

// FitAddon keeps 14 px for xterm's scrollbar, an empty strip most of the time: the scrollbar lies over the text and shows
// only under the mouse, and full-screen programs have none. The columns take the whole width instead.
export function terminalSize(term: Terminal, fit: FitAddon): ITerminalDimensions | undefined {
  const size = fit.proposeDimensions();
  const host = term.element?.parentElement;
  const grid = term.element?.querySelector<HTMLElement>('.xterm-screen');
  if (!size || !host || !grid?.offsetWidth) return size;
  const cols = Math.floor(parseFloat(getComputedStyle(host).width) * term.cols / grid.offsetWidth);
  return {rows: size.rows, cols: Math.max(size.cols, cols || 0)};
}
