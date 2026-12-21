// Environment variables in the form (spec 13.5, docs/environment.md). A value is a literal, null (unset) or a list of
// parts: literals, {"$": "env.NAME"} (the parent's value) and {"$key": NAME, "origin"?} (the root of an open key).
// The editor writes parts as text: {{env.NAME}} and {{key:NAME}} or {{key:NAME@ORIGIN}}.
export type Part = string | {$: string} | {$key: string; origin?: string};
export type EnvValue = string | null | Part[];
export type EnvSetting = {inherit?: boolean; vars?: Record<string, EnvValue>};

const TOKEN = /\{\{(env\.([A-Za-z_][A-Za-z0-9_]*)|key:([^@}]+)(?:@([^}]+))?)\}\}/g;
export const validName = (name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !name.startsWith('PAPPAI_');

export function valueText(value: EnvValue): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  return value.map(part => typeof part === 'string' ? part : '$' in part ? `{{${part.$}}}`
    : `{{key:${part.$key}${part.origin && part.origin !== '.' ? '@' + part.origin : ''}}}`).join('');
}

export function parseValue(text: string): string | Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(m[2] ? {$: 'env.' + m[2]} : {$key: m[3].trim(), ...(m[4] ? {origin: m[4].trim()} : {})});
    last = m.index + m[0].length;
  }
  if (!parts.length) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// The value the editor shows under the field: parent references filled in, keys named (their roots are known only to
// the controller's $.env.state).
export function previewValue(value: EnvValue, parent: Record<string, string>): {text: string; missing: string[]} {
  if (value === null) return {text: '', missing: []};
  if (typeof value === 'string') return {text: value, missing: []};
  const missing: string[] = [];
  const text = value.map(part => {
    if (typeof part === 'string') return part;
    if ('$' in part) {
      const name = part.$.slice(4);
      if (!Object.hasOwn(parent, name)) missing.push(name);
      return parent[name] ?? '';
    }
    return `‹${part.$key}›`;
  }).join('');
  return {text, missing};
}

// Inherited variables the node's own table does not override, shown under the Inherit switch.
export function inheritedRows(setting: EnvSetting, parent: Record<string, string>): {name: string; value: string}[] {
  if (setting.inherit === false) return [];
  const own = setting.vars ?? {};
  return Object.keys(parent).sort().filter(name => !Object.hasOwn(own, name)).map(name => ({name, value: parent[name]}));
}

// Moving an inherited variable into the own table keeps its value as a reference to the parent's.
export const overrideValue = (name: string): Part[] => [{$: 'env.' + name}];
