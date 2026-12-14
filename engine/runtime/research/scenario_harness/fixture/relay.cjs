/* Explicit disposable fixture. Production authentication and signaling, no control endpoint. */
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");
const pilot = process.env.N11_N5_FIXTURE_PILOT === "1";
const preflight = process.env.N11_N5_FIXTURE_PREFLIGHT === "1";
const witnessCase = pilot && process.env.N11_N5_WITNESS_CASE === "1";
if (pilot === preflight || !/^[a-f0-9]{48}$/.test(process.env.PIXELATED_ENGINE_TOKEN || "")) {
  throw new Error("Explicit private preflight fixture required");
}
const { Server } = createRequire("/app/package.json")("socket.io");
const runtime = path.resolve(__dirname, "../../..");
const { createEngineTokenAuth } = require(path.join(runtime, "dist/src/signaling/socketAuth.js"));
const { createSignalingPeerRegistry, registerSignalingRelayHandlers } = require(path.join(runtime, "dist/src/signaling/signalingRelay.js"));
const { joinSession, getSessionRoom } = require(path.join(runtime, "dist/src/signaling/sessionRooms.js"));
const { registerEngineErrorHandlers } = require(path.join(runtime, "dist/src/signaling/engineErrorHandlers.js"));
const server = http.createServer((_req, res) => { res.writeHead(404); res.end(); });
const io = new Server(server, { maxHttpBufferSize: 128 * 1024 });
io.use(createEngineTokenAuth(process.env.PIXELATED_ENGINE_TOKEN).useSocketEngineToken);
const registry = createSignalingPeerRegistry(1);
const children = [];
let cameraId = null, receiverId = null, receiver = null, closing = false;
function launch(module, args = []) {
  const child = spawn("python3", ["-u", "-m", module, ...args], { cwd: runtime, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, stdio: ["ignore", "inherit", "inherit"] });
  children.push(child);
  child.on("error", () => close(1));
  return child;
}
async function close(code) {
  if (closing) return;
  closing = true;
  clearTimeout(watchdog);
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = new Promise(resolve => child.once("exit", resolve));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 12000);
    await exited;
    clearTimeout(timer);
  }
  io.close();
  server.close();
  process.exitCode = code;
}
const watchdog = setTimeout(() => close(1), witnessCase ? 240000 : pilot ? 540000 : 45000);
io.on("connection", socket => {
  socket.on("join-session", payload => {
    if (socket.data.sessionId || payload?.sessionId !== "n11_n5_fixture") return;
    if (payload.role === "camera" && cameraId === null) {
      cameraId = socket.id; socket.data.trustedCamera = true;
    } else if (payload.role === "browser" && receiverId === null) {
      receiverId = socket.id; socket.data.trustedCamera = false;
    } else { socket.disconnect(true); return; }
    joinSession(socket, payload.sessionId, payload.role);
    socket.emit("fixture-joined", {});
  });
  registerSignalingRelayHandlers(socket, { peerRegistry: registry,
    canCreatePeer: candidate => candidate.id === receiverId });
  registerEngineErrorHandlers(socket);
  socket.on("python-ready", () => {
    if (socket.id === cameraId && receiver === null) {
      receiver = launch("research.scenario_harness.fixture.receiver");
      receiver.on("exit", () => { if (!closing) close(1); });
    }
  });
  let prior = -1, last = 0;
  socket.on("fixture-progress", payload => {
    if (socket.id !== receiverId || Date.now() - last < 100 || !Number.isInteger(payload?.video_frames) ||
        payload.video_frames < prior || payload.video_frames > (pilot ? 16384 : 4096)) return;
    last = Date.now(); prior = payload.video_frames;
    const status = payload.receiver_status;
    const boundedStatus = status && typeof status === "object" && !Array.isArray(status) &&
      JSON.stringify(status).length <= 2048 ? status : {};
    socket.to(getSessionRoom("n11_n5_fixture")).emit("fixture-progress", { video_frames: prior, receiver_status: boundedStatus });
  });
});
server.listen(8080, "127.0.0.1", () => {
  const camera = launch(pilot ? "research.scenario_harness.fixture.pilot" : "research.scenario_harness.fixture.preflight",
    [pilot ? "--execute-reviewed-pilot" : "--preflight-only"]);
  camera.on("exit", code => close(code === 0 ? 0 : 1));
});
process.on("SIGTERM", () => close(1));
process.on("SIGINT", () => close(1));
