import {shortEffectOptions, CPU_CONTRACT, METHOD as SHORT_EFFECT_METHOD} from "../../observations/protocols/shortEffect.mjs";
import {faultCadenceOptions, METHOD as FAULT_CADENCE_METHOD} from "../../observations/protocols/faultCadence.mjs";
import {collectChallengePhase} from "../../observations/browser/challengePhaseCustody.mjs";
import {compatibilityOptions, METHOD as COMPATIBILITY_METHOD} from "../../observations/protocols/cadenceCompatibility.mjs";
import {observerContrastOptions, METHOD as CONTRAST_METHOD} from "../../observations/protocols/stageObserverContrast.mjs";
import {publishReceiverQuiescence} from "../../observations/browser/receiverQuiescence.mjs";
import {physicalChallengeSelection, PHYSICAL_METHOD, PHYSICAL_ROLE} from "../../observations/protocols/physicalChallengeProtocol.mjs";
import {RESOURCE_METHOD,RESOURCE_ROLE} from '../../observations/protocols/resourceProtocol.mjs';
import { stageRawObservationAssets } from "../../observations/browser/rawObservationAssets.mjs";
import { nativeSoftwareIdentity, nativeResearchMounts } from "../shared/researchSources.mjs";
/** Opt-in real browser -> authenticated relay -> actual Python camera/native owner acceptance. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { sampleOwnedBrowserCpu } from "../cost/nativeBrowserCpu.mjs";
import { BrowserCostSpan } from "../cost/browserCostSpan.mjs";
import { nativeBrowserHtml } from "./nativeBrowserPage.mjs";
import { findAcceptanceFailure, requireAcceptanceCleanup } from "../lifecycle/nativeBrowserCleanup.mjs";
import { publishCompletionMarker } from "../shared/publishCompletionMarker.mjs";

const require = createRequire(import.meta.url);
const {readAcceptanceOutput} = require('./acceptanceOutput.cjs');
const ts = require("typescript");
const { faultMode } = require("../lifecycle/nativeFaultModes.cjs");
const runtime = fileURLToPath(new URL("../../../../", import.meta.url));

export async function runNativeBrowserAcceptance(image, mode = "production-admission", options = {}) {
  const cadenceCompatibility = compatibilityOptions(options.cadenceCompatibility, mode);
  const observerContrast = observerContrastOptions(options.stageObserverContrast, mode);
  const faultCadence = faultCadenceOptions(options.faultCadence, mode);
  const shortEffect = shortEffectOptions(options.shortEffect, mode);
  if([cadenceCompatibility,observerContrast,faultCadence,shortEffect].filter(Boolean).length>1)throw Error("exclusive fixture protocol required");
  if (!/^sha256:[a-f0-9]{64}$/.test(image || "")) throw new Error("explicit cached image digest required");
  const physicalRecipe=physicalChallengeSelection(mode);
  const conditionMatch=/^engineering-n11-(?:resource-)?condition-(no_injected_fault|owned_identity_delay|owned_cpu_pressure)$/.exec(mode);
  const resourceCondition=Boolean(conditionMatch)&&mode.startsWith('engineering-n11-resource-condition-');
  const conditionMethod=resourceCondition?RESOURCE_METHOD:'n11-contained-condition-witness-v1';
  const conditionRole=resourceCondition?RESOURCE_ROLE:'engineering_condition_witness_label_unavailable';
  const resourceTimingDiagnostics=options.resourceTimingDiagnostics??false;
  if(typeof resourceTimingDiagnostics!=='boolean'||resourceTimingDiagnostics&&!resourceCondition)throw Error('explicit resource timing diagnostic mode required');
  const encodedEventDiagnostics=options.encodedEventDiagnostics??false;
  if(typeof encodedEventDiagnostics!=='boolean'||encodedEventDiagnostics&&!(resourceCondition||physicalRecipe))throw Error('explicit resource encoded event diagnostic mode required');
  const encodedEventControl = options.encodedEventControl ?? false;
  if (typeof encodedEventControl !== "boolean" ||
      (encodedEventControl && (!resourceCondition || encodedEventDiagnostics))) {
    throw Error("exclusive resource encoded event control required");
  }
  const receiverDeliveryDiagnostics = options.receiverDeliveryDiagnostics ?? false;
  if (typeof receiverDeliveryDiagnostics !== "boolean" ||
      (receiverDeliveryDiagnostics && !(resourceCondition || physicalRecipe))) {
    throw Error("explicit resource receiver delivery diagnostic required");
  }
  const capacity=/^engineering-n11-capacity-(calibration|confirmation)-([0-7])$/.exec(mode);
  const capacityKind=capacity?.[1]||null;
  const contrastMode=mode==='engineering-n11-pacing-contrast';
  const pacingMode=Boolean(conditionMatch)||Boolean(capacity)||contrastMode||mode==='engineering-n11-pacing-paired';
  const contentionMode=mode==='engineering-n11-contention-paired';
  const pairedMode=Boolean(physicalRecipe)||pacingMode||contentionMode||mode==='engineering-n11-paired-observation';
  if(pairedMode&&!/^n11-raw-[a-z0-9-]{1,40}$/.test(options.comparisonCaseId||''))throw Error('explicit paired case required');
  if(physicalRecipe&&(!receiverDeliveryDiagnostics||!encodedEventDiagnostics))throw Error("physical challenge requires receiver delivery and encoded event diagnostics");
  let pairedObservation=null;
  const primedPhases=[];
  const rawMode = mode === "n11-raw-observation";
  let rawObservation = null;
  const selectedFault = faultMode(mode);
  const faultCost = selectedFault?.cost || false;
  const gameFailure = selectedFault?.case;
  const cameraDeath = gameFailure === "camera-death";
  const interruption = new Map([
    ["worker-stall", {method: "n10-contained-stalled-worker-cost-v1", role: "contained_game_stalled_worker_cost_not_qualification"}],
    ["camera-death", {method: "n10-contained-camera-death-cost-v1", role: "contained_camera_death_cost_not_qualification"}],
    ["controller-thread-block", {method: "n10-contained-controller-thread-block-cost-v1", role: "contained_game_controller_thread_block_cost_not_qualification"}],
    ["controller-thread-exit", {method: "n10-contained-controller-thread-exit-cost-v1", role: "contained_game_controller_thread_exit_cost_not_qualification"}],
  ]).get(gameFailure);
  const spanCondition = new Map([["engineering-game-unchanged-span", "unchanged"], ["engineering-game-action-span", "action"], ["engineering-game-action-span-failure", "action"]]).get(mode);
  const costVersion = spanCondition ? "v3" : (mode.endsWith("-v2") ? "v2" : "v1");
  const costMode = costVersion === "v2" ? mode.slice(0, -3) : mode;
  const costMethod = `n10-contained-game-action-cost-acquisition-${costVersion}`;
  const costCondition = spanCondition || (costMode === "engineering-game-unchanged-cost" ? "unchanged" : costMode === "engineering-game-action-cost" ? "action" : null);
  if (!["engineering-n11-pacing-contrast", "engineering-n11-pacing-paired", "engineering-n11-contention-paired", "engineering-n11-paired-observation", "n11-raw-observation", "production-admission", "engineering-complete", "engineering-receiver-loss", "observer-off", "observer-on", "observer-static-diagnostic", "observer-moving-off", "observer-moving-on", "engineering-disturbance", "engineering-game-disturbance"].includes(mode) && !capacity && !conditionMatch && !physicalRecipe && !gameFailure && !costCondition) throw new Error("invalid acceptance mode");
  const gameControl = mode === "engineering-game-disturbance";
  const controlMode = ["engineering-disturbance", "engineering-game-disturbance"].includes(mode) || Boolean(costCondition);
  const movingMode = ["observer-moving-off", "observer-moving-on"].includes(mode);
  const observerOff = ["observer-off", "observer-moving-off"].includes(mode);
  const diagnosticMode = mode === "observer-static-diagnostic";
  const screenMode = pairedMode || rawMode || mode.startsWith("observer-") || controlMode;
  const docker = process.platform === "darwin" ? "../../../../../../../../../../../Applications/Docker.app/Contents/Resources/bin/docker" : "docker";
  const name = `n10-browser-native-${process.pid}-${Date.now()}`;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "n10-browser-native-"));
  const token = randomBytes(32).toString("hex");
  let browser, child, timer, processFailure, softwareHash, costSpan, costSpanResult, reading, failure, acquisition;
  let siblingQuality = null, siblingTask = null, siblingError = null;
  const pages = [];
  const events = []; let logTail = "";
  let logBytes = 0, stdoutBytes = 0;
  const append = (data) => {
    logBytes += data.length;
    logTail = (logTail + String(data)).slice(-32768);
    if (logBytes > 1024 * 1024) { processFailure = new Error("acceptance output budget"); child?.kill(); }
  };
  const command = (args) => {
    const result = spawnSync(docker, args, { encoding: "utf8", timeout: 10000 });
    if (result.status !== 0) throw new Error(`container command failed: ${result.stderr?.slice(0, 1000)}`);
    return result.stdout.trim();
  };
  try {
    softwareHash = await nativeSoftwareIdentity(runtime);
    await fs.writeFile(path.join(directory, "index.html"), nativeBrowserHtml(token, rawMode, pairedMode, receiverDeliveryDiagnostics));
    if (rawMode || pairedMode) await stageRawObservationAssets(runtime, directory, ts);
    for (const [name, relative] of [["collector.js", "telemetry/receiverObservation.ts"], ["engine-errors.js", "transport/webrtcEngineErrors.ts"], ["local-ice.js", "transport/localIceQueue.ts"]]) {
      const source = await fs.readFile(new URL(`../../../../../../apps/web/src/lib/webrtc/${relative}`, import.meta.url), "utf8");
      await fs.writeFile(path.join(directory, name), ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText);
    }
    await fs.copyFile(new URL("./browserQualityScreen.mjs", import.meta.url), path.join(directory, "quality.js"));
    await fs.copyFile(new URL("./controlContinuity.mjs", import.meta.url), path.join(directory, "continuity.js"));
    // Readable by the image's unprivileged UID on native Linux bind mounts too.
    // These assets contain only this disposable test's ephemeral pairing token.
    await fs.chmod(directory, 0o755);
    for (const asset of ["index.html", "collector.js", "engine-errors.js", "local-ice.js", "quality.js", "continuity.js"]) await fs.chmod(path.join(directory, asset), 0o644);
    const args = ["run", "--rm", "--init", "--name", name, "--pull", "never", "--read-only", "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges", "--cpus", "2", "--memory", "768m", "--pids-limit", "256",
      "--network", "bridge", "--publish", "127.0.0.1::8080", "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=96m",
      "--tmpfs", "/home/pixelated:rw,nosuid,nodev,noexec,uid=10001,gid=10001,size=32m",
      "--env", "XDG_CACHE_HOME=/tmp/cache", "--env", "PYTHONPYCACHEPREFIX=/tmp/pycache",
      "--env", "N10_BROWSER_ACCEPTANCE=1", "--env", `N10_BROWSER_ACCEPTANCE_MODE=${mode}`, "--env", `PIXELATED_ENGINE_TOKEN=${token}`, "--workdir", "/app",
      "--mount", `type=bind,src=${directory},dst=/acceptance,readonly`,
    ];
    if(shortEffect)args.push('--env',`N11_SHORT_EFFECT_FIXTURE=${shortEffect.condition}`,'--env',`N11_CADENCE_PRODUCER_REVISION=${shortEffect.producerRevision}`);
    if(faultCadence)args.push('--env',`N11_FAULT_CADENCE_FIXTURE=${faultCadence.condition}`,'--env',`N11_CADENCE_PRODUCER_REVISION=${faultCadence.producerRevision}`);
    if(receiverDeliveryDiagnostics)args.push('--env','N11_RECEIVER_DELIVERY_DIAGNOSTICS=1');
    if(cadenceCompatibility)args.push('--env','N11_CADENCE_COMPATIBILITY=1','--env',`N11_CADENCE_PRODUCER_REVISION=${cadenceCompatibility.producerRevision}`);
    if(observerContrast)args.push('--env',`N11_STAGE_OBSERVER_CONTRAST=${observerContrast.arm}`,'--env',`N11_CADENCE_PRODUCER_REVISION=${observerContrast.producerRevision}`);
    if(encodedEventControl)args.push('--env','N11_ENCODED_EVENT_CONTROL=1');
    if(encodedEventDiagnostics)args.push('--env','N11_ENCODED_EVENT_DIAGNOSTICS=1');
    if(resourceTimingDiagnostics)args.push('--env','N11_RESOURCE_TIMING_DIAGNOSTICS=1');
    for (const [source, target] of [
      ["dist", "/app/engine/runtime/dist"],
      ...await nativeResearchMounts(runtime),
    ]) args.push("--mount", `type=bind,src=${path.join(runtime, source)},dst=${target},readonly`);
    args.push("--entrypoint", "timeout", image, "42s", "node", "/app/engine/runtime/scripts/research/native_runtime/browser/nativeBrowserRelay.cjs");
    child = spawn(docker, args, { stdio: ["ignore", "pipe", "pipe"] });
    const exited = new Promise((resolve) => {
      child.once("error", (error) => { processFailure = error; resolve(null); });
      child.once("close", resolve);
    });
    child.stderr.on("data", append);
    child.stdout.on("data", (data) => { stdoutBytes += data.length; append(data); if (stdoutBytes > 1024 * 1024) child.kill(); });
    reading = readAcceptanceOutput(child.stdout, mode, event => events.push(event))
      .catch((error) => { processFailure = error; });
    async function deadline(predicate, seconds = 8) {
      const end = Date.now() + seconds * 1000;
      while (Date.now() < end) {
        if (processFailure) throw processFailure;
        const failed = findAcceptanceFailure(events);
        if (failed) throw new Error(JSON.stringify(failed));
        if (await predicate()) return;
        if (child.exitCode !== null) throw new Error("acceptance container exited early");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("acceptance phase deadline");
    }
    await deadline(() => events.some((event) => event.kind === "camera_ready"), 10);
    const published = command(["port", name, "8080/tcp"]);
    assert.match(published, /^127\.0\.0\.1:\d+$/);
    const url = "http://" + published;
    browser = await chromium.launch({ headless: true, args: ["--disable-features=WebRtcHideLocalIpsWithMdns"] });
    const context = await browser.newContext();
    await context.route("**/*", (route) => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    const first = await context.newPage(); const second = rawMode || pairedMode ? null : await context.newPage();
    pages.push(first, ...(second ? [second] : []));
    const pageErrors = [];
    for (const page of pages) page.on("pageerror", (error) => pageErrors.push(error.message));
    await Promise.all(pages.map((page,index) => page.goto(url + "/?peer=" + (index === 0 ? "first" : "second"))));
    if (movingMode || costCondition || faultCost) {
      // An owned host-only marker, never a signaling/network control message.
      await Promise.all(pages.map((page) => page.waitForFunction(() => {
        const item = Object.values(globalThis.timelines || {})[0];
        return globalThis.snapshot().state === "connected" && item?.first_presented?.presented > 0;
      }, undefined, { timeout: 8000 })));
      const marker = path.join(directory, "presented.pending");
      if (faultCost) { costSpan = new BrowserCostSpan(browser); await costSpan.start(); }
      await fs.writeFile(marker, JSON.stringify(faultCost ? { method: interruption?.method || "n10-contained-game-fault-cost-v1", case: gameFailure, peers: ["first", "second"] } : { method: costCondition ? costMethod : "n10-observer-moving-acquisition-v2", peers: ["first", "second"] }), { flag: "wx", mode: 0o644 });
      await fs.chmod(marker, 0o644);
      await fs.rename(marker, path.join(directory, faultCost ? "fault-cost-ready.json" : "presented.json"));
    }
    let quality = null, browserResources = null;
    const diagnosticWindows = [], controlWindows = [];
    async function measurePages(durationMs = 4000) {
      const session = await browser.newBrowserCDPSession();
      try {
        const before = await sampleOwnedBrowserCpu(session);
        quality = await Promise.all(pages.map((page) => page.evaluate((duration) => globalThis.collectQuality(duration), durationMs)));
        const after = await sampleOwnedBrowserCpu(session);
        browserResources = { basis: "host_hrtime_browser_owned_process_cpu_separate_clock", before, after };
        return { quality, browser_resources: browserResources };
      } finally { await session.detach(); }
    }
    await Promise.race([
      (async () => {
        let stopped = false;
        let measured = false;
        let receiverQuiesced = false;
        await deadline(async () => {
          if(physicalRecipe&&!receiverQuiesced&&events.some(e=>e.kind==='n11_challenge_receiver_quiescence_requested')){
            const receipt=await first.evaluate(()=>globalThis.quiesceReceiverObservation());
            await publishReceiverQuiescence(directory,receipt);
            receiverQuiesced=true;
          }
          if(pairedMode){
            const target=events.filter(e=>e.kind==='n11_pair_target')[primedPhases.length];
            if(target){
              await first.evaluate(args=>globalThis.primePairedPhase(args),{phase:target.phase,comparisonCaseId:options.comparisonCaseId});
              primedPhases.push(target.phase);
              await publishCompletionMarker(directory,'n11-prime-'+target.phase+'.json');
            }
            const completed=pairedObservation?.phases?.length||0;
            const phase=events.filter(e=>e.kind==='n11_pair_phase_started')[completed];
            if(phase){
              if(physicalRecipe){
                pairedObservation=await collectChallengePhase(first,phase,{
                  acquisitionId:options.comparisonCaseId,
                  publish:marker=>publishCompletionMarker(directory,marker),record:event=>events.push(event),
                });
              }else{
                const raw=await first.evaluate(phase=>globalThis.collectPairedPhase(phase),phase.phase);
                pairedObservation=await first.evaluate(()=>globalThis.pairedObservationPrefix);
                if(raw.failure)throw Error('whole paired browser collection failed');
                await publishCompletionMarker(directory,'n11-phase-'+phase.phase+'.json');
              }
            }
          }
          if (rawMode && !rawObservation && events.some(event => event.kind === "n11_raw_ready")) {
            await first.waitForFunction(() => globalThis.snapshot().state === "connected" && globalThis.videoFrames() > 0, undefined, {timeout:4000});
            rawObservation = await first.evaluate(() => globalThis.collectRawObservation());
            await publishCompletionMarker(directory,"n11-complete.json");
          }
          if (screenMode && !rawMode && !pairedMode && !measured && events.some((event) => event.kind === "screen_started")) {
            measured = true;
            await measurePages();
          }
          if (controlMode) {
            const pending = events.filter((event) => event.kind === "control_window_started")[controlWindows.length];
            if (pending) {
              if (controlWindows.length === 0) {
                if (spanCondition) { costSpan = new BrowserCostSpan(browser); await costSpan.start(); }
                await Promise.all(pages.map((page) => page.evaluate(() => globalThis.startControlTrace())));
              }
              controlWindows.push({ phase: pending.phase, ...await measurePages(2000) });
            }
          }
          if (diagnosticMode) {
            const pending = events.filter((event) => event.kind === "diagnostic_started")[diagnosticWindows.length];
            if (pending) diagnosticWindows.push({ phase: pending.phase, ...await measurePages() });
          }
          if (gameFailure && !cameraDeath && !siblingTask && events.some((event) => event.kind === "game_failure_fault")) {
            siblingTask = second.evaluate(() => globalThis.collectQuality(2000)).then((value) => { siblingQuality = value; }).catch((error) => { siblingError = error; });
          }
          if (!stopped && events.some((event) => event.kind === "stop_first_observations")) {
            stopped = true;
            const before = await first.evaluate(() => globalThis.stopObservations());
            await first.waitForTimeout(250);
            assert.ok(await first.evaluate(() => globalThis.videoFrames()) > before, "browser media must still advance after observation loss");
          }
          return events.some((event) => event.kind === "complete");
        }, 32);
        if (mode === "engineering-receiver-loss" || gameFailure === "receiver-loss") assert.ok(stopped, "receiver loss injection was required");
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("outer acceptance deadline")), 36000); }),
    ]);
    if (costSpan) costSpanResult = await costSpan.finish("completed");
    if (siblingTask) await siblingTask;
    if (siblingError) throw siblingError;
    if (gameFailure && !cameraDeath) assert.ok(siblingQuality, "fault sibling quality measured");
    if (cameraDeath) await Promise.all(pages.map((page) => page.evaluate(() => globalThis.cleanup())));
    if (!observerOff && !cameraDeath) await Promise.all(pages.map((page) => page.waitForFunction(() => globalThis.unbound >= 1, undefined, { timeout: 2000 })));
    const continuity = controlMode ? await Promise.all(pages.map((page) => page.evaluate(() => globalThis.stopControlTrace()))) : null;
    if (controlMode) assert.deepEqual(controlWindows.map((window) => window.phase), ["baseline", "during", "restored"]);
    const snapshots = await Promise.all(pages.map((page) => page.evaluate(() => globalThis.snapshot())));
    assert.deepEqual(pageErrors, []);
    for (const snapshot of snapshots) assert.equal(snapshot.problem, null);
    if(pairedMode){
      assert.deepEqual(pairedObservation?.phases.map(p=>p.phase),['degraded','relief','recovery']);
      assert.ok(pairedObservation.phases.every(p=>p.browser_samples.length===4&&!p.failure));
      assert.ok(events.some(e=>e.kind==='n11_pair_result'&&e.result.outcome==='completed'&&e.result.restoration==='verified_by_port'&&e.ledger_state==='clean'));
      assert.ok(snapshots.every(s=>s.failures.length===0&&s.bindings.length===1&&s.unbound===1));
    } else if (rawMode) {
      assert.ok(rawObservation && rawObservation.browser_samples.length === 8 && !rawObservation.failure);
      assert.ok(snapshots.every(snapshot => snapshot.failures.length === 0 && snapshot.bindings.length === 1 && snapshot.unbound === 1));
      assert.ok(events.some(event => event.kind === "n11_raw_complete" && event.action_journal_created === false));
    } else if (screenMode) {
      assert.ok(quality && browserResources, "read-only screen was measured");
      assert.ok(snapshots.every((snapshot) => snapshot.failures.length === 0));
      if (observerOff) assert.ok(snapshots.every((snapshot) => snapshot.bindings.length === 0 && Object.keys(snapshot.counts).length === 0 && snapshot.unbound === 0));
      else assert.ok(snapshots.every((snapshot) => snapshot.bindings.length === (diagnosticMode ? 2 : 1) && snapshot.unbound === 1));
    } else if (cameraDeath) {
      assert.ok(snapshots.every((snapshot) => Object.values(snapshot.counts).some((item) => item.framesDecoded > 0)));
    } else if (gameFailure) {
      const expectedFailures = ["source-loss", "receiver-loss", "worker-stall", "controller-thread-exit", "controller-thread-block"].includes(gameFailure) ? 1 : 0;
      assert.equal(snapshots[0].failures.length, expectedFailures);
      if (expectedFailures) assert.equal(snapshots[0].failures[0].peerId, "first");
      assert.deepEqual(snapshots[1].failures, []);
      assert.ok(snapshots[0].counts.first.framesDecoded > 0 && snapshots[0].counts.replacement.presentedFrames > 0);
      assert.ok(snapshots[1].counts.second.framesDecoded > 0);
      assert.equal(new Set(snapshots[0].bindings).size, 3);
      assert.equal(new Set(snapshots[1].bindings).size, 2);
    } else {
    assert.equal(snapshots[0].failures.length, 1);
    assert.equal(snapshots[0].failures[0].peerId, "first");
    assert.deepEqual(snapshots[1].failures, []);
    assert.ok(snapshots[0].counts.first.framesDecoded > 0 && snapshots[0].counts.replacement.presentedFrames > 0);
    assert.ok(snapshots[1].counts.second.framesDecoded > 0);
    assert.equal(new Set(snapshots[0].bindings).size, 2);
    assert.ok(snapshots.every((snapshot) => snapshot.unbound >= 1));
    }
    if (diagnosticMode) assert.deepEqual(diagnosticWindows.map((window) => window.phase), ["on-1", "off", "on-2"]);
    const counters = snapshots.map((snapshot) => Object.values(snapshot.counts).map((item) => item.sequence));
    await first.waitForTimeout(450);
    const after = await Promise.all(pages.map((page) => page.evaluate(() => globalThis.snapshot())));
    assert.deepEqual(after.map((snapshot) => Object.values(snapshot.counts).map((item) => item.sequence)), counters);
    await Promise.all(pages.map((page) => page.evaluate(() => globalThis.cleanup())));
    await reading;
    if (processFailure) throw processFailure;
    const exitCode = await exited;
    assert.equal(exitCode, 0, `acceptance container exited with code ${exitCode} after media completion; process cleanup is required`);
    acquisition = { status: "passed", mode, live_authority: false, ...(physicalRecipe?{challenge_recipe:physicalRecipe}:{}), ...(resourceTimingDiagnostics?{resource_timing_diagnostics:'n11-resource-observer-timing-diagnostic-v1'}:{}), ...(pairedMode?{method:physicalRecipe?PHYSICAL_METHOD:conditionMatch?conditionMethod:capacity?"n11-contained-pacing-capacity-"+capacityKind+"-v1":contrastMode?"n11-contained-pacing-contrast-v1":pacingMode?"n11-contained-pacing-paired-v1":contentionMode?"n11-contained-contention-paired-v1":"n11-contained-paired-observation-v1",role:physicalRecipe?PHYSICAL_ROLE:conditionMatch?conditionRole:capacity?"engineering_capacity_"+capacityKind+"_label_unavailable":contrastMode?"engineering_pacing_contrast_label_unavailable":pacingMode?"engineering_pacing_label_unavailable":contentionMode?"engineering_contention_label_unavailable":"engineering_no_fault_no_label",paired_observation:pairedObservation}:{}), ...(rawMode ? {method:"n11-contained-raw-observation-v1",role:"engineering_raw_observation_no_pair_or_label",raw_observation:rawObservation} : {}), ...(spanCondition || faultCost ? { browser_cost_span: costSpanResult } : {}), context: {image, software_hash: softwareHash, host_platform: process.platform, host_arch: process.arch}, events, ...(screenMode ? { quality, browser_resources: browserResources } : {}),
      ...(gameFailure ? {role: interruption ? interruption.role : faultCost ? "contained_game_fault_cost_not_qualification" : "contained_game_failure_not_qualification", method: interruption ? interruption.method : faultCost ? "n10-contained-game-fault-cost-v1" : "n10-contained-game-failure-v1", case: gameFailure, sibling_quality: siblingQuality} : {}),
      ...(controlMode ? {role: costCondition ? "contained_game_action_cost_not_qualification" : gameControl ? "contained_game_control_disturbance_not_qualification" : "integrated_synthetic_control_disturbance_not_qualification", method: costCondition ? costMethod : gameControl ? "n10-contained-game-control-disturbance-v1" : "n10-integrated-control-disturbance-v1", ...(costCondition ? {condition: costCondition} : {}), control_windows: controlWindows, continuity} : {}),
      ...(movingMode ? {role: "moving_acquisition_not_qualification", method: "n10-observer-moving-acquisition-v2"} : {}),
      ...(diagnosticMode ? {role: "exploratory_static_scene_not_qualification", diagnostic_windows: diagnosticWindows} : {}), startup: snapshots.map((snapshot) => ({ basis: snapshot.timeline_basis, timelines: snapshot.timelines })), browser: browser.version(),
      ...(receiverDeliveryDiagnostics ? {receiver_delivery_browser: snapshots[0].receiver_delivery} : {}),
      viewers: snapshots.map((snapshot) => ({ failures: snapshot.failures.length, epochs: Object.keys(snapshot.counts), unbound: snapshot.unbound, bindings: snapshot.bindings.length })) };
    if(shortEffect)acquisition.short_effect={method:SHORT_EFFECT_METHOD,cpu_contract:CPU_CONTRACT,effect_condition:shortEffect.condition,producer_revision:shortEffect.producerRevision,fault_activations:shortEffect.condition==="control"?0:1,container_exit_code:exitCode};
    if(faultCadence)acquisition.fault_cadence = {method:FAULT_CADENCE_METHOD,fault_condition:faultCadence.condition,producer_revision:faultCadence.producerRevision,fault_activations:1,container_exit_code:exitCode};
    if(cadenceCompatibility)acquisition.cadence_compatibility = {method: COMPATIBILITY_METHOD, producer_revision: cadenceCompatibility.producerRevision, fault_activations: 0, container_exit_code: exitCode};
    if(observerContrast)acquisition.stage_observer_contrast = {method: CONTRAST_METHOD, arm: observerContrast.arm, producer_revision: observerContrast.producerRevision, fault_activations: 0, container_exit_code: exitCode};
    return acquisition;
  } catch (error) {
    if(pairedMode&&pages[0]){
      try{pairedObservation=await pages[0].evaluate(()=>globalThis.pairedObservationPrefix||null);}catch{/* Retain the last host checkpoint on browser loss. */}
    }
    if (rawMode && !rawObservation && pages[0]) {
      try { rawObservation = await pages[0].evaluate(() => globalThis.rawObservationPrefix || null); } catch { /* Browser loss leaves the existing prefix unavailable. */ }
    }
    if ((spanCondition || faultCost || pairedMode) && child) {
      // Retain the native cleanup-tail checkpoint before removing the owned container.
      let cleanupTimer;
      try { await Promise.race([reading, new Promise((resolve) => { cleanupTimer = setTimeout(resolve, 4000); })]); }
      finally { clearTimeout(cleanupTimer); }
    }
    if (costSpan) costSpanResult = await costSpan.finish("failed_prefix");
    const diagnostics = await Promise.allSettled(pages.map((page) => page.evaluate(async () => {
      const snapshot = globalThis.snapshot?.();
      if (snapshot && globalThis.iceStartup) {
        try {
          snapshot.ice_startup = await Promise.race([
            globalThis.iceStartup(),
            new Promise((resolve) => setTimeout(() => resolve({ state: "timeout" }), 1000)),
          ]);
        } catch {
          snapshot.ice_startup = { state: "unavailable" };
        }
      }
      return snapshot;
    })));
    failure = new Error(`${error.message}\n${JSON.stringify(diagnostics)}\n${logTail}`, { cause: error });
    acquisition = failure.acquisition = { status: "failed", mode, live_authority: false, ...(physicalRecipe?{challenge_recipe:physicalRecipe}:{}), ...(resourceTimingDiagnostics?{resource_timing_diagnostics:'n11-resource-observer-timing-diagnostic-v1'}:{}), ...(pairedMode?{method:physicalRecipe?PHYSICAL_METHOD:conditionMatch?conditionMethod:capacity?"n11-contained-pacing-capacity-"+capacityKind+"-v1":contrastMode?"n11-contained-pacing-contrast-v1":pacingMode?"n11-contained-pacing-paired-v1":contentionMode?"n11-contained-contention-paired-v1":"n11-contained-paired-observation-v1",role:physicalRecipe?PHYSICAL_ROLE:conditionMatch?conditionRole:capacity?"engineering_capacity_"+capacityKind+"_label_unavailable":contrastMode?"engineering_pacing_contrast_label_unavailable":pacingMode?"engineering_pacing_label_unavailable":contentionMode?"engineering_contention_label_unavailable":"engineering_no_fault_no_label",paired_observation:pairedObservation}:{}), ...(rawMode ? {method:"n11-contained-raw-observation-v1",role:"engineering_raw_observation_no_pair_or_label",raw_observation:rawObservation} : {}), events, diagnostics, ...(spanCondition || faultCost ? { browser_cost_span: costSpanResult || null, browser: browser?.version() || null } : {}), ...(siblingQuality ? {sibling_quality: siblingQuality} : {}),
      context: { image, software_hash: softwareHash || null, host_platform: process.platform, host_arch: process.arch } };
    throw failure;
  } finally {
    clearTimeout(timer);
    const cleanup = spawnSync(docker, ["rm", "-f", name], { encoding: "utf8", timeout: 10000 });
    child?.kill();
    const released = await Promise.allSettled([
      browser?.close(), fs.rm(directory, { recursive: true, force: true }),
    ]);
    requireAcceptanceCleanup(failure, acquisition, cleanup, released);
    const observerMetadata=acquisition?.cadence_compatibility||acquisition?.stage_observer_contrast||acquisition?.fault_cadence||acquisition?.short_effect;
    if(observerMetadata)observerMetadata.cleanup = {
      container_removed: cleanup.status === 0 || /No such container/.test(cleanup.stderr || ""),
      browser_and_assets_released: released.every(item => item.status === "fulfilled"),
    };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (![4, 6].includes(process.argv.length) || process.argv[2] !== "--image" || (process.argv.length === 6 && process.argv[4] !== "--mode"))
      throw new Error("use --image sha256:<cached-image-digest> [--mode all|production-admission|engineering-complete|engineering-receiver-loss|observer-static-diagnostic]");
    const selected = process.argv[5] || "all";
    const modes = selected === "all" ? ["production-admission", "engineering-complete", "engineering-receiver-loss"] : [selected];
    for (const mode of modes) console.log(JSON.stringify(await runNativeBrowserAcceptance(process.argv[3], mode), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
