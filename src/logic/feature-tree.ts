// The Features tree of a node: every catalog entry under its nearest listed ancestor (a document introduces its methods
// and events), the APP's own entries before the system interfaces.
export function ancestorNames(name: string) {
  const parents: string[] = [];
  while (name.includes('.')) {
    name = name.slice(0, name.lastIndexOf('.'));
    parents.push(name);
  }
  return parents;
}

export function featureBranches(catalog: Record<string, unknown>) {
  const tree = new Map<string, string[]>();
  const names = Object.keys(catalog).sort((a, b) => Number(a.startsWith('$.')) - Number(b.startsWith('$.')) || a.localeCompare(b));
  for (const name of names) {
    const parent = ancestorNames(name).find(prefix => Object.hasOwn(catalog, prefix)) ?? '';
    if (!tree.has(parent)) tree.set(parent, []);
    tree.get(parent)!.push(name);
  }
  return tree;
}
