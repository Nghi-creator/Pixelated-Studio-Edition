"""A synthetic player writer and independent runner, with no camera or network."""
import csv
import hashlib
import io
import json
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
            process = subprocess.run(["node", "--experimental-strip-types", script, browser],
                                     input=json.dumps(trial), text=True, stdout=subprocess.PIPE,
                                     check=True, timeout=15)
            reply = json.loads(process.stdout)
            slot = browser / challenge["bindingId"]
            capture = json.loads((slot / "browser-capture.json").read_bytes())
            self.assertEqual(capture, dict(phase="healthy", challenge=challenge, provisionalReply=reply))
            context = json.loads((slot / "context.json").read_bytes())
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
                self.assertEqual([int(r["elapsed_ms"]) for r in rows("stream-telemetry.csv")],
                                 list(range(0, 8000, 1000)))
                self.assertEqual([int(r["elapsed_ms"]) for r in rows("engine-telemetry.csv")],
                                 [250, 250, 2250, 2250, 4250, 4250])
            now[0] = 120
            link.receive(peer, dict(**reply, offerHash=challenge["offerHash"],
                                    receiverSocketId="fixture-socket"))
            result = link.finish(peer, binding_id=challenge["bindingId"], run_id=run_id,
                                 source_id=source_id, raw_bytes=archive, healthy_bounds_ns=(90, 150))
            self.assertEqual(result["browser_elapsed_ms"], (0, 7000))
            issue, completion = [json.loads((runner / f"receipt-{challenge['bindingId']}-{kind}.json")
                                             .read_bytes()) for kind in ("challenge_issued", "completion_observed")]
            for record in (issue, completion):
                self.assertEqual((record["run_id"], record["source_id"], record["offer_hash"],
                                  record["binding_id"]), (run_id, source_id, challenge["offerHash"],
                                                          challenge["bindingId"]))
            self.assertEqual((issue["issued_ns"], completion["received_ns"]), (100, 120))
            self.assertEqual(completion["bundle_sha256"], reply["bundleSha256"])
