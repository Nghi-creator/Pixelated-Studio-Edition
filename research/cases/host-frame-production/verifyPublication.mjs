import protocol from "../../config/protocol.json" with { type: "json" };
import assert from "node:assert/strict";

// This is evidence from the actual synchronous emulator publication callback,
// not the browser's measured FPS. Preserve both source clocks and sequence.
export function verifyHostPublicationWindows(csv, recordingStart) {
  assert(Number.isFinite(recordingStart), "Missing recording start");
  const lines = csv.trim().split("\n");
  assert(lines.length >= 1200 && lines.length <= 6000, "Unexpected publication witness length");
  const frames = lines.map((line, index) => {
    const m = /^(\d{19}),(\d{10,20}),(\d{1,4})$/.exec(line);
    assert(m && Number(m[3]) === index + 1, "Invalid publication witness sequence");
    return {wall: Number(BigInt(m[1])/1000000n), mono: BigInt(m[2])};
  });
  for (let i=1;i<frames.length;i++) {
    assert(frames[i].wall >= frames[i-1].wall && frames[i].mono > frames[i-1].mono, "Non-monotonic publication witness");
  }
  // A publication gap crossing adjacent windows is not visible to either
  // window's within-window gaps. Keep the same 250ms continuity limit.
  const recorded = frames.filter(frame=>frame.wall>=recordingStart && frame.wall<recordingStart+protocol.recordingMs);
  for (let i=1;i<recorded.length;i++) {
    assert(recorded[i].mono-recorded[i-1].mono<=250000000n, "Host publication gap exceeds 250ms");
  }
  return Array.from({length:protocol.recordingMs / protocol.windowMs},(_,index)=>{
    const start = recordingStart + index * protocol.windowMs;
    const selected = frames.filter(frame=>frame.wall>=start && frame.wall<start+protocol.windowMs);
    assert(selected.length>=200 && selected.length<=310, "Host publication cadence outside 20–31 fps envelope");
    const gaps = selected.slice(1).map((frame,i)=>Number(frame.mono-selected[i].mono)/1e6).sort((a,b)=>a-b);
    const median = gaps[Math.floor(gaps.length/2)];
    assert(median>=32 && median<=49 && gaps.at(-1)<=250, "Host cadence witness failed");
    assert(selected[0].wall-start<=250 && start+protocol.windowMs-selected.at(-1).wall<=250, "Host witness does not span window");
    return {start,frames:selected.length,medianGapMs:median,minGapMs:gaps[0],maxGapMs:gaps.at(-1)};
  });
}
