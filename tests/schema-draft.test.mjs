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

test('anyOf opens the first matching branch and matches constraints beyond the type', () => {
  const choice = {anyOf:[{type:'integer',maximum:4},{type:'number',minimum:2},{type:'null'}]};
  assert.equal(editorKind(choice),'anyOf');
  assert.equal(draftFor(choice,3).selected,0);
  assert.equal(draftFor(choice,9).selected,1);
  assert.equal(draftFor(choice,null).selected,2);
});

test('anyOf edits nested values without adding branch metadata to the payload', () => {
  const choice = {anyOf:[{type:'string'},{type:'array',items:{anyOf:[{const:true},{type:'integer'}]}}]};
  const input = {entries:['one',[true,4],false]};
  const draft = draftFor({type:'object',properties:{entries:{type:'array',items:choice}}},input);
  const items = draft.fields[0].value.items;
  assert.deepEqual(items.map(item=>item.selected),[0,1,-1]);
  assert.deepEqual(collectDraft(draft).data,input);
});

test('anyOf preserves default, unmatched and reference-based values', () => {
  assert.deepEqual(collectDraft(draftFor({default:null,anyOf:[{type:'string'},{type:'null'}]})).data,null);
  const referred = {$defs:{config:{type:'object'}},anyOf:[{$ref:'#/$defs/config'},{type:'string'}]};
  const data = {additional:[1,null]};
  const draft = draftFor(referred,data);
  assert.equal(draft.selected,-1);
  assert.deepEqual(collectDraft(draft).data,data);
});
