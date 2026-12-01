import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatCapabilities } from '../src/panel/chat-capabilities.ts';

const method = (input, output) => ({type:'method', version:'future', schema:{input,output}});
const message = {type:'object',properties:{input:{type:'string'}},required:['input'],additionalProperties:false};
const catalog = {
  'agent.sendMessage':method({$defs:{message},$ref:'#/$defs/message'},{
    type:'object',properties:{accepted:{const:true}},required:['accepted'],additionalProperties:false,
  }),
  'agent.getHistory':method({type:'object'},{
    type:'object',properties:{messages:{type:'array',items:{type:'object',required:['id','role','text']}}},
    required:['messages','hasMoreBefore','hasMoreAfter'],
  }),
};

test('compatible shapes with a different version and referenced schema enable chat', () => {
  assert.equal(chatCapabilities(catalog).chat,true);
  assert.equal(chatCapabilities(catalog).interrupt,false);
});

test('stream-only calls, missing schemas and incompatible message entries cannot activate chat', () => {
  for (const send of [{...catalog['agent.sendMessage'],pipe:true},method(undefined,true),method(false,true)]) {
    assert.equal(chatCapabilities({...catalog,'agent.sendMessage':send}).chat,false);
  }
  const history = method({type:'object'},{properties:{messages:{items:{type:'string'}}}});
  assert.equal(chatCapabilities({...catalog,'agent.getHistory':history}).chat,false);
});

test('context reads, updates and compaction are independent capabilities', () => {
  const snapshot = {type:'object',properties:{usedTokens:{type:'integer'},windowTokens:{type:'integer'},ratio:{type:'number'}},
    required:['usedTokens','windowTokens','ratio']};
  const get = method({type:'object'},snapshot);
  const updated = {type:'event',schema:{data:{type:'object',required:['previous','current'],
    properties:{previous:snapshot,current:snapshot}}}};
  const features = {...catalog,'agent.context.get':get,'agent.context.updated':updated};
  assert.equal(chatCapabilities(features).context,true);
  assert.equal(chatCapabilities(features).contextEvents,true);
  assert.equal(chatCapabilities(features).compact,false);
  assert.equal(chatCapabilities({...features,'agent.context.updated':{...updated,schema:{data:false}}}).contextEvents,false);
  assert.equal(chatCapabilities({...catalog,'agent.context.get':get}).context,true);
  assert.equal(chatCapabilities({...features,'agent.context.compact':method(true,true)}).compact,true);
  assert.equal(chatCapabilities({...features,'agent.context.compact':method(true,false)}).compact,false);
});
