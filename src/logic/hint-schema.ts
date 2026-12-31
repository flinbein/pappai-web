// The input form of a method with what its hints tell (docs/apps.md, "Schemas and hints"): a JSON Schema of a part
// that the schema of pappai leaves open takes the place of that part. Only the layout of the form comes from it:
// pappai does not check hints, so what breaks nothing but a hint is a warning.
import {compileInputSchema} from '../terminal/launch-input.ts';

type Json = Record<string, unknown>;
export type Hints = Record<string, {format: string; content: unknown}>;
const record = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);

const data = new Set(['const', 'enum', 'default', 'examples']);
const maps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']);
class Unusable extends Error {}

// The schema at its new place: references from its root get the path to it.
function moved(schema: unknown, root: string): unknown {
  if (Array.isArray(schema)) return schema.map(item => moved(item, root));
  if (!record(schema)) return schema;
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema').map(([key, value]) => {
    if (data.has(key)) return [key, value];
    if (key === '$ref') {
      if (value !== '#' && !(typeof value === 'string' && value.startsWith('#/'))) throw new Unusable();
      return [key, '#' + root + value.slice(1)];
    }
    if (['$id', 'id', '$anchor', '$dynamicRef', '$dynamicAnchor', '$recursiveRef', '$recursiveAnchor'].includes(key)) throw new Unusable();
    if (maps.has(key) && record(value)) return [key, Object.fromEntries(Object.entries(value).map(([name, part]) => [name, moved(part, root)]))];
    return [key, moved(value, root)];
  }));
}

function placed(schema: Json, path: string[], content: Json, at = ''): Json {
  const [name, ...rest] = path;
  const properties = schema.properties;
  if (!record(properties) || !Object.hasOwn(properties, name)) throw new Unusable();
  const part = properties[name], pointer = at + '/properties/' + name.replaceAll('~', '~0').replaceAll('/', '~1');
  if (!record(part) || part.type !== 'object') throw new Unusable();
  // Only a part that pappai leaves open: else the form would allow what pappai refuses.
  if (!rest.length && (Object.keys(part).some(key => !['type', 'title', 'description'].includes(key)) || content.type !== 'object')) throw new Unusable();
  const value = rest.length ? placed(part, rest, content, pointer) : {...part, ...moved(content, encodeURI(pointer)) as Json};
  // Its fields are what the caller came for: the form shows them at once.
  const required = Array.isArray(schema.required) ? schema.required : [];
  return {...schema, properties: {...properties, [name]: value}, required: required.includes(name) ? required : [...required, name]};
}

export function hintedLayout(schema: unknown, hints: Hints | undefined): Json | undefined {
  if (!record(schema)) return undefined;
  let layout: Json | undefined;
  for (const [key, {format, content}] of Object.entries(hints ?? {})) {
    const [side, ...path] = key.split('.');
    if (side !== 'input' || !path.length || format !== 'json-schema' || !record(content)) continue;
    try {
      const next = placed(layout ?? schema, path, content);
      compileInputSchema(next);
      layout = next;
    } catch { /* The hint stays readable in the documentation of the method. */ }
  }
  return layout;
}
