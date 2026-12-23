import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {prepareConditionPlan} from '../acquisition/conditionObservation.mjs';
import {pairedPhaseFixture, pairedPlan} from '../receipts/pairedPhaseFixture.mjs';
import {exportConditionPhases} from './conditionPhases.mjs';

test('condition exports retain source identity and never overwrite an existing phase', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'condition-export-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const plan = await prepareConditionPlan([
    '--image', pairedPlan.image, '--acquisition-id', pairedPlan.acquisition_id,
    '--core-revision', 'a'.repeat(40), '--condition', 'no_injected_fault',
    '--output', path.join(directory, 'plan.json'),
  ]);
  const fixtures = plan.phases.map(pairedPhaseFixture);
  const acquisition = {
    browser: fixtures[0].browser,
    paired_observation: {
      phases: fixtures.map(f => f.raw_observation),
      priming: plan.phases.map(phase => ({phase})),
    },
  };
  await exportConditionPhases(directory, acquisition, plan);
  const digest = createHash('sha256').update(JSON.stringify(acquisition, null, 2) + '\n').digest('hex');
  for (const phase of plan.phases) {
    const file = name => path.join(directory, phase, name);
    const record = JSON.parse(await fs.readFile(file('acquisition.json')));
    assert.equal(record.native_receipt_sha256, 'sha256:' + digest);
    assert.equal(record.priming.phase, phase);
    assert.equal(record.raw_observation.phase, phase);
    const context = JSON.parse(await fs.readFile(file('context.json')));
    assert.equal(context.compatibilityGroup, 'contained-condition-witness-source-local-v1');
    assert.ok((await fs.stat(file('bundle.tar'))).size > 0);
  }
  await assert.rejects(exportConditionPhases(directory, acquisition, plan), {code: 'EEXIST'});
});
