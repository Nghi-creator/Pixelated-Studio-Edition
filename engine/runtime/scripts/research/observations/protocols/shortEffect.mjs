export const CPU_CONTRACT="process-cpu-clock-per-monotonic-elapsed-v1";
export const METHOD="n11-owned-short-effect-witness-2.0.0";
export const MODE="engineering-game-unchanged-cost-v2";
export const ORDER=["control","host_contention","stage_pacing","control"];
export function shortEffectOptions(value,mode){
 if(value===undefined)return null;
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="condition,producerRevision"||
    !ORDER.includes(value.condition)||mode!==MODE||typeof value.producerRevision!=="string"||!/^[a-f0-9]{40}$/.test(value.producerRevision))throw Error("closed unchanged-only short effect required");
 return {...value};
}
