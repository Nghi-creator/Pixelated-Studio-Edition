// Private inherited pipes only. Uses the actual launcher with a fake child.
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
import {EventEmitter} from 'node:events';
import {createInterface} from 'node:readline';
const base = new URL('../../../src/runtime/launchers/', import.meta.url);
async function load(file) {
  const bundle = await build({entryPoints:[new URL(file,base).pathname],bundle:true,
    platform:'node',format:'esm',write:false});
  return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
}
const {PrivateNativeExecution} = await load('privateNativeExecution.ts');
const {launchNativeGame} = await load('nativeLauncher.ts');
const mode = process.argv[2];
const bytes = Buffer.from('inert synthetic executable bytes');
const tracker = new PrivateNativeExecution((command, ...args) => {
  if (command === '-S') return 'frozen-bubble: '+args[0];
  if (command === '-W') return 'install ok installed|'+(mode === 'wrong version' ? '0' : '2.212-13+b1');
  if (command === '--control-show') return createHash('md5').update(bytes).digest('hex')+'  usr/games/frozen-bubble';
  throw Error('unexpected package query');
}, () => mode === 'changed executable' ? Buffer.from('changed') : bytes);
let child;
console.log = () => {};
function launch() {
  launchNativeGame({sessionId:'native_acceptance',launchManifestId:'frozen-bubble',
    runtime:{launchManifestIds:['frozen-bubble']},fileExists:()=>true,privateExecution:tracker,
    spawnProcess(executable,args) {
      child = Object.assign(new EventEmitter(),{spawnfile:mode === "wrong executable" ? "/wrong" : executable,spawnargs:[executable,...args],
        pid:12,exitCode:null,signalCode:null,killed:false});
      return child;
    }});
  if (mode !== 'no spawn') child.emit('spawn');
}
try { launch(); } catch (error) { if (!['wrong version','changed executable'].includes(mode)) throw error; }
// Exercise the camera launcher's inherited FD and production Python reader with
// an inert interpreter in place of camera.py. No camera module is imported.
const {launchCameraBridge} = await load('cameraLauncher.ts');
const observer = launchCameraBridge({privateExecution:tracker, sessionId:'native_acceptance',
  cameraPath:'preflight-only', spawnProcess(_command, args, options) {
    if (!args.includes('--private-native-witness-fd=3')) throw Error('missing private FD');
    const program = 'import json,sys\nfrom research.scenario_harness.native_execution_channel import native_execution_reader\nread=native_execution_reader(3)\nfor line in sys.stdin: print(json.dumps(read()),flush=True)';
    return spawn(process.argv[3], ['-u','-c',program], options);
  }});
const replies = createInterface({input:observer.stdout})[Symbol.asyncIterator]();
for await (const command of createInterface({input:process.stdin})) {
  if (command === 'replace') launch();
  if (command === 'exit') child.emit('exit',0);
  observer.stdin.write('read\n');
  const response = await replies.next();
  if (response.done) throw Error('camera channel closed');
  process.stdout.write(response.value+'\n');
}
observer.stdin.end();
