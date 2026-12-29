// The cells of the kitty graphics protocol that stand for a part of an image: U+10EEEE with a mark for the row, one for
// the column and one for the highest byte of the ID; the color of the text is the rest of the ID.
import type {IBufferLine, IUnicodeHandling, IUnicodeVersionProvider} from '@xterm/xterm';

export const placeholder = '\u{10EEEE}';
// rowcolumn-diacritics.txt of kitty: the mark at place N means N. Written as start+length.
export const marks = new Map<number, number>();
for (const run of ('305 30d+2 310 312 33d+3 346 34a+3 350+3 357 35b 363+13 483+5 592+4 597+3 59c+6 5a8+2 5ab+2 5af 5c4 610+8 657+5 65d+2 6d6+7 6df+4 6e4 6e7+2 ' +
  '6eb+2 730 732+2 735+2 73a 73d 73f+3 743 745 747 749+2 7eb+7 7f3 816+4 81b+9 825+3 829+5 951 953+2 f82+2 f86+2 135d+3 17dd 193a 1a17 1a75+8 1b6b 1b6d+7 ' +
  '1cd0+3 1cda+2 1ce0 1dc0+2 1dc3+7 1dcb+2 1dd1+22 1dfe 20d0+2 20d4+4 20db+2 20e1 20e7 20e9 20f0 2cef+3 2de0+32 a66f a67c+2 a6f0+2 a8e0+18 aab0 aab2+2 ' +
  'aab7+2 aabe+2 aac1 fe20+7 10a0f 10a38 1d185+5 1d1aa+4 1d242+3').split(' ')) {
  const [start, length = '1'] = run.split('+');
  for (let i = 0; i < Number(length); i++) marks.set(parseInt(start, 16) + i, marks.size);
}

/** The marks take no cell of their own. xterm knows only the older half of them as combining characters, so without this
 * an image falls apart from its column 34 on. Call it for every terminal that reads the output, before the output. */
export function zeroWidthMarks(term: {unicode: IUnicodeHandling}) {
  // The table of widths of the pinned xterm has no public access; the other characters keep the width from it.
  const {_providers: {6: base}} = (term as unknown as {_core: {unicodeService: {_providers: Record<string, IUnicodeVersionProvider>}}})._core.unicodeService;
  const known = (code: number) => marks.has(code) ? 0x305 : code;
  term.unicode.register({version: '6-kitty', wcwidth: code => base.wcwidth(known(code)), charProperties: (code, before) => base.charProperties(known(code), before)});
  term.unicode.activeVersion = '6-kitty';
}

/** The number of cells in a text of nothing but placeholders; 0 for any other text. */
export function placeholdersOf(text: string) {
  let cells = 0;
  for (const char of text) {
    if (char === placeholder) cells++;
    else if (!marks.has(char.codePointAt(0)!)) return 0;
  }
  return cells;
}

/** Cells next to each other that show neighbouring columns of one row of an image. */
export interface Run {x: number; length: number; image: number; row: number; col: number; background: number | undefined}

type Found = Run & {color: number; high: number};

export function runsOf(line: IBufferLine): Run[] {
  const runs: Found[] = [];
  if (!line.translateToString().includes(placeholder)) return runs;
  let last: Found | undefined;
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x), [first, ...rest] = cell?.getChars() ?? '';
    if (!cell || first !== placeholder) { last = undefined; continue; }
    const [row, col, high] = rest.map(c => marks.get(c.codePointAt(0)!)), color = cell.isFgDefault() ? 0 : cell.getFgColor();
    // A cell without marks goes on from the one before it.
    const next = last && last.color === color ? last : undefined;
    const at = {row: row ?? next?.row ?? 0, col: col ?? (next && (row === undefined || row === next.row) ? next.col + next.length : 0), high: high ?? next?.high ?? 0};
    const background = cell.isBgRGB() ? cell.getBgColor() : undefined;
    if (next && at.row === next.row && at.high === next.high && at.col === next.col + next.length && background === next.background) next.length++;
    else runs.push(last = {x, length: 1, image: at.high * 2 ** 24 + color, row: at.row, col: at.col, color, high: at.high, background});
  }
  return runs.map(({x, length, image, row, col, background}) => ({x, length, image, row, col, background}));
}
