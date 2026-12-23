"""Private host entry with synthetic camera, WebRTC transport, telemetry and clocks."""
import csv
import hashlib
import io
import json
import os
import socket
import sys
import subprocess
import tarfile
import threading
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from research.scenario_harness import campaign
from research.scenario_harness.browser_receipt import BrowserReceipt
from research.scenario_harness.camera_runtime import Availability, WorkloadDeclaration
from research.scenario_harness.campaign_cli import main
from research.scenario_harness.runner import ScenarioRunner
from research.scenario_harness.private_healthy_host import HealthyPhaseReceipt, resolve_private_export
from research.tracing.camera_trace_control import PeerRecordingControl
from scenarios.test_scenario_campaign import plan
from scenarios.test_scenario_export import collectors, declaration, unpack
from scenarios.test_scenario_harness import Clock, Runtime


class PrivateHealthyHostTests(unittest.TestCase):
    def test_ordinary_service_cannot_admit_synthetic_proposal(self):
        from research.scenario_harness.private_healthy_host import run_private_healthy
        with self.assertRaisesRegex(ValueError, "external one-attempt grant"):
            run_private_healthy(None, None, plan(), None)

    def test_private_submission_refuses_a_second_trial(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            schedule = plan()
            schedule["trials"].append(dict(schedule["trials"][0], run_id="run-2",
                                            source_id="d"*32, repeat_index=2))
            source = root / "plan.json"
            source.write_text(json.dumps(schedule))
            self.assertNotEqual(main(["submit-one-healthy", "--directory", str(root),
                                      "--plan", str(source)]), 0)
            self.assertFalse((root / "private-healthy-request.json").exists())

    def test_mismatched_archive_or_cancel_consumes_the_pending_challenge(self):
        for mode in ("cancel", "digest", "expired"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                clock = Clock()
                receipt = BrowserReceipt(clock, runner_directory=root)
                peer = {"pipeline": object()}
                receipt.answered(receipt.offer("peer", "offer"), peer)
                issued = []
                def issue(peer, **identity):
                    issued.append(receipt.issue(peer, **identity))
                    return issued[0]["bindingId"]
                camera = SimpleNamespace(peers={"peer": peer}, N5_RECEIPT=receipt, issue_browser_receipt=issue)
                trial = plan()["trials"][0]
                host = HealthyPhaseReceipt(camera, peer, trial, root)
                host.open(0, 30_000_000_000)
                binding = issued[0]
                identity = dict(run_id=trial["run_id"], source_id=trial["source_id"])
                self.assertTrue(receipt.is_current(peer, binding, **identity))
                self.assertFalse(receipt.is_current(peer, dict(binding, peerId="other"), **identity))
                clock.value = 15_000_000_000 if mode == "expired" else 1000
                if mode == "expired":
                    self.assertFalse(receipt.is_current(peer, binding, **identity))
                if mode == "cancel":
                    host.cancel()
                else:
                    receipt.receive(peer, dict(binding, receiverSocketId="fixture", elapsedStartMs=1,
                        elapsedEndMs=8, bundleSha256=hashlib.sha256(b"expected").hexdigest()))
                    slot = root / binding["bindingId"]
                    slot.mkdir(mode=0o700)
                    archive = slot / "bundle.tar"
                    archive.write_bytes(b"changed" if mode == "digest" else b"expected")
                    archive.chmod(0o600)
                    with self.assertRaisesRegex(ValueError, "runner custody"):
                        host.finish(30_000_000_000)
                self.assertFalse(receipt.is_current(peer, binding, **identity))
                self.assertIsNone(receipt.pending)
                self.assertEqual(list(root.glob("*completion_observed*")), [])

    @unittest.skipUnless(os.environ.get("N11_SYNTHETIC_PLAYER_TEST") == "1", "headless Chromium preflight")
    def test_one_phase_to_one_socket_to_private_archive(self):
        for fault in ("changed context", "missing N5 traces", "altered N5 file",
                      "late changed TAR", "fake as private", "camera session", "changed phase bytes",
                      "wrong version", "wrong executable", "changed executable", "no spawn", "exit",
                      "replace", "replaced offer"):
            with self.subTest(fault=fault):
                self.run_private_entry(fault)

    @unittest.skipUnless(os.environ.get("N11_SYNTHETIC_PLAYER_TEST") == "1", "headless Chromium preflight")
    def test_single_use_fixture_approval(self):
        with patch.object(campaign, "LinuxCameraRuntime", side_effect=AssertionError("real runtime forbidden")) as real:
            for fault in (None, "denied grant", "mismatched approval"):
                with self.subTest(fault=fault):
                    self.run_private_entry(fault)
            real.assert_not_called()

    def run_private_entry(self, fault):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            browser = root / "browser"
            browser.mkdir(mode=0o700)
            clock = Clock()
            link = BrowserReceipt(clock, runner_directory=root)
            control = Mock(spec=PeerRecordingControl)
            peer = {"pipeline": object(), "stage_trace": control,
                    "stream_profile": {"id":"performance", "fps":30, "bitrate_kbps":700}}
            link.answered(link.offer("peer", "synthetic accepted offer"), peer)
            from live_probes.peers.test_live_probe_camera_workers import CameraCallbacks

            callbacks = CameraCallbacks()
            handlers = callbacks.namespace()
            handlers.update(N5_RECEIPT=link, peers={"peer": peer})
            camera = SimpleNamespace(peers=handlers["peers"], N5_RECEIPT=link, SESSION_ID="native_acceptance",
                issue_browser_receipt=handlers["issue_browser_receipt"],
                N5_WORKLOAD_DECLARATION=WorkloadDeclaration("workload-1202", 7, "26.4.0"))
            if fault == "camera session":
                camera.SESSION_ID = "different-camera-session"
            schedule = plan()
            schedule["workload_id"] = "workload-1202"
            script = Path(__file__).resolve().parents[1] / "support/private_native_fixture.mjs"
            native = self.enterContext(subprocess.Popen(["node", script, str(fault), sys.executable],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
            self.addCleanup(native.stdin.close)
            def native_query(command="snapshot"):
                native.stdin.write(command + "\n")
                native.stdin.flush()
                return json.loads(native.stdout.readline())
            camera.private_native_execution = native_query
            trial = schedule["trials"][0]
            class Fixture(Runtime):
                frozen_recordings = ()
                def preflight(self, run_plan, budget):
                    return Availability("available", None, tuple(declaration(run_plan)["runtime"].items()))
            runtime = Fixture(clock)
            runtime.control = control
            responses = []
            def deliver(_):
                if not callbacks.sent or responses:
                    return
                script = Path(__file__).resolve().parents[1] / "support/healthy_capture_fixture.mjs"
                event, challenge = callbacks.sent[0]
                self.assertEqual(event, "n5-browser-challenge")
                data = dict(runId=trial["run_id"], sourceId=trial["source_id"], phase="healthy",
                            challenge=challenge)
                # Inject the private runner authority over an inherited local descriptor.
                # Every writer check consults the actual pending camera generation.
                parent, child = socket.socketpair()
                with parent, child:
                    def answer():
                        with parent.makefile("rb") as requests:
                            for request in requests:
                                binding = json.loads(request)
                                if "resolve" in binding:
                                    resolved = resolve_private_export(camera, binding["resolve"])
                                    if fault == "fake as private":
                                        resolved["scope"]["purpose"] = "private_pending_review"
                                    parent.sendall(json.dumps(resolved).encode() + b"\n")
                                    continue
                                current = link.is_current(peer, binding, run_id=trial["run_id"],
                                                          source_id=trial["source_id"])
                                parent.sendall(b"1" if current else b"0")
                    thread = threading.Thread(target=answer)
                    thread.start()
                    try:
                        result = subprocess.run(["node", script, browser, "host", str(child.fileno())],
                            pass_fds=(child.fileno(),), input=json.dumps(data), text=True,
                            stdout=subprocess.PIPE, timeout=30, check=True)
                    finally:
                        child.close()
                        thread.join(2)
                    self.assertFalse(thread.is_alive())
                if fault == "changed context":
                    with (browser / challenge["bindingId"] / "context.json").open("ab") as context_file:
                        context_file.write(b" ")
                if fault == "changed phase bytes":
                    with (browser / challenge["bindingId"] / "acquisition.json").open("ab") as phase_file:
                        phase_file.write(b" ")
                if fault in ("exit", "replace"):
                    native_query(fault)
                reply = json.loads(result.stdout)
                responses.append(reply)
                handlers["on_browser_receipt"](reply)
                callbacks.pending.pop(0)()
            runtime.wait_hook = deliver
            config = dict(contextId="synthetic-player", workloadId="frozen-bubble", clientClass="synthetic-browser",
                compatibilityGroup="synthetic-player", connectionMode="localhost-webrtc", edgeNodeClass="synthetic-engine",
                encoderFamily="vp8", encoderProfile="performance", networkScenario="synthetic", nodeId="synthetic-node",
                operatingSystem="synthetic-linux", runtimeClass="synthetic-runtime", captureImplementation="synthetic-player",
                transportImplementation="synthetic", nominalStreamProfile=dict(id="performance",fps=30,bitrateKbps=700),
                versions=dict(pixelatedBundleSchema="2"))
            context_bytes = (json.dumps(config, indent=2) + "\n").encode()
            campaign.write_atomic(root / "approved-context.json", context_bytes, create_only=True)
            from scenarios.test_synthetic_approval import FixtureAuthority, SCOPE
            expected_scope = campaign.json_bytes(dict(
                version="n11-private-attempt-v1", purpose="synthetic_preflight",
                peer_id="peer", offer_hash=link.offer_hash, native_execution=native_query(),
                context_sha256=hashlib.sha256(context_bytes).hexdigest(), plan=schedule,
                session="wrong-session" if fault == "mismatched approval" else "native_acceptance",
                directory=str(root.resolve()), browser_directory=str(browser.resolve()),
                profile=config["nominalStreamProfile"]))
            database = root / "fixture.sqlite"
            database.touch(mode=0o600)
            authority = FixtureAuthority.restart(database)
            ticket = None if fault == "denied grant" else authority.issue_dummy(10)

            def spend_fixture():
                if ticket is None:
                    return False
                if not authority.decide(ticket, SCOPE, lambda: 9, "spent"):
                    return False
                if fault == "replaced offer":
                    link.answered(link.offer("peer", "replaced offer"), peer)
                return True
            def consume_once(payload):
                from research.scenario_harness import private_approval_channel as channel
                owner, runner = socket.socketpair()
                server = threading.Thread(target=channel.serve_once, args=(owner, expected_scope, spend_fixture))
                server.start()
                try:
                    return channel.consume_once(runner, payload)
                finally:
                    server.join(3)
                    self.assertFalse(server.is_alive())

            source = root / "approved-plan.json"
            source.write_text(json.dumps(schedule))
            self.assertEqual(main(["submit-one-healthy", "--directory", str(root), "--plan", str(source)]), 0)
            class FixtureRunner(ScenarioRunner):
                def run(self, run_plan, **kwargs):
                    executed = super().run(run_plan, **kwargs)
                    if fault != "missing N5 traces" and executed.status == "completed":
                        runtime.frozen_recordings = collectors(run_plan, executed)
                    return executed
            original_write = campaign.write_experiment_bundle
            def write_experiment(path, payload):
                original_write(path, payload + b" " if fault == "altered N5 file" else payload)
                if fault == "late changed TAR":
                    with next(browser.glob("*/bundle.tar")).open("ab") as archive:
                        archive.write(b" ")
            with patch.object(campaign, "write_experiment_bundle", side_effect=write_experiment), patch.object(campaign, "ScenarioRunner", side_effect=lambda lease, adapter, cancelled:
                              FixtureRunner(lease, adapter, clock, cancelled)):
                campaign.CampaignService(camera, root, private_preflight_runtime=lambda *_: runtime, consume_private_grant=consume_once)._run()
            if fault in ("camera session", "wrong version", "wrong executable", "changed executable", "no spawn", "denied grant", "mismatched approval"):
                self.assertFalse(callbacks.sent)
                self.assertFalse((root / "private-attempt-consumed.json").exists())
                self.assertTrue((root / "service-error.json").is_file())
                return
            self.assertEqual((root / "private-attempt-consumed.json").read_bytes(), expected_scope)
            if fault in (None, "changed context"):
                callbacks_before = list(callbacks.sent)
                campaign.CampaignService(camera, root, private_preflight_runtime=lambda *_: runtime,
                                         consume_private_grant=consume_once)._run()
                self.assertEqual(callbacks.sent, callbacks_before)
                self.assertTrue((root / "service-error.json").is_file())
            index = json.loads((root / schedule["campaign_id"] / "campaign-index.json").read_bytes())
            if fault:
                self.assertNotEqual(index["state"], "finished")
                self.assertFalse((root / "private-trial-export.json").exists())
                if fault in ("missing N5 traces", "altered N5 file", "late changed TAR"):
                    self.assertTrue(list(root.glob("*runner_witness.json")))
                    return
                self.assertEqual(list(root.glob("*runner_witness.json")), [])
                self.assertEqual(list(root.glob("*completion_observed.json")), [])
                return
            self.assertEqual(index["state"], "finished")
            self.assertEqual(len(callbacks.sent), 1)
            self.assertEqual(len(responses), 1)
            binding = callbacks.sent[0][1]["bindingId"]
            record = json.loads((root / f"receipt-{binding}-completion_observed.json").read_bytes())
            archive = browser / binding / "bundle.tar"
            self.assertEqual(list(browser.rglob("*.tar")), [archive])
            self.assertEqual(record["bundle_sha256"], hashlib.sha256(archive.read_bytes()).hexdigest())
            phase_bytes = (archive.parent / "acquisition.json").read_bytes()
            witness_file = root / f"receipt-{binding}-runner_witness.json"
            self.assertEqual(witness_file.stat().st_mode & 0o777, 0o600)
            witness = json.loads(witness_file.read_bytes())
            self.assertEqual(witness["provenance"], "synthetic_preflight")
            self.assertEqual(witness["phase_sha256"], hashlib.sha256(phase_bytes).hexdigest())
            self.assertEqual(witness["bundle_sha256"], record["bundle_sha256"])
            self.assertEqual(witness["native_execution"], native_query())
            self.assertEqual(witness["camera_session"], camera.SESSION_ID)
            self.assertEqual(witness["declaration"]["workload_id"], schedule["workload_id"])
            self.assertEqual(witness["declaration"]["runtime"]["gst_version"], "1.28.2")
            self.assertEqual(witness["trial"]["challenge"], callbacks.sent[0][1])
            tar_bytes = archive.read_bytes()
            with tarfile.open(fileobj=io.BytesIO(tar_bytes)) as members:
                manifest = json.load(members.extractfile("bundle-manifest.json"))
                event_rows = list(csv.DictReader(io.StringIO(members.extractfile("stream-events.csv").read().decode())))
            self.assertNotIn("sourceLocalPhase", manifest)
            private = manifest["privateHealthyAcquisition"]
            self.assertEqual(private["provenance"], "synthetic_preflight")
            acquisition = json.loads(phase_bytes)
            self.assertEqual(acquisition["version"], private["version"])
            self.assertEqual(acquisition["trial"]["challenge"], callbacks.sent[0][1])
            self.assertEqual(acquisition["trial"]["sourceId"], trial["source_id"])
            polls = acquisition["originalPolls"]
            self.assertGreater(len(polls), len(acquisition["engine"]) // 2)
            self.assertTrue(all(p["sessionId"] == acquisition["sessionId"] for p in polls))
            self.assertIn("fixtureProbe", polls[0])  # Field omitted by the v1 telemetry parser.
            self.assertEqual([e["name"] for e in acquisition["events"]], [r["event"] for r in event_rows])
            self.assertEqual([e["elapsedMs"] for e in acquisition["events"]],
                             [int(r["elapsed_ms"]) for r in event_rows])
            self.assertEqual(acquisition["events"][0]["name"], "research_recording_started")
            self.assertEqual(acquisition["events"][-1]["name"], "research_recording_completed")

            def digests_match(phase_data, tar_data):
                with tarfile.open(fileobj=io.BytesIO(tar_data)) as members:
                    declaration = json.load(members.extractfile("bundle-manifest.json"))["privateHealthyAcquisition"]
                return (declaration["evidenceSha256"] == "sha256:" + hashlib.sha256(phase_data).hexdigest(),
                        record["bundle_sha256"] == hashlib.sha256(tar_data).hexdigest())
            self.assertEqual(digests_match(phase_bytes, tar_bytes), (True, True))
            self.assertEqual(digests_match(phase_bytes + b" ", tar_bytes), (False, True))
            self.assertEqual(digests_match(phase_bytes, tar_bytes + bytes(512)), (True, False))
            from latency_fingerprinting.adapters.pixelated_measurement_samples import load_pixelated_measurement_samples
            from latency_fingerprinting.models import ContextKey, PassiveWindowPhase

            context = ContextKey.model_validate_json((archive.parent / "context.json").read_bytes())
            from latency_fingerprinting.cli import main as core_main
            experiment = root / schedule["campaign_id"] / index["trials"][0]["file_name"]
            joined = json.loads((root / "private-trial-export.json").read_bytes())
            self.assertEqual(joined["witness_sha256"], hashlib.sha256(witness_file.read_bytes()).hexdigest())
            self.assertEqual(joined["experiment_sha256"], hashlib.sha256(experiment.read_bytes()).hexdigest())
            # The campaign owns this archive. The passive consumer reads the separate browser bundle.
            files = unpack(experiment.read_bytes())
            result = json.loads(files["experiment-result.json"])
            self.assertEqual(result["schema_version"], "experiment-result-v1")
            self.assertEqual(result["run_id"], trial["run_id"])
            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["manifest_sha256"],
                             hashlib.sha256(files["experiment-manifest.json"]).hexdigest())
            artifacts = result["artifacts"]
            self.assertEqual({item["role"] for item in artifacts}, {"phase_evidence", "stage_trace"})
            self.assertEqual(len(files), len(artifacts) + 2)
            for item in artifacts:
                payload = files[item["file_name"]]
                self.assertEqual(len(payload), item["bytes"])
                self.assertEqual(hashlib.sha256(payload).hexdigest(), item["sha256"])
            self.assertEqual(core_main(["ingest-pixelated-v2", str(archive), "--context",
                str(archive.parent / "context.json"), "--phase", "baseline",
                "--comparison-case-id", trial["run_id"]]), 1)
            raw = load_pixelated_measurement_samples(archive, context=context, phase=PassiveWindowPhase.BASELINE,
                comparison_case_id=trial["run_id"], include_adoption_metadata=True)
            self.assertEqual([raw.elapsed_start_ms, raw.elapsed_end_ms], record["browser_elapsed_ms"])
            self.assertEqual(raw.adoption.run_id, trial["run_id"])
            self.assertEqual(raw.adoption.effective_settings["targetBitrateKbps"], 700)
            self.assertEqual(record["receiver_socket_id"], "paired-fixture")
            self.assertEqual(record["healthy_bounds_ns"], [10_000_000_000, 40_000_000_000])
            self.assertLessEqual(record["healthy_bounds_ns"][0], record["issued_ns"])
            self.assertLess(record["issued_ns"], record["received_ns"])
            self.assertLess(record["received_ns"], record["healthy_bounds_ns"][1])
