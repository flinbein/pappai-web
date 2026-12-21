// Logic behind the APP and LEASE tabs.
type Schema = {type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; default?: unknown; const?: unknown; enum?: unknown[]; items?: Schema};

// A starting value for a method's input: required properties with their defaults, constants or empty values.
export function exampleInput(schema: Schema | undefined): unknown {
  if (!schema) return {};
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined) return schema.const;
  if (schema.enum?.length) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type ?? (schema.properties ? 'object' : undefined)) {
    case 'object': return Object.fromEntries((schema.required ?? []).filter(k => schema.properties?.[k]).map(k => [k, exampleInput(schema.properties![k])]));
    case 'array': return [];
    case 'string': return '';
    case 'integer': case 'number': return 0;
    case 'boolean': return false;
    case 'null': return null;
  }
  return {};
}

// A datetime-local input shows local time; the controller stores ISO (UTC).
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
export const fromLocalInput = (value: string): string | null => value ? new Date(value).toISOString() : null;

export type LeaseInfo = {to: string[]; exec: true | {network: false} | null; delegate: boolean | number | unknown; expires: string | null; bind: string | null; suspended: boolean; tmp: boolean};
export function leaseSummary(l: LeaseInfo): string {
  const parts = [`Held by ${l.to.join(', ')}`];
  if (l.exec === true) parts.push('runs processes'); else if (l.exec) parts.push('runs processes without network');
  if (l.delegate === true) parts.push('holders may add holders');
  else if (typeof l.delegate === 'number') parts.push(`holders may add holders (depth ${l.delegate})`);
  else if (l.delegate !== false && l.delegate != null) parts.push('holders may add selected holders');
  if (l.tmp) parts.push('lends the whole /tmp');
  if (l.expires) parts.push(`expires ${l.expires}`);
  if (l.bind === 'app') parts.push('ends when the app stops'); else if (l.bind === 'process') parts.push('ends with its process');
  if (l.suspended) parts.push('suspended');
  return parts.join(' · ');
}

// The lease form sends only the fields that changed: a holder may be allowed to change expires and nothing else.
export function leaseChanges(l: LeaseInfo, form: {exec: true | {network: false} | false; delegate: unknown; expires: string}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (JSON.stringify(form.exec || null) !== JSON.stringify(l.exec || null)) out.exec = form.exec;
  if (JSON.stringify(form.delegate) !== JSON.stringify(l.delegate)) out.delegate = form.delegate;
  if (form.expires !== toLocalInput(l.expires)) out.expires = fromLocalInput(form.expires);
  return out;
}
