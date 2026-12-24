import { ArrowLeft, FlaskConical, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useGameMetadata } from "../../player/hooks/data/useGameMetadata";
import { beginAutomaticResearchPlan, beginAutomaticResearchSequence, cancelAutomaticResearchSequence } from "../run/automaticResearchExport";
import { connectNativeResearchDestination, parseNativeResearchLaunch } from "../run/nativeResearchDestination";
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
  const startRun = () => launchRun(config);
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
      const runConfig = beginAutomaticResearchSequence(config, repeatCount, directory);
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
            <p className="mt-3 max-w-2xl text-sm leading-6 text-gray-300">
              Configure a reproducible run. The player waits for a connected,
              visible stream, performs the warm-up and records automatically.
            </p>
          </div>
        </div>

        <ResearchRunSetupForm
          config={config}
          errors={errors}
          onChange={(nextConfig) => {
            setConfig(nextConfig);
            setErrors([]);
          }}
          onSubmit={startRun}
        />

        <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
          <label className="text-sm font-semibold text-gray-200">
            Automatic normal runs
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
            {choosingDirectory ? "Selecting folder…" : "Run and save automatically (normal pilot)"}
          </button>
          <button
            disabled={choosingDirectory}
            className="inline-flex items-center gap-2 rounded-lg border border-synth-action-hover bg-synth-action px-5 py-2.5 font-bold text-white transition-colors hover:brightness-110"
            onClick={startRun}
            type="button"
          >
            <Play aria-hidden="true" className="h-5 w-5 fill-current" />
            Open research player
          </button>
        </div>
      </section>
    </div>
  );
}
