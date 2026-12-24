import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

class FakeElement {
  innerText = "Retry";
  disabled = false;
  attrs = new Map<string,string>();
  classes = new Set<string>();
  handlers = new Map<string,()=>void>();
  icon: FakeElement | null = null;
  style = {removeProperty:()=>{}};
  classList = {
    toggle: (name:string, enabled:boolean) => enabled ? this.classes.add(name) : this.classes.delete(name),
    add: (name:string) => this.classes.add(name),
    remove: (name:string) => this.classes.delete(name),
  };
  setAttribute(name:string,value:string){this.attrs.set(name,value);}
  querySelector(){return this.icon;}
  addEventListener(event:string,handler:()=>void){this.handlers.set(event,handler);}
}

test("retry keeps its label and panel stable until the minimum spinner interval",()=>{
  let now=1000, initialized=0;
  const timers:{callback:()=>void;delay:number}[]=[];
  const win = {setTimeout:(callback:()=>void,delay:number)=>{timers.push({callback,delay});}};
  const sandbox = {window:win,Date:{now:()=>now},requestAnimationFrame:()=>{}};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,"../../../renderer/recovery.js"),"utf8"),sandbox);
  const runtime=win as unknown as {PixelatedRecovery:{createDockerRecoveryController:(elements:Record<string,unknown>)=>{
    setDockerRecoveryVisible:(visible:boolean,payload?:unknown)=>void;
    afterRetryMinimum:(action:()=>void)=>void;
    isRetryPending:()=>boolean;
  }}};
  const retryButton=new FakeElement();retryButton.icon=new FakeElement();retryButton.icon.classes.add("invisible");
  const panel=new FakeElement();
  const el=()=>new FakeElement();
  const controller=runtime.PixelatedRecovery.createDockerRecoveryController({
    buildEngineImage:()=>{},buildImageButton:el(),cancelDockerRecovery:()=>{},copyDiagnosticsButton:el(),
    desktopPanels:el(),downloadButton:el(),getExposureMode:()=>"local",guideButton:el(),guidance:el(),
    initializeEngine:(retry:boolean)=>{assert.equal(retry,true);initialized++;},
    logs:{append:()=>{},sanitize:(s:string)=>s},openDockerResource:async()=>{},panel,retryButton,startButton:el(),
    startDockerApplication:()=>{},startupPanel:el(),syncPanelHeights:()=>{},title:el(),
  });
  const diagnostic={title:"Docker unavailable",guidance:"Retry",code:"daemon_unavailable",canStartDocker:true};
  controller.setDockerRecoveryVisible(true,diagnostic);
  retryButton.handlers.get("click")?.();
  retryButton.handlers.get("click")?.();
  assert.equal(initialized,1);
  assert.equal(retryButton.innerText,"Retry");
  assert.equal(retryButton.disabled,true);
  assert.equal(retryButton.attrs.get("aria-busy"),"true");
  assert.equal(retryButton.icon.classes.has("invisible"),false);
  assert.equal(panel.classes.has("hidden"),false);
  controller.afterRetryMinimum(()=>controller.setDockerRecoveryVisible(true,diagnostic));
  assert.equal(timers[0]?.delay,600);
  assert.equal(controller.isRetryPending(),true);
  now+=600; timers[0]?.callback();
  assert.equal(retryButton.innerText,"Retry");
  assert.equal(retryButton.disabled,false);
  assert.equal(retryButton.icon.classes.has("invisible"),true);
  assert.equal(panel.classes.has("hidden"),false);
});
