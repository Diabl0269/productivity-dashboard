/**
 * PRO187: shared/automation-jobs.js, which LaunchAgent each row of the Automations page is, and which LaunchAgents no config
 * entry points at ("Other jobs on this Mac").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobLabelCandidates, matchAgent, partitionJobs, jobStateWord } from '../../shared/automation-jobs.js';

const agent = label => ({ label, state: 'loaded' });

test('a config entry may run under its status label or either conventional name, in that order', () => {
  assert.deepEqual(jobLabelCandidates({ id: 'daily', status: [{ type: 'launchctl', label: 'x.daily' }] }),
    ['x.daily', 'local.agent-automation.daily', 'local.opencode.daily']);
  assert.deepEqual(jobLabelCandidates({ id: 'daily', status: [{ type: 'file-exists', path: 'a' }] }),
    ['local.agent-automation.daily', 'local.opencode.daily']);
  assert.deepEqual(jobLabelCandidates({}), []);
});

test('partition: config labels and conventional names are matched, everything else is "other"', () => {
  const entries = [
    { id: 'a', kind: 'launchd', status: [{ type: 'launchctl', label: 'com.x.a' }] },
    { id: 'b', kind: 'launchd' }, // conventional name only
    { id: 'c', kind: 'launchd', status: [{ type: 'launchctl', label: 'com.x.c' }] }, // no such agent
    { id: 'hook', kind: 'hook' },
  ];
  const agents = [agent('com.x.a'), agent('local.agent-automation.b'), agent('com.other.stray'), agent('local.opencode.hook')];
  const { matched, others } = partitionJobs(entries, agents);
  assert.deepEqual([...matched.keys()].sort(), ['a', 'b']);
  assert.equal(matched.get('b').label, 'local.agent-automation.b');
  assert.deepEqual(others.map(a => a.label), ['com.other.stray', 'local.opencode.hook'], 'a hook never claims an agent');
});

test('partition: no config means every agent is other; no agents means none', () => {
  assert.equal(partitionJobs([], [agent('a'), agent('b')]).others.length, 2);
  assert.equal(partitionJobs([{ id: 'a', kind: 'launchd' }], []).others.length, 0);
  assert.equal(partitionJobs(undefined, undefined).others.length, 0);
});

test('an agent claimed by two entries is claimed once; matchAgent takes the first candidate that exists', () => {
  const agents = [agent('local.opencode.d'), agent('local.agent-automation.d')];
  assert.equal(matchAgent({ id: 'd' }, agents).label, 'local.agent-automation.d');
  assert.equal(matchAgent({ id: 'zzz' }, agents), null);
});

test('state words', () => {
  assert.equal(jobStateWord({ state: 'running' }), 'running');
  assert.equal(jobStateWord({ error: 'bad', state: 'unreadable' }), 'unreadable');
  assert.equal(jobStateWord(null), 'not loaded');
  assert.equal(jobStateWord({}), 'unreadable');
});
