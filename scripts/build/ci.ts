/**
 * CI integration: collapsible log groups, environment dump, Buildkite
 * annotations on build failure.
 *
 * Thin layer over `scripts/buildkite.ts`, which the test runner and the
 * pipeline generator use too, so CI logs and annotations look the same
 * whichever of them wrote them.
 */

import { execFile, spawn as nodeSpawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  getBranch,
  getReleaseVersion,
  isBuildkite,
  markBuildkiteStepReported,
  releaseBranchVersion,
  reportAnnotationToBuildkite,
} from "../buildkite.ts";
import { formatAnnotationToHtml, parseAnnotations } from "./annotations.ts";
import { bunExeName, shouldStrip, type BunOutput } from "./bun.ts";
import type { Config } from "./config.ts";
import { webkitAotFile, webkitJSCPath, webkitTestAotPath, webkitTestFFIPath } from "./deps/webkit.ts";
import { BuildError } from "./error.ts";
import { crossFeaturesJson } from "./features-json.ts";
import { linkerMapOutputs, orderFilePath, usesOrderFile } from "./flags.ts";

interface SpawnAnnotatedOptions {
  /** Working directory for the subprocess. */
  cwd?: string;
  /** Label for duration printing (defaults to basename of command). */
  label?: string;
  /** Environment variables for the subprocess. */
  env?: NodeJS.ProcessEnv;
}

/**
 * Spawn a subprocess with CI output handling. Only call this in CI —
 * locally use plain spawnSync for zero-overhead no-ops.
 *
 * Tees stdout/stderr to the terminal AND a buffer. On non-zero exit,
 * parses the buffer for compiler errors (rustc/clang/cmake) and posts each
 * as a Buildkite annotation. If nothing parseable is found, posts a generic
 * "build failed" annotation with the full output. Prints duration at end.
 *
 * Exits the process with the subprocess's exit code on failure.
 * Returns only on success.
 */
export async function spawnWithAnnotations(
  command: string,
  args: string[],
  opts: SpawnAnnotatedOptions = {},
): Promise<void> {
  const label = opts.label ?? command;

  const child = nodeSpawn(command, args, {
    stdio: "pipe",
    cwd: opts.cwd,
    env: opts.env,
  });

  // Kill child on parent signals so ninja doesn't linger.
  let killedManually = false;
  const onKill = () => {
    if (!child.killed) {
      killedManually = true;
      child.kill();
    }
  };
  if (process.platform !== "win32") {
    process.once("beforeExit", onKill);
    process.once("SIGINT", onKill);
    process.once("SIGTERM", onKill);
  }
  const clearOnKill = () => {
    process.off("beforeExit", onKill);
    process.off("SIGINT", onKill);
    process.off("SIGTERM", onKill);
  };

  const start = Date.now();
  let buffer = "";

  // Tee: write to terminal live AND buffer for later annotation parsing.
  const stdout = new Promise<void>(resolve => {
    child.stdout!.on("end", resolve);
    child.stdout!.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      process.stdout.write(chunk);
    });
  });
  const stderr = new Promise<void>(resolve => {
    child.stderr!.on("end", resolve);
    child.stderr!.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      process.stderr.write(chunk);
    });
  });

  const { exitCode, signalCode, error } = await new Promise<{
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
    error?: Error;
  }>(resolve => {
    child.on("error", error => {
      clearOnKill();
      resolve({ exitCode: null, signalCode: null, error });
    });
    child.on("exit", (exitCode, signalCode) => {
      clearOnKill();
      resolve({ exitCode, signalCode });
    });
  });

  await Promise.all([stdout, stderr]);

  const elapsed = Date.now() - start;
  const elapsedStr =
    elapsed > 60000 ? `${(elapsed / 60000).toFixed(2)} minutes` : `${(elapsed / 1000).toFixed(2)} seconds`;
  console.log(`${label} took ${elapsedStr}`);

  if (error) {
    console.error(`Failed to spawn ${command}: ${error.message}`);
    process.exit(127);
  }

  if (exitCode === 0) return;

  // ─── Failure: report annotations to Buildkite ───
  if (isBuildkite) {
    let annotated = false;
    try {
      // In piped mode, ninja prints ALL command output including successful
      // jobs — so the buffer contains dep cmake deprecation warnings from
      // vendored CMakeLists.txt we don't control. Keep dep errors (broken
      // compiler, bad flags) since those are actionable; drop dep warnings.
      const annotatable = buffer
        .split("\n")
        .filter(line => !/^\[[\w-]+\]\s+CMake (Deprecation )?Warning/i.test(line.replace(/\x1b\[[0-9;]*m/g, "")))
        .join("\n");
      const { annotations } = parseAnnotations(annotatable);
      for (const ann of annotations) {
        reportAnnotationToBuildkite({
          priority: 10,
          label: ann.title,
          content: formatAnnotationToHtml(ann),
        });
        annotated = true;
      }
    } catch (err) {
      console.error("Failed to parse annotations:", err);
    }

    // Nothing matched the compiler-error regexes → post a generic annotation
    // with the full buffered output so there's still a PR-visible signal.
    if (!annotated) {
      const content = formatAnnotationToHtml({
        filename: relative(process.cwd(), fileURLToPath(import.meta.url)),
        title: "build failed",
        content: buffer,
        source: "build",
        level: "error",
      });
      reportAnnotationToBuildkite({
        priority: 10,
        label: "build failed",
        content,
      });
    }
  }

  if (signalCode) {
    if (!killedManually) console.error(`Command killed: ${signalCode}`);
  } else {
    console.error(`Command exited: code ${exitCode}`);
  }

  markBuildkiteStepReported();
  process.exit(exitCode ?? 1);
}

/**
 * Upload via buildkite-agent. Semicolon-joined single arg — the agent
 * splits on ";" by default (--delimiter flag, Value: ";"). Second
 * positional arg is interpreted as upload DESTINATION, not another path.
 */
function upload(paths: string[], cwd: string): void {
  if (paths.length === 0) return;
  run(["buildkite-agent", "artifact", "upload", paths.join(";")], cwd);
}

/**
 * The timings chart's file: `timings.html`, or under Buildkite a name with the step's key in it. Every build step of
 * a build uploads its own, and the key is what tells them apart (two steps can share a target and a mode:
 * `linux-x64` and `linux-x64-asan`).
 */
export function timingsChartName(): string {
  return isBuildkite ? chartOfStep(process.env.BUILDKITE_STEP_KEY!) : "timings.html";
}

const chartOfStep = (stepKey: string): string => `timings-${stepKey}.html`;

/**
 * Put a build step's timings chart where someone looking at the build finds it: uploaded as an artifact, which
 * Buildkite serves as a page, and linked from the build page, in one annotation that folds away.
 *
 * Every build step has a chart and no step runs after them all, so each writes the whole annotation: it records its
 * chart in the build's meta-data and lists every chart recorded so far. Two steps finishing together can each list
 * the charts it saw, and the later write may be the one that saw fewer; so a step looks again after writing and
 * writes again if the list grew. The last write of all was then checked against a list that had every chart.
 */
export function publishTimings(cfg: Config, chart: string): void {
  // The link resolves only once the artifact exists.
  upload([relative(cfg.buildDir, chart)], cfg.buildDir);
  run(
    ["buildkite-agent", "meta-data", "set", `${TIMINGS_META_DATA}${process.env.BUILDKITE_STEP_KEY}`, "1"],
    cfg.buildDir,
  );
  const recorded = (): string[] => {
    const keys = spawnSync("buildkite-agent", ["meta-data", "keys"], { encoding: "utf8" });
    if (keys.status !== 0) throw new BuildError(`buildkite-agent meta-data keys exited with code ${keys.status}`);
    const all = keys.stdout.split("\n").map(k => k.trim());
    return all
      .filter(k => k.startsWith(TIMINGS_META_DATA))
      .map(k => k.slice(TIMINGS_META_DATA.length))
      .sort();
  };
  for (let written: string[] = [], steps = recorded(); steps.join() !== written.join(); steps = recorded()) {
    const links = steps.map(step => `<li><a href="artifact://${chartOfStep(step)}">${step}</a></li>`);
    reportAnnotationToBuildkite({
      style: "info",
      priority: 1,
      label: "build timings",
      append: false,
      content: `<details>\n<summary>⏱️ Build timings</summary>\n<ul>\n${links.join("\n")}\n</ul>\n</details>\n`,
    });
    written = steps;
  }
}

/** The build's meta-data key of a step that uploaded a timings chart, before the step's key. */
const TIMINGS_META_DATA = "timings:";

// ───────────────────────────────────────────────────────────────────────────
// Post-link: features.json + packaging + upload
//
// The zip contract (matching cmake's BuildBun.cmake packaging — test steps
// download these by exact name):
//
//   ${bunTriplet}-profile.zip   (plain release)
//     └── ${bunTriplet}-profile/
//           ├── bun-profile[.exe]
//           ├── features.json
//           ├── bun-profile.linker-map   (linkerMapOutputs: release, non-asan)
//           ├── bun-profile.map          (windows; with the above, what the
//           │                             trace-order step resolves addresses with)
//           ├── linker.order             (the order file this binary was linked with, if any)
//           ├── bun-profile.trim/        (what the trimmable link found: entry points, requires, groups, retained-by)
//           ├── bun-profile.pdb          (windows)
//           └── bun-profile.dSYM         (mac)
//
//   ${bunTriplet}.zip           (stripped, plain release only)
//     └── ${bunTriplet}/
//           └── bun[.exe]
//
//   ${bunTriplet}-asan.zip      (asan — single zip, no strip)
//     └── ${bunTriplet}-asan/
//           ├── bun-asan
//           └── features.json
//
//   test-tools-${bunTriplet}[-asan].zip   (in no release)
//     └── ${bunTriplet}-profile/ or -asan/   (so it unpacks beside that Bun)
//           ├── testFFI[.exe]            (WebKit FFI test binary, when shipped)
//           ├── jsc[.exe]                (WebKit's shell, with this bun's table of built-ins where the tarball has its objects)
//           ├── testaot[.exe]            (the engine's AoT test program, likewise)
//           ├── aot-tests/               (its IR tests: WebKit's Source/JavaScriptCore/aot/tests)
//           ├── aot-engine/              (the engine's generators and its schema, for the tests that import them)
//           └── aot_builtin_table.json   (the table of built-ins this Bun was built with: test/aot/generate.ts writes programs from it)
//
// bunTriplet = bun-${os}-${arch}[-musl][-baseline]
//
// Test steps (runner.node.ts) download '**' from build-bun and pick any
// bun*.zip; baseline-verification step downloads ${triplet}.zip specifically
// and expects ${triplet}/bun inside.
// ───────────────────────────────────────────────────────────────────────────

/**
 * Base triplet (bun-os-arch[-musl][-hardened][-baseline]). Variant suffix (-profile,
 * -asan) is added by the caller. Matches ci.ts getTargetTriplet() and
 * cmake's bunTriplet — any drift breaks test-step downloads.
 */
export function computeBunTriplet(cfg: Config): string {
  let t = `bun-${cfg.os}-${cfg.arch}`;
  if (cfg.abi === "musl") t += "-musl";
  if (cfg.abi === "android") t += "-android";
  // The release fetches its files by name, and CI builds a hardened Bun beside the one that ships.
  if (cfg.hardened) t += "-hardened";
  // No `-baseline` suffix: x64 is always baseline and the historical
  // `-baseline` names are published as release-side aliases.
  return t;
}

/**
 * Post-link packaging and upload for the modes that link in CI. Runs
 * AFTER ninja succeeds — at that point bun-profile (and stripped bun) exist.
 *
 * Generates features.json, packages into zips,
 * uploads. Contract with test steps: see block comment above.
 */
export function packageAndUpload(cfg: Config, output: BunOutput): void {
  if (!isBuildkite) return;

  const exe = output.exe;

  const buildDir = cfg.buildDir;
  const exeName = bunExeName(cfg); // bun-profile, bun-asan, etc.
  const bunTriplet = computeBunTriplet(cfg);

  // ─── features.json ───
  // Run the built bun with features.ts to dump its feature flags.
  // Binaries that can't run on this host: every field is a build-time
  // constant, so generate the same payload host-side instead (the feature
  // list is parsed out of src/analytics/lib.rs; see features-json.ts).
  if (!cfg.canRunOnHost) {
    console.log("Generating features.json (host-side; cross-compiled binary cannot run here)...");
    writeFileSync(resolve(buildDir, "features.json"), crossFeaturesJson(cfg));
  } else {
    console.log("Generating features.json...");
    run([exe, resolve(cfg.cwd, "scripts", "features.ts")], buildDir, {
      BUN_GARBAGE_COLLECTOR_LEVEL: "1",
      BUN_DEBUG_QUIET_LOGS: "1",
      BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
    });
  }

  const zipPaths: string[] = [];

  // ─── Profile/variant zip ───
  // cmake's bunPath: string(REPLACE bun ${bunTriplet} bunPath ${bun})
  // where ${bun} is the target name (bun-profile, bun-asan, ...).
  // Result: bun-linux-x64-profile, bun-linux-x64-asan, etc.
  const bunPath = exeName.replace(/^bun/, bunTriplet);
  const files: string[] = [basename(exe), "features.json"];
  const testTools: string[] = [];
  for (const program of [webkitTestFFIPath(cfg), webkitJSCPath(cfg), webkitTestAotPath(cfg)]) {
    if (existsSync(program)) {
      chmodSync(program, 0o755);
      testTools.push(program);
    }
  }
  const engineTests = webkitAotFile(cfg, "tests");
  if (existsSync(engineTests)) {
    // makeZip names an entry by its base name, and this folder's is `tests`.
    const staged = resolve(buildDir, "aot-tests");
    rmSync(staged, { recursive: true, force: true });
    cpSync(engineTests, staged, { recursive: true });
    testTools.push("aot-tests");
  }
  // What src/codegen/engine-directory.ts looks for: tests import the generators, which are files of the engine.
  const engineDirectory = webkitAotFile(cfg, "directory");
  if (existsSync(join(engineDirectory, "builtins", "generator"))) {
    const staged = resolve(buildDir, "aot-engine");
    rmSync(staged, { recursive: true, force: true });
    for (const part of [
      ["builtins", "generator"],
      ["ir", "generator"],
      ["ir", "schema"],
      ["ir", "AOTSchema.def"],
    ]) {
      cpSync(join(engineDirectory, ...part), join(staged, ...part), { recursive: true });
    }
    // What the engine was compiled with, where a prebuilt WebKit has it.
    const compiledWith = webkitAotFile(cfg, "builtins-generated");
    for (const name of readdirSync(compiledWith).filter(name => name.startsWith("AOTBuiltin"))) {
      cpSync(join(compiledWith, name), join(staged, "builtins", "generated", name));
    }
    testTools.push("aot-engine");
  }
  const builtinTable = resolve(cfg.codegenDir, "aot_builtin_table.json");
  if (existsSync(builtinTable)) testTools.push(builtinTable);
  // Debug symbols / linker map — platform-specific extras.
  if (cfg.windows) {
    files.push(`${exeName}.pdb`);
  } else if (cfg.darwin) {
    files.push(`${exeName}.dSYM`);
  }
  // Linker map(s). On windows they are also what the trace-order step
  // (.buildkite/ci.ts) resolves traced addresses against, the PE itself
  // having no symbol table, so without them that step has nothing to work from.
  files.push(...linkerMapOutputs(cfg).map(map => basename(map)));
  // The symbol ordering file this binary was linked with, next to the linker
  // map. Skip the seeded placeholder — it has no functions in it.
  const hasOrderFile = usesOrderFile(cfg) && orderFileFunctionCount(cfg) > 0;
  if (hasOrderFile) {
    files.push(basename(orderFilePath(cfg)));
  }
  if (cfg.trimmable) files.push(`${basename(exe)}.trim`);
  zipPaths.push(makeZip(cfg, bunPath, files));
  // runner.node.ts takes any bun*.zip for a Bun, and bun-pr any zip with "profile" in its name.
  const testToolsZip = `test-tools-${bunPath.replace("-profile", "")}.zip`;
  if (testTools.length) zipPaths.push(makeZip(cfg, bunPath, testTools, testToolsZip));

  // ─── Stripped zip ───
  // Only for plain release (shouldStrip). Just the stripped `bun` binary.
  // cmake: bunStripPath = string(REPLACE bun ${bunTriplet} bunStripPath bun) = bunTriplet.
  if (shouldStrip(cfg) && output.strippedExe !== undefined) {
    zipPaths.push(makeZip(cfg, bunTriplet, [basename(output.strippedExe)]));
    const bytes = statSync(output.strippedExe).size;
    run(["buildkite-agent", "meta-data", "set", `binary-size:${bunTriplet}`, String(bytes)], buildDir);
  }

  // ─── Upload ───
  console.log(`Uploading ${zipPaths.length} zips...`);
  upload(zipPaths, buildDir);
}

/**
 * Create a zip at buildDir/${zip} containing ${name}/<files>.
 *
 * Uses `cmake -E tar cfv x.zip --format=zip` — cmake's cross-platform
 * zip wrapper (wraps libarchive). GNU tar (Linux default) DOESN'T support
 * --format=zip; bsdtar does but isn't guaranteed on Linux. cmake is on
 * every CI image (`pins.cmake`, ci-images/spec.ts); this is the build's
 * only use of it. Identical to cmake's own packaging approach
 * (BuildBun.cmake:1544).
 *
 * Files that don't exist are silently skipped (e.g., .pdb on a clean build).
 * Returns the zip path relative to buildDir (for the upload call).
 */
function makeZip(cfg: Config, name: string, files: string[], zip = `${name}.zip`): string {
  const buildDir = cfg.buildDir;
  const stageDir = resolve(buildDir, name);

  // Clean previous run (idempotent).
  rmSync(stageDir, { recursive: true, force: true });
  rmSync(resolve(buildDir, zip), { force: true });
  mkdirSync(stageDir, { recursive: true });

  // Copy files that exist. Some debug outputs (.pdb, .dSYM, .linker-map)
  // are optional depending on build config — skip rather than fail so a
  // missing optional file doesn't break packaging.
  let copied = 0;
  for (const f of files) {
    const src = resolve(buildDir, f);
    if (!existsSync(src)) {
      console.log(`  (skip missing: ${f})`);
      continue;
    }
    cpSync(src, resolve(stageDir, basename(f)), { recursive: true });
    copied++;
  }

  console.log(`Creating ${zip} (${copied} files)...`);
  // Relative path `name` puts `name/` prefix inside the zip — what test
  // steps expect: they extract → `chmod +x ${triplet}/bun`.
  run([cfg.cmake, "-E", "tar", "cfv", zip, "--format=zip", name], buildDir);

  // Clean up the staging dir.
  rmSync(stageDir, { recursive: true, force: true });

  return zip;
}

/** Run a command synchronously, throw BuildError on non-zero exit. */
function run(argv: string[], cwd: string, env?: Record<string, string>): void {
  const result = spawnSync(argv[0]!, argv.slice(1), {
    cwd,
    stdio: "inherit",
    env: env ? { ...process.env, ...env } : undefined,
  });
  if (result.error) {
    throw new BuildError(`Failed to spawn ${argv[0]}`, { cause: result.error });
  }
  if (result.status !== 0) {
    throw new BuildError(`${argv[0]} exited with code ${result.status}`, {
      hint: `Command: ${argv.join(" ")}`,
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Symbol ordering file
//
// No build traces its own binary. Every build, of a pull request too, inherits
// a file that an earlier build published, and links once against it. What
// publishes it is the target's `-trace-order` step (.buildkite/ci.ts), which
// runs after each build of main or of a release branch, on a machine that can
// run the binary.
//
// The file has to come from a build of nearly the same source. A Rust symbol
// name has a hash of its crate, its dependencies and the toolchain in it, and
// the linker skips a name it does not define without a word. So:
//   - a build of a release branch takes the file of the nearest commit in its
//     own history that has one: a build of that commit on a release branch,
//     or main's build of it. Main is weeks and maybe a toolchain ahead of a
//     release branch, and none of the Rust names of main's newest file exist
//     in it (#49829);
//   - every other build takes the file of the nearest earlier build of main.
// After the link, reportOrderFileShare() counts the names the binary defines.
// ═══════════════════════════════════════════════════════════════════════════

/** Cap on probed builds we ask for an order file. The newest passed build is asked on top of these. */
const PREVIOUS_BUILDS_TO_TRY = 50;

/** Bound on the number probe: the main branch is sparse among build numbers. */
const NUMBER_PROBE_BUDGET = 200;

/** Per-attempt cap, so a hung agent cannot blow the step's budget. */
const ARTIFACT_DOWNLOAD_TIMEOUT_MS = 30_000;

/**
 * How long a build looks for an order file to inherit. Every build does, and the file is an optimization: past
 * this, a Buildkite that is slow to answer costs the build its ordering, not its time. Finding one takes seconds.
 */
const INHERIT_BUDGET_MS = 120_000;

/**
 * How many commits of a release branch's history are fetched to find one that has a file. 1.4.5 was 24 commits from
 * the commit of main it was cut from. The next depth is fetched only when no commit of the last one led to a file.
 */
const ANCESTOR_DEPTHS = [64, 256, 1024];

/**
 * How long a build of a release branch reads its history and asks for builds of its commits. Half of the time there
 * is: a git that hangs, or a Buildkite that answers for no commit, leaves the other half to find a build of main.
 */
const HISTORY_BUDGET_MS = INHERIT_BUDGET_MS / 2;

/**
 * The CI facts the order-file decisions depend on. Passed in rather than read
 * from `process.env` inside, so the decisions are pure and testable.
 */
export interface OrderFileContext {
  buildkite: boolean;
  /** Buildkite build URL of the running build, for walking back from it. */
  buildUrl: string | undefined;
  /** The branch whose builds every build can inherit from: the pipeline's default branch. */
  mainBranch: string | undefined;
  /** `release/bun-vX.Y.Z`, when this is a build of that branch. Its builds publish order files too. */
  releaseBranch: string | undefined;
  /** The commit being built. Read only on a release branch. */
  commit: string | undefined;
  buildNumber: number | undefined;
}

/** Read the environment once, at the edge. */
export function orderFileContext(): OrderFileContext {
  return {
    buildkite: isBuildkite,
    buildUrl: process.env.BUILDKITE_BUILD_URL,
    mainBranch: process.env.BUILDKITE_PIPELINE_DEFAULT_BRANCH,
    releaseBranch: getReleaseVersion() !== undefined ? getBranch() : undefined,
    // "HEAD" until the agent has resolved it, and that would be the head of another branch.
    commit: process.env.BUILDKITE_COMMIT?.match(/^[0-9a-f]{40}$/)?.[0],
    buildNumber: Number(process.env.BUILDKITE_BUILD_NUMBER) || undefined,
  };
}

/** Targets that use an order file. Every build links. No step traces a hardened build, so there is none of its name to inherit. */
export function orderFileEligible(cfg: Config, ctx: OrderFileContext): boolean {
  return usesOrderFile(cfg) && ctx.buildkite && !cfg.hardened;
}

/**
 * An eligible build inherited nothing and is shipping unordered: no recent build of the main branch published
 * this target's order file, so its `-trace-order` step is failing or missing.
 */
export function reportNothingToInherit(cfg: Config): void {
  const msg =
    `${orderFileArtifact(cfg)}: no recent build of the main branch published it, so this build links unordered. ` +
    `The target's trace-order step publishes it after each main build; that step is failing or missing.`;
  console.log(`~ symbol order: ${msg}`);
  if (!isBuildkite) return;
  reportAnnotationToBuildkite({
    // Not an error: the build is fine and its binary correct, only fatter in resident pages.
    style: "warning",
    priority: 5,
    label: "symbol order file",
    content: formatAnnotationToHtml({
      filename: "scripts/build/ci.ts",
      title: "symbol order file: nothing to inherit, shipping unordered",
      content: msg,
      source: "build",
      level: "warning",
    }),
  });
}

/** How many of an order file's names a binary defines. */
export interface OrderFileShare {
  listed: number;
  defined: number;
  /** The Rust names apart: they can all miss while the C and C++ names, half of the file, still hit. */
  rustListed: number;
  rustDefined: number;
  /** How many Rust crates the file's names start in. */
  crates: number;
  /** Those of them that the binary has, under another hash: why a name of theirs is not defined. */
  renamedCrates: string[];
}

/**
 * The crate that a Rust (v0) symbol name starts in, and the hash it has there: `_R`, the letters that say what kinds
 * of path are around the crate (and `s<number>_` of an impl), then `Cs<hash>_<length><name>`. Only there: further in,
 * the same letters can be part of an identifier, and a hash read from those would change with the name around it.
 */
function crateOf(name: string): [crate: string, hash: string] | undefined {
  const root = /^_?_R\d*(?:[A-Za-z]|s[0-9A-Za-z]*_)*?Cs([0-9A-Za-z]*)_(\d+)_?/.exec(name);
  if (!root) return undefined;
  const crate = name.slice(root[0].length, root[0].length + Number(root[2]));
  return crate.length === Number(root[2]) && /^[A-Za-z_]\w*$/.test(crate) ? [crate, root[1]!] : undefined;
}

/** `defined` has the binary's names as the linker spells them. A Mach-O name has one more `_` in front (`machO`). */
export function orderFileShare(listed: Iterable<string>, defined: Iterable<string>, machO: boolean): OrderFileShare {
  // Rust's v0 mangling: `_R`, then the kind of path.
  const rustName = machO ? /^__R[CMXYNIB]/ : /^_R[CMXYNIB]/;
  const definedNames = new Set<string>();
  /** The hashes the binary has each crate under. More than one: two versions of a crate. */
  const definedCrates = new Map<string, Set<string>>();
  for (const name of defined) {
    definedNames.add(name);
    const root = rustName.test(name) ? crateOf(name) : undefined;
    if (!root) continue;
    const [crate, hash] = root;
    const hashes = definedCrates.get(crate);
    if (hashes) hashes.add(hash);
    else definedCrates.set(crate, new Set([hash]));
  }

  const share = { listed: 0, defined: 0, rustListed: 0, rustDefined: 0 };
  const crates = new Set<string>();
  const renamed = new Set<string>();
  for (const name of listed) {
    const rust = rustName.test(name);
    const hit = definedNames.has(name);
    share.listed++;
    if (hit) share.defined++;
    if (!rust) continue;
    share.rustListed++;
    if (hit) share.rustDefined++;
    const root = crateOf(name);
    if (!root) continue;
    const [crate, hash] = root;
    crates.add(crate);
    // A crate the binary does not have at all was removed, not renamed.
    const hashes = definedCrates.get(crate);
    if (hashes && !hashes.has(hash)) renamed.add(crate);
  }
  return { ...share, crates: crates.size, renamedCrates: [...renamed] };
}

/**
 * Say how many of the inherited order file's names the linked binary defines, and whether the file's Rust crates
 * have the hashes this build gave them. If they do not, the file is of other source or another toolchain, and the
 * link printed nothing about it.
 *
 * Not a check of the link: it reads names, not where the functions landed, and it never fails the build. Only a
 * build of a release branch raises an annotation, because that binary ships and another build can repair it. After
 * a toolchain change on main, every build behind it has a file of other hashes until main publishes again.
 */
export async function reportOrderFileShare(
  cfg: Config,
  exe: string,
  ctx: OrderFileContext,
  inheritedFrom: string,
): Promise<void> {
  let share: OrderFileShare;
  try {
    // Here, and not at the top: only a CI build that links with an order file reads symbols.
    const { readTextSymbols } = await import("../orderfile/generate.ts");
    const defined = [...readTextSymbols(exe, cfg.nm).values()].flat();
    share = orderFileShare(orderFileNames(cfg), defined, cfg.darwin);
  } catch (e) {
    console.log(`~ symbol order: cannot count the names ${basename(exe)} defines (${(e as Error)?.message ?? e})`);
    return;
  }
  const percent = (part: number, of: number) => (of === 0 ? "none listed" : `${((100 * part) / of).toFixed(1)}%`);
  const names =
    `${basename(exe)} defines ${share.defined} of the ${share.listed} names in its order file ` +
    `(${percent(share.defined, share.listed)}), and ${share.rustDefined} of the ${share.rustListed} Rust names ` +
    `(${percent(share.rustDefined, share.rustListed)})`;
  const renamed = share.renamedCrates;
  if (renamed.length === 0) {
    console.log(`+ symbol order: ${names}. Each of the file's ${share.crates} Rust crates has the hash it has here.`);
    return;
  }

  // std's hash changes with the toolchain and with nothing else.
  const toolchain = ["core", "alloc", "std"].some(crate => renamed.includes(crate));
  const some = renamed.slice(0, 8).join(", ") + (renamed.length > 8 ? ", ..." : "");
  const msg =
    `${names}. ${renamed.length} of the file's ${share.crates} Rust crates have another hash in this binary ` +
    `(${some}): the file is from ${inheritedFrom}, a build with another ` +
    `${toolchain ? "Rust toolchain" : "crate graph"}. The binary is correct. Its Rust code is not in start-up order.`;
  console.log(`~ symbol order: ${msg}`);
  if (!isBuildkite || !ctx.releaseBranch) return;
  const repair =
    `${msg} Start another build of ${ctx.releaseBranch} after this build has finished: ` +
    `it inherits the file that the trace-order steps of this build publish.`;
  reportAnnotationToBuildkite({
    style: "warning",
    priority: 5,
    label: "symbol order file",
    content: formatAnnotationToHtml({
      filename: "scripts/build/ci.ts",
      title: "symbol order file: traced from a build with other Rust crate hashes",
      content: repair,
      source: "build",
      level: "warning",
    }),
  });
}

/** Artifact name for the standalone order file: `bun-linux-x64.order`. */
function orderFileArtifact(cfg: Config): string {
  return `${computeBunTriplet(cfg)}.order`;
}

/** "1m4s" / "12s" — durations show up in every order-file log line. */
function since(start: number): string {
  const seconds = Math.round((Date.now() - start) / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m${seconds % 60}s` : `${seconds}s`;
}

/** The functions listed in the order file. None for the seeded placeholder or no file. */
function orderFileNames(cfg: Config): string[] {
  const path = orderFilePath(cfg);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line: string) => line && !line.startsWith("#"));
}

function orderFileFunctionCount(cfg: Config): number {
  return orderFileNames(cfg).length;
}

/** The fields of a build's public JSON (`<pipeline>/builds/<n>.json`) that are read here. */
interface BuildJson {
  id?: string;
  number?: number;
  branch_name?: string;
  commit_id?: string;
}

/** A build that might have published an order file, and why it is asked. */
export interface CandidateBuild {
  id: string;
  number: number | undefined;
  commit: string | undefined;
  /** The branch it is a build of: main, or for a commit in a release branch's history, a release branch too. */
  branch: string | undefined;
  /** Asked for by commit, for a commit in the history of the release branch being built. If not: a build of main near this one by number. */
  inHistory: boolean;
}

/**
 * The unauthenticated Buildkite lookups candidateBuilds() makes, and its one read
 * of git history. Passed in, like OrderFileContext, so the walk runs offline in a test.
 */
export interface BuildLookups {
  /** A build's public JSON, or undefined when it cannot be read. */
  build(url: string): Promise<BuildJson | undefined>;
  /** Where `url` redirects to, without following it. */
  redirect(url: string): Promise<string | null>;
  /**
   * `commit` and the commits before it, nearest first, for as long as the caller asks. It ends where the history
   * does, and at once when the history cannot be read.
   */
  ancestors(commit: string): AsyncIterable<string>;
}

/**
 * `commit` and the commits before it in `repository`, nearest first, for as long as the caller asks. Throws when
 * they cannot be read.
 *
 * A job's checkout is one commit deep. The commits are fetched without their trees (139 kB for 64 of them) into
 * `historyDir`, a repository of their own that is removed at the end: the checkout and its configuration stay as
 * the agent made them.
 */
export async function* gitAncestors(
  repository: string,
  commit: string,
  historyDir: string,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  // No maintenance in the background: it would still run when the repository is removed.
  const git = (...args: string[]) =>
    promisify(execFile)("git", ["-c", "maintenance.auto=false", ...args], {
      signal,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  const listed = new Set<string>();
  try {
    await git("init", "--quiet", "--bare", historyDir);
    for (const depth of ANCESTOR_DEPTHS) {
      const shallow = [`--depth=${depth}`, "--filter=tree:0"];
      await git("--git-dir", historyDir, "fetch", "--quiet", "--no-tags", ...shallow, repository, commit);
      // Not --first-parent: past a merge, that names commits older than the one the branch was cut from.
      const { stdout } = await git("--git-dir", historyDir, "rev-list", commit);
      const commits = stdout.split("\n").filter(Boolean);
      const fresh = commits.filter(hash => !listed.has(hash));
      for (const hash of fresh) {
        listed.add(hash);
        yield hash;
      }
      // Fewer than were asked for, or nothing new: that was all of the history.
      if (commits.length < depth || fresh.length === 0) return;
    }
  } finally {
    try {
      rmSync(historyDir, { recursive: true, force: true });
    } catch {
      // It stays in the build directory. Nothing reads it.
    }
  }
}

/**
 * The lookups, against buildkite.com and the repository, until `signal` aborts them: a request that is cut short
 * finds nothing. `historyDir` is where ancestors() keeps the commits it fetches.
 */
const buildkiteLookups = (signal: AbortSignal, repository: string | undefined, historyDir: string): BuildLookups => ({
  async build(url) {
    try {
      const response = await fetch(url, { signal });
      return response.ok ? ((await response.json()) as BuildJson) : undefined;
    } catch {
      return undefined;
    }
  },
  async redirect(url) {
    try {
      return (await fetch(url, { redirect: "manual", signal })).headers.get("location");
    } catch {
      return null;
    }
  },
  async *ancestors(commit) {
    // The caller asks Buildkite about each commit before it takes the next, so this bounds those requests too.
    const budget = AbortSignal.any([signal, AbortSignal.timeout(HISTORY_BUDGET_MS)]);
    let failure: string | undefined;
    try {
      if (!repository) throw new Error("BUILDKITE_REPO is not set");
      for await (const hash of gitAncestors(repository, commit, historyDir, budget)) {
        if (budget.aborted) break;
        yield hash;
      }
    } catch (error) {
      const { stderr, message } = error as { stderr?: string; message: string };
      failure = (stderr?.trim() || message).split("\n")[0];
    }
    if (budget.aborted) failure = "out of time";
    if (failure === undefined) return;
    // Not silent: without its history, a release branch gets the file of main's newest build, which is #49829.
    console.log(
      `~ symbol order: stopped reading the history of ${commit.slice(0, 10)} (${failure}). ` +
        `Going on to the builds of main that are nearest by number.`,
    );
  },
});

/**
 * Builds that might have published an order file this link can use, best match first. For a build of a release
 * branch: the builds of the commits in its history, nearest commit first. Then, for every build, the main
 * branch's, nearest build number first.
 * Lazy: the first candidate is nearly always the answer and the caller stops there.
 */
export async function* candidateBuilds(ctx: OrderFileContext, lookups: BuildLookups): AsyncGenerator<CandidateBuild> {
  const { mainBranch: branch, releaseBranch, buildUrl } = ctx;
  if (!branch || !buildUrl) return;

  // https://buildkite.com/<org>/<pipeline>/builds/<n> -> https://buildkite.com/<org>/<pipeline>
  const url = new URL(buildUrl);
  const pipeline = new URL(url.pathname.replace(/\/builds\/.*$/, ""), url.origin).toString();

  const seen = new Set<string>();

  /** The build that `query` of `<pipeline>/builds/latest` redirects to. */
  const latestBuild = async (query: string): Promise<BuildJson | undefined> => {
    // Buildkite dropped `prev_branch_build` from the public build JSON, so
    // `getLastSuccessfulBuild()` always returns undefined. This redirect is
    // what works unauthenticated. Its Location repeats the query
    // (`<pipeline>/builds/116199?branch=main&state=passed`), so `.json` goes on
    // the path: after the query, Buildkite answers with the HTML page.
    const latest = `${pipeline}/builds/latest?${query}`;
    const location = await lookups.redirect(latest);
    if (!location) return undefined;
    const target = new URL(location, latest);
    return lookups.build(`${target.origin}${target.pathname}.json`);
  };
  /** `body` as a candidate, unless it was offered before. */
  const offer = (body: BuildJson | undefined, inHistory: boolean): CandidateBuild | undefined => {
    if (!body?.id || seen.has(body.id)) return undefined;
    seen.add(body.id);
    return { id: body.id, number: body.number, commit: body.commit_id, branch: body.branch_name, inHistory };
  };

  if (releaseBranch && releaseBranch !== branch && ctx.commit) {
    // A release branch is a commit of main, or of another release branch, plus picked commits. The probe by number
    // below finds none of those: the commit of main is thousands of builds back, and its newer builds have other
    // Rust names. So ask by commit, for this commit and then for each one before it.
    const history = async function* (commit: string) {
      // This commit needs no git: another build of it can have published.
      yield commit;
      for await (const ancestor of lookups.ancestors(commit)) if (ancestor !== commit) yield ancestor;
    };
    const publishes = (build: BuildJson | undefined) =>
      build?.branch_name === branch || releaseBranchVersion(build?.branch_name) !== undefined;
    for await (const commit of history(ctx.commit)) {
      if (seen.size >= PREVIOUS_BUILDS_TO_TRY) break;
      // The newest build of the commit, on any branch. `finished`: of this commit, the newest build is this one,
      // which is still running. A build that failed its tests has still linked and published.
      const newest = await latestBuild(`commit=${commit}&state=finished`);
      // Nothing: a picked commit that no build finished, and main has no build of it either.
      if (!newest) continue;
      const candidate = publishes(newest) ? offer(newest, true) : undefined;
      if (candidate) yield candidate;
      // Not main's: a later build of the commit on another branch is in front of it. Asked only when the caller
      // comes back, which is when the build above had no file.
      if (newest.branch_name === branch) continue;
      const onMain = offer(await latestBuild(`branch=${encodeURIComponent(branch)}&commit=${commit}`), true);
      if (onMain) yield onMain;
    }
  }

  // Probe downwards from this build: the nearest file matches this link best.
  // Rust symbol names embed a per-crate hash that changes with the crate's
  // dependencies or the toolchain, so an older file can lose half its names to
  // one commit. A build can fail its tests, or be cancelled, and still have
  // linked and published.
  let number = ctx.buildNumber;
  for (let probes = 0; number !== undefined && number > 1 && probes < NUMBER_PROBE_BUDGET; probes++) {
    if (seen.size >= PREVIOUS_BUILDS_TO_TRY) break;
    number -= 1;
    const body = await lookups.build(`${pipeline}/builds/${number}.json`);
    const candidate = body?.branch_name === branch ? offer(body, false) : undefined;
    if (candidate) yield candidate;
  }

  // The branch was quiet for longer than the probe reaches: fall back to its
  // newest passed build.
  const newest = offer(await latestBuild(`branch=${encodeURIComponent(branch)}&state=passed`), false);
  if (newest) yield newest;
}

/**
 * Pull an earlier build's order file so this build links ordered without tracing.
 * Downloads the small standalone `.order` artifact, not the profile zip it also
 * rides in. Best-effort: no file means an unordered link, never a failed build.
 * Returns which build the file is from, or undefined when there is none.
 */
export async function inheritOrderFile(cfg: Config, ctx: OrderFileContext): Promise<string | undefined> {
  if (!orderFileEligible(cfg, ctx)) return undefined;
  const start = Date.now();
  const artifact = orderFileArtifact(cfg);

  const where = ctx.releaseBranch
    ? `a build of a commit in the history of ${ctx.releaseBranch}, on a release branch or on ${ctx.mainBranch}`
    : `an earlier build of ${ctx.mainBranch}`;
  console.log(`Looking for ${artifact} published by ${where}...`);
  const downloaded = resolve(cfg.buildDir, artifact);
  let tried = 0;

  const outOfTime = AbortSignal.timeout(INHERIT_BUDGET_MS);
  const lookups = buildkiteLookups(
    outOfTime,
    process.env.BUILDKITE_REPO,
    resolve(cfg.buildDir, "order-file-history.git"),
  );
  for await (const build of candidateBuilds(ctx, lookups)) {
    if (outOfTime.aborted) break;
    tried++;
    // No --step: exactly one step per build publishes the target-unique name,
    // the target's trace-order step (.buildkite/ci.ts).
    const result = spawnSync("buildkite-agent", ["artifact", "download", artifact, ".", "--build", build.id], {
      cwd: cfg.buildDir,
      stdio: "ignore",
      timeout: ARTIFACT_DOWNLOAD_TIMEOUT_MS,
    });
    if (result.status !== 0 || !existsSync(downloaded)) {
      console.log(`  #${build.number ?? "?"}: no ${artifact} (cancelled, failed, or too old) — looking further back`);
      continue;
    }

    cpSync(downloaded, orderFilePath(cfg));
    rmSync(downloaded, { force: true });
    // An empty artifact would make us publish nothing, breaking the next build.
    const functions = orderFileFunctionCount(cfg);
    if (functions === 0) {
      console.log(`  #${build.number ?? "?"}: ${artifact} is empty — looking further back`);
      continue;
    }

    // Which branch and commit the file is of: a file of other source orders less, and the link does not say so.
    const commit = build.commit ? ` at ${build.commit.slice(0, 10)}` : "";
    const why = !ctx.releaseBranch
      ? ""
      : build.inHistory
        ? `, a commit in the history of ${ctx.releaseBranch}`
        : `, the nearest build of ${ctx.mainBranch} by number and not of a commit in the history of ${ctx.releaseBranch}`;
    const source = `#${build.number ?? "?"} (${build.branch ?? ctx.mainBranch}${commit}${why})`;
    console.log(`+ symbol order: inherited ${artifact}, ${functions} functions from ${source} in ${since(start)}`);
    return source;
  }

  const what = outOfTime.aborted
    ? "gave up looking for a build to inherit from"
    : tried === 0
      ? "found no earlier build to inherit from"
      : `none of the ${tried} builds tried published it`;
  console.log(`~ symbol order: ${what} (${since(start)})`);
  return undefined;
}
