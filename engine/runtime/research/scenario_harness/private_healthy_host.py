"""Local operator entry point. The caller supplies the already approved private plan."""

import hashlib
import io
import json
import re
import tarfile
from pathlib import Path

from research.scenario_harness.campaign import CampaignExecutor, read_private
from research.scenario_harness.campaign_plan import require_one_healthy, validate
from research.scenario_harness.contracts import SECOND
from research.scenario_harness.manifest_export import json_bytes
from research.scenario_harness.output import write_atomic


PROFILE = dict(id="performance", fps=30, bitrateKbps=700)


def private_manifest(archive):
    # The private writer produces plain USTAR regular files, with the manifest first.
    # Inspect only that bounded header and payload. Never extract archive paths.
    header = tarfile.TarInfo.frombuf(archive[:512], "ascii", "strict")
    if (header.type != tarfile.REGTYPE or header.name != "bundle-manifest.json"
            or not 0 < header.size <= min(65536, len(archive) - 512)):
        raise ValueError("private manifest required")
    return json.loads(archive[512:512 + header.size])


def resolve_private_export(camera, trial):
    """Trusted operator-side resolver. The renderer never supplies paths or metadata."""
    receipt = camera.N5_RECEIPT
    directory = receipt.runner_directory
    scope = json.loads(read_private(directory, "private-attempt-consumed.json"))
    planned, = scope["plan"]["trials"]
    peers = tuple(camera.peers.values())
    if (len(peers) != 1 or scope["session"] != camera.SESSION_ID
            or scope["native_execution"] != camera.private_native_execution()
            or trial.get("phase") != "healthy" or trial.get("runId") != planned["run_id"]
            or trial.get("sourceId") != planned["source_id"]
            or not receipt.is_current(peers[0], trial.get("challenge"),
                                      run_id=planned["run_id"], source_id=planned["source_id"])):
        raise ValueError("issued private export required")
    data = read_private(directory, "approved-context.json")
    if hashlib.sha256(data).hexdigest() != scope["context_sha256"]:
        raise ValueError("admitted context changed")
    context = json.loads(data)
    metadata = dict(schemaVersion=1, runId=trial["runId"], sessionId=camera.SESSION_ID,
                    game=dict(id=scope["native_execution"]["manifestId"]), scenario="localhost",
                    playerMode="host", status="playing", streamProfile=scope["profile"])
    return dict(trial=trial, scope=scope, sessionId=camera.SESSION_ID, metadata=metadata,
                context=context, contextJson=data.decode("utf-8"))


class HealthyPhaseReceipt:
    def __init__(self, camera, peer, trial, browser_directory):
        self.camera = camera
        self.peer = peer
        self.identity = dict(run_id=trial["run_id"], source_id=trial["source_id"])
        self.browser_directory = browser_directory
        self.binding = None

    def open(self, start, end_target):
        self.start = start
        self.binding = self.camera.issue_browser_receipt(
            self.peer, **self.identity, phase="healthy",
            deadline_ns=min(end_target, start + 15 * SECOND),
        )

    def verify_archive(self, archive):
        pass

    def finish(self, end):
        archive = read_private(self.browser_directory / self.binding, "bundle.tar",
                               max_bytes=64 * 1024 * 1024)
        peers = tuple(self.camera.peers.values())
        if len(peers) != 1 or peers[0] is not self.peer:
            raise ValueError("private healthy peer replaced")
        self.verify_archive(archive)
        result = self.camera.N5_RECEIPT.finish(
            self.peer, binding_id=self.binding, **self.identity, raw_bytes=archive,
            healthy_bounds_ns=(self.start, end),
        )
        self.binding = None
        if result is None:
            raise ValueError("healthy archive did not match runner custody")

    def cancel(self):
        if self.binding is not None:
            self.camera.N5_RECEIPT.finish(self.peer, binding_id=self.binding, **self.identity,
                                          raw_bytes=None, healthy_bounds_ns=(self.start, self.start))
            self.binding = None


class PrivateRunnerWitness(HealthyPhaseReceipt):
    """Detached evidence from the runner. This adapter never assigns real provenance."""

    def __init__(self, camera, peer, trial, browser_directory, declaration, scope, generation):
        super().__init__(camera, peer, trial, browser_directory)
        self.session = getattr(camera, "SESSION_ID", None)
        if (not isinstance(self.session, str) or not self.session.strip()
                or self.session == "default-session" or len(self.session) > 128):
            raise ValueError("explicit camera signaling session required")
        self.generation = generation
        self.scope = scope
        self.admission = json.loads(scope)
        if camera.peers.get(self.admission["peer_id"]) is not peer:
            raise ValueError("admitted peer was replaced")
        self.purpose = self.admission["purpose"]
        if self.purpose == "private_pending_review":
            versions = json.loads(read_private(camera.N5_RECEIPT.runner_directory,
                                               "approved-context.json"))["versions"]
            if (declaration["runtime"]["kind"] != "linux_x11"
                    or versions["gstreamer"] != declaration["runtime"]["gst_version"]
                    or versions["node"] != declaration["runtime"]["node_version"]):
                raise ValueError("camera differs from pinned runtime")
        expected = "synthetic" if self.purpose == "synthetic_preflight" else "producer_capture"
        if declaration["provenance"] != expected:
            raise ValueError("runtime differs from admitted purpose")
        # Freeze the independently created campaign declaration before the phase opens.
        self.declaration = json_bytes(declaration)
        if declaration["workload_id"] != "workload-1202" or declaration["seed"] != 7:
            raise ValueError("approved native workload and seed required")
        self.native_source = getattr(camera, "private_native_execution", None)
        if not callable(self.native_source):
            raise ValueError("private launcher capability required")
        self.execution = self.native_source()
        if (not isinstance(self.execution, dict) or self.execution.get("sessionId") != self.session
                or self.execution.get("manifestId") != "frozen-bubble"
                or self.execution.get("packageName") != "frozen-bubble"
                or self.execution.get("executable") != "/usr/games/frozen-bubble"
                or self.execution.get("args") != ["--fullscreen"]
                or self.execution.get("packageVersion") != "2.212-13+b1"
                or not re.fullmatch(r"[a-f0-9]{64}", self.execution.get("executableSha256", ""))
                or not re.fullmatch(r"[a-f0-9-]{36}", self.execution.get("launchId", ""))):
            raise ValueError("approved native execution required")
        if self.execution != self.admission["native_execution"]:
            raise ValueError("native launch changed after admission")
        self.execution = json_bytes(self.execution)

    def check_execution(self):
        profile = self.peer.get("stream_profile") or {}
        if (profile.get("id"), profile.get("fps"), profile.get("bitrate_kbps")) != ("performance", 30, 700):
            raise ValueError("camera differs from approved profile")
        if self.camera.SESSION_ID != self.session or json_bytes(self.native_source()) != self.execution:
            raise ValueError("native execution ended or changed")

    def open(self, start, end_target):
        self.check_execution()
        link = self.camera.N5_RECEIPT
        with link.lock:
            if link.generation is not self.generation:
                raise ValueError("admitted offer generation expired")
            super().open(start, end_target)

    def verify_archive(self, archive):
        expected = dict(version="pixelated-private-healthy-acquisition-v1", provenance=self.purpose,
                        evidenceSha256="sha256:" + self.phase_digest,
                        contextSha256="sha256:" + self.admission["context_sha256"])
        manifest = private_manifest(archive)
        if (manifest.get("privateHealthyAcquisition") != expected or "sourceLocalPhase" in manifest
                or manifest.get("schemaVersion") != 2 or manifest.get("phase") != "healthy"
                or manifest.get("bundleType") != "pixelated_research_run"
                or manifest.get("runId") != self.identity["run_id"]
                or manifest.get("comparisonCaseId") != self.identity["run_id"]):
            raise ValueError("TAR declaration differs from independent phase or configuration")

    def finish(self, end):
        binding = self.binding
        directory = self.camera.N5_RECEIPT.runner_directory
        issued = json.loads(read_private(directory, f"receipt-{binding}-challenge_issued.json"))
        challenge = dict(bindingId=binding, peerId=issued["peer_id"], offerHash=issued["offer_hash"])
        trial = dict(runId=self.identity["run_id"], sourceId=self.identity["source_id"],
                     phase="healthy", challenge=challenge)
        phase = read_private(self.browser_directory / binding, "acquisition.json",
                             max_bytes=64 * 1024 * 1024)
        phase_digest = hashlib.sha256(phase).hexdigest()
        writer = json.loads(read_private(self.browser_directory / binding, "browser-capture.json"))
        if writer.get("challenge") != challenge or writer.get("phaseSha256") != phase_digest:
            raise ValueError("retained private phase disagrees with writer digest")
        self.phase_digest = phase_digest
        context_bytes = read_private(self.browser_directory / binding, "context.json")
        if hashlib.sha256(context_bytes).hexdigest() != self.admission["context_sha256"]:
            raise ValueError("context differs from admitted configuration")
        acquisition = json.loads(phase)
        if (self.camera.SESSION_ID != self.session or acquisition.get("sessionId") != self.session
                or acquisition.get("trial") != trial
                or acquisition.get("version") != "pixelated-private-healthy-acquisition-v1"):
            raise ValueError("private phase disagrees with camera session or runner issuance")
        if not acquisition.get("browser") or any(row.get("gameId") != "frozen-bubble"
                                                  for row in acquisition["browser"]):
            raise ValueError("player game differs from native execution")
        self.check_execution()
        super().finish(end)
        completion = json.loads(read_private(directory, f"receipt-{binding}-completion_observed.json"))
        self.check_execution()
        record = dict(schema_version="n11-private-runner-witness-v3",
                      admission_sha256=hashlib.sha256(self.scope).hexdigest(),
                      native_execution=json.loads(self.execution),
                      provenance=self.purpose,
                      camera_session=self.session, trial=trial, declaration=json.loads(self.declaration),
                      phase_sha256=phase_digest, bundle_sha256=completion["bundle_sha256"],
                      issued_ns=issued["issued_ns"], deadline_ns=issued["deadline_ns"],
                      received_ns=completion["received_ns"], healthy_bounds_ns=completion["healthy_bounds_ns"],
                      receiver_socket_id=completion["receiver_socket_id"])
        self.witness_bytes = json_bytes(record)
        write_atomic(directory / f"receipt-{binding}-runner_witness.json", self.witness_bytes, create_only=True)
        self.healthy_bounds = (self.start, end)
        self.completed_binding = binding

    def close_trial(self, payload, origin):
        # Only the in-memory output of this runner's experiment exporter is inspected.
        with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
            declaration = json.load(archive.extractfile("experiment-manifest.json"))
            result = json.load(archive.extractfile("experiment-result.json"))
        healthy, = (phase for phase in result["phases"] if phase["phase"] == "healthy")
        if (declaration != json.loads(self.declaration) or result["status"] != "completed"
                or healthy["state"] != "complete" or result["cleanup"]["state"] != "not_required"
                or (origin + healthy["start_ns"], origin + healthy["end_ns"]) != self.healthy_bounds):
            raise ValueError("N5 export failed private healthy evidence checks")
        directory = self.camera.N5_RECEIPT.runner_directory
        plan = self.admission["plan"]
        experiment = read_private(directory / plan["campaign_id"], self.identity["run_id"] + ".tar.gz",
                                  max_bytes=64 * 1024 * 1024)
        witness = read_private(directory, f"receipt-{self.completed_binding}-runner_witness.json")
        if experiment != payload or witness != self.witness_bytes:
            raise ValueError("persisted N5 experiment or witness changed")
        browser_slot = self.browser_directory / self.completed_binding
        evidence = json.loads(witness)
        for name, digest in (("bundle.tar", evidence["bundle_sha256"]),
                             ("acquisition.json", evidence["phase_sha256"]),
                             ("context.json", self.admission["context_sha256"])):
            if hashlib.sha256(read_private(browser_slot, name, max_bytes=64 * 1024 * 1024)).hexdigest() != digest:
                raise ValueError("retained browser evidence changed after phase completion")
        if read_private(directory, "private-attempt-consumed.json") != self.scope:
            raise ValueError("admission record changed after phase completion")
        joined = dict(schema_version="n11-private-trial-export-v1", provenance=self.purpose,
                      run_id=self.identity["run_id"], source_id=self.identity["source_id"],
                      witness_sha256=hashlib.sha256(self.witness_bytes).hexdigest(),
                      experiment_sha256=hashlib.sha256(payload).hexdigest())
        write_atomic(self.camera.N5_RECEIPT.runner_directory / "private-trial-export.json",
                     json_bytes(joined), create_only=True)


def run_private_healthy(camera, directory, approved_plan, browser_directory, *, runtime_factory=None,
                        consume_grant=None, cancelled=lambda: False):
    # The ordinary camera service has no grant consumer. A preflight runtime
    # is confined to its own purpose even if it supplies matching input bytes.
    if not callable(consume_grant):
        raise ValueError("external one-attempt grant required")
    if camera.N5_RECEIPT is None or camera.N5_RECEIPT.runner_directory != Path(directory):
        raise ValueError("private runner receipt directory required")

    validate(approved_plan)
    require_one_healthy(approved_plan)
    if (approved_plan["workload_id"], approved_plan["seed"]) != ("workload-1202", 7):
        raise ValueError("approved native workload required")
    session = getattr(camera, "SESSION_ID", None)
    if not isinstance(session, str) or not session.strip() or session == "default-session":
        raise ValueError("explicit camera session required")
    # The authority owns expiry, revocation and atomic cross-process consumption.
    # It receives immutable scope bytes; the campaign cannot supply an authority.
    context_bytes = read_private(directory, "approved-context.json")
    context = json.loads(context_bytes)
    if (context.get("workloadId") != "frozen-bubble" or context.get("nominalStreamProfile") != PROFILE
            or context.get("encoderFamily") != "vp8" or context.get("encoderProfile") != "performance"
            or context.get("versions", {}).get("pixelatedBundleSchema") != "2"
            or "pixelatedTemporalContract" in context["versions"]):
        raise ValueError("approved private configuration required")
    source = getattr(camera, "private_native_execution", None)
    execution = source() if callable(source) else None
    if not isinstance(execution, dict) or execution.get("sessionId") != session:
        raise ValueError("active native launch required before admission")
    purpose = "synthetic_preflight" if runtime_factory is not None else "private_pending_review"
    if runtime_factory is None:
        versions = context["versions"]
        if (versions.get("pixelatedSourceRevision") != approved_plan["producer_version"]
                or versions.get("coreRevision") != approved_plan["core_version"]
                or versions.get("node") != approved_plan["node_version"]
                or not re.fullmatch(r"sha256:[0-9a-f]{64}", versions.get("nativeImage", ""))
                or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){2,3}", versions.get("chromium", ""))
                or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){2,3}", versions.get("gstreamer", ""))):
            raise ValueError("pinned private runtime configuration required")
    peers = tuple(camera.peers)
    link = camera.N5_RECEIPT
    with link.lock:
        if len(peers) != 1 or peers[0] != link.peer_id or not link.owns(camera.peers.get(peers[0])):
            raise ValueError("one paired camera peer required")
        admitted_generation, admitted_peer, offer_hash = link.generation, link.peer, link.offer_hash
    scope = json_bytes(dict(peer_id=peers[0], offer_hash=offer_hash, version="n11-private-attempt-v1", purpose=purpose,
                            context_sha256=hashlib.sha256(context_bytes).hexdigest(),
                            native_execution=execution, plan=approved_plan, session=session, directory=str(Path(directory).resolve()),
                            browser_directory=str(Path(browser_directory).resolve()),
                            profile=PROFILE))
    if consume_grant(scope) is not True:
        raise ValueError("no matching unused grant")
    # Never release the slot on error. External consumption precedes publication
    # so even a crash or a second destination cannot refund the grant.
    write_atomic(Path(directory) / "private-attempt-consumed.json", scope, create_only=True)

    def receipt(peer, trial, declaration):
        with link.lock:
            if peer is not admitted_peer or link.generation is not admitted_generation or not link.owns(peer):
                raise ValueError("admitted offer generation changed")
        return PrivateRunnerWitness(camera, peer, trial, Path(browser_directory), declaration, scope,
                                    admitted_generation)
    return CampaignExecutor(camera, directory, cancelled, runtime_factory).run(
        approved_plan, healthy_receipt=receipt, synthetic_preflight=runtime_factory is not None,
    )
