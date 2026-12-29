// A terminal may be drawn in a Picture-in-Picture window. That window has a document, a selection, a clipboard and
// classes such as Element of its own, so code that serves a terminal takes them from its nodes and not from the globals.
export function windowOf(node: Node) {
  return (node.ownerDocument?.defaultView ?? window) as Window & typeof globalThis;
}

export function elementOf(target: EventTarget | null) {
  return target && (target as Node).nodeType === 1 ? target as HTMLElement : null;
}
