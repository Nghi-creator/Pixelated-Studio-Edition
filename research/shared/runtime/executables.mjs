import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export function resolveResearchExecutable(kind, {platform=process.platform, env=process.env, home=os.homedir(), canExecute=executable}={}) {
  if (kind !== "docker" && kind !== "chrome") throw Error("Unknown research executable");
  const names = kind === "docker" ? [platform === "win32" ? "docker.exe" : "docker"] :
    platform === "win32" ? ["chrome.exe"] : platform === "darwin" ? ["google-chrome", "chrome"] : ["google-chrome", "google-chrome-stable"];
  const systemCandidates = platform === "darwin" ?
    kind === "docker" ? ["/Applications/Docker.app/Contents/Resources/bin/docker",path.join(home,".docker/bin/docker")] :
      ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",path.join(home,"Applications/Google Chrome.app/Contents/MacOS/Google Chrome")] :
    platform === "win32" ? (kind === "docker" ?
      [env.ProgramFiles && path.join(env.ProgramFiles,"Docker/Docker/resources/bin/docker.exe")] :
      [env.ProgramFiles,env["ProgramFiles(x86)"],env.LOCALAPPDATA].filter(Boolean).map(dir=>path.join(dir,"Google/Chrome/Application/chrome.exe"))) : [];
  const pat = (env.PATH || env.Path || "").split(path.delimiter).filter(dir=>dir && path.isAbsolute(dir));
  const candidates = [...systemCandidates.filter(Boolean),...pat.flatMap(dir=>names.map(name=>path.join(dir,name)))];
  return candidates.find(canExecute) ?? names[0];
}

function executable(candidate) {
  try { fs.accessSync(candidate,fs.constants.X_OK);return fs.statSync(candidate).isFile(); }
  catch { return false; }
}
