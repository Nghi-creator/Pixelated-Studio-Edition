import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

type ExtraResource = {
  from: string;
  to: string;
  filter?: string[];
};

type DesktopPackageJson = {
  build: {
    asar: boolean;
    directories?: {
      output?: string;
    };
    extraResources?: ExtraResource[];
    files?: string[];
    protocols?: Array<{
      name: string;
      schemes: string[];
    }>;
    mac?: {
      artifactName?: string;
      icon?: string;
      notarize?: boolean;
      target?: string;
    };
    linux?: {
      artifactName?: string;
      target?: string;
    };
    win?: {
      artifactName?: string;
      target?: string;
    };
  };
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};

function readPackageJson(): DesktopPackageJson {
  const packageJsonPath = path.resolve(__dirname, "../../../package.json");
  return JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
}

describe("desktop package config", () => {
  it("keeps release artifacts outside the TypeScript output folder", () => {
    const packageJson = readPackageJson();

    assert.equal(packageJson.build.directories?.output, "release");
    assert.ok(packageJson.build.files?.includes("!release/**"));
    assert.ok(packageJson.build.files?.includes("!dist/**/*.test.js"));
    assert.ok(packageJson.build.files?.includes("!dist/scripts/**"));
    assert.ok(packageJson.build.files?.includes("!dist/mac{,/**/*}"));
    assert.ok(packageJson.build.files?.includes("!dist/mac-arm64{,/**/*}"));
  });

  it("archives app code while keeping runtime resources readable", () => {
    const packageJson = readPackageJson();
    const resources = packageJson.build.extraResources || [];
    const webResource = resources.find((resource) => resource.to === "web-dist");
    const engineResource = resources.find(
      (resource) => resource.to === "engine-runtime",
    );

    assert.equal(packageJson.build.asar, true);
    assert.equal(webResource, undefined);
    assert.equal(engineResource?.from, "../../engine/runtime");
    assert.ok(engineResource?.filter?.includes("!node_modules/**"));
    assert.ok(engineResource?.filter?.includes("!dist/**"));
    assert.ok(engineResource?.filter?.includes("!tests/**"));
    assert.ok(engineResource?.filter?.includes("!scripts/**"));
    assert.ok(engineResource?.filter?.includes("!README.md"));
    assert.ok(engineResource?.filter?.includes("!eslint.config.mjs"));
    assert.ok(engineResource?.filter?.includes("!**/*.pyc"));
  });

  it("uses the project icon asset for macOS packaging", () => {
    const packageJson = readPackageJson();

    assert.equal(packageJson.build.mac?.icon, "build/icon.png");
    assert.equal(packageJson.build.mac?.notarize, true);
  });

  it("keeps desktop release artifact names stable for direct downloads", () => {
    const packageJson = readPackageJson();

    assert.equal(
      packageJson.build.mac?.artifactName,
      "Pixelated-Studio-mac.${ext}",
    );
    assert.equal(
      packageJson.build.win?.artifactName,
      "Pixelated-Studio-windows.${ext}",
    );
    assert.equal(
      packageJson.build.linux?.artifactName,
      "Pixelated-Studio-linux.${ext}",
    );
  });

  it("defines native installer targets for every supported desktop OS", () => {
    const packageJson = readPackageJson();

    assert.equal(packageJson.build.mac?.target, "dmg");
    assert.equal(packageJson.build.win?.target, "nsis");
    assert.equal(packageJson.build.linux?.target, "AppImage");
    assert.match(packageJson.scripts?.["dist:ci"] || "", /electron-builder/);
    assert.match(packageJson.scripts?.["dist:ci"] || "", /smoke:release/);
    assert.match(
      packageJson.scripts?.["dist:ci:signed"] || "",
      /forceCodeSigning=true/,
    );
  });

  it("registers the browser-to-desktop launch protocol", () => {
    const packageJson = readPackageJson();

    assert.deepEqual(packageJson.build.protocols, [
      {
        name: "Open Pixelated Studio",
        schemes: ["pixelated-studio"],
      },
    ]);
  });

  it("validates native releases on macOS, Windows, and Ubuntu runners", () => {
    const workflowPath = path.resolve(
      __dirname,
      "../../../../../.github/workflows/desktop-release-validation.yml",
    );
    const workflow = fs.readFileSync(workflowPath, "utf8").replace(/\r\n/g, "\n");

    assert.match(workflow, /os: macos-15/);
    assert.match(workflow, /os: windows-latest/);
    assert.match(workflow, /os: ubuntu-latest/);
    assert.match(workflow, /npm run dist:ci --prefix apps\/desktop/);
    assert.match(workflow, /apps\/desktop\/release\/\*\.dmg/);
    assert.match(workflow, /apps\/desktop\/release\/\*\.exe/);
    assert.match(workflow, /apps\/desktop\/release\/\*\.AppImage/);
    assert.match(workflow, /release_tag:/);
    assert.match(workflow, /publish_release:\n(?: +[^\n]+\n)*? +default: false/);
    assert.match(workflow, /release_tag:\n(?: +[^\n]+\n)*? +default: ''/);
    assert.match(workflow, /publish-github-release:[\s\S]*?if: github.event_name == 'workflow_dispatch' && inputs.publish_release && inputs.release_tag != ''/);
    assert.match(workflow, /release_body_path:/);
    assert.match(workflow, /docs\/releases\/v1\.1\.0\.md/);
    assert.match(workflow, /allow_unsigned_release:\n(?: +[^\n]+\n)*? +default: false/);
    assert.match(workflow, /inputs\.release_draft == false && !inputs\.allow_unsigned_release/);
    assert.match(workflow, /\|\| inputs\.allow_unsigned_release \|\| runner\.os/);
    assert.match(workflow, /\[ "\$ALLOW_UNSIGNED_RELEASE" = "true" \]/);
    assert.match(workflow, /publish-github-release:/);
    assert.match(workflow, /actions\/download-artifact@[0-9a-f]{40}/);
    assert.match(workflow, /npm run dist:ci:signed --prefix apps\/desktop/);
    assert.match(workflow, /inputs\.release_draft == false/);
    assert.match(workflow, /xcrun stapler validate/);
    assert.match(workflow, /Get-AuthenticodeSignature/);
    assert.match(workflow, /actions\/attest@[0-9a-f]{40}/);
    assert.match(workflow, /sha256sum .*SHA256SUMS/);
    assert.match(workflow, /desktop-release-provenance\.sigstore\.json/);
    assert.match(workflow, /Refusing to overwrite public release/);
    assert.match(workflow, /--notes-file "\$RELEASE_BODY_PATH"/);
    assert.match(workflow, /--draft="\$RELEASE_DRAFT"/);
    assert.match(workflow, /gh release upload "\$RELEASE_TAG" "\$\{release_assets\[@\]\}" --clobber/);
    assert.match(workflow, /gh "\$\{args\[@\]\}"/);
  });

  it("ships the QR encoder used by the preload bridge", () => {
    const packageJson = readPackageJson();

    assert.equal(packageJson.dependencies?.qrcode, "^1.5.4");
  });

  it("keeps packaged preload sandbox-safe and renderer scripts browser-safe", () => {
    const mainPath = path.resolve(__dirname, "../../main.js");
    const preloadPath = path.resolve(__dirname, "../../preload.js");
    const rendererPath = path.resolve(__dirname, "../../renderer.js");
    const rendererHelperPaths = [
      "../../renderer/events.js",
      "../../renderer/lifecycle.js",
      "../../renderer/logs.js",
      "../../renderer/status.js",
    ];
    const main = fs.readFileSync(mainPath, "utf8");
    const preload = fs.readFileSync(preloadPath, "utf8");
    const renderer = fs.readFileSync(rendererPath, "utf8");

    assert.match(main, /sandbox:\s*true/);
    assert.match(main, /setWindowOpenHandler/);
    assert.match(main, /will-navigate/);
    assert.match(main, /requestSingleInstanceLock/);
    assert.match(main, /setAsDefaultProtocolClient/);
    assert.match(main, /second-instance/);
    assert.match(main, /open-url/);
    assert.doesNotMatch(preload, /require\("\.\/main\/companion\/qr"\)/);
    assert.match(preload, /ipcRenderer\.invoke|electron_1\.ipcRenderer\.invoke/);
    assert.doesNotMatch(renderer, /\bexports\b/);

    for (const helperPath of rendererHelperPaths) {
      const rendererHelper = fs.readFileSync(
        path.resolve(__dirname, helperPath),
        "utf8",
      );
      assert.doesNotMatch(rendererHelper, /\bexports\b/);
      assert.doesNotMatch(rendererHelper, /\.innerHTML\s*[+]?=/);
    }

    const rendererLogs = fs.readFileSync(
      path.resolve(__dirname, "../../renderer/logs.js"),
      "utf8",
    );
    assert.match(rendererLogs, /createTextNode/);
  });

  it("keeps engine unit-test modules independent from the Electron binary", () => {
    const modulePaths = [
      "../../main/engine/controller.js",
      "../../main/engine/workflows/recoveryWorkflow.js",
      "../../main/runtime/config.js",
    ];

    for (const modulePath of modulePaths) {
      const source = fs.readFileSync(path.resolve(__dirname, modulePath), "utf8");
      assert.doesNotMatch(source, /require\(["']electron["']\)/);
    }
  });

  it("ships local renderer styles under a restrictive content policy", () => {
    const packageJson = readPackageJson();
    const indexPath = path.resolve(__dirname, "../../../index.html");
    const index = fs.readFileSync(indexPath, "utf8");

    assert.ok(packageJson.build.files?.includes("styles.css"));
    assert.match(packageJson.scripts?.build || "", /build:styles/);
    assert.ok(index.includes("Content-Security-Policy"));
    assert.ok(index.includes("script-src 'self'"));
    assert.ok(index.includes('href="./styles.css"'));
    assert.equal(index.includes("cdn.tailwindcss.com"), false);
  });

  it("ships the image build recovery bridge and renderer action states", () => {
    const preloadPath = path.resolve(__dirname, "../../preload.js");
    const eventsPath = path.resolve(__dirname, "../../renderer/events.js");
    const recoveryPath = path.resolve(__dirname, "../../renderer/recovery.js");
    const preload = fs.readFileSync(preloadPath, "utf8");
    const events = fs.readFileSync(eventsPath, "utf8");
    const recovery = fs.readFileSync(recoveryPath, "utf8");

    assert.match(preload, /buildEngineImage/);
    assert.match(preload, /build-engine-image/);
    assert.match(preload, /onEngineImageRecovery/);
    assert.match(preload, /engine-image-recovery/);
    assert.match(preload, /onEngineImageBuildStarted/);
    assert.match(preload, /engine-image-build-started/);
    assert.match(preload, /onEngineImageBuildReady/);
    assert.match(preload, /engine-image-build-ready/);

    assert.match(recovery, /createImageRecoveryActionState/);
    assert.match(recovery, /Build image & retry/);
    assert.match(recovery, /Building\.\.\./);
    assert.match(recovery, /function setImageRecoveryVisible/);
    assert.match(recovery, /setImageBuildPending\(true\)/);
    assert.match(events, /recovery\.setImageRecoveryVisible\(true, payload\)/);
    assert.match(events, /recovery\.setImageRecoveryVisible\(false\)/);
  });

  it("runs the packaged release smoke as part of npm run dist", () => {
    const packageJson = readPackageJson();

    assert.match(packageJson.scripts?.["smoke:release"] || "", /releaseSmoke\.js/);
    assert.match(packageJson.scripts?.dist || "", /npm run smoke:release/);
    assert.doesNotMatch(packageJson.scripts?.dist || "", /prepare:web/);
  });

  it("allows hosted, local development, and companion web origins for the engine", () => {
    const configPath = path.resolve(__dirname, "../../main/runtime/config.js");
    const startupWorkflowPath = path.resolve(
      __dirname,
      "../../main/engine/workflows/startupWorkflow.js",
    );
    const dockerCommandsPath = path.resolve(__dirname, "../../main/docker/commands.js");
    const engineLaunchPath = path.resolve(__dirname, "../../main/engine/launch.js");
    const config = fs.readFileSync(configPath, "utf8");
    const startupWorkflow = fs.readFileSync(startupWorkflowPath, "utf8");
    const dockerCommands = fs.readFileSync(dockerCommandsPath, "utf8");
    const engineLaunch = fs.readFileSync(engineLaunchPath, "utf8");

    assert.match(config, /https:\/\/pixelated-studio-edition\.vercel\.app/);
    assert.match(config, /PIXELATED_WEB_URL/);
    assert.match(config, /http:\/\/localhost:5173/);
    assert.match(config, /http:\/\/127\.0\.0\.1:5173/);
    assert.match(engineLaunch, /engineAllowedOrigins|engine_allowed_origins/);
    assert.match(startupWorkflow, /companionUrls|companion_urls/);
    assert.match(dockerCommands, /PIXELATED_COMPANION_URLS/);
    assert.match(dockerCommands, /PIXELATED_ALLOWED_ORIGINS/);
  });

  it("runs Docker through argument arrays instead of shell command strings", () => {
    const dockerPath = path.resolve(__dirname, "../../main/docker/client.js");
    const controllerPath = path.resolve(__dirname, "../../main/engine/controller.js");
    const docker = fs.readFileSync(dockerPath, "utf8");
    const controller = fs.readFileSync(controllerPath, "utf8");

    assert.doesNotMatch(docker, /\bexec\(/);
    assert.doesNotMatch(controller, /\bexec\(/);
    assert.match(docker, /execFile|spawn/);
  });
});
