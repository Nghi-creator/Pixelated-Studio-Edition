"""Prepare/submit/cancel an opt-in in-container campaign; never starts playback."""

import argparse
import os
import sys
import uuid
from pathlib import Path

from research.scenario_harness.campaign import read_private
from research.scenario_harness.campaign_plan import SCENARIOS, decode
from research.scenario_harness.manifest_export import json_bytes
from research.scenario_harness.output import write_atomic


def scheduled_trials(args):
    trials = []
    for assignment in ("engineering",) if args.overhead else ("reference", "held_out_query"):
        for scenario in ("healthy",) if args.overhead else SCENARIOS:
            for repeat in range(1, 11 if args.overhead else args.repeats + 1):
                trials.append(
                    dict(
                        run_id=f"run-{len(trials) + 1}",
                        source_id=uuid.uuid4().hex,
                        scenario=scenario,
                        assignment=assignment,
                        repeat_index=repeat,
                    )
                )
    return trials


def prepare(args):
    if args.command == "prepare-one-healthy":
        trials = [dict(run_id="run-1", source_id=args.source_id, scenario="healthy",
                       assignment="engineering", repeat_index=1)]
    else:
        trials = scheduled_trials(args)
    plan = dict(
        schema_version="n5-campaign-plan-v1",
        campaign_id=args.campaign_id,
        core_version=args.core_version,
        producer_version=args.producer_version,
        node_id="node-1",
        workload_id=args.workload_id,
        node_version=args.node_version,
        host_workers=args.workers,
        seed=args.seed,
        trials=trials,
    )
    payload = json_bytes(plan)
    decode(payload)
    if args.output.exists():
        raise ValueError("plan already exists")
    write_atomic(args.output, payload, create_only=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--output", required=True, type=Path)
    common.add_argument("--campaign-id", default="campaign-1")
    common.add_argument("--core-version", required=True)
    common.add_argument("--producer-version", required=True)
    common.add_argument("--node-version", required=True)
    common.add_argument("--workload-id", default="workload-1")
    common.add_argument("--seed", type=int, default=7)
    plan = commands.add_parser("prepare", parents=[common])
    plan.add_argument("--workers", type=int, choices=range(1, 9), default=1)
    plan.add_argument("--overhead", action="store_true")
    plan.add_argument("--repeats", type=int, choices=range(1, 5), default=3)
    single = commands.add_parser("prepare-one-healthy", parents=[common])
    single.add_argument("--source-id", required=True)
    single.set_defaults(workers=1)  # Manifest limit. Healthy trials always use zero workers.
    for name in ("submit", "submit-overhead", "cancel", "clear-request"):
        command = commands.add_parser(name)
        command.add_argument("--directory", type=Path, required=True)
        if name in ("submit", "submit-overhead"):
            command.add_argument("--plan", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command in ("prepare", "prepare-one-healthy"):
            prepare(args)
        elif args.command == "clear-request":
            from research.scenario_harness.lease import RuntimeLease

            with RuntimeLease(args.directory) as lease:
                if lease.journal is not None and lease.journal["state"] != "clean":
                    raise ValueError("dirty ownership cannot be cleared")
                for name in (
                    "request.json",
                    "overhead-request.json",
                    "cancel.json",
                    "service-error.json",
                ):
                    try:
                        read_private(args.directory, name)
                    except FileNotFoundError:
                        continue
                    os.unlink(name, dir_fd=lease.directory_fd)
        elif args.command == "cancel":
            # Root checks are shared with service, with no raw peer/token in the command.
            try:
                read_private(args.directory, "request.json")
            except FileNotFoundError:
                read_private(args.directory, "overhead-request.json")
            write_atomic(args.directory / "cancel.json", b'{"cancel":true}\n')
        else:
            from research.scenario_harness.lease import RuntimeLease

            with RuntimeLease(args.directory) as lease:
                if lease.journal is not None and lease.journal["state"] != "clean":
                    raise ValueError("dirty ownership requires recovery")
                for name in ("request.json", "overhead-request.json"):
                    try:
                        read_private(args.directory, name)
                    except FileNotFoundError:
                        continue
                    raise ValueError("request already exists")
                fd = os.open(args.plan, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                try:
                    import stat

                    if not stat.S_ISREG(os.fstat(fd).st_mode):
                        raise ValueError("regular campaign plan required")
                    with os.fdopen(fd, "rb", closefd=False) as source:
                        data = source.read(65537)
                finally:
                    os.close(fd)
                value = decode(data)
                if args.command == "submit-overhead" and (
                    len(value["trials"]) != 10
                    or any(
                        t["scenario"] != "healthy" or t["assignment"] != "engineering"
                        for t in value["trials"]
                    )
                ):
                    raise ValueError("explicit ten-trial overhead schedule required")
                write_atomic(
                    args.directory
                    / (
                        "overhead-request.json"
                        if args.command == "submit-overhead"
                        else "request.json"
                    ),
                    data,
                )
    except (OSError, ValueError, TypeError, KeyError):
        print("error: N5 campaign command failed", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
