import assert from 'node:assert/strict';
import test from 'node:test';
import { ancestorNames, featureBranches } from '../src/logic/feature-tree.ts';

test('entries sit under their nearest listed ancestor; APP entries come before system interfaces', () => {
  const tree = featureBranches({'$.node': {}, '$.node.get': {}, 'deploy': {}, 'deploy.run': {}, 'deploy.jobs.list': {}, 'status': {}});
  assert.deepEqual([...tree], [
    ['', ['deploy', 'status', '$.node']],
    ['deploy', ['deploy.jobs.list', 'deploy.run']],
    ['$.node', ['$.node.get']],
  ]);
  assert.deepEqual(ancestorNames('a.b.c'), ['a.b', 'a']);
});
