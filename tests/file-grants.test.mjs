import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileGrantsForCall, suggestedFilePaths} from '../src/panel/file-grants.ts';
import {collectDraft, draftFor} from '../src/panel/schema-draft.ts';

test('suggestions use unique workspace paths from the draft even when another field is incomplete', () => {
  const schema = {type:'object',properties:{file:{type:'string',default:'/workspace/cover.jpg'},width:{type:'number'}}};
  const draft = collectDraft(draftFor(schema));
  assert.equal(draft.data,undefined);
  assert.deepEqual(suggestedFilePaths(draft.preview),['/workspace/cover.jpg']);
  const json = {items:[{source:{path:'/workspace/cover.jpg'}},'/workspace/clip.mp4','/workspace/cover.jpg',
    '/elsewhere/input.jpg','/workspace/../private','text /workspace/other.jpg']};
  assert.deepEqual(suggestedFilePaths(json),['/workspace/cover.jpg','/workspace/clip.mp4']);
});

test('only enabled grants are sent, with unique paths per mode', () => {
  assert.deepEqual(fileGrantsForCall([
    {path:'/workspace/ignored',modes:[]},
    {path:'/workspace/cover.jpg',modes:['read']},
    {path:'/workspace/cover.jpg',modes:['read','write']},
    {path:'/tmp/output/',modes:['create']},
  ]),{read:['/workspace/cover.jpg'],write:['/workspace/cover.jpg'],create:['/tmp/output/']});
  assert.deepEqual(fileGrantsForCall([{path:'',modes:[]}]),{});
  assert.throws(()=>fileGrantsForCall([{path:'relative/file',modes:['read']}]),/absolute path/i);
});
