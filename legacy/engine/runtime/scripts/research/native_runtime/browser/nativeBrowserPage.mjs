import {pairedObservationPageScript} from "../../observations/browser/pairedObservationPage.mjs";
import {quiesceReceiverObservation} from "../../observations/browser/receiverQuiescence.mjs";
import { rawObservationPageScript } from "../../observations/browser/rawObservationPage.mjs";
/** Fresh owned receiver page; imports actual app observation and error handlers. */
export function markFirstPresentation(scope, item, mark) {
  // A frame callback can observe connected state before its queued state event.
  if (scope.pc.connectionState === "connected") mark(scope, "connected");
  mark(scope, "first_presented", { presented: item.presentedFrames, pts_ms: item.mediaTime * 1000 });
}

export async function collectIceStartup(pc) {
  const stats = await pc.getStats();
  const candidates = new Map();
  let selectedPair;
  for (const row of stats.values()) {
    if (row.type === "transport" && row.selectedCandidatePairId) {
      selectedPair = row.selectedCandidatePairId;
    }
    if (row.type === "local-candidate" || row.type === "remote-candidate") {
      candidates.set(row.id, {
        side: row.type === "local-candidate" ? "local" : "remote",
        type: row.candidateType,
        protocol: row.protocol,
        address: row.address,
        port: row.port,
      });
    }
  }
  const pairs = [];
  for (const row of stats.values()) {
    if (row.type !== "candidate-pair" || pairs.length >= 24) continue;
    pairs.push({
      local: candidates.get(row.localCandidateId),
      remote: candidates.get(row.remoteCandidateId),
      selected: row.id === selectedPair,
      state: row.state,
      nominated: row.nominated,
      requests_sent: row.requestsSent,
      requests_received: row.requestsReceived,
      responses_received: row.responsesReceived,
    });
  }
  return {
    gathering_state: pc.iceGatheringState,
    candidates: [...candidates.values()].slice(0, 24),
    candidate_pairs: pairs,
  };
}

export function nativeBrowserHtml(token, rawObservation = false, pairedObservation = false, receiverDelivery = false) {
  return `<!doctype html><video id="video" autoplay muted playsinline></video>
<script src="/socket.io/socket.io.js"></script><script type="module">
import {emitReceiverObservation,startReceiverObservation,offerDigest} from '/collector.js';
import {createLocalIceQueue} from '/local-ice.js';
import {collectBrowserQuality} from '/quality.js';
import {startControlContinuity} from '/continuity.js';
import {bindWebRTCEngineErrors} from '/engine-errors.js';
const socket=io({auth:{token:${JSON.stringify(token)}},transports:['websocket'],reconnection:false});
const initial=new URLSearchParams(location.search).get('peer');
let active=null;const video=document.getElementById('video');
window.timelines={};
${markFirstPresentation.toString()}
function mark(scope,name,values={}){if(!(name in scope.timeline))scope.timeline[name]={at_ms:performance.now(),...values};}
const delivery = ${receiverDelivery ? '[]' : 'null'};
window.observationStops=[];window.failures=[];window.counts={};window.bindings=[];window.unbound=0;window.problem=null;
function recordInboundStats(sequence, stats) {
  const row = delivery?.at(-1);
  if (!row || row.sequence !== sequence) return;
  const fields = [
    'packetsReceived', 'packetsLost', 'bytesReceived', 'framesReceived',
    'framesDropped', 'keyFramesDecoded', 'jitterBufferEmittedCount',
    'nackCount', 'pliCount', 'firCount',
  ];
  row.inbound_rtp = Object.fromEntries(fields.map((key) => [
    key, Number.isFinite(stats[key]) ? stats[key] : null,
  ]));
}
function stop(){if(!active)return;active.live=false;active.stop();if(active.firstFrameId!==undefined)video.cancelVideoFrameCallback(active.firstFrameId);active.pc.close();active=null;video.srcObject=null;}
async function start(peerId){
 stop();const scope={peerId,pc:new RTCPeerConnection({iceServers:[]}),stream:new MediaStream(),live:true,stop:()=>{},pending:[],sdp:null,timeline:{},remoteCandidates:0};active=scope;window.timelines[peerId]=scope.timeline;mark(scope,'created');
 const pc=scope.pc;scope.localIce=createLocalIceQueue({isCurrent:()=>active===scope&&scope.live&&pc.signalingState!=='closed',send:candidate=>socket.emit('webrtc-ice-candidate',{peerId,sessionId:'native_acceptance',candidate}),onOverflow:()=>{window.problem='local candidate budget';pc.close();}});pc.onconnectionstatechange=()=>{if(pc.connectionState==='connected')mark(scope,'connected');};pc.addTransceiver('video',{direction:'recvonly'});pc.addTransceiver('audio',{direction:'recvonly'});
 pc.ontrack=({track})=>{if(active!==scope)return;scope.stream.addTrack(track);if(track.kind==='video'){mark(scope,'video_track');scope.firstFrameId=video.requestVideoFrameCallback((_now,item)=>{scope.firstFrameId=undefined;if(active===scope&&scope.live)markFirstPresentation(scope,item,mark);});}if(video.srcObject!==scope.stream)video.srcObject=scope.stream;video.play().catch(e=>{if(active===scope&&scope.live)window.problem=String(e);});};
 pc.onicecandidate=({candidate})=>{if(candidate&&active===scope)scope.localIce.add(candidate.toJSON());};
 bindWebRTCEngineErrors({socket,peerId,isDisposed:()=>active!==scope||!scope.live,report:()=>{},clearRejectedToken:()=>{},
 failStream:message=>{window.failures.push({peerId,message});socket.emit('webrtc-peer-disconnect',{peerId,sessionId:'native_acceptance'});stop();
 if(peerId==='first')start('replacement').catch(e=>window.problem=String(e));}});
 const offer=await pc.createOffer();await pc.setLocalDescription(offer);scope.sdp=offer.sdp;mark(scope,'local_offer');
 if(active===scope&&scope.live)scope.localIce.publish(()=>socket.emit('webrtc-offer',{peerId,type:'offer',sdp:offer.sdp,sessionId:'native_acceptance'}));
}
socket.on('connect',()=>socket.emit('join-session',{sessionId:'native_acceptance',role:'browser'}));
socket.on('acceptance-joined',()=>start(initial).catch(e=>window.problem=String(e)));
socket.on('webrtc-answer',async answer=>{try{const scope=active;if(!scope||answer.peerId!==scope.peerId)return;
 await scope.pc.setRemoteDescription(answer);mark(scope,'remote_answer');for(const c of scope.pending)await scope.pc.addIceCandidate(c);scope.pending=[];}catch(e){window.problem=String(e);}});
socket.on('webrtc-ice-candidate-backend',async candidate=>{try{const scope=active;if(!scope||candidate.peerId!==scope.peerId)return;
 scope.remoteCandidates++;if(scope.pc.remoteDescription)await scope.pc.addIceCandidate(candidate);else if(scope.pending.length<32)scope.pending.push(candidate);else throw Error('candidate budget');}catch(e){window.problem=String(e);}});
socket.on('webrtc-receiver-bind',async challenge=>{try{const scope=active;if(!scope||challenge.peerId!==scope.peerId||await offerDigest(scope.sdp)!==challenge.offerHash||active!==scope)return;
 scope.stop();window.bindings.push(challenge.bindingId);scope.bindingId=challenge.bindingId;
 scope.stop=startReceiverObservation({pc:scope.pc,challenge,getVideo:()=>video,getStream:()=>scope.stream,isCurrent:()=>active===scope&&scope.live&&socket.connected,
 onSampleStats:delivery?recordInboundStats:undefined,
 onStop:reason=>{if(reason!=='disposed'&&window.observationStops.length<16)window.observationStops.push({peerId:scope.peerId,reason,at_ms:performance.now()});},
 emit:sample=>{mark(scope,'first_report',{decoded:sample.framesDecoded,presented:sample.presentedFrames});window.counts[scope.peerId]=sample;
 if(delivery){if(delivery.length===128)delivery.shift();delivery.push({sequence:sample.sequence,elapsed_ns:sample.elapsedNs,emitted_ms:performance.now(),frames_decoded:sample.framesDecoded,presented_frames:sample.presentedFrames});}
 scope.pendingReceipt=emitReceiverObservation(socket,sample);return scope.pendingReceipt;}});}catch(e){window.problem=String(e);}});
socket.on('webrtc-receiver-unbind',message=>{if(active&&message.peerId===active.peerId&&message.bindingId===active.bindingId){active.stop();window.unbound++;if(message.reason)window.problem='receiver observation revoked: '+message.reason;}});
socket.on('acceptance-peer-reconnect',()=>{if(active?.peerId!=='first')return;socket.emit('webrtc-peer-disconnect',{peerId:'first',sessionId:'native_acceptance'});start('replacement').catch(e=>window.problem=String(e));});
socket.on('acceptance-observer-stop',()=>{if(active)active.stop();});
socket.on('disconnect',()=>{if(active)active.stop();});
window.snapshot=()=>({...(delivery?{receiver_delivery:delivery}:{}),observationStops:window.observationStops,problem:window.problem,failures:window.failures,counts:window.counts,bindings:window.bindings,unbound:window.unbound,state:active?.pc.connectionState,ice_state:active?.pc.iceConnectionState,signaling_state:active?.pc.signalingState,local_candidates:active?.localIce.snapshot(),remote_candidates:active?.remoteCandidates,timelines:window.timelines,timeline_basis:'page_performance_ms_no_native_alignment'});
// Read only by the host's bounded failure handler; no successful-path polling.
${collectIceStartup.toString()}
window.iceStartup = () => active ? collectIceStartup(active.pc) : null;
window.collectQuality=(duration=4000)=>collectBrowserQuality(active.pc,video,duration);
let stopContinuity=null;
window.startControlTrace=()=>{if(stopContinuity)throw Error('trace already started');stopContinuity=startControlContinuity(active.pc,video);};
window.stopControlTrace=()=>{if(!stopContinuity)throw Error('trace not started');return stopContinuity();};
window.stopObservations=()=>{if(active)active.stop();return video.getVideoPlaybackQuality().totalVideoFrames;};
${receiverDelivery ? quiesceReceiverObservation.toString()+'\nwindow.quiesceReceiverObservation=()=>{const scope=active;return quiesceReceiverObservation(scope,()=>active===scope?window.counts[scope.peerId]:null);};' : ''}
window.videoFrames=()=>video.getVideoPlaybackQuality().totalVideoFrames;
window.cleanup=()=>{stop();socket.disconnect();};
${pairedObservation ? pairedObservationPageScript().replaceAll("RAW_TOKEN", JSON.stringify(token)) : ""}
${rawObservation ? rawObservationPageScript().replace("RAW_TOKEN", JSON.stringify(token)) : ""}
</script>`;
}
