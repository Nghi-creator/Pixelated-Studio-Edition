"""Active single-case witness admission and CPU budget checks; no acquisition."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[3]))
from research.scenario_harness.fixture.pilot import decode_pilot, require_witness_cpu_budget


def case_plan():
    return dict(schema_version="n5-campaign-plan-v1",campaign_id="campaign-101",
                core_version="a"*40,producer_version="b"*40,node_id="node-1",workload_id="workload-1201",
                node_version="24.22.1",host_workers=1,seed=7,trials=[dict(run_id="run-1",source_id="1"*32,
                scenario="healthy",assignment="engineering",repeat_index=1)])


class WitnessStudyTests(unittest.TestCase):
    @staticmethod
    def operator():
        path=Path(__file__).resolve().parents[3]/"scripts/research/scenario_fixtures/fixture_pilot.py"
        sys.path.insert(0,str(path.parent))
        spec=importlib.util.spec_from_file_location("fixture_pilot_witness_test",path)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module

    def test_single_case_requires_explicit_witness_mode(self):
        case=json.dumps(case_plan()).encode();case_digest="sha256:"+hashlib.sha256(case).hexdigest()
        with self.assertRaises(ValueError):decode_pilot(case,case_digest)
        self.assertEqual(len(decode_pilot(case,case_digest,witness_case=True)["trials"]),1)

    def test_period_checked_before_witness_submission(self):
        value=dict(cpu_allocation=1,limits=[dict(quota_us=1000000,period_us=1000000)])
        with patch("research.scenario_harness.camera_runtime.cpu_budget_context",return_value=value):
            with self.assertRaises(ValueError):require_witness_cpu_budget()

    def test_native_single_case_budget_admission_without_camera(self):
        if os.environ.get("N5_NATIVE_FIXTURE_TESTS") != "1" or sys.platform != "linux":
            self.skipTest("explicit native fixture check required")
        require_witness_cpu_budget()

    def test_case_review_requires_parent_role_and_does_not_approve_collection(self):
        module=self.operator();value=case_plan()
        data=json.dumps(value).encode()
        review=dict(maximum_acquisitions=1,execution_mode="contention_witness_case_v1",
            plan_sha256="sha256:"+hashlib.sha256(data).hexdigest(),runtime_image="sha256:"+"a"*64,
            runtime_cpus=1,profile="one_cpu_one_worker_v1",cpu_quota_us=100000,cpu_period_us=100000,
            slot_id="slot-1",condition="control",parent_study_sha256="sha256:"+"b"*64,
            state="pending_owner_review",acquisition_authority=False)
        with tempfile.TemporaryDirectory() as temporary,patch.object(module,"check_sources"):
            root=Path(temporary);(root/"plan.json").write_bytes(data)
            path=root/"review.json";path.write_text(json.dumps(review))
            module.load_review(root/"plan.json",path,False)
            with self.assertRaises(ValueError):module.load_review(root/"plan.json",path,True)
            review["condition"]="load";path.write_text(json.dumps(review))
            with self.assertRaises(ValueError):module.load_review(root/"plan.json",path,False)
