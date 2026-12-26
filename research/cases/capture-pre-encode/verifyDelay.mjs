import protocol from "../../config/protocol.json" with { type: "json" };
import assert from "node:assert/strict";

// The camera records admission time and measured hold for each exact captured
// frame (identified by PTS). Reject missing/duplicate frames and any fault flag.
export function verifyCaptureDelayWindows(csv, recordingStart) {
  assert(Number.isFinite(recordingStart),"Missing recording start");
  const lines=csv.trim().split("\n");
  assert(lines.length>=2400 && lines.length<=12000,"Unexpected capture witness length");
  let lastPts=-1n, previousWall=-1;
  const frames=lines.map(line=>{
    const m=/^(\d{19}),(\d+(?:\.\d+)?),(\d{1,20}),([01])$/.exec(line);
    assert(m && m[4]==="0","Capture actuator reported failure");
    const wall=Number(BigInt(m[1])/1000000n), holdMs=Number(m[2]), pts=BigInt(m[3]);
    assert(pts>lastPts && wall>=previousWall && Number.isFinite(holdMs),"Invalid capture timing or frame identity");
    lastPts=pts;previousWall=wall;
    return {wall,holdMs};
  });
  const recorded = frames.filter(frame=>frame.wall>=recordingStart && frame.wall<recordingStart+protocol.recordingMs);
  for (let i=1;i<recorded.length;i++) {
    // Keep the existing 250ms boundary allowance for every admission gap,
    // including gaps crossing an analysis-window boundary.
    assert(recorded[i].wall-recorded[i-1].wall<=250,"Capture witness has an admission gap");
  }
  return Array.from({length:protocol.recordingMs / protocol.windowMs},(_,index)=>{
    const start=recordingStart+protocol.windowMs*index;
    const selected=frames.filter(frame=>frame.wall>=start&&frame.wall<start+protocol.windowMs);
    assert(selected.length>=400&&selected.length<=700,"Capture witness did not retain normal production cadence");
    const waits=selected.map(frame=>frame.holdMs).sort((a,b)=>a-b);
    assert(waits[0]>=80 && waits.at(-1)<=250,"Pre-encode hold not verified");
    assert(selected[0].wall-start<=250&&start+protocol.windowMs-selected.at(-1).wall<=250,"Capture witness does not span window");
    return {start,frames:selected.length,minHoldMs:waits[0],medianHoldMs:waits[Math.floor(waits.length/2)],maxHoldMs:waits.at(-1)};
  });
}
