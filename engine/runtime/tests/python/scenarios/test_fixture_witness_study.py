"""No real acquisitions: exact study admission, order and stop-on-failure."""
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
from research.scenario_harness.fixture.witness_study import decode_study, ORDER, METHOD


def study():
    slots=[]
    for number,(pair,condition) in enumerate(ORDER,1):
        campaign=dict(schema_version="n5-campaign-plan-v1",campaign_id=f"campaign-{100+number}",
                      core_version="a"*40,producer_version="b"*40,node_id="node-1",workload_id="workload-1201",
                      node_version="24.22.1",host_workers=1,seed=7,trials=[dict(run_id="run-1",source_id=str(number)*32,
                      scenario="healthy" if condition=="control" else "host_contention",assignment="engineering",repeat_index=1)])
        slots.append(dict(slot_id=f"slot-{number}",pair_id=pair,condition=condition,campaign_plan=campaign))
    return dict(schema_version="n11-contention-witness-plan-v1",method_release=METHOD,study_id="study-1",
                runtime_image="sha256:"+"c"*64,cpu_quota_us=100000,cpu_period_us=100000,
                excluded_source_ids=[f"{i:032x}" for i in range(10,16)],excluded_bundle_sha256=[f"{i:064x}" for i in range(10,16)],slots=slots)


class WitnessStudyTests(unittest.TestCase):
    @staticmethod
    def operator():
        path=Path(__file__).resolve().parents[3]/"scripts/research/n5/fixture_contention_study.py"
        sys.path.insert(0,str(path.parent))
        spec=importlib.util.spec_from_file_location("fixture_contention_study_test",path)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module

    @staticmethod
    def review(module,value,data):
        own=str(Path(module.__file__).resolve())
        return dict(acquisition_authority=True,state="reviewed_for_execution",maximum_acquisitions=4,
                    method_release=METHOD,runtime_image=value["runtime_image"],runtime_cpus=1,
                    cpu_quota_us=100000,cpu_period_us=100000,profile="one_cpu_one_worker_v1",
                    plan_sha256="sha256:"+hashlib.sha256(data).hexdigest(),
                    source_sha256={own:"sha256:"+hashlib.sha256(Path(own).read_bytes()).hexdigest()})

    def test_fixed_plan_and_legacy_single_case_rejection(self):
        value=study();data=json.dumps(value).encode();digest="sha256:"+hashlib.sha256(data).hexdigest()
        self.assertEqual(decode_study(data,digest),value)
        case=json.dumps(value["slots"][0]["campaign_plan"]).encode();case_digest="sha256:"+hashlib.sha256(case).hexdigest()
        with self.assertRaises(ValueError):decode_pilot(case,case_digest)
        self.assertEqual(len(decode_pilot(case,case_digest,witness_case=True)["trials"]),1)
        value["slots"][1]["campaign_plan"]["trials"][0]["source_id"]="1"*32
        changed=json.dumps(value).encode()
        with self.assertRaises(ValueError):decode_study(changed,"sha256:"+hashlib.sha256(changed).hexdigest())

    def test_period_checked_before_witness_submission(self):
        value=dict(cpu_allocation=1,limits=[dict(quota_us=1000000,period_us=1000000)])
        with patch("research.scenario_harness.camera_runtime.cpu_budget_context",return_value=value):
            with self.assertRaises(ValueError):require_witness_cpu_budget()

    def test_native_single_case_budget_admission_without_camera(self):
        if os.environ.get("N5_NATIVE_FIXTURE_TESTS") != "1" or sys.platform != "linux":
            self.skipTest("explicit native fixture check required")
        require_witness_cpu_budget()

    def test_case_review_requires_parent_role_and_does_not_approve_collection(self):
        module=self.operator();value=study()["slots"][0]["campaign_plan"]
        data=json.dumps(value).encode()
        review=dict(maximum_acquisitions=1,execution_mode="contention_witness_case_v1",
            plan_sha256="sha256:"+hashlib.sha256(data).hexdigest(),runtime_image="sha256:"+"a"*64,
            runtime_cpus=1,profile="one_cpu_one_worker_v1",cpu_quota_us=100000,cpu_period_us=100000,
            slot_id="slot-1",condition="control",parent_study_sha256="sha256:"+"b"*64,
            state="pending_owner_review",acquisition_authority=False)
        with tempfile.TemporaryDirectory() as temporary,patch.object(module.operator,"check_sources"):
            root=Path(temporary);(root/"plan.json").write_bytes(data)
            path=root/"review.json";path.write_text(json.dumps(review))
            module.operator.load_review(root/"plan.json",path,False)
            with self.assertRaises(ValueError):module.operator.load_review(root/"plan.json",path,True)
            review["condition"]="load";path.write_text(json.dumps(review))
            with self.assertRaises(ValueError):module.operator.load_review(root/"plan.json",path,False)

    def test_execution_api_rechecks_review_and_plan_before_creating_output(self):
        module=self.operator();value=study();data=json.dumps(value).encode()
        review=self.review(module,value,data)
        with tempfile.TemporaryDirectory() as temporary,patch.object(module.operator,"check_sources"):
            output=Path(temporary).resolve()/"never-created"
            pending=dict(review,acquisition_authority=False)
            with self.assertRaises(ValueError):
                module.run_study(value,pending,data,json.dumps(pending).encode(),output)
            with self.assertRaises(ValueError):
                module.run_study(value,review,data+b" ",json.dumps(review).encode(),output)
            self.assertFalse(output.exists())

    def test_negative_legacy_effect_does_not_adapt_or_stop_collection(self):
        module=self.operator();value=study();data=json.dumps(value).encode();calls=[]
        def runner(plan,review,payload,output):
            calls.append((plan["trials"][0]["scenario"],str(output)))
            self.assertEqual(review["maximum_acquisitions"],1)
            self.assertEqual(review["execution_mode"],"contention_witness_case_v1")
            return dict(state="exported",legacy_effect="failed")
        review=self.review(module,value,data)
        with tempfile.TemporaryDirectory() as temporary,patch.object(module.operator,"check_sources"),patch.object(module.operator,"load_review"):
            index=module.run_study(value,review,data,json.dumps(review).encode(),Path(temporary).resolve()/"fresh",runner=runner)
        self.assertEqual(index["state"],"completed")
        self.assertEqual([c[0] for c in calls],["healthy","host_contention","host_contention","healthy"])
        self.assertEqual(len(set(c[1] for c in calls)),4)

    def test_failure_or_interrupt_stops_suffix_without_retry(self):
        module=self.operator();value=study();data=json.dumps(value).encode()
        for interrupted in [False,True]:
            calls=[]
            review=self.review(module,value,data)
            def runner(*args):
                calls.append(1)
                if len(calls)==1:return dict(state="exported")
                if interrupted:raise KeyboardInterrupt
                return dict(state="unavailable",acquisition_outcome="unresolved")
            with self.subTest(interrupted=interrupted),tempfile.TemporaryDirectory() as temporary,patch.object(module.operator,"check_sources"),patch.object(module.operator,"load_review"):
                index=module.run_study(value,review,data,json.dumps(review).encode(),Path(temporary).resolve()/"fresh",runner=runner)
            self.assertEqual(index["state"],"stopped")
            self.assertEqual([s["state"] for s in index["slots"]],["exported","uncertain","unstarted","unstarted"])
            self.assertEqual(len(calls),2)
