/* global window -- Playwright evaluates browser callbacks in the isolated player. */
// The only document is served from memory. All other requests are blocked.
import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';

export async function playerSnapshot(trial, mode, installWriter) {
  const mocks = {
    useWebRTC: `import {useEffect} from "react";
      export function useWebRTC(game, profile, options) {
        useEffect(() => options.privateHealthyHandler && window.attachFixtureSocket(options.privateHealthyHandler),
          [options.privateHealthyHandler]);
        return {sessionId:window.fixtureSession,status:"playing",telemetry:window.telemetry};
      }`,
    useStreamPlayback: `import {useEffect} from "react"; export function useStreamPlayback({onFirstVisibleFrame}) {
      useEffect(onFirstVisibleFrame, [onFirstVisibleFrame]); return false; }`,
    engineRequest: 'export const engineFetch = async () => window.nextPoll()',
    engineAuth: 'export const engineAuthHeaders = () => ({})',
    usePlayerShareInvite: 'export const usePlayerShareInvite = () => ({})',
    useGameMetadata: 'export const useGameMetadata = () => ({gameTitle:"fixture"})',
    useAuthUser: 'export const useAuthUser = () => null',
    usePlayerIdentity: 'export const usePlayerIdentity = () => "fixture"',
    usePlayCount: 'export const usePlayCount = () => {}',
    PlayerCommunitySection: 'export const PlayerCommunitySection = () => null',
    LobbyPanel: 'export const LobbyPanel = () => null',
    StreamStage: 'export const StreamStage = () => null',
    PlayerControls: 'export const PlayerControls = () => null',
  };
  const here = fileURLToPath(new URL('.', import.meta.url));
  const result = await build({entryPoints:[here+'healthy_player_fixture.tsx'], bundle:true,
    write:false, jsx:'automatic', define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
    plugins:[{name:'synthetic-inputs', setup(plugin) {
      plugin.onResolve({filter:new RegExp('/('+Object.keys(mocks).join('|')+')$')}, args =>
        ({path:args.path.split('/').at(-1), namespace:'fixture'}));
      plugin.onLoad({filter:/.*/, namespace:'fixture'}, args =>
        ({contents:mocks[args.path], resolveDir:here}));
    }}]});
  const executablePath = existsSync(chromium.executablePath()) ? chromium.executablePath() : '/usr/bin/chromium';
  const browser = await chromium.launch({executablePath, args:['--disable-background-networking']});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const pageUrl = mode === 'host' ? 'http://127.0.0.1/private-player' : 'https://fixture.invalid/player';
    await page.route('**/*', route => route.request().url() === pageUrl
      ? route.fulfill({contentType:'text/html', body:'<div id="root"></div>'}) : route.abort());
    let delivery, stamped;
    if (mode === 'host') {
      // Run the production relay handlers over paired in-memory sockets.
      const relay = await build({entryPoints:[here+'../../../src/signaling/signalingRelay.ts'],
        bundle:true, platform:'node', format:'esm', write:false});
      const {createSignalingPeerRegistry, registerSignalingRelayHandlers} = await import(
        'data:text/javascript;base64,' + Buffer.from(relay.outputFiles[0].contents).toString('base64'));
      const peers = new Map();
      const registry = createSignalingPeerRegistry(2);
      function endpoint(id, trustedCamera) {
        const socket = Object.assign(new EventEmitter(), {id, rooms:new Set(), join(room) { this.rooms.add(room); }, nsp:{sockets:peers},
          data:{sessionId:'session', trustedCamera}, to:room => ({emit:(event, payload) => {
            if (room === 'paired-fixture' && event === 'n5-browser-challenge') delivery = payload;
            if (room === 'camera' && event === 'n5-browser-receipt') stamped = payload;
          }})});
        peers.set(id, socket);
        registerSignalingRelayHandlers(socket, {peerRegistry:registry, n5BrowserReceipt:true, canCreatePeer:()=>true});
        return socket;
      }
      const camera = endpoint('camera', true), socket = endpoint('paired-fixture', false);
      socket.emit('webrtc-offer', {peerId:trial.challenge.peerId, type:'offer', sdp:'synthetic accepted offer'});
      camera.emit('n5-browser-challenge', trial.challenge);
      assert.deepEqual(delivery, trial.challenge);
      await installWriter(page, pageUrl);
      await page.exposeFunction('toRelay', (event, payload) => {
        assert.equal(event, 'n5-browser-receipt');
        socket.emit(event, payload);
      });
    }
    await page.goto(pageUrl);
    await page.evaluate(input => {window.fixture=input}, {trial, mode});
    await page.clock.install({time:new Date('2026-11-02T00:00:00Z')});
    await page.clock.pauseAt(new Date('2026-11-02T01:00:00Z'));
    await page.addScriptTag({content:result.outputFiles[0].text});
    if (mode === 'operator' || mode === 'host') {
      await page.clock.runFor(9000);
      assert.equal(await page.getByText('Waiting for connected stream',{exact:true}).count() +
        await page.getByText('Preparing capture',{exact:true}).count(), 1);
      assert.equal(await page.getByRole('button',{name:'Stop',exact:true}).count(), 0);
      if (mode === 'host') await page.evaluate(c => window.deliver(c), delivery);
      else {
        await page.evaluate(() => window.accept());
        await assert.rejects(page.evaluate(() => window.accept()), /already consumed/);
      }
    }
    for (let i=0; i<15 && !await page.getByRole('button',{name:'Stop',exact:true}).count(); i++) {
      await page.clock.runFor(20);
    }
    assert.deepEqual(errors, []);
    const stop = page.getByRole('button',{name:'Stop',exact:true});
    assert.equal(await stop.count(),1,await page.locator('body').innerText());
    for (let i=1;i<8;i++) {
      await page.clock.runFor(999);
      await page.evaluate(index => window.tick(index), i);
      await page.clock.runFor(1);
      if (i===3) await page.evaluate(() => window.revoke());
    }
    if (mode === 'operator' || mode === 'host') {
      await page.clock.runFor(1100);
      assert.equal(await page.getByText('Completed',{exact:true}).count(), 1);
    } else if (mode === 'cancel') {
      await page.getByRole('button',{name:'Cancel research run',exact:true}).evaluate(button => button.click());
    } else if (mode !== 'disconnect') {
      await stop.evaluate(button => button.click());
    }
    await page.clock.runFor(20);
    assert.deepEqual(errors, []);
    if (mode === 'host') {
      for (let i=0; i<100 && !stamped; i++) await new Promise(resolve => setTimeout(resolve,10));
      assert.equal(stamped?.receiverSocketId, 'paired-fixture');
      return stamped;
    }
    return await page.evaluate(() => window.seal());
  } finally {
    await browser.close();
  }
}
