"""A synthetic player writer and independent runner, with no camera or network."""
import csv
import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

RUNTIME = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(RUNTIME))
from research.scenario_harness.browser_receipt import BrowserReceipt


class HealthyHandoffTests(unittest.TestCase):
    def test_sealed_archive_matches_independent_runner_records(self):
        self.check_handoff()

    @unittest.skipUnless(os.environ.get("N11_SYNTHETIC_PLAYER_TEST") == "1",
                         "optional headless Chromium preflight")
    def test_player_archive_matches_independent_runner_records(self):
        self.check_handoff("valid")

    @unittest.skipUnless(os.environ.get("N11_SYNTHETIC_PLAYER_TEST") == "1",
                         "optional unattended operator preflight")
    def test_unattended_operator_handoff(self):
        self.check_handoff("operator")

    def check_handoff(self, mode=None):
        with tempfile.TemporaryDirectory() as directory:
            runner = Path(directory, "runner")
            browser = Path(directory, "browser")
            runner.mkdir()
            browser.mkdir()
            now = [100]
            link = BrowserReceipt(lambda: now[0], runner_directory=runner)
            peer = {"pipeline": object()}
            link.answered(link.offer("peer", "synthetic accepted offer"), peer)
            run_id, source_id = "synthetic-run", "a" * 32
            challenge = link.issue(peer, run_id=run_id, source_id=source_id,
                                   phase="healthy", deadline_ns=200)
            trial = dict(runId=run_id, sourceId=source_id, phase="healthy", challenge=challenge)
            script = RUNTIME / "tests/python/support/healthy_capture_fixture.mjs"
            process = subprocess.run(["node", "--experimental-strip-types", script, browser, *([mode] if mode else [])],
                                     input=json.dumps(trial), text=True, stdout=subprocess.PIPE,
                                     check=True, timeout=15)
            reply = json.loads(process.stdout)
            slot = browser / challenge["bindingId"]
            capture = json.loads((slot / "browser-capture.json").read_bytes())
            self.assertEqual(capture, dict(phase="healthy", challenge=challenge, provisionalReply=reply))
            context = json.loads((slot / "context.json").read_bytes())
            if mode:
                self.assertEqual(context["contextId"], "synthetic-player")
            else:
                self.assertEqual(context["scope"], "synthetic_writer_fixture")
            archive = (slot / "bundle.tar").read_bytes()
            self.assertEqual(hashlib.sha256(archive).hexdigest(), reply["bundleSha256"])
            with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
                manifest = json.load(tar.extractfile("bundle-manifest.json"))
                self.assertEqual((manifest["runId"], manifest["phase"]), (run_id, "healthy"))
                declared = manifest["sourceLocalPhase"]
                self.assertEqual((declared["phase"], declared["comparisonCaseId"],
                                  declared["elapsedStartMs"], declared["elapsedEndMs"]),
                                 ("healthy", run_id, reply["elapsedStartMs"], reply["elapsedEndMs"]))

                def rows(name):
                    return list(csv.DictReader(io.StringIO(tar.extractfile(name).read().decode())))
                browser_times = [int(r["elapsed_ms"]) for r in rows("stream-telemetry.csv")]
                engine_times = [int(r["elapsed_ms"]) for r in rows("engine-telemetry.csv")]
                if mode:
                    self.assertEqual(len(browser_times), 7)
                    self.assertEqual(sorted(set(browser_times)), browser_times)
                    self.assertEqual(len(engine_times), 8)
                    self.assertEqual(engine_times[::2], engine_times[1::2])
                    self.assertTrue(browser_times[0] < min(engine_times) < max(engine_times) < browser_times[-1])
                else:
                    self.assertEqual(browser_times, list(range(0, 8000, 1000)))
                    self.assertEqual(engine_times, [250, 250, 2250, 2250, 4250, 4250])
            self.assertEqual(list(browser.rglob("*.tar")), [slot / "bundle.tar"])
            now[0] = 120
            link.receive(peer, dict(**reply, offerHash=challenge["offerHash"],
                                    receiverSocketId="fixture-socket"))
            result = link.finish(peer, binding_id=challenge["bindingId"], run_id=run_id,
                                 source_id=source_id, raw_bytes=archive, healthy_bounds_ns=(90, 150))
            self.assertEqual(result["browser_elapsed_ms"], (browser_times[0], browser_times[-1]))
            issue, completion = [json.loads((runner / f"receipt-{challenge['bindingId']}-{kind}.json")
                                             .read_bytes()) for kind in ("challenge_issued", "completion_observed")]
            for record in (issue, completion):
                self.assertEqual((record["run_id"], record["source_id"], record["offer_hash"],
                                  record["binding_id"]), (run_id, source_id, challenge["offerHash"],
                                                          challenge["bindingId"]))
            self.assertEqual((issue["issued_ns"], completion["received_ns"]), (100, 120))
            self.assertEqual(completion["bundle_sha256"], reply["bundleSha256"])

            if mode:
                self.check_core_reader(slot / "bundle.tar", run_id, browser_times, archive, mode)

    def check_core_reader(self, archive_path, run_id, expected_times, archive, mode):
        from latency_fingerprinting.adapters.pixelated_bundle_contract import READABLE_FILES
        from latency_fingerprinting.adapters.pixelated_measurement_samples import load_pixelated_measurement_samples
        from latency_fingerprinting.models import ContextKey, PassiveWindowPhase

        context = ContextKey.model_validate_json((archive_path.parent / "context.json").read_bytes())
        raw = load_pixelated_measurement_samples(
            archive_path, context=context, phase=PassiveWindowPhase.BASELINE, comparison_case_id=run_id,
            include_adoption_metadata=True,
        )
        self.assertEqual((raw.elapsed_start_ms, raw.elapsed_end_ms), (expected_times[0], expected_times[-1]))
        self.assertEqual((raw.adoption.run_id, raw.adoption.bundle_schema_version), (run_id, "2"))
        settings = raw.adoption.effective_settings
        self.assertEqual((settings["targetFps"], settings["targetBitrateKbps"]), (30, 700 if mode == "operator" else 1500))
        member_digest = hashlib.sha256()
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            for name in sorted(READABLE_FILES.intersection(tar.getnames())):
                member_digest.update(name.encode() + b"\0" + tar.extractfile(name).read() + b"\0")
        self.assertEqual(raw.checksum, member_digest.hexdigest())
        self.assertEqual(raw.series["client.received_fps"].samples[0].value, 30)
        self.assertEqual(archive_path.read_bytes(), archive)

    @unittest.skipUnless(os.environ.get("N11_SYNTHETIC_PLAYER_TEST") == "1",
                         "optional headless Chromium preflight")
    def test_rejected_player_callbacks_leave_no_archive(self):
        for mode in ("disabled", "stale", "expired", "mismatch", "incomplete", "disconnect", "wrong-phase", "cancel", "cached"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as directory:
                trial = dict(runId="synthetic-run", sourceId="a"*32, phase="healthy",
                             challenge=dict(peerId="peer", bindingId="b"*64, offerHash="c"*64))
                script = RUNTIME / "tests/python/support/healthy_capture_fixture.mjs"
                result = subprocess.run(["node", script, directory, mode], input=json.dumps(trial),
                                        capture_output=True, text=True, timeout=30)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Error: player generation did not complete", result.stderr)
                self.assertEqual([p for p in Path(directory).rglob("*") if p.is_file()], [])
