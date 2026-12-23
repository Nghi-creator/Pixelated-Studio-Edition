/** Mac Chromium -> isolated Docker pairing smoke. No engine startup or media. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

// Only these two production modules load. No launcher, telemetry, or camera.
const relay = String.raw`
const http = require("node:http");
const {Server} = require("socket.io");
const {createEngineTokenAuth} = require("./dist/src/signaling/socketAuth.js");
const {createLobbyManager} = require("./dist/src/signaling/lobby/lobby.js");
const token = process.env.PIXELATED_ENGINE_TOKEN;
if (!/^[a-f0-9]{64}$/.test(token || "")) throw Error("test token required");
const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end('<script src="/socket.io/socket.io.js"></script>');
});
const io = new Server(server, {maxHttpBufferSize: 4096});
const lobby = createLobbyManager();
io.use(createEngineTokenAuth(token).useSocketEngineToken);
io.on("connection", socket => {
  socket.data.hostEligible = false;
  socket.once("join-session", () => {
    lobby.joinLobby(socket, {sessionId:"pairing-smoke",requestedRole:"spectator"});
  });
});
server.listen(8080, "0.0.0.0");
`;

const [image, ...extra] = process.argv.slice(2);
assert.ok(!extra.length && /^sha256:[a-f0-9]{64}$/.test(image || ""),
  "Usage: node nativeBrowserPairingSmoke.mjs sha256:<local image ID>");
const docker = process.platform === "darwin"
  ? "/Applications/Docker.app/Contents/Resources/bin/docker" : "docker";
const name = "n11-pairing-smoke-" + randomBytes(8).toString("hex");
const token = randomBytes(32).toString("hex");
const call = (args, env = process.env) =>
  execFileSync(docker, args, {env, encoding:"utf8", timeout:10000}).trim();

function removeSmokeContainer() {
  const list = () => call(["ps", "-a", "--filter", "name=^/" + name + "$", "--format", "{{.Names}}"]);
  if (list()) {
    try { call(["rm", "-f", name]); }
    catch (error) { if (list()) throw error; }
  }
  assert.equal(list(), "", "smoke container must be gone");
}

let browser;
try {
  call(["run", "-d", "--rm", "--name", name, "--pull", "never", "--read-only",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "10001:10001",
    "--memory", "256m", "--pids-limit", "32", "--publish", "127.0.0.1::8080",
    "--workdir", "/app", "--env", "PIXELATED_ENGINE_TOKEN",
    "--entrypoint", "timeout", image, "30s", "node", "-e", relay],
    {...process.env, PIXELATED_ENGINE_TOKEN: token});
  const published = call(["port", name, "8080/tcp"]);
  assert.match(published, /^127\.0\.0\.1:\d+$/);
  const origin = "http://" + published;
  browser = await chromium.launch({headless:true, timeout:8000});
  const context = await browser.newContext({serviceWorkers:"block"});
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(origin, {timeout:5000});
  const check = (auth) => page.evaluate((auth) => new Promise((resolve, reject) => {
    const socket = globalThis.io({auth, transports:["websocket"], reconnection:false, timeout:2000});
    const timer = setTimeout(() => finish(reject, Error("pairing timed out")), 2500);
    function finish(callback, result) {
      clearTimeout(timer);
      socket.disconnect();
      callback(result);
    }
    socket.once("connect", () => socket.emit("join-session"));
    socket.once("connect_error", error => finish(resolve, {error:error.message}));
    socket.once("lobby-state", state => finish(resolve, {session:state.sessionId}));
  }), auth);
  assert.deepEqual(await check({}), {error:"Invalid engine pairing token"});
  assert.deepEqual(await check({token:randomBytes(32).toString("hex")}), {error:"Invalid engine pairing token"});
  assert.deepEqual(await check({token}), {session:"pairing-smoke"});
} finally {
  try { await browser?.close(); }
  finally {
    removeSmokeContainer();
  }
}
console.log("Browser pairing passed: valid token joined demo lobby; missing/wrong tokens rejected. Container removed.");
