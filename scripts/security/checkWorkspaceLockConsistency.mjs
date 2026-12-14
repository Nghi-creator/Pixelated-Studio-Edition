import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const repositoryRoot = process.cwd();
const rootLock = readJson("package-lock.json");
const rootPackage = readJson("package.json");

function readJson(relativePath) {
  return JSON.parse(
    fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8"),
  );
}

function declaredDependencies(packageJson) {
  return Object.keys({
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
    ...packageJson.optionalDependencies,
  }).sort();
}

function resolvedVersion(lock, packagePathCandidates) {
  for (const packagePath of packagePathCandidates) {
    const version = lock.packages?.[packagePath]?.version;
    if (version) return version;
  }
  return null;
}

const failures = [];

// npm forwards override rules across workspace links only when a rule names a
// direct dependency. Keep this parent rule so the transitive rules reach all
// four workspaces, which each directly depend on typescript-eslint.
const minimatchSelector = "minimatch@>=7.0.0 <11.0.13";
if (!rootPackage.overrides?.[minimatchSelector] ||
    rootPackage.overrides?.["typescript-eslint"]?.[minimatchSelector] !==
      rootPackage.overrides[minimatchSelector]) {
  failures.push("root: explicit typescript-eslint security override must match minimatch");
}

for (const workspace of rootPackage.workspaces || []) {
  const workspacePackage = readJson(`${workspace}/package.json`);
  const workspaceLock = readJson(`${workspace}/package-lock.json`);

  for (const selector of ["minimatch@>=7.0.0 <11.0.13", "glob@>=9.0.0 <=14.0.1"]) {
    const expected = rootPackage.overrides?.[selector];
    if (!expected || workspacePackage.overrides?.[selector] !== expected) {
      failures.push(`${workspace}: security override ${selector} must match the root package`);
    }
  }

  for (const dependency of declaredDependencies(workspacePackage)) {
    const rootVersion = resolvedVersion(rootLock, [
      `${workspace}/node_modules/${dependency}`,
      `node_modules/${dependency}`,
    ]);
    const workspaceVersion = resolvedVersion(workspaceLock, [
      `node_modules/${dependency}`,
    ]);

    if (!rootVersion || !workspaceVersion) {
      failures.push(
        `${workspace}: ${dependency} is missing from ${!rootVersion ? "the root" : "the workspace"} lockfile`,
      );
      continue;
    }

    if (rootVersion !== workspaceVersion) {
      failures.push(
        `${workspace}: ${dependency} resolves to ${rootVersion} in the root lockfile and ${workspaceVersion} in the workspace lockfile`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error("Workspace lockfiles are inconsistent:\n");
  for (const failure of failures) console.error(`- ${failure}`);
  console.error(
    "\nRegenerate the root and package-local lockfiles together before committing.",
  );
  process.exitCode = 1;
} else {
  console.log("Workspace direct dependency resolutions are consistent.");
}
