"""Closed prospective four-slot schedule; no process or acquisition side effects."""
import hashlib
import json
import re

from research.scenario_harness.campaign_plan import unique, validate
from research.scenario_harness.manifest_export import closed

METHOD = "n11-owned-contention-witness-1.0.0"
ORDER = (("A", "control"), ("A", "load"), ("B", "load"), ("B", "control"))


def decode_study(data, digest):
    if len(data) > 1024 * 1024 or "sha256:" + hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("reviewed bounded study bytes required")
    def reject_constant(_):
        raise ValueError("nonfinite study value")
    try:
        value = json.loads(data, object_pairs_hook=unique, parse_constant=reject_constant)
    except (RecursionError, UnicodeError) as error:
        raise ValueError("invalid study JSON") from error
    closed(value, "schema_version method_release study_id runtime_image cpu_quota_us cpu_period_us excluded_source_ids excluded_bundle_sha256 slots")
    if value["schema_version"] != "n11-contention-witness-plan-v1" or value["method_release"] != METHOD:
        raise ValueError("explicit witness method required")
    if not re.fullmatch(r"study-[1-9][0-9]{0,8}", value["study_id"]) or not re.fullmatch(r"sha256:[a-f0-9]{64}", value["runtime_image"]):
        raise ValueError("study identity/image required")
    if (type(value["cpu_quota_us"]) is not int or type(value["cpu_period_us"]) is not int or
        value["cpu_quota_us"] != 100000 or value["cpu_period_us"] != 100000):
        raise ValueError("fixed CPU policy required")
    for key, width in [("excluded_source_ids", 32), ("excluded_bundle_sha256", 64)]:
        rows = value[key]
        if type(rows) is not list or not 6 <= len(rows) <= 512 or any(type(row) is not str or not re.fullmatch(f"[a-f0-9]{{{width}}}", row) for row in rows):
            raise ValueError("historical exclusions required")
    slots = value["slots"]
    if type(slots) is not list or len(slots) != 4:
        raise ValueError("exact four-slot protocol required")
    sources, campaigns, contexts = [], [], []
    for number, (slot, expected) in enumerate(zip(slots, ORDER), 1):
        closed(slot, "slot_id pair_id condition campaign_plan")
        if (slot["slot_id"], slot["pair_id"], slot["condition"]) != (f"slot-{number}", *expected):
            raise ValueError("matched pair/order drift")
        plan = validate(slot["campaign_plan"])
        if len(plan["trials"]) != 1 or (plan["workload_id"], plan["seed"], plan["host_workers"]) != ("workload-1201", 7, 1):
            raise ValueError("single reviewed fixture acquisition required")
        trial = plan["trials"][0]
        scenario = "healthy" if slot["condition"] == "control" else "host_contention"
        if (trial["scenario"], trial["assignment"], trial["repeat_index"]) != (scenario, "engineering", 1):
            raise ValueError("condition mismatch")
        sources.append(trial["source_id"])
        campaigns.append(plan["campaign_id"])
        contexts.append(tuple(plan[k] for k in ("core_version", "producer_version", "node_id", "workload_id", "node_version", "seed", "host_workers")))
    if (len(set(sources)) != 4 or len(set(campaigns)) != 4 or set(sources) & set(value["excluded_source_ids"]) or
        any(context != contexts[0] for context in contexts)):
        raise ValueError("fresh matched identities/context required")
    return value
