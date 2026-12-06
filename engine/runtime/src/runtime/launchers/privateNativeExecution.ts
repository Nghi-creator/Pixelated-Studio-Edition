import type { ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { NativeLaunchManifest } from "./nativeLaunchManifests";

const packageQuery = (...args: string[]) => execFileSync("/usr/bin/dpkg-query", args, {
  encoding: "utf8", timeout: 1500, maxBuffer: 1024 * 1024,
}).trimEnd();

function inspectInstalled(manifest: NativeLaunchManifest, query: typeof packageQuery,
  readBytes: (path: string) => Buffer) {
  if (query("-S", manifest.executable) !== manifest.packageName + ": " + manifest.executable)
    throw Error("native executable package owner mismatch");
  const version = query("-W", "-f=${Status}|${Version}", manifest.packageName);
  if (!version.startsWith("install ok installed|")) throw Error("native package unavailable");
  const bytes = readBytes(manifest.executable);
  const checksum = createHash("md5").update(bytes).digest("hex");
  // Debian supplies md5sums inside the package. The separately approved
  // immutable image digest is the trust anchor for its installed package DB.
  const sums = query("--control-show", manifest.packageName, "md5sums");
  if (!sums.split("\n").includes(checksum + "  " + manifest.executable.slice(1)))
    throw Error("native executable differs from installed package");
  return {packageVersion: version.slice("install ok installed|".length),
    executableSha256: createHash("sha256").update(bytes).digest("hex")};
}

// Held only by the isolated host. No HTTP route or environment switch exposes it.
export class PrivateNativeExecution {
  private generation = 0;
  private current: (() => object | null) | undefined;

  constructor(private readonly query = packageQuery,
    private readonly readBytes: (path: string) => Buffer = readFileSync) {}

  invalidate() {
    this.generation++;
    this.current = undefined;
  }

  prepare(manifest: NativeLaunchManifest, sessionId: string) {
    this.invalidate();
    const generation = this.generation;
    const installed = inspectInstalled(manifest, this.query, this.readBytes);
    if (manifest.id !== "frozen-bubble" || installed.packageVersion !== "2.212-13+b1" ||
        !/^[a-f0-9]{64}$/.test(installed.executableSha256)) throw Error("unapproved native workload");
    const record = Object.freeze({launchId: randomUUID(), sessionId, manifestId: manifest.id,
      executable: manifest.executable, args: Object.freeze([...manifest.args]),
      packageName: manifest.packageName, ...installed});
    return (child: ChildProcess) => {
      const revoke = () => { if (this.generation === generation) this.invalidate(); };
      child.once("error", revoke);
      child.once("exit", revoke);
      child.once("close", revoke);
      child.once("spawn", () => {
        if (generation !== this.generation || !child.pid || child.spawnfile !== manifest.executable ||
            JSON.stringify(child.spawnargs) !== JSON.stringify([manifest.executable, ...record.args])) return;
        this.current = () => child.exitCode === null && child.signalCode === null && !child.killed
          ? record : null;
      });
    };
  }

  snapshot() { return this.current?.() ?? null; }
}
