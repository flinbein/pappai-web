// Draws the images of kitty.ts over the cells that stand for them.
import type {Terminal} from '@xterm/xterm';
import type {KittyChange, KittyImage} from './kitty.ts';
import {placeholder, placeholdersOf, runsOf} from './kitty-cells.ts';

export function kittyLayer(term: Terminal) {
  const images = new Map<number, KittyImage & {bitmap?: ImageBitmap}>();
  const screen = term.element!.querySelector<HTMLElement>('.xterm-screen')!;
  let canvas: HTMLCanvasElement | undefined, drawn = false, used = false, disposed = false;

  function draw() {
    if (!used || disposed) return;
    const {offsetWidth: width, offsetHeight: height} = screen;
    if (!width || !height) return;
    const buffer = term.buffer.active, rows = Array.from({length: term.rows}, (_, y) => {
      const line = buffer.getLine(buffer.viewportY + y);
      return line ? runsOf(line) : [];
    });
    const any = rows.some(runs => runs.length);
    if (!any && !drawn) return;
    drawn = any;
    if (!canvas) {
      canvas = screen.ownerDocument.createElement('canvas');
      canvas.className = 'kitty-image-layer';
      screen.append(canvas);
    }
    const scale = screen.ownerDocument.defaultView?.devicePixelRatio ?? 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d')!, cellWidth = canvas.width / term.cols, cellHeight = canvas.height / term.rows;
    // The font may have a wide box for the character, which reaches into the next cell.
    const lines = screen.querySelector('.xterm-rows')?.children;
    rows.forEach((runs, y) => {
      if (runs.length) for (const span of lines?.[y]?.querySelectorAll('span') ?? []) {
        if (!span.textContent?.includes(placeholder)) continue;
        span.style.visibility = 'hidden';
        // The font may also draw the marks wider or narrower than cells, which would move the text after the image.
        const cells = placeholdersOf(span.textContent);
        if (cells) { span.style.width = cells * width / term.cols + 'px'; span.style.overflow = 'hidden'; }
      }
    });
    rows.forEach((runs, y) => runs.forEach(({x, length, image: id, row, col, background}) => {
      const left = Math.round(x * cellWidth), top = Math.round(y * cellHeight);
      const right = Math.round((x + length) * cellWidth), bottom = Math.round((y + 1) * cellHeight);
      context.fillStyle = background === undefined ? term.options.theme?.background ?? '#000' : '#' + background.toString(16).padStart(6, '0');
      context.fillRect(left, top, right - left, bottom - top);
      const image = images.get(id);
      if (!image?.bitmap || !image.cols || !image.rows) return;
      const {bitmap} = image, boxWidth = image.cols * cellWidth, boxHeight = image.rows * cellHeight;
      const fit = Math.min(boxWidth / bitmap.width, boxHeight / bitmap.height), w = bitmap.width * fit, h = bitmap.height * fit;
      context.save();
      context.beginPath();
      context.rect(left, top, right - left, bottom - top);
      context.clip();
      context.drawImage(bitmap, (x - col) * cellWidth + (boxWidth - w) / 2, (y - row) * cellHeight + (boxHeight - h) / 2, w, h);
      context.restore();
    }));
  }
  function forget(id: number) {
    images.get(id)?.bitmap?.close();
    images.delete(id);
  }
  function change(change: KittyChange) {
    if ('remove' in change) { forget(change.remove); draw(); return; }
    const image: KittyImage & {bitmap?: ImageBitmap} = {...change.set};
    forget(image.id);
    images.set(image.id, image);
    used = true;
    createImageBitmap(new Blob([image.data], {type: 'image/png'})).then(bitmap => {
      if (images.get(image.id) !== image) { bitmap.close(); return; }
      image.bitmap = bitmap;
      draw();
    }, () => { /* not an image after all */ });
  }
  const render = term.onRender(draw);
  return {change, dispose() { disposed = true; render.dispose(); for (const id of [...images.keys()]) forget(id); canvas?.remove(); }};
}
