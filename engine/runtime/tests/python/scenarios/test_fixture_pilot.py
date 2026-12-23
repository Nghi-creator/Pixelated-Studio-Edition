"""Pilot admission and supervision without starting cameras or fault actions."""
import hashlib
import json
import sys
import tempfile
import unittest
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))


def plan():
    return dict(schema_version="n5-campaign-plan-v1", campaign_id="campaign-9901",
                core_version="a" * 40, producer_version="b" * 40,
                node_id="node-1", workload_id="workload-1201", node_version="24.22.1",
                seed=7, host_workers=2,
                trials=[dict(run_id=f"run-{i}", source_id=str(i) * 32,
                             scenario=scenario, assignment="engineering", repeat_index=1)
                        for i, scenario in enumerate(
                            ["healthy", "host_contention", "render_capture_slowdown"], 1)])


class PilotTests(unittest.TestCase):
    def test_single_core_profile_requires_explicit_review_and_matching_workers(self):
        from research.scenario_harness.fixture.pilot import decode_pilot
        module = self.operator_module()
        value = dict(plan(), host_workers=1)
        payload = json.dumps(value).encode()
        self.assertEqual(decode_pilot(payload, "sha256:" + hashlib.sha256(payload).hexdigest()), value)
        self.assertEqual(module.reviewed_cpus(value, dict(runtime_cpus=1, profile="one_cpu_one_worker_v1")), 1)
        for review in [dict(runtime_cpus=1), dict(runtime_cpus=2), dict(runtime_cpus=4)]:
            with self.assertRaises(ValueError):
                module.reviewed_cpus(value, review)
        with self.assertRaises(ValueError):
            module.reviewed_cpus(plan(), dict(runtime_cpus=1, profile="one_cpu_one_worker_v1"))

    def test_admission_rejects_changed_bytes_extra_trials_and_wrong_source(self):
        from research.scenario_harness.fixture.pilot import decode_pilot
        value = plan()
        data = json.dumps(value).encode()
        digest = "sha256:" + hashlib.sha256(data).hexdigest()
        self.assertEqual(decode_pilot(data, digest), value)
        with self.assertRaises(ValueError):
            decode_pilot(data + b" ", digest)
        for key, replacement in [("workload_id", "workload-4"), ("host_workers", 3),
                                 ("seed", 8), ("trials", value["trials"] * 2)]:
            changed = dict(value, **{key: replacement})
            payload = json.dumps(changed).encode()
            with self.assertRaises(ValueError):
                decode_pilot(payload, "sha256:" + hashlib.sha256(payload).hexdigest())

    def test_submit_once_and_finished_index_requires_all_three_exports(self):
        from research.scenario_harness.fixture.pilot import PilotExecution
        from research.scenario_harness.manifest_export import json_bytes
        with tempfile.TemporaryDirectory() as directory:
            directory = str(Path(directory).resolve())
            owner = PilotExecution(plan(), Path(directory), Path(directory) / "plan.json")
            with patch("research.scenario_harness.campaign_cli.main", return_value=0) as submit:
                owner.submit(1)
                with self.assertRaises(ValueError):
                    owner.submit(2)
                self.assertEqual(submit.call_count, 1)
            destination = Path(directory) / owner.plan["campaign_id"]
            destination.mkdir()
            index = dict(campaign_id=owner.plan["campaign_id"], state="finished",
                         plan_sha256=hashlib.sha256(json_bytes(owner.plan)).hexdigest(), trials=[])
            (destination / "campaign-index.json").write_text(json.dumps(index))
            self.assertEqual(owner.poll(2)["state"], "unavailable")

    def test_stale_source_cancels_once_and_has_bounded_cleanup_grace(self):
        from research.scenario_harness.fixture.pilot import PilotExecution
        with tempfile.TemporaryDirectory() as directory:
            directory = str(Path(directory).resolve())
            owner = PilotExecution(plan(), Path(directory), Path(directory) / "plan.json")
            with patch("research.scenario_harness.campaign_cli.main", return_value=0):
                owner.submit(1)
            owner.cancel(2, "source_lost")
            owner.cancel(3, "ignored_second_reason")
            self.assertEqual((Path(directory) / "cancel.json").read_bytes(), b'{"cancel":true}\n')
            self.assertIsNone(owner.poll(3))
            result = owner.poll(15)
            self.assertEqual(result["reason"], "source_lost")
            self.assertTrue(result["acquisition_outcome_uncertain"])

    def test_execution_gate_does_not_treat_a_draft_as_authority(self):
        module = self.operator_module()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            payload = json.dumps(plan()).encode()
            (root / "plan.json").write_bytes(payload)
            review = dict(runtime_image="sha256:" + "a" * 64,
                          plan_sha256="sha256:" + hashlib.sha256(payload).hexdigest(),
                          acquisition_authority=False, state="pending_review", maximum_acquisitions=3)
            (root / "review.json").write_text(json.dumps(review))
            with patch.object(module, "check_sources"):
                module.load_review(root / "plan.json", root / "review.json", False)
                with self.assertRaises(ValueError):
                    module.load_review(root / "plan.json", root / "review.json", True)

    @staticmethod
    def operator_module():
        import importlib.util
        path = Path(__file__).resolve().parents[3] / "scripts/research/scenario_fixtures/fixture_pilot.py"
        spec = importlib.util.spec_from_file_location("fixture_pilot_operator", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_operator_retains_outputs_before_removal_even_if_stop_times_out(self):
        import subprocess
        module = self.operator_module()
        calls = []
        def command(args, **kwargs):
            calls.append(args)
            if args[1] == "stop":
                raise subprocess.TimeoutExpired(args, 25)
            return SimpleNamespace(returncode=1 if args[1] == "run" and "--rm" not in args else 0)
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "fresh"
            with patch.object(module.subprocess, "run", side_effect=command):
                result = module.run(plan(), dict(runtime_image="sha256:" + "a" * 64,
                                                plan_sha256="sha256:" + "b" * 64), b"{}", out)
            verbs = [args[1] for args in calls]
            self.assertLess(verbs.index("cp"), verbs.index("rm"))
            self.assertTrue(result["outputs_retained"])
            self.assertTrue(result["container_removed"])
            self.assertFalse(result["stop_confirmed"])
            self.assertEqual(result["state"], "unavailable")
            self.assertIn("retained_volume", result)
            self.assertTrue((out / "result.json").exists())

    def test_interrupts_during_cleanup_do_not_skip_export_or_removal(self):
        import signal
        module = self.operator_module()
        calls = []
        original_handlers = {s: signal.getsignal(s) for s in [signal.SIGTERM, signal.SIGINT]}
        def command(args, **kwargs):
            calls.append(args[1])
            if args[1] == "stop":
                signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
                signal.getsignal(signal.SIGINT)(signal.SIGINT, None)
            return SimpleNamespace(returncode=1 if args[1] == "run" and "--rm" not in args else 0)
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "fresh"
            try:
                with patch.object(module.subprocess, "run", side_effect=command):
                    result = module.run(plan(), dict(runtime_image="sha256:" + "a" * 64,
                                                    plan_sha256="sha256:" + "b" * 64), b"{}", out)
                observed_handlers = {s: signal.getsignal(s) for s in original_handlers}
            except KeyboardInterrupt:
                self.fail("interrupt escaped cleanup before evidence retention")
            finally:
                for number, handler in original_handlers.items():
                    signal.signal(number, handler)
            self.assertIn("cp", calls)
            self.assertIn("rm", calls)
            self.assertTrue(result["interrupted"])
            self.assertEqual(result["state"], "unavailable")
            self.assertIn("retained_volume", result)
            self.assertTrue((out / "result.json").exists())
            self.assertEqual(observed_handlers, original_handlers)

    def test_success_requires_export_integrity_and_volume_removal(self):
        from research.scenario_harness.manifest_export import json_bytes
        module = self.operator_module()
        value = plan()
        for volume_removal_fails, missing_context in [(False, False), (True, False), (False, True)]:
            with self.subTest(volume_removal_fails=volume_removal_fails, missing_context=missing_context), tempfile.TemporaryDirectory() as directory:
                def command(args, **kwargs):
                    if args[1] == "run" and "--rm" not in args:
                        report = dict(state="available", owned_setup_children_exited=True,
                                      campaign_submitted=True)
                        if not missing_context:
                            context = dict(state="observed", cpu_allocation=2, affinity_cpu_count=8,
                                           limits=[dict(ancestor_depth=0, quota_us=200000, period_us=100000)])
                            report.update(cpu_budget_start=context, cpu_budget_end=context)
                        kwargs["stdout"].write(("N11_FIXTURE_PILOT " + json.dumps(report) + "\n").encode())
                    if args[1] == "cp":
                        destination = Path(args[-1]) / value["campaign_id"]
                        destination.mkdir()
                        rows = []
                        for trial in value["trials"]:
                            payload = b"export-integrity-only"
                            name = trial["run_id"] + ".tar.gz"
                            (destination / name).write_bytes(payload)
                            rows.append(dict(run_id=trial["run_id"], source_id=trial["source_id"],
                                             status="exported", file_name=name, bytes=len(payload),
                                             sha256=hashlib.sha256(payload).hexdigest()))
                        index = dict(state="finished", campaign_id=value["campaign_id"], trials=rows,
                                     plan_sha256=hashlib.sha256(json_bytes(value)).hexdigest())
                        (destination / "campaign-index.json").write_text(json.dumps(index))
                    return SimpleNamespace(returncode=1 if volume_removal_fails and args[1:3] == ["volume", "rm"] else 0)
                with patch.object(module.subprocess, "run", side_effect=command), patch.object(module, "check_sources"):
                    result = module.run(value, dict(runtime_image="sha256:" + "a" * 64,
                                                    plan_sha256="sha256:" + "b" * 64), b"{}",
                                        Path(directory) / "fresh")
                self.assertEqual(result["state"], "unavailable" if volume_removal_fails or missing_context else "exported")
                self.assertEqual(result["volume_removed"], not (volume_removal_fails or missing_context))

    def test_setup_scene_bound_stays_short_and_pilot_bound_is_explicit(self):
        from research.scenario_harness.fixture.scene import positions
        with self.assertRaises(ValueError):
            positions(1801)
        self.assertEqual(len(positions(16200, pilot=True)), 512)
        with self.assertRaises(ValueError):
            positions(16201, pilot=True)

    def test_campaign_deadline_cancels_and_does_not_restart(self):
        from research.scenario_harness.fixture.pilot import PilotExecution
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary).resolve()
            owner = PilotExecution(plan(), directory, directory / "plan.json")
            with patch("research.scenario_harness.campaign_cli.main", return_value=0) as submit:
                owner.submit(1)
                self.assertIsNone(owner.poll(481))
                self.assertEqual(owner.poll(493)["reason"], "pilot_deadline")
                self.assertEqual(submit.call_count, 1)

    def test_source_review_rejects_missing_execution_files_before_launch(self):
        module = self.operator_module()
        with self.assertRaises(ValueError):
            module.check_sources(dict(source_sha256={"/not-a-reviewed-source": "sha256:" + "a" * 64}))

    def test_bundle_verifier_requires_exact_plan_bound_filenames_and_hashes(self):
        from research.scenario_harness.fixture.pilot import PilotExecution, verify_exports
        from research.scenario_harness.manifest_export import json_bytes
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            value = plan()
            rows = []
            for trial in value["trials"]:
                name = trial["run_id"] + ".tar.gz"
                payload = b"retained-export"
                (root / name).write_bytes(payload)
                rows.append(dict(run_id=trial["run_id"], source_id=trial["source_id"],
                                 status="exported", file_name=name, bytes=len(payload),
                                 sha256=hashlib.sha256(payload).hexdigest()))
            index = dict(state="finished", campaign_id=value["campaign_id"],
                         plan_sha256=hashlib.sha256(json_bytes(value)).hexdigest(), trials=rows)
            (root / "campaign-index.json").write_text(json.dumps(index))
            verify_exports(root, value)
            owner = PilotExecution(value, root.parent, root / "plan.json")
            with patch("research.scenario_harness.campaign_cli.main", return_value=0):
                owner.submit(1)
            with patch("research.scenario_harness.fixture.pilot.read_index", return_value=index), \
                 patch("research.scenario_harness.fixture.pilot.verify_exports", return_value=index):
                self.assertEqual(owner.poll(2)["state"], "available")
            owner.cancel(3, "already_finished")
            self.assertIsNone(owner.cancelled_at)
            (root / rows[0]["file_name"]).write_bytes(b"tampered")
            with self.assertRaises(ValueError):
                verify_exports(root, value)
            rows[0]["file_name"] = "../foreign.tar.gz"
            (root / "campaign-index.json").write_text(json.dumps(index))
            with self.assertRaises(ValueError):
                verify_exports(root, value)
