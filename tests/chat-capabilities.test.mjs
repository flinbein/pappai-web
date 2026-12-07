import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatCapabilities } from '../src/panel/chat-capabilities.ts';
import { chatAction, chatSession, defaultChat, eventSession } from '../src/panel/chat-selection.ts';

const method = (input, output) => ({type:'method', version:'future', schema:{input,output}});
const scoped = properties => ({type:'object',
  properties:{session:{type:'string'}, ...properties}, required:['session', ...Object.keys(properties)]});
const message = {...scoped({input:{type:'string'}}), additionalProperties:false};
const catalog = {
  'agent.session.sendMessage':method({$defs:{message},$ref:'#/$defs/message'},{
    type:'object',properties:{accepted:{const:true}},required:['accepted'],additionalProperties:false,
  }),
  'agent.session.getHistory':method(scoped({limit:{type:'integer'}}),{
    type:'object',properties:{messages:{type:'array',items:{type:'object',required:['id','role','text']}}},
    required:['messages','hasMoreBefore','hasMoreAfter'],
  }),
};

test('compatible shapes with a different version and referenced schema enable chat', () => {
  assert.equal(chatCapabilities(catalog).chat,true);
  assert.equal(chatCapabilities(catalog).list,false);
  assert.equal(chatCapabilities({...catalog,'agent.session.list':method({type:'object'}, {
    type:'object',properties:{sessions:{type:'array',items:{type:'string'}}},required:['sessions'],
  })}).list,true);
  assert.equal(chatCapabilities(catalog).interrupt,false);
});

test('stream-only calls, missing schemas and incompatible message entries cannot activate chat', () => {
  for (const send of [{...catalog['agent.session.sendMessage'],pipe:true},method(undefined,true),method(false,true)]) {
    assert.equal(chatCapabilities({...catalog,'agent.session.sendMessage':send}).chat,false);
  }
  const history = method({type:'object'},{properties:{messages:{items:{type:'string'}}}});
  assert.equal(chatCapabilities({...catalog,'agent.session.getHistory':history}).chat,false);
});

test('context reads, updates and compaction are independent capabilities', () => {
  const snapshot = {type:'object',properties:{usedTokens:{type:'integer'},windowTokens:{type:'integer'},ratio:{type:'number'}},
    required:['usedTokens','windowTokens','ratio']};
  const get = method(scoped({}),snapshot);
  const updated = {type:'event',schema:{data:scoped({previous:snapshot,current:snapshot})}};
  const features = {...catalog,'agent.session.context.get':get,'agent.session.context.updated':updated};
  assert.equal(chatCapabilities(features).context,true);
  assert.equal(chatCapabilities(features).contextEvents,true);
  assert.equal(chatCapabilities(features).compact,false);
  assert.equal(chatCapabilities({...features,'agent.session.context.updated':{...updated,schema:{data:false}}}).contextEvents,false);
  assert.equal(chatCapabilities({...catalog,'agent.session.context.get':get}).context,true);
  assert.equal(chatCapabilities({...features,'agent.session.context.compact':method(true,true)}).compact,true);
  assert.equal(chatCapabilities({...features,'agent.session.context.compact':method(true,false)}).compact,false);
});

test('default chat uses a saved existing session or the sole available session', () => {
  assert.equal(defaultChat(['a','b'],'b'),'b');
  assert.equal(defaultChat(['a','b'],'gone'),undefined);
  assert.equal(defaultChat(['a'],'gone'),'a');
  assert.equal(defaultChat([],'gone'),undefined);
});

test('session keys round-trip through chat paths and match only their own events', () => {
  for (const session of ['42:thread','space / percent %','.','..','~.','~test']) {
    const path = new URL(chatAction(session),'https://example.test/nodes/app/').pathname;
    assert.equal(chatSession(decodeURIComponent(path.split('/').at(-1))),session);
    assert.equal(eventSession({session},session),true);
    assert.equal(eventSession({session:'another'},session),false);
  }
});
