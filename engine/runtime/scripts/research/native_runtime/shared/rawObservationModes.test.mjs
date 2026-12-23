import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
const retiredChallenges=['mixed_delay_pressure','delay_to_pressure','pressure_to_delay','control_no_injected_fault','control_owned_identity_delay','control_owned_cpu_pressure'].map(recipe=>'engineering-n11-physical-challenge-'+recipe);
const {supportsRawObservation}=createRequire(import.meta.url)('./rawObservationModes.cjs');
test('raw route grammar admits the current condition paths and rejects retired challenges',()=>{
  for(const mode of retiredChallenges)assert.equal(supportsRawObservation(mode),false);
  for(const prefix of ['engineering-n11-condition-','engineering-n11-resource-condition-'])
    for(const r of ['no_injected_fault','owned_identity_delay','owned_cpu_pressure'])assert.equal(supportsRawObservation(prefix+r),true);
  for(const mode of [null,true,0,'','production-admission','engineering-n11-physical-challenge-mixed_delay_pressure-extra','engineering-n11-capacity-calibration-8','engineering-n11-capacity-calibration-0','engineering-n11-capacity-confirmation-7','engineering-n11-pacing-contrast','engineering-n11-paired-observation','engineering-n11-contention-paired','engineering-n11-pacing-paired'])assert.equal(supportsRawObservation(mode),false);
});

test('retired standalone paired modes cannot dispatch native work',async()=>{
 const {runNativeBrowserAcceptance}=await import('../browser/nativeBrowserAcceptance.mjs');
 for(const mode of ['engineering-n11-paired-observation','engineering-n11-pacing-paired','engineering-n11-contention-paired','engineering-n11-pacing-contrast','engineering-n11-capacity-calibration-0',...retiredChallenges,"observer-off","observer-on","observer-static-diagnostic","observer-moving-off","observer-moving-on"])
  await assert.rejects(runNativeBrowserAcceptance('sha256:'+'0'.repeat(64),mode),/invalid acceptance mode/);
});
