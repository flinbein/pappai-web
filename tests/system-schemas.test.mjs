import assert from 'node:assert/strict';
import test from 'node:test';
import { inputValidator } from '../src/terminal/launch-input.ts';
import { manifestSchema, permissionsSchema } from '../src/logic/system-schemas.ts';

test('the permissions schema accepts the documented rules and null, and rejects unknown fields', () => {
  const validate = inputValidator(permissionsSchema);
  assert.deepEqual(validate([
    {node: './**', methods: true, events: true, discover: true},
    {node: 'TELEGRAM_APP', methods: {'telegram.sendMessage': {properties: {chatId: {const: 42}}}}},
    {network: true},
    {node: ['!$.**', true], methods: ['!$.**', true], deny: true},
  ]), []);
  assert.deepEqual(validate(null), []);
  assert.notDeepEqual(validate([{node: '~', method: true}]), []);
});

test('the manifest schema accepts the documented example', () => {
  const validate = inputValidator(manifestSchema);
  assert.deepEqual(validate({
    handlers: {
      reader: {run: {command: '/usr/bin/python3', args: ['/app/reader.py']}, persistent: true, autorun: true,
        subscriptions: {mail: {node: 'MAILBOX_ID', events: 'mail.received'}}},
      export: {run: {command: '/app/export', args: ['--format', '{{input.format}}'], stdout: 'json'}, concurrency: 1},
    },
    features: {
      'inbox.status': {type: 'method', handler: 'reader', description: 'Read the inbox status.', readOnly: true},
      'inbox.export': {type: 'method', handler: 'export', description: 'Export the inbox.', schema: {input: {type: 'object', required: ['format']}}},
      'inbox.changed': {type: 'event', description: 'The inbox changed.', schema: {data: {type: 'object'}}},
    },
  }), []);
  assert.notDeepEqual(validate({handlers: {h: {}}}), []);
});
