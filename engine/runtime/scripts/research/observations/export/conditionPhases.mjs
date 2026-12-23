/** Export observed phases for the condition witness without a paired experiment launcher. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {exportObservedPhase} from './rawObservationExport.mjs';
const runtime=fileURLToPath(new URL('../../../../',import.meta.url));
const json=v=>JSON.stringify(v,null,2)+'\n';
const sha=v=>createHash('sha256').update(v).digest('hex');

export async function exportConditionPhases(directory,acquisition,plan){
    for(const raw of acquisition.paired_observation.phases){
      const phase={status:'passed',method:'n11-contained-paired-phase-v1',role:'engineering_pair_phase_no_label',
        browser:acquisition.browser,native_receipt_sha256:'sha256:'+sha(json(acquisition)),raw_observation:raw,
        priming:acquisition.paired_observation.priming.find(p=>p.phase===raw.phase)};
      const phaseDirectory=path.join(directory,raw.phase);await fs.mkdir(phaseDirectory,{mode:0o700});
      await fs.writeFile(path.join(phaseDirectory,'acquisition.json'),json(phase),{flag:'wx',mode:0o600});
      const exported=await exportObservedPhase(runtime,phase,plan);
      for(const [name,data] of [['bundle.tar',exported.archive],['context.json',json(exported.context)],
        ['export.json',json({excluded_engine_snapshots:exported.excluded_engine_snapshots,clocks:exported.clocks})]])
        await fs.writeFile(path.join(phaseDirectory,name),data,{flag:'wx',mode:0o600});
    }
}
