"""Private host entry with synthetic camera, WebRTC transport, telemetry and clocks."""
import csv
import hashlib
import io
import json
import os
import socket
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
from research.scenario_harness.private_healthy_host import HealthyPhaseReceipt
from research.tracing.camera_trace_control import PeerRecordingControl
from scenarios.test_scenario_campaign import plan
from scenarios.test_scenario_export import declaration
from scenarios.test_scenario_harness import Clock, Runtime


class PrivateHealthyHostTests(unittest.TestCase):
    def test_ordinary_service_cannot_admit_synthetic_proposal(self):
        from research.scenario_harness.private_healthy_host import run_private_healthy
        with self.assertRaisesRegex(ValueError, "synthetic-preflight only"):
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
        for fault in (None, "camera session", "changed phase bytes", "wrong version", "wrong executable", "changed executable", "no spawn", "exit", "replace"):
            with self.subTest(fault=fault):
                self.run_private_entry(fault)

    def run_private_entry(self, fault):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            browser = root / "browser"
            browser.mkdir(mode=0o700)
            clock = Clock()
            link = BrowserReceipt(clock, runner_directory=root)
            control = Mock(spec=PeerRecordingControl)
            peer = {"pipeline": object(), "stage_trace": control}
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
            native = self.enterContext(subprocess.Popen(["node", script, str(fault)],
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
            source = root / "approved-plan.json"
            source.write_text(json.dumps(schedule))
            self.assertEqual(main(["submit-one-healthy", "--directory", str(root), "--plan", str(source)]), 0)
            with patch.object(campaign, "ScenarioRunner", side_effect=lambda lease, adapter, cancelled:
                              ScenarioRunner(lease, adapter, clock, cancelled)):
                campaign.CampaignService(camera, root, private_preflight_runtime=lambda *_: runtime)._run()
            index = json.loads((root / schedule["campaign_id"] / "campaign-index.json").read_bytes())
            if fault:
                self.assertNotEqual(index["state"], "finished")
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
            from latency_fingerprinting.models import ContextKey, WindowPhase

            context = ContextKey.model_validate_json((archive.parent / "context.json").read_bytes())
            raw = load_pixelated_measurement_samples(archive, context=context, phase=WindowPhase.BASELINE,
                comparison_case_id=trial["run_id"], include_adoption_metadata=True)
            self.assertEqual([raw.elapsed_start_ms, raw.elapsed_end_ms], record["browser_elapsed_ms"])
            self.assertEqual(raw.adoption.run_id, trial["run_id"])
            self.assertEqual(raw.adoption.effective_settings["targetBitrateKbps"], 700)
            self.assertEqual(record["receiver_socket_id"], "paired-fixture")
            self.assertEqual(record["healthy_bounds_ns"], [10_000_000_000, 40_000_000_000])
            self.assertLessEqual(record["healthy_bounds_ns"][0], record["issued_ns"])
            self.assertLess(record["issued_ns"], record["received_ns"])
            self.assertLess(record["received_ns"], record["healthy_bounds_ns"][1])
