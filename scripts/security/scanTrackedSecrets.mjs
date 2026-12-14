import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Ask Git for filenames only: matching contents must never enter CI logs.
const pattern = "(sk_live_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{20,}\\.[A-Za-z0-9_-]{20,}\\.[A-Za-z0-9_-]{20,})";

export function scanTrackedSecrets(cwd) {
  try {
    return execFileSync("git", ["grep", "-IlzE", pattern, "--", ".", ":!**/package-lock.json", ":!**/.env.example"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).split("\0").filter(Boolean);
  } catch (error) {
    if (error.status === 1) return [];
    // Do not forward subprocess output, which can contain sensitive data.
    throw new Error("Tracked secret scan could not complete.");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const files = scanTrackedSecrets(process.cwd());
    if (files.length) {
      console.error("Potential committed secrets in files:", JSON.stringify(files));
      console.error("Rotate real secrets and remove them from the repository.");
      process.exitCode = 1;
    } else {
      console.log("No tracked secret patterns found.");
    }
  } catch {
    console.error("Tracked secret scan could not complete.");
    process.exitCode = 2;
  }
}
