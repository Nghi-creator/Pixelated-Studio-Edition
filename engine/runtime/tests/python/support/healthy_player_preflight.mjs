// The only document is served from memory. All other requests are blocked.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';

export async function playerSnapshot(trial, mode) {
  const mocks = {
    useWebRTC: 'export const useWebRTC = () => ({sessionId:window.fixtureSession,status:"playing",telemetry:window.telemetry})',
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
    await page.route('**/*', route => route.request().url() === 'https://fixture.invalid/player'
      ? route.fulfill({contentType:'text/html', body:'<div id="root"></div>'}) : route.abort());
    await page.goto('https://fixture.invalid/player');
    await page.evaluate(input => {window.fixture=input}, {trial, mode});
    await page.clock.install({time:new Date('2026-11-02T00:00:00Z')});
    await page.clock.pauseAt(new Date('2026-11-02T00:00:01Z'));
    await page.addScriptTag({content:result.outputFiles[0].text});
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
    if (mode === 'cancel') {
      await page.getByRole('button',{name:'Cancel research run',exact:true}).evaluate(button => button.click());
    } else if (mode !== 'disconnect') {
      await stop.evaluate(button => button.click());
    }
    await page.clock.runFor(20);
    assert.deepEqual(errors, []);
    return await page.evaluate(() => window.seal());
  } finally {
    await browser.close();
  }
}
