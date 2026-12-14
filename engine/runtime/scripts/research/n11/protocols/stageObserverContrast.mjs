/** One-factor stage-observer contrast; receiver/native sampling remain enabled. */
export const METHOD="n11-stage-observer-contrast-1.0.0";
export const MODE="engineering-game-unchanged-cost-v2";
export const ORDER=Object.freeze(["off","on","on","off"]);
export function observerContrastOptions(value,mode){
  if(value===undefined)return null;
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==2||
    typeof value.producerRevision!=="string"||!/^[a-f0-9]{40}$/.test(value.producerRevision)||
    !["off","on"].includes(value.arm)||mode!==MODE)throw Error("exclusive unchanged stage-observer contrast required");
  return {arm:value.arm,producerRevision:value.producerRevision};
}
