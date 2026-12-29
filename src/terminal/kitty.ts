// Images of the kitty graphics protocol that a program places with characters: https://sw.kovidgoyal.net/kitty/graphics-protocol
// (Unicode placeholders). xterm ignores the commands, so they are taken out of the output here. The cells stay in the
// text of the terminal, and with them the place of the image, also in a snapshot; kitty-layer.ts draws over them.
export interface KittyImage {id: number; data: Uint8Array<ArrayBuffer>; cols: number; rows: number}
export type KittyChange = {set: KittyImage} | {remove: number};

const maxImage = 8 * 1024 * 1024, maxImages = 32 * 1024 * 1024, maxPixels = 40_000_000;
const pngHead = [137, 80, 78, 71, 13, 10, 26, 10];
const none = new Uint8Array(0);

function join(parts: Uint8Array[]) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}

function png(base64: string): Uint8Array<ArrayBuffer> | undefined {
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0)); } catch { return; }
  if (bytes.length < 24 || pngHead.some((b, i) => bytes[i] !== b)) return;
  const head = new DataView(bytes.buffer);
  return head.getUint32(16) * head.getUint32(20) <= maxPixels ? bytes : undefined;
}

/** Takes the commands out of the output of one program. */
export function kittyImages(changed: (change: KittyChange) => void, reply: (text: string) => void) {
  const images = new Map<number, KittyImage>();
  let held: Uint8Array = none; // the beginning of a command at the end of a frame
  let body: Uint8Array[] | undefined, size = 0;
  let transfer: {keys: Record<string, string>; parts: string[]; size: number} | undefined;

  function remove(id: number) { if (images.delete(id)) changed({remove: id}); }
  function set(image: KittyImage) {
    images.delete(image.id);
    images.set(image.id, image);
    let total = 0;
    for (const {data} of images.values()) total += data.length;
    for (const {id, data} of images.values()) {
      if (total <= maxImages) break;
      total -= data.length;
      remove(id);
    }
    changed({set: image});
  }
  const number = (value?: string) => /^\d{1,10}$/.test(value ?? '') ? Number(value) : 0;
  const answer = ({i, q}: Record<string, string>) => { if (number(i) && (q ?? '0') === '0') reply('\x1b_Gi=' + number(i) + ';OK\x1b\\'); };

  function command(text: string) {
    const split = text.indexOf(';'), payload = split < 0 ? '' : text.slice(split + 1);
    const keys: Record<string, string> = Object.fromEntries((split < 0 ? text : text.slice(0, split)).split(',').map(k => k.split('=', 2)));
    if (transfer && !('a' in keys) && !('i' in keys)) { /* more of the same image */ }
    else {
      transfer = undefined;
      const id = number(keys.i), action = keys.a ?? 't';
      // Only placeholders are shown here, so a program that asks for the protocol as such gets no answer and uses SIXEL.
      if (action === 'q') { if (keys.U === '1') answer(keys); return; }
      if (action === 'd') {
        if (/^a?$/i.test(keys.d ?? '')) for (const all of [...images.keys()]) remove(all);
        else if (/^i$/i.test(keys.d)) remove(id);
        return;
      }
      if (action === 'p') {
        const image = images.get(id);
        if (image && keys.U === '1') { set({...image, cols: number(keys.c), rows: number(keys.r)}); answer(keys); }
        return;
      }
      if (!/^[tT]$/.test(action)) return;
      transfer = {keys, parts: [], size: 0};
    }
    transfer!.size += payload.length;
    if (transfer!.size <= maxImage * 4 / 3) transfer!.parts.push(payload);
    if (keys.m === '1') return;
    const {keys: first, parts, size: length} = transfer!, id = number(first.i);
    transfer = undefined;
    // A path of a file (t=f) would be one of the program's machine.
    if (!id || first.f !== '100' || (first.t ?? 'd') !== 'd' || length > maxImage * 4 / 3) return;
    const data = png(parts.join('')), placed = first.a === 'T' && first.U === '1';
    if (!data) return;
    set({id, data, cols: placed ? number(first.c) : 0, rows: placed ? number(first.r) : 0});
    answer(first);
  }

  /** Returns the output without the commands. */
  function feed(input: Uint8Array): Uint8Array {
    const bytes = held.length ? join([held, input]) : input, out: Uint8Array[] = [];
    held = none;
    if (!body && !bytes.includes(27)) return bytes;
    let at = 0;
    while (at < bytes.length) {
      if (body) {
        const end = bytes.indexOf(27, at), part = bytes.slice(at, end < 0 ? bytes.length : end);
        size += part.length;
        if (size <= maxImage * 4 / 3 + 1024) body.push(part);
        if (end < 0) break;
        if (end + 1 === bytes.length) { held = bytes.slice(end); break; }
        // Any escape sequence ends the command, but only this one completes it.
        const whole = bytes[end + 1] === 0x5c, text = body;
        body = undefined;
        at = whole ? end + 2 : end;
        if (whole && size <= maxImage * 4 / 3 + 1024) command(new TextDecoder('latin1').decode(join(text)));
        continue;
      }
      let start = bytes.indexOf(27, at);
      while (start >= 0 && !(start + 1 >= bytes.length || (bytes[start + 1] === 0x5f && (start + 2 >= bytes.length || bytes[start + 2] === 0x47)))) start = bytes.indexOf(27, start + 1);
      if (start < 0) start = bytes.length;
      if (start > at) out.push(bytes.subarray(at, start));
      if (start + 3 > bytes.length) { held = bytes.slice(start); break; }
      body = []; size = 0;
      at = start + 3;
    }
    return out.length === 1 && out[0].length === bytes.length ? out[0] : join(out);
  }
  return {images, feed};
}
