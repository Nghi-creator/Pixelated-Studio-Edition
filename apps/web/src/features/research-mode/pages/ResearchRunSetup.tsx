import { ArrowLeft, ChevronDown, FlaskConical, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useGameMetadata } from "../../player/hooks/data/useGameMetadata";
import { beginAutomaticResearchPlan, beginAutomaticResearchSequence, cancelAutomaticResearchSequence } from "../run/automaticResearchExport";
import { connectNativeResearchDestination, parseNativeResearchLaunch, connectNativeCasePicker, parseNativeCasePicker, NATIVE_RESEARCH_CASES, type NativeCaseId, type NativeCaseAvailability } from "../run/nativeResearchDestination";
import { ResearchRunSetupForm } from "../components/ResearchRunSetupForm";
import { getResearchPlayerDestination } from "../navigation/researchRoutes";
import {
  createDefaultResearchRunConfig,
  freshIndependentResearchRun,
  validateResearchRunConfig,
} from "../run/researchRunConfig";
import {
  readActiveResearchRun,
  writeActiveResearchRun,
} from "../run/researchRunConfigStorage";

export default function ResearchRunSetup() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const requestedCount = Number(searchParams.get("repeat") || "1");
  const [repeatCount, setRepeatCount] = useState(Number.isInteger(requestedCount) && requestedCount >= 1 && requestedCount <= 8 ? requestedCount : 1);
  const { gameTitle } = useGameMetadata(id);
  const [config, setConfig] = useState(() =>
    freshIndependentResearchRun(readActiveResearchRun(window.sessionStorage, id) ||
    createDefaultResearchRunConfig(id)),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [selectedCase,setSelectedCase]=useState<NativeCaseId>("normal_playback");
  const [availability,setAvailability]=useState<NativeCaseAvailability[]>([]);
  const [picker,setPicker]=useState<ReturnType<typeof connectNativeCasePicker> | null>(null);
  const [startingCase,setStartingCase]=useState(false);
  const pickerStarted=useRef(false);
  const selected=NATIVE_RESEARCH_CASES.find(item=>item.id===selectedCase)!;
  const selectedAvailability=availability.find(item=>item.condition===selectedCase);
  useEffect(()=>{
    const capability=parseNativeCasePicker(location.hash,location.search);
    if(!capability||pickerStarted.current)return;
    pickerStarted.current=true;
    window.history.replaceState(window.history.state,"",location.pathname+location.search);
    void Promise.resolve().then(async()=>{
      const connected=connectNativeCasePicker(capability,id);
      const cases=await connected.list();
      setAvailability(cases);setPicker(connected);
      const first=cases.find(item=>item.available);
      if(first)setSelectedCase(first.condition);
    }).catch(()=>setErrors(["Local research case selector did not connect. No capture started."]));
  },[location.hash,location.search,location.pathname,id]);
  const launchSelectedCase=async()=>{
    if(!picker||!selectedAvailability?.available||startingCase)return;
    setStartingCase(true);setErrors([]);
    try{window.location.replace(await picker.select(selectedCase));}
    catch{setErrors(["The selected actuator is not ready. No capture started."]);setStartingCase(false);}
  };

  const [choosingDirectory, setChoosingDirectory] = useState(false);
  const launchRun = (runConfig: typeof config) => {
    const validationErrors = validateResearchRunConfig(runConfig);
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }
    if (!writeActiveResearchRun(window.sessionStorage, runConfig)) {
      setErrors([
        "The browser could not save this run configuration for the player.",
      ]);
      return;
    }
    navigate(getResearchPlayerDestination(id), {
      state: {
        backRoute: `/research/games/${id}/setup`,
        backText: "Back to Research Setup",
      },
    });
    return true;
  };
  const startRun = () => { if(!picker && selectedCase==="normal_playback") launchRun({...config,phase:"healthy"}); };
  const nativeStarted = useRef(false);
  useEffect(() => {
    const request = parseNativeResearchLaunch(location.hash, location.search);
    if (!request || nativeStarted.current) return;
    nativeStarted.current = true;
    // This capability exists only in the CLI-opened tab. Keep it out of
    // server requests and browser history, and never log it.
    window.history.replaceState(window.history.state, "", location.pathname + location.search);
    setChoosingDirectory(true);
    void connectNativeResearchDestination(request).then(({ destination, repeat, game, runs }) => {
      if (game !== id || repeat !== repeatCount) throw new Error("Local command plan does not match this setup.");
      const runConfig = beginAutomaticResearchPlan(config, runs, destination);
      if (!launchRun(runConfig)) cancelAutomaticResearchSequence(runConfig.runId);
    }).catch(() => setErrors(["Command automation could not connect to the local receiver. No capture started."]))
      .finally(() => setChoosingDirectory(false));
    // Each launch is a one-shot browser capability, not a reactive form effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash, location.search]);
  const startAutomaticRun = async () => {
    const pick = (window as Window & { showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!pick) {
      setErrors(["Automatic export requires a browser supporting local directory selection, such as Chrome."]);
      return;
    }
    if (!Number.isInteger(repeatCount) || repeatCount < 1 || repeatCount > 8) {
      setErrors(["Choose 1–8 normal-playback runs."]);
      return;
    }
    let runId: string | undefined;
    setChoosingDirectory(true);
    try {
      const directory = await pick.call(window, { mode: "readwrite" });
      const runConfig = beginAutomaticResearchSequence({...config,phase:"healthy"}, repeatCount, directory);
      runId = runConfig.runId;
      if (!launchRun(runConfig)) cancelAutomaticResearchSequence(runId);
    } catch (error) {
      if (runId) cancelAutomaticResearchSequence(runId);
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setErrors(["Could not prepare the automatic sequence. No capture started."]);
      }
    } finally { setChoosingDirectory(false); }
  };

  return (
    <div className="mx-auto min-h-[calc(100vh-4rem)] w-full max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
      <button
        className="mb-3 inline-flex items-center gap-2 text-gray-400 transition-colors hover:text-white"
        onClick={() => navigate("/home")}
        type="button"
      >
        <ArrowLeft aria-hidden="true" className="h-5 w-5" />
        Back to Cloud Library
      </button>

      <section className="rounded-lg border border-synth-border bg-synth-surface p-6 shadow-panel sm:p-8">
        <div className="flex items-start gap-4">
          <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-synth-action-hover bg-synth-action text-white">
            <FlaskConical aria-hidden="true" className="h-6 w-6" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-synth-secondary">
              Research run setup
            </p>
            <h1 className="mt-1 text-3xl font-extrabold text-white">
              {gameTitle || "Loading game…"}
            </h1>
          </div>
        </div>

        <ResearchRunSetupForm
          caseSelector={<>
        <fieldset className="rounded-lg border border-synth-border bg-synth-bg/40 p-4">
          <legend className="px-2 text-xs font-bold uppercase tracking-[0.16em] text-synth-secondary">Experiment case</legend>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <label className="min-w-0 flex-1 text-sm font-semibold text-white">
              Research case
              <div className="relative mt-2">
                <select aria-label="Research case" className="h-11 w-full appearance-none rounded-lg border border-synth-border bg-synth-bg pl-3 pr-12 text-white" value={selectedCase} disabled={startingCase||choosingDirectory}
                  onChange={event=>{
                    const condition=NATIVE_RESEARCH_CASES.find(item=>item.id===event.target.value);
                    if(condition){setSelectedCase(condition.id);setErrors([]);}
                  }}>
                  {NATIVE_RESEARCH_CASES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
                <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-200" />
              </div>
            </label>
            <div className="flex-1 text-sm leading-6 text-gray-300 sm:pt-6">
              {selected.description}
              <p className={selectedAvailability?.available?"mt-1 text-emerald-300":"mt-1 text-amber-300"} aria-live="polite">
                {picker?selectedAvailability?.reason||"Actuator unavailable.":"Connect the local research runner to activate a verified fault."}
              </p>
            </div>
          </div>
          {picker ? <div className="mt-4 flex flex-wrap gap-3"><button type="button" onClick={()=>void launchSelectedCase()} disabled={!selectedAvailability?.available||startingCase||choosingDirectory} className="rounded-lg bg-synth-action px-5 py-2.5 font-bold text-white disabled:opacity-50">
            {startingCase?"Preparing selected actuator…":"Run selected case"}
          </button><button type="button" disabled={startingCase} onClick={()=>void picker.list().then(setAvailability).catch(()=>setErrors(["Local case runner is no longer connected."]))} className="rounded-lg border border-synth-border px-4 py-2.5 text-sm font-semibold text-gray-200">Refresh readiness</button></div> : <details className="mt-3 text-sm text-gray-400">
            <summary className="cursor-pointer font-medium text-gray-300">Connect the local case runner</summary>
            <p className="mt-2">Start this command from the Pixelated checkout. The research setup will open with the available verified actuators.</p>
            <code className="mt-2 block break-all rounded-md bg-synth-surface p-3 text-xs text-gray-200">npm run research:native -- --url http://127.0.0.1:5173 --game {id} --choose --execute</code>
          </details>}
        </fieldset>
        {picker && <p className="mt-4 text-sm text-gray-400">Qualification uses the fixed research protocol below. Configuration remains visible for review.</p>}
          </>}
          showPhase={false}
          locked={Boolean(picker)}
          config={picker?{...config,phase:selectedCase==="normal_playback"?"healthy":"degraded",warmupDurationMs:15000,recordingDurationMs:60000,streamProfileId:"balanced",audioMuted:true,audioVolume:0,scenario:"localhost",networkType:"Localhost"}:config}
          errors={errors}
          onChange={(nextConfig) => {
            setConfig(nextConfig);
            setErrors([]);
          }}
          onSubmit={startRun}
        />

        {!picker && selectedCase==="normal_playback" && <><div className="mt-6 flex flex-wrap items-end justify-between gap-3">
          <label className="text-sm font-semibold text-gray-200">
            Manual diagnostic runs
            <input aria-label="Automatic normal runs" className="ml-3 w-20 rounded-md border border-synth-border bg-synth-bg p-2 text-white" type="number" min="1" max="8" step="1" value={repeatCount} disabled={choosingDirectory} onChange={(event) => setRepeatCount(Number(event.target.value))} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap justify-end gap-3">
          <button
            className="rounded-lg border border-synth-border bg-synth-bg px-5 py-2.5 font-semibold text-white transition-colors hover:bg-synth-elevated"
            onClick={() => navigate("/home")}
            type="button"
          >
            Cancel
          </button>
          <button
            className="rounded-lg border border-synth-border bg-synth-bg px-5 py-2.5 font-semibold text-white disabled:opacity-50"
            disabled={choosingDirectory}
            onClick={() => void startAutomaticRun()}
            type="button"
          >
            {choosingDirectory ? "Selecting folder…" : "Save manual diagnostic run"}
          </button>
          <button
            disabled={choosingDirectory}
            className="inline-flex items-center gap-2 rounded-lg border border-synth-action-hover bg-synth-action px-5 py-2.5 font-bold text-white transition-colors hover:brightness-110"
            onClick={startRun}
            type="button"
          >
            <Play aria-hidden="true" className="h-5 w-5 fill-current" />
            Open manual player
          </button>
        </div></>}
      </section>
    </div>
  );
}
