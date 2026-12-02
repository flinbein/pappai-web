import assert from 'node:assert/strict';
import {test} from 'node:test';
import {draftFor, collectDraft, editorKind} from '../src/panel/schema-draft.ts';

const schema = {type:'object', required:['kind'], properties:{kind:{const:'job'}, flag:{type:'boolean',default:true}, choice:{enum:[null,'next']}}, additionalProperties:{type:'boolean'}};

test('new form uses defaults and requires a value for visible unset choices', () => {
  const draft = draftFor(schema);
  assert.equal(draft.kind,'object');
  assert.deepEqual(collectDraft(draft).issues.map(issue=>issue.path), ['#/choice']);
  draft.fields = draft.fields.filter(field=>field.name!=='choice');
  assert.deepEqual(collectDraft(draft).data,{kind:'job', flag:true});
});

test('opening existing data preserves absent properties, false, null and arbitrary keys', () => {
  const input = JSON.parse('{"kind":"job","flag":false,"__proto__":true}');
  assert.deepEqual(collectDraft(draftFor(schema,input)).data,input);
  assert.deepEqual(collectDraft(draftFor(schema,{kind:'job', choice:null})).data,{kind:'job',choice:null});
});

test('complex shapes fall back locally and JSON null round-trips', () => {
  const child = {oneOf:[{type:'object'},{type:'null'}]};
  assert.equal(editorKind(child),'json');
  const draft=draftFor({type:'object',properties:{child}},{child:null});
  assert.deepEqual(collectDraft(draft).data,{child:null});
  assert.equal(editorKind({type:'object',patternProperties:{'a.*':true}}),'json');
});
