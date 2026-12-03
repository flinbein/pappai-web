import assert from 'node:assert/strict';
import {test} from 'node:test';
import {draftFor, collectDraft, draftBranchLabels, editorKind, selectBranch} from '../src/panel/schema-draft.ts';
import {inputValidator} from '../src/terminal/launch-input.ts';

const schema = {type:'object', required:['kind'], properties:{kind:{const:'job'}, flag:{type:'boolean',default:true}, choice:{enum:[null,'next']}}, additionalProperties:{type:'boolean'}};

test('not keeps cursor fields editable and rejects using both cursors', () => {
  const history = {type:'object',additionalProperties:false,
    properties:{before:{type:'string'},after:{type:'string'},limit:{type:'integer'}},
    not:{properties:{before:{},after:{}},required:['before','after']}};
  const draft = draftFor(history);
  assert.equal(draft.kind,'object');
  assert.deepEqual(draft.fields.map(field=>field.name),['before','after','limit']);
  const validate = inputValidator(history);
  assert.deepEqual(validate({before:'one',limit:10}),[]);
  assert.deepEqual(validate({after:'two'}),[]);
  assert.notEqual(validate({before:'one',after:'two'}).length,0);
});

test('dependentRequired keeps an object editable and is checked on submission', () => {
  const search = {type:'object',properties:{chatId:{type:'string'},topicId:{type:'integer'}},
    dependentRequired:{topicId:['chatId']}};
  const withoutChat = {topicId:7};
  assert.equal(editorKind(search),'object');
  const draft = draftFor(search,withoutChat);
  assert.equal(draft.kind,'object');
  assert.deepEqual(collectDraft(draft).data,withoutChat);
  const validate = inputValidator(search);
  assert.match(validate(withoutChat)[0].message,/chatId/);
  assert.deepEqual(validate({chatId:'42',topicId:7}),[]);
  assert.deepEqual(validate({}),[]);
});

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
  const child = {allOf:[{type:'object'},{type:'null'}]};
  assert.equal(editorKind(child),'json');
  const draft=draftFor({type:'object',properties:{child}},{child:null});
  assert.deepEqual(collectDraft(draft).data,{child:null});
  assert.equal(editorKind({type:'object',patternProperties:{'a.*':true}}),'json');
});

test('oneOf array items use discriminator labels and share the references in the root schema', () => {
  const photo = {type:'object',properties:{type:{const:'photo'},source:{$ref:'#/$defs/source'}},required:['type','source']};
  const video = {type:'object',properties:{type:{const:'video'},source:{$ref:'#/$defs/source'},width:{type:'integer'}},required:['type','source']};
  const schema = {type:'array',minItems:2,items:{oneOf:[photo,video]},
    $defs:{source:{type:'object',properties:{path:{type:'string'}},required:['path']}}};
  const draft = draftFor(schema,undefined,{all:false});
  const first = draft.items[0];
  assert.equal(first.kind,'oneOf');
  assert.deepEqual(draftBranchLabels(first),['photo','video']);
  const videoDraft = selectBranch(first,1,false);
  assert.equal(videoDraft.value.fields.find(field=>field.name==='source').value.kind,'object');
  assert.deepEqual(collectDraft(videoDraft).data,{type:'video',source:{path:''}});
  const input = [{type:'video',source:{path:'/video.mp4'},width:640}];
  const existing = draftFor(schema,input);
  assert.equal(existing.items[0].selected,1);
  assert.deepEqual(collectDraft(existing).data,input);
});

test('oneOf preserves ambiguous JSON and validates exclusivity across all branches', () => {
  const schema = {oneOf:[{type:'number'},true]};
  const draft = draftFor(schema,9);
  assert.equal(draft.selected,-1);
  assert.equal(collectDraft(draft).data,9);
  assert.notEqual(inputValidator(schema)(9).length,0);
  assert.deepEqual(inputValidator(schema)('text'),[]);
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

test('anyOf preserves defaults and identifies branches that use local references', () => {
  assert.deepEqual(collectDraft(draftFor({default:null,anyOf:[{type:'string'},{type:'null'}]})).data,null);
  const referred = {$defs:{config:{type:'object'}},anyOf:[{$ref:'#/$defs/config'},{type:'string'}]};
  const data = {additional:[1,null]};
  const draft = draftFor(referred,data);
  assert.equal(draft.selected,0);
  assert.equal(draft.value.kind,'object');
  assert.deepEqual(collectDraft(draft).data,data);
});

test('local references expand a root, a chained reference and an array item', () => {
  const schema = {$ref:'#/$defs/address', $defs:{
    address:{type:'object',properties:{cities:{type:'array',items:{$ref:'#/$defs/name~1text'}}}},
    'name/text':{$ref:'#/$defs/label'},
    label:{type:'string',title:'City'},
  }};
  const input = {cities:['Nicosia']};
  assert.equal(editorKind(schema),'object');
  const draft = draftFor(schema,input);
  assert.equal(draft.fields[0].value.items[0].kind,'string');
  assert.deepEqual(collectDraft(draft).data,input);
});

test('recursive, unresolved and external references preserve existing data', () => {
  const schema = {type:'object',properties:{name:{type:'string'},next:{$ref:'#'}}};
  assert.deepEqual(collectDraft(draftFor(schema)).data,{name:''});
  const input = {name:'outer',next:{name:'inner'}};
  assert.deepEqual(collectDraft(draftFor(schema,input)).data,input);
  for (const bad of [{$ref:'#'},{$ref:'#/$defs/missing'},{$ref:'https://example.com/schema'}]) {
    assert.equal(draftFor(bad,input).kind,'json');
    assert.deepEqual(collectDraft(draftFor(bad,input)).data,input);
  }
});
