import fs from "node:fs";
import path from "node:path";
import os from "node:os";

// Only return a verified, absolute binary location. Falling back to a bare
// command would let the child process consult the unfiltered PATH again.
export function resolveResearchExecutable(kind, {platform=process.platform, env=process.env, home=os.homedir(), canExecute=executable}={}) {
  if (!["docker", "chrome", "node"].includes(kind)) throw Error("Unknown research executable");
  const paths = platform === "win32" ? path.win32 : path.posix;
  const names = kind === "docker" ? [platform === "win32" ? "docker.exe" : "docker"] :
    kind === "node" ? [platform === "win32" ? "node.exe" : "node"] :
    platform === "win32" ? ["chrome.exe"] : platform === "darwin" ? ["google-chrome", "chrome"] : ["google-chrome", "google-chrome-stable"];
  const standardDirectories = platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] :
    platform === "win32" ? [] : ["/usr/local/bin", "/usr/bin", "/bin"];
  let preferred = [];
  if (platform === "darwin") {
    if (kind === "docker") preferred = ["/Applications/Docker.app/Contents/Resources/bin/docker", paths.join(home, ".docker/bin/docker")];
    if (kind === "chrome") preferred = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", paths.join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")];
  } else if (platform === "win32") {
    const directories = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
    if (kind === "docker") preferred = [env.ProgramFiles && paths.join(env.ProgramFiles, "Docker/Docker/resources/bin/docker.exe")];
    if (kind === "chrome") preferred = directories.map(dir => paths.join(dir, "Google/Chrome/Application/chrome.exe"));
    if (kind === "node") preferred = directories.map(dir => paths.join(dir, "nodejs/node.exe"));
  }
  const pathEntries = (env.PATH || env.Path || "").split(paths.delimiter).filter(dir => paths.isAbsolute(dir));
  const directories = [...(kind === "node" ? standardDirectories : []), ...pathEntries, ...standardDirectories];
  const candidates = [...new Set([...preferred, ...directories.flatMap(dir => names.map(name => paths.join(dir, name)))])];
  const found = candidates.find(candidate => candidate && paths.isAbsolute(candidate) && canExecute(candidate));
  if (!found) throw Error(`Research requires an absolute executable for ${kind}; install it or add its absolute directory to PATH.`);
  return found;
}

function executable(candidate) {
  try { fs.accessSync(candidate,fs.constants.X_OK);return fs.statSync(candidate).isFile(); }
  catch { return false; }
}
