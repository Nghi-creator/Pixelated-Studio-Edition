import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import type { ResearchStartHandler } from "../companion/types";

export function createDesktopResearchStart(userDataPath: () => string): ResearchStartHandler {
  return async ({game,condition}) => {
    const packaged=process.resourcesPath ? path.join(process.resourcesPath,"research-runner") : "";
    const checkout=path.resolve(__dirname,"../../../../../");
    const candidates=[packaged,checkout].filter(Boolean);
    const root=candidates.find(candidate=>fs.existsSync(path.join(candidate,"scripts/research/acquisition/nativeRun.mjs")));
    if (!root) throw Error("Research runner not packaged");
    const executable=path.join(root,"scripts/research/acquisition/nativeRun.mjs");
    const module=await import(pathToFileURL(executable).href) as {startDesktopResearch(request:{game:string;condition:string;outputRoot:string}):Promise<{launchUrl:string}>};
    const outputRoot=root===packaged ? path.join(userDataPath(),"research","acquisitions") : path.join(root,"local","acquisitions");
    return module.startDesktopResearch({game,condition,outputRoot});
  };
}
