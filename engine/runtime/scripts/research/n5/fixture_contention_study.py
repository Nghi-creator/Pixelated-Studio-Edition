"""Validate or run the fixed four-slot witness study; no collection on import."""
import argparse
import hashlib
import json
from pathlib import Path
import signal
import sys
import time

import fixture_pilot as operator

from research.scenario_harness.fixture.witness_study import decode_study, METHOD
from research.scenario_harness.campaign_plan import unique
from research.scenario_harness.output import write_atomic


def validate_review(data, review, execute=False):
    if not isinstance(review, dict):
        raise ValueError("study review required")
    plan = decode_study(data, review.get("plan_sha256"))
    if (review.get("maximum_acquisitions"), review.get("method_release"), review.get("runtime_image")) != (4, METHOD, plan["runtime_image"]):
        raise ValueError("exact study review required")
    if (type(review.get("runtime_cpus")) is not int or
        (review["runtime_cpus"], review.get("cpu_quota_us"), review.get("cpu_period_us")) != (1, 100000, 100000) or
        review.get("profile") != "one_cpu_one_worker_v1"):
        raise ValueError("exact single-core study context required")
    operator.check_sources(review)
    own = str(Path(__file__).resolve())
    if review["source_sha256"].get(own) != "sha256:" + hashlib.sha256(Path(own).read_bytes()).hexdigest():
        raise ValueError("study operator source pin required")
    if execute and (review.get("acquisition_authority") is not True or review.get("state") != "reviewed_for_execution"):
        raise ValueError("study collection review pending")
    return plan


def load_study(plan_path, review_path, execute=False):
    data = operator.read_bounded(plan_path, 1024 * 1024)
    review_bytes = operator.read_bounded(review_path, 1024 * 1024)
    review = json.loads(review_bytes,object_pairs_hook=unique)
    return validate_review(data,review,execute), review, data, review_bytes


def run_study(plan, review, data, review_bytes, output, *, runner=None):
    if (validate_review(data,review,True) != plan or
        json.loads(review_bytes,object_pairs_hook=unique) != review):
        raise ValueError("execution arguments differ from reviewed bytes")
    runner = runner or operator.run
    output = Path(output).resolve()
    output.mkdir(mode=0o700)
    (output / "study-plan.json").write_bytes(data)
    (output / "study-review.json").write_bytes(review_bytes)
    digest = "sha256:" + hashlib.sha256(data).hexdigest()
    index = dict(schema_version="n11-contention-study-index-v1", study_id=plan["study_id"],
                 plan_sha256=digest, review_sha256="sha256:" + hashlib.sha256(review_bytes).hexdigest(),
                 state="prepared", slots=[dict(slot_id=s["slot_id"], pair_id=s["pair_id"],
                     condition=s["condition"],source_id=s["campaign_plan"]["trials"][0]["source_id"],
                     state="unstarted",reason=None) for s in plan["slots"]])
    def save():
        write_atomic(output / "study-index.json", (json.dumps(index,sort_keys=True,indent=2)+"\n").encode())
    save()
    interrupted = False
    def cancel(*_):
        nonlocal interrupted
        interrupted = True
        raise KeyboardInterrupt
    prior = {number: signal.getsignal(number) for number in (signal.SIGINT, signal.SIGTERM)}
    for number in prior:
        signal.signal(number, cancel)
    current = None
    deadline = time.monotonic() + 2400
    try:
        index["state"] = "running"
        for slot, record in zip(plan["slots"], index["slots"]):
            if interrupted or time.monotonic() + 500 > deadline:
                index.update(state="stopped", reason="interrupted_or_deadline")
                break
            operator.check_sources(review)
            inputs = output / "inputs" / slot["slot_id"]
            inputs.mkdir(parents=True)
            case_data = (json.dumps(slot["campaign_plan"],sort_keys=True,indent=2)+"\n").encode()
            case_review = dict(review, maximum_acquisitions=1, execution_mode="contention_witness_case_v1",
                parent_study_sha256=digest,slot_id=slot["slot_id"],profile="one_cpu_one_worker_v1",
                condition=slot["condition"],pair_id=slot["pair_id"],
                runtime_cpus=1,cpu_quota_us=100000,cpu_period_us=100000,
                plan_sha256="sha256:" + hashlib.sha256(case_data).hexdigest())
            (inputs / "plan.json").write_bytes(case_data)
            (inputs / "review.json").write_text(json.dumps(case_review,indent=2)+"\n")
            operator.load_review(inputs/"plan.json",inputs/"review.json",True)
            current = record
            record["state"] = "running"
            save()
            result = runner(slot["campaign_plan"],case_review,case_data,output/slot["slot_id"])
            if result.get("state") != "exported":
                record.update(state="failed" if result.get("acquisition_outcome")=="not_started" else "uncertain",
                              reason="operator_failed_or_unresolved")
                index["state"] = "stopped"
                save()
                break
            record.update(state="exported",reason=None)
            current = None
            save()
        else:
            index["state"] = "completed"
    except (KeyboardInterrupt,OSError,ValueError,KeyError,TypeError):
        index.update(state="stopped",reason="interrupted_or_execution_error")
        if current is not None:
            current.update(state="uncertain",reason="terminal_receipt_missing")
    finally:
        # No child acquisition remains active after operator.run returns: its
        # own signal handler performs bounded evidence retention/cleanup first.
        try:
            save()
        finally:
            for number, handler in prior.items():
                signal.signal(number,handler)
    return index


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--validate-only",action="store_true")
    modes.add_argument("--execute-reviewed-study",action="store_true")
    parser.add_argument("--plan",required=True,type=Path)
    parser.add_argument("--review",required=True,type=Path)
    parser.add_argument("--output",type=Path)
    args=parser.parse_args(argv)
    try:
        plan,review,data,review_bytes=load_study(args.plan,args.review,args.execute_reviewed_study)
        if args.validate_only:
            print(json.dumps(dict(state="validated",slots=4,acquisitions_started=0,
                                  acquisition_authority=review.get("acquisition_authority") is True)))
            return 0
        if args.output is None:
            raise ValueError("exclusive output required")
        index=run_study(plan,review,data,review_bytes,args.output)
        print(json.dumps(index,indent=2))
        return 0 if index["state"]=="completed" else 1
    except (OSError,ValueError,KeyError,TypeError):
        print("error: witness study unavailable, changed or not reviewed",file=sys.stderr)
        return 1


if __name__=="__main__":
    raise SystemExit(main())
