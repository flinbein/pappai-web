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
