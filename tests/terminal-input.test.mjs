import assert from 'node:assert/strict';
import {test} from 'node:test';
import {forbidsField, inputValidator, joinWords, onlyEmptyObject, splitWords} from '../src/terminal/launch-input.ts';
import {encodeKey, isNewLineKey} from '../src/terminal/keys.ts';

test('terminal compact input round-trips exact arguments and reports incomplete quoting', () => {
  const values = ['', 'a b', 'a"b', "a'b", '\\', 'tabs\t', 'multi\nline', '--option=$HOME', '日本'];
  assert.deepEqual(splitWords(joinWords(values)), values);
  assert.deepEqual(splitWords(String.raw`a\ b 'a'"b" "one\two" ""`), ['a b','ab','one\\two','']);
  for (const input of ["'incomplete", '"incomplete', 'incomplete\\']) assert.throws(() => splitWords(input));
});

test('field visibility only uses unconditional exclusions', () => {
  assert.equal(forbidsField({properties:{args:false}},'args'), true);
  assert.equal(forbidsField({allOf:[{additionalProperties:false, properties:{env:{}}}]},'args'), true);
  assert.equal(forbidsField({additionalProperties:false, patternProperties:{'^a':{}}},'args'), false);
  assert.equal(forbidsField({oneOf:[{properties:{args:false}}, {required:['args']}]},'args'), false);
  assert.equal(forbidsField({if:{required:['env']},then:{properties:{args:false}}},'args'), false);
});

test('only an unambiguous and valid empty object can omit the editor', () => {
  for (const schema of [
    {type:'object',properties:{},additionalProperties:false},
    {type:'object',maxProperties:0},
    {const:{}},
    {enum:[{}]},
    {allOf:[{type:'object'},{maxProperties:0}]},
    {anyOf:[false,{const:{}}]},
  ]) assert.equal(onlyEmptyObject(schema),true,JSON.stringify(schema));
  for (const schema of [
    undefined, true, false, {},
    {type:'object',properties:{}},
    {type:'object',properties:{name:{type:'string'}},additionalProperties:false},
    {additionalProperties:false},
    {type:'object',additionalProperties:false,patternProperties:{'.*':true}},
    {type:['object','null'],maxProperties:0},
    {type:'object',maxProperties:0,minProperties:1},
    {oneOf:[{const:{}},{type:'object',maxProperties:0}]},
  ]) assert.equal(onlyEmptyObject(schema),false,JSON.stringify(schema));
});

test('launch schema checks local references, formats and specific argument and environment paths', () => {
  const validate = inputValidator({type:'object',required:['args'],additionalProperties:false,
    properties:{args:{type:'array',items:{$ref:'#/$defs/arg'}},env:{type:'object',additionalProperties:{type:'string',format:'email'}}},
    $defs:{arg:{type:'string',enum:['one','two']}}});
  assert.deepEqual(validate({args:['one','two'],env:{USER:'ok@example.com'}}), []);
  assert.deepEqual(validate({}).map(e => e.path), ['#/args']);
  assert.deepEqual(validate({args:['three'],env:{USER:'name'}}).map(e => e.path).sort(), ['#/args/0','#/env/USER']);
  assert.ok(inputValidator(false)({}).length);
});

test('Shift+Enter is a line feed, other Enters stay with xterm', () => {
  const press = event => isNewLineKey({key:'Enter',ctrlKey:false,altKey:false,shiftKey:true,metaKey:false,isComposing:false,...event});
  assert.equal(press({}), true);
  for (const event of [{shiftKey:false},{ctrlKey:true},{altKey:true},{metaKey:true},{isComposing:true},{key:'a'}]) assert.equal(press(event), false, JSON.stringify(event));
});

test('Enter after the Shift button of the touch keyboard is a line feed', () => {
  const none = {ctrl:false,alt:false,shift:false};
  assert.equal(encodeKey('\r', {...none,shift:true}, false, false), '\n');
  assert.equal(encodeKey('\r', none, false, false), '\r');
  assert.equal(encodeKey('\r', {...none,alt:true}, false, false), '\x1b\r');
});
