import assert from 'node:assert/strict';
import {test} from 'node:test';
import {callModes} from '../src/logic/method-streams.ts';
import {hintedLayout} from '../src/logic/hint-schema.ts';
import {collectDraft, draftFor} from '../src/panel/schema-draft.ts';
import {inputValidator} from '../src/terminal/launch-input.ts';

test('a method is called for its result unless it needs a stream; a terminal it offers comes first', () => {
  assert.deepEqual(callModes(undefined), ['call']);
  assert.deepEqual(callModes({}), ['call']);
  assert.deepEqual(callModes({stdout: 'optional'}), ['call', 'stdio']);
  assert.deepEqual(callModes({stdin: 'optional', stdout: 'optional'}), ['call', 'stdio']);
  assert.deepEqual(callModes({stdin: 'required', stdout: 'optional'}), ['stdio']);
  assert.deepEqual(callModes({terminal: 'optional'}), ['terminal', 'call']);
  assert.deepEqual(callModes({terminal: 'optional', stdout: 'optional'}), ['terminal', 'call', 'stdio']);
  assert.deepEqual(callModes({terminal: 'optional', stdin: 'required'}), ['terminal', 'stdio']);
  assert.deepEqual(callModes({terminal: 'required', stdout: 'optional'}), ['terminal']);
});

const envelope = {type: 'object', additionalProperties: false, properties: {arguments: {type: 'object'}, out: {type: 'string'}, raw: {type: 'boolean'},
  answer: {type: 'object', required: ['id'], properties: {id: {type: 'string'}}}}};
const hint = content => ({'input.arguments': {format: 'json-schema', content}});
const child = (draft, name) => draft.fields.find(field => field.name === name)?.value;

test('a JSON Schema hint gives the form the fields of its part', () => {
  const layout = hintedLayout(envelope, hint({$schema: 'http://json-schema.org/draft-07/schema#', type: 'object', required: ['id'], properties: {id: {type: 'integer'}, note: {type: 'string'}}}));
  const draft = draftFor(layout, undefined, {all: false});
  assert.deepEqual(draft.fields.map(field => field.name), ['arguments'], 'the optional fields of the envelope wait for "Add field"');
  assert.deepEqual(child(draft, 'arguments').fields.map(field => [field.name, field.required]), [['id', true]]);
  assert.deepEqual(inputValidator(layout)({arguments: {id: 'x'}}).map(issue => issue.path), ['#/arguments/id']);
  assert.deepEqual(inputValidator(envelope)({arguments: {id: 'x'}}), [], 'pappai itself takes it');
  assert.deepEqual(Object.keys(envelope.properties.arguments), ['type'], 'the schema itself is unchanged');
});

test('references of a hint keep working in their new place', () => {
  const content = {type: 'object', required: ['who', 'tree'], $defs: {person: {type: 'object', required: ['name'], properties: {name: {type: 'string'}}}},
    properties: {who: {$ref: '#/$defs/person'}, tree: {type: 'object', properties: {child: {$ref: '#'}}}, $ref: {type: 'string', const: '#/x', default: '#/x'}}};
  const layout = hintedLayout(envelope, hint(content));
  const args = child(draftFor(layout, undefined, {all: false}), 'arguments');
  assert.deepEqual(child(args, 'who').fields.map(field => field.name), ['name']);
  assert.deepEqual(layout.properties.arguments.properties.$ref, {type: 'string', const: '#/x', default: '#/x'}, 'values and property names are no references');
  assert.deepEqual(inputValidator(layout)({arguments: {who: {}, tree: {}}}).map(issue => issue.path), ['#/arguments/who/name']);
});

test('a part of a hint that the form cannot show is a JSON field, the others stay fields', () => {
  const layout = hintedLayout(envelope, hint({type: 'object', required: ['a', 'b'], properties: {a: {allOf: [{type: 'string'}]}, b: {type: 'string'}}}));
  assert.deepEqual(child(draftFor(layout, undefined, {all: false}), 'arguments').fields.map(field => field.value.kind), ['json', 'string']);
});

test('a hint that cannot be used leaves the form as it was', () => {
  const object = {type: 'object'};
  for (const hints of [undefined, {}, {'input.arguments': {format: 'typescript', content: 'type A = {}'}}, {'input.arguments': {format: 'json-schema', content: 'text'}},
    {'input.nothing': {format: 'json-schema', content: object}}, {'input.constructor': {format: 'json-schema', content: object}}, {'result.structured': {format: 'json-schema', content: object}},
    hint({type: 'object', properties: {a: {$ref: 'https://example.com/a.json'}}}), hint({type: 'object', properties: {a: {$ref: '#anchor'}}}),
    hint({$id: 'https://example.com/b', type: 'object'}), hint({type: 'object', properties: {a: {type: 'string', pattern: '('}}}), hint({type: 'string'})])
    assert.equal(hintedLayout(envelope, hints), undefined, JSON.stringify(hints));
  assert.equal(hintedLayout(undefined, hint(object)), undefined);
});

test('an optional object is not filled in by itself, unless it has a default', () => {
  const schema = {type: 'object', properties: {name: {type: 'string'}, answer: envelope.properties.answer, either: {anyOf: [envelope.properties.answer, {type: 'null'}]},
    set: {type: 'object', default: {on: true}}, needed: {type: 'object'}}, required: ['needed']};
  const draft = draftFor(schema);
  assert.deepEqual(draft.fields.map(field => field.name), ['name', 'set', 'needed']);
  assert.deepEqual(collectDraft(draft).data, {name: '', set: {on: true}, needed: {}});
});
