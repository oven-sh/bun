/**
 * CI integration: collapsible log groups, environment dump, Buildkite
 * annotations on build failure.
 *
 * Thin layer over `scripts/buildkite.ts`, which the test runner and the
 * pipeline generator use too, so CI logs and annotations look the same
 * whichever of them wrote them.
 */

import { spawnSync } from "node:child_process";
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
import {
  getBranch,
  getReleaseVersion,
  isBuildkite,
  markBuildkiteStepReported,
  orderFileBaseCommitsEnv,
  releaseBranchVersion,
  reportAnnotationToBuildkite,
} from "../buildkite.ts";
import { formatAnnotationToHtml, parseAnnotations } from "./annotations.ts";
import { bunExeName, shouldStrip, type BunOutput } from "./bun.ts";
import type { Config } from "./config.ts";
import { webkitAotFile, webkitJSCPath, webkitTestAotPath, webkitTestFFIPath } from "./deps/webkit.ts";
import { assert, BuildError } from "./error.ts";
import { crossFeaturesJson } from "./features-json.ts";
import { linkerMapOutputs, orderFilePath, usesOrderFile } from "./flags.ts";

/**
 * Parses what a failed build printed for compiler errors (rustc/clang) and
 * posts each as a Buildkite annotation. If nothing parseable is found, posts
 * a generic "build failed" annotation with the full output.
 */
export function reportBuildFailure(output: string): void {
  if (isBuildkite) {
    let annotated = false;
    try {
      const { annotations } = parseAnnotations(output);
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
    // with the full output so there's still a PR-visible signal.
    if (!annotated) {
      const content = formatAnnotationToHtml({
        filename: relative(process.cwd(), fileURLToPath(import.meta.url)),
        title: "build failed",
        content: output,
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

  markBuildkiteStepReported();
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
 * Base triplet (bun-os-arch[-musl][-hardened[-malloc]][-baseline]). Variant suffix (-profile,
 * -asan) is added by the caller. Matches ci.ts getTargetTriplet() and
 * cmake's bunTriplet — any drift breaks test-step downloads.
 */
export function computeBunTriplet(cfg: Config): string {
  let t = `bun-${cfg.os}-${cfg.arch}`;
  if (cfg.abi === "musl") t += "-musl";
  if (cfg.abi === "android") t += "-android";
  // The release fetches its files by name, and CI builds a hardened Bun beside the one that ships.
  if (cfg.hardened) t += "-hardened";
  if (cfg.hardenedMalloc) t += "-malloc";
  // No `-baseline` suffix: x64 is always baseline and the historical
  // `-baseline` names are published as release-side aliases.
  return t;
}

/**
 * Post-link packaging and upload for the modes that link in CI. Runs
 * AFTER the build succeeds — at that point bun-profile (and stripped bun) exist.
 *
 * Generates features.json, packages into zips,
 * uploads. Contract with test steps: see block comment above.
 */
export async function packageAndUpload(cfg: Config, output: BunOutput): Promise<void> {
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

  // Last, and it cannot throw: what the test steps wait for is uploaded.
  if (hasOrderFile) await reportOrderFileShare(cfg, exe, orderFileContext());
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
  assert(cfg.cmake !== undefined, "cmake, which writes the zips, is not in PATH");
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
  run([cfg.cmake, "-E", "tar", "cf", zip, "--format=zip", name], buildDir);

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
// No build traces its own binary. Every build inherits a file that an earlier
// build published, and links once against it. What publishes it is the
// target's `-trace-order` step (.buildkite/ci.ts), which runs after each build
// of main or of a release branch on a machine that can run the binary.
//
// The linker skips a name of the file that the binary does not define, without
// a word, and a Rust name holds a hash of its crate and toolchain. So the file
// has to be of source near this build's. For a build of main or of a pull
// request that is the most recent file of main. A release branch is an older
// commit plus picked commits, built weeks after main went on: it inherits from
// the builds of its own history (candidateBuilds()), and says how much of the
// file its link defined (reportOrderFileShare()).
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
 * The CI facts the order-file decisions depend on. Passed in rather than read
 * from `process.env` inside, so the decisions are pure and testable.
 */
export interface OrderFileContext {
  buildkite: boolean;
  /** Buildkite build URL of the running build, for walking back from it. */
  buildUrl: string | undefined;
  /** The branch whose builds publish order files: the pipeline's default branch. */
  mainBranch: string | undefined;
  buildNumber: number | undefined;
  /** The branch, when this is a build of a release branch (`release/bun-vX.Y.Z`). Not set for any other build. */
  releaseBranch?: string;
  /** On a release branch: the commit being built. */
  commit?: string;
  /** On a release branch: the commits it was cut from, nearest first (`getReleaseBaseCommits()`). */
  baseCommits?: string[];
}

/** Buildkite looks a build up by a whole commit hash only, and BUILDKITE_COMMIT can be "HEAD". */
const isCommitHash = (commit: string | undefined): commit is string => /^[0-9a-f]{40}$/.test(commit ?? "");

/** Read the environment once, at the edge. */
export function orderFileContext(): OrderFileContext {
  const releaseBranch = isBuildkite && getReleaseVersion() !== undefined ? getBranch() : undefined;
  const commit = process.env.BUILDKITE_COMMIT;
  return {
    buildkite: isBuildkite,
    buildUrl: process.env.BUILDKITE_BUILD_URL,
    mainBranch: process.env.BUILDKITE_PIPELINE_DEFAULT_BRANCH,
    buildNumber: Number(process.env.BUILDKITE_BUILD_NUMBER) || undefined,
    ...(releaseBranch && {
      releaseBranch,
      ...(isCommitHash(commit) && { commit }),
      baseCommits: (process.env[orderFileBaseCommitsEnv] ?? "").split(",").filter(isCommitHash),
    }),
  };
}

/** Targets that use an order file. Every build links. No step traces a hardened build, so there is none of its name to inherit. */
export function orderFileEligible(cfg: Config, ctx: OrderFileContext): boolean {
  return usesOrderFile(cfg) && ctx.buildkite && !cfg.hardened;
}

/**
 * An eligible build inherited nothing and is shipping unordered: no build it looked at published this target's
 * order file, so the `-trace-order` step of the main branch is failing or missing.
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

/** Functions listed in the order file. 0 for the seeded placeholder or no file. */
function orderFileFunctionCount(cfg: Config): number {
  return orderFileNames(cfg).length;
}

/** The fields of a build's public JSON (`<pipeline>/builds/<n>.json`) that are read here. */
interface BuildJson {
  id?: string;
  number?: number;
  branch_name?: string;
}

/** A build to ask for an order file. */
export interface CandidateBuild {
  id: string;
  number: number | undefined;
  branch: string | undefined;
  /** Why this build: what the source it built has to do with the source being built. */
  why: string;
}

/**
 * The unauthenticated Buildkite lookups candidateBuilds() makes. Passed in, like
 * OrderFileContext, so the walk runs offline in a test.
 */
export interface BuildLookups {
  /** A build's public JSON, or undefined when it cannot be read. */
  build(url: string): Promise<BuildJson | undefined>;
  /** Where `url` redirects to, without following it. */
  redirect(url: string): Promise<string | null>;
}

/** The lookups, against buildkite.com, until `signal` aborts them: a request that is cut short finds nothing. */
const buildkiteLookups = (signal: AbortSignal): BuildLookups => ({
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
});

/**
 * Builds that might have published an order file, the one whose source is nearest to this build's first.
 * Lazy: the first candidate is nearly always the answer and the caller stops there.
 *
 * For a build of main or of a pull request those are the builds of main, nearest by number. For a build of a
 * release branch, builds of its own history come before them: main's nearest build is of newer source, and when
 * the Rust toolchain changed in between, the binary defines none of that file's Rust names.
 *
 * A file of the commit a release branch was cut from fits while no picked commit changes what a crate's hash is
 * made of (`symbolHash` in rust/units.ts). After such a pick, the first build of the branch is the one whose
 * trace-order steps publish a file that fits, and reportOrderFileShare() says so.
 */
export async function* candidateBuilds(ctx: OrderFileContext, lookups: BuildLookups): AsyncGenerator<CandidateBuild> {
  const { mainBranch: branch, buildUrl, releaseBranch } = ctx;
  if (!branch || !buildUrl) return;

  // https://buildkite.com/<org>/<pipeline>/builds/<n> -> https://buildkite.com/<org>/<pipeline>
  const url = new URL(buildUrl);
  const pipeline = new URL(url.pathname.replace(/\/builds\/.*$/, ""), url.origin).toString();

  const seen = new Set<string>();
  /** `body` as a candidate, unless it was offered before or is this build. */
  const offer = (body: BuildJson | undefined, why: string): CandidateBuild | undefined => {
    if (!body?.id || seen.has(body.id) || (body.number !== undefined && body.number === ctx.buildNumber)) {
      return undefined;
    }
    seen.add(body.id);
    return { id: body.id, number: body.number, branch: body.branch_name, why };
  };

  /**
   * The build that `<pipeline>/builds/latest?<query>` redirects to. Buildkite dropped `prev_branch_build` from the
   * public build JSON, so `getLastSuccessfulBuild()` always returns undefined. This redirect is what works
   * unauthenticated. Its Location repeats the query (`<pipeline>/builds/116199?branch=main&state=passed`), so
   * `.json` goes on the path: after the query, Buildkite answers with the HTML page. No build: no Location.
   */
  const latestBuild = async (query: string): Promise<BuildJson | undefined> => {
    const latest = `${pipeline}/builds/latest?${query}`;
    const location = await lookups.redirect(latest);
    if (!location) return undefined;
    const target = new URL(location, latest);
    return lookups.build(`${target.origin}${target.pathname}.json`);
  };

  /**
   * The builds numbered below `from`, nearest first, of the branches that `why` has a reason for. A build can fail
   * its tests, or be cancelled, and still have linked and published.
   */
  const buildsBelow = async function* (from: number | undefined, why: (branch: string) => string | undefined) {
    let number = from;
    for (let probes = 0; number !== undefined && number > 1 && probes < NUMBER_PROBE_BUDGET; probes++) {
      if (seen.size >= PREVIOUS_BUILDS_TO_TRY) break;
      number -= 1;
      const body = await lookups.build(`${pipeline}/builds/${number}.json`);
      const reason = body?.branch_name ? why(body.branch_name) : undefined;
      const candidate = reason ? offer(body, reason) : undefined;
      if (candidate) yield candidate;
    }
  };

  if (releaseBranch) {
    // Only the builds of these branches have a trace-order step (.buildkite/ci.ts).
    const publishes = (build: BuildJson) =>
      build.branch_name === branch || releaseBranchVersion(build.branch_name) !== undefined;

    const walked = new Set<string>();
    /**
     * The builds of a release branch that can have published. The newest that ran to its end, whichever way: a
     * release build can fail a test and still have published. Then the newest that passed and the newest that
     * failed, for when that one was cancelled before its trace-order steps.
     */
    const buildsOfBranch = async function* (name: string) {
      if (walked.has(name)) return;
      walked.add(name);
      const newest = (state: string) => latestBuild(`branch=${encodeURIComponent(name)}&state=${state}`);
      const finished = offer(await newest("finished"), `the newest finished build of ${name}`);
      if (finished) yield finished;
      // Asked only when the caller comes back, and whatever the answer above was: no answer is also what a
      // request that failed looks like.
      const earlier = [
        { state: "passed", build: await newest("passed") },
        { state: "failed", build: await newest("failed") },
      ].sort((a, b) => (b.build?.number ?? 0) - (a.build?.number ?? 0));
      for (const { state, build } of earlier) {
        const candidate = offer(build, `the newest ${state} build of ${name}`);
        if (candidate) yield candidate;
      }
    };

    /**
     * The builds of one commit, on whichever branch. Then, for a commit of main, the builds of main just before
     * main's build of it, and for a commit of a release branch, the other builds of that branch.
     */
    const buildsOf = async function* (commit: string, what: string) {
      const why = `a build of ${what}`;
      // `finished`: a build that failed its tests has still linked and published, and a running one has not yet.
      const newest = await latestBuild(`commit=${commit}&state=finished`);
      const candidate = newest && publishes(newest) ? offer(newest, why) : undefined;
      if (candidate) yield candidate;
      // Main's build of the commit, in any state. Asked only when the caller comes back: the build above had no
      // file. A later build of the commit on another branch is in front of main's, and a build of main that runs
      // or was skipped is not a finished one.
      const onMain =
        newest?.branch_name === branch
          ? newest
          : await latestBuild(`branch=${encodeURIComponent(branch)}&commit=${commit}`);
      if (onMain?.branch_name !== branch) {
        // A commit that only a release branch has: the branch this one was cut from, or this one.
        const its = newest?.branch_name;
        if (its && releaseBranchVersion(its) !== undefined) yield* buildsOfBranch(its);
        return;
      }
      const ofMain = offer(onMain, why);
      if (ofMain) yield ofMain;
      // Most builds of main are cancelled for the next push before their trace-order steps ran. The builds of main
      // below this one are of the commits just before this commit: far nearer than main is to this build by now.
      yield* buildsBelow(onMain.number, below =>
        below === branch ? `a build of ${branch} just before ${what}` : undefined,
      );
    };

    // The same source: "Rebuild", another "New Build" of the commit, or a branch made at a commit of main.
    if (ctx.commit) yield* buildsOf(ctx.commit, "this commit");
    // An earlier commit of the branch: the picks that came after it are all that differs.
    yield* buildsOfBranch(releaseBranch);
    // What the branch was cut from. Main's build of it can be thousands of build numbers back, out of the reach
    // of the probe below, so it is asked for by commit.
    for (const base of ctx.baseCommits ?? []) {
      yield* buildsOf(base, `the commit ${releaseBranch} was cut from`);
    }
  }

  // Probe downwards from this build: the nearest file matches this link best.
  // Rust symbol names embed a per-crate hash (`symbolHash` in rust/units.ts), so
  // an older file can lose all of those to a new toolchain or cargo profile. A
  // build can fail its tests, or be cancelled, and still have linked and published.
  yield* buildsBelow(ctx.buildNumber, below => {
    if (below === branch) return `the nearest build of ${branch} by number`;
    // One that still runs is in none of the lookups above.
    return below === releaseBranch ? `an earlier build of ${releaseBranch}` : undefined;
  });

  // The branch was quiet for longer than the probe reaches: fall back to its
  // newest passed build.
  const newest = offer(
    await latestBuild(`branch=${encodeURIComponent(branch)}&state=passed`),
    `the newest passed build of ${branch}`,
  );
  if (newest) yield newest;
}

/**
 * Pull an earlier build's order file so this build links ordered without tracing.
 * Downloads the small standalone `.order` artifact, not the profile zip it also
 * rides in. Best-effort: no file means an unordered link, never a failed build.
 */
export async function inheritOrderFile(cfg: Config, ctx: OrderFileContext): Promise<boolean> {
  if (!orderFileEligible(cfg, ctx)) return false;
  const start = Date.now();
  const artifact = orderFileArtifact(cfg);

  const where = ctx.releaseBranch
    ? `a build in the history of ${ctx.releaseBranch}, or an earlier build of ${ctx.mainBranch}`
    : `an earlier build of ${ctx.mainBranch}`;
  console.log(`Looking for ${artifact} published by ${where}...`);
  const downloaded = resolve(cfg.buildDir, artifact);
  let tried = 0;

  const outOfTime = AbortSignal.timeout(INHERIT_BUDGET_MS);
  for await (const build of candidateBuilds(ctx, buildkiteLookups(outOfTime))) {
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

    console.log(
      `+ symbol order: inherited ${artifact}, ${functions} functions from #${build.number ?? "?"} ` +
        `(${build.branch ?? "?"}, ${build.why}) in ${since(start)}`,
    );
    return true;
  }

  const what = outOfTime.aborted
    ? "gave up looking for a build to inherit from"
    : tried === 0
      ? "found no earlier build to inherit from"
      : `none of the ${tried} builds tried published it`;
  console.log(`~ symbol order: ${what} (${since(start)})`);
  return false;
}

/** How many of an order file's names a binary defines. */
export interface OrderFileShare {
  listed: number;
  defined: number;
  /** The Rust names apart: a file of another toolchain loses every one of them while its C and C++ names still hit. */
  rustListed: number;
  rustDefined: number;
}

/** `defined` has the binary's names as the linker spells them. A Mach-O name has one more `_` in front (`machO`). */
export function orderFileShare(listed: Iterable<string>, defined: Iterable<string>, machO: boolean): OrderFileShare {
  // Rust's v0 mangling: `_R`, then the kind of path.
  const rustName = machO ? /^__R[CMXYNIB]/ : /^_R[CMXYNIB]/;
  const definedNames = new Set(defined);
  const share = { listed: 0, defined: 0, rustListed: 0, rustDefined: 0 };
  for (const name of listed) {
    const rust = rustName.test(name);
    const hit = definedNames.has(name);
    share.listed++;
    if (hit) share.defined++;
    if (rust) share.rustListed++;
    if (rust && hit) share.rustDefined++;
  }
  return share;
}

/**
 * A release build whose binary defines a smaller share of its order file's names than this says so in an
 * annotation. Measured on the five targets: 98.3% to 98.9% in Bun 1.4.4, whose file was of the build of main before
 * it, and 27.0% to 41.1% in Bun 1.4.5, whose file was of main four weeks and one Rust toolchain on.
 */
const ORDER_FILE_SHARE_TO_REPORT = 0.9;

/** The names of the functions in a linked binary, as the linker spells them. `nm` is the build's own, if it has one. */
export type ReadDefinedNames = (exe: string, nm: string | undefined) => Promise<Iterable<string>>;

const readDefinedNames: ReadDefinedNames = async (exe, nm) => {
  // Here, and not at the top: only a build of a release branch lists a binary's symbols.
  const { readTextSymbols } = await import("../orderfile/generate.ts");
  return [...readTextSymbols(exe, nm).values()].flat();
};

/**
 * On a release branch, say how many of the inherited order file's names the linked binary defines. The linker
 * says nothing about the ones it skipped, and these are the binaries that ship: Bun 1.4.5 was linked with a file of
 * main that named none of its Rust functions, and kept 10 MB more of itself resident for it.
 *
 * Not a check of the link: it reads names, not where the functions landed, and it never fails the build. Every
 * other build returns at once. After a toolchain change on main each build behind it has a file of other names
 * until main publishes again, and a warning there asks nobody to do anything.
 */
export async function reportOrderFileShare(
  cfg: Config,
  exe: string,
  ctx: OrderFileContext,
  read: ReadDefinedNames = readDefinedNames,
): Promise<OrderFileShare | undefined> {
  if (!ctx.releaseBranch) return undefined;
  let share: OrderFileShare;
  try {
    share = orderFileShare(orderFileNames(cfg), await read(exe, cfg.nm), cfg.darwin);
  } catch (e) {
    console.log(`~ symbol order: cannot count the names ${basename(exe)} defines (${(e as Error)?.message ?? e})`);
    return undefined;
  }
  if (share.listed === 0) return share;

  const percent = (part: number, of: number) => (of === 0 ? "none listed" : `${((100 * part) / of).toFixed(1)}%`);
  const names =
    `${basename(exe)} defines ${share.defined} of the ${share.listed} names in its order file ` +
    `(${percent(share.defined, share.listed)}), and ${share.rustDefined} of the ${share.rustListed} Rust names ` +
    `(${percent(share.rustDefined, share.rustListed)})`;
  if (share.defined >= ORDER_FILE_SHARE_TO_REPORT * share.listed) {
    console.log(`+ symbol order: ${names}`);
    return share;
  }

  const msg =
    `${names}. The file is of other source than this build, or of another Rust toolchain: see which build it was ` +
    `inherited from under "Inherit symbol order file". The binary is correct. The functions it runs at start-up ` +
    `are not next to each other, so it keeps more of itself in memory. The trace-order steps of this build ` +
    `publish a file that fits. Another build of ${ctx.releaseBranch} inherits it if it starts after this build ` +
    `has finished, passed or not, or was cancelled after those steps.`;
  console.log(`~ symbol order: ${msg}`);
  if (!isBuildkite) return share;
  reportAnnotationToBuildkite({
    // Not an error: the build is fine and its binary correct, only fatter in resident pages.
    style: "warning",
    priority: 5,
    label: "symbol order file",
    content: formatAnnotationToHtml({
      filename: "scripts/build/ci.ts",
      title: "symbol order file: of other source than this release build",
      content: msg,
      source: "build",
      level: "warning",
    }),
  });
  return share;
}
