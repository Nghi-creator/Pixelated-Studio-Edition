/** Closed retained pacing variants; retired grids cannot enter a live fixture. */
import {conditionVariant} from './conditionProtocol.mjs';
export function pacingVariant({contrast=false,calibrationIndex=null,confirmation=false,condition=null}={}){
 if(contrast!==false||calibrationIndex!==null||confirmation!==false)throw Error('retired pacing capacity or contrast variant');
 if(condition!==null)return conditionVariant(condition);
 return {delay:50000,method:'n11-contained-pacing-paired-v1',role:'engineering_pacing_label_unavailable',ownedMethod:'n11-owned-pacing-v1'};
}
