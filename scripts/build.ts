/**
 * Build entry point — configure, then run the graph.
 *
 *   bun scripts/build.ts --profile=debug
 *   bun scripts/build.ts --profile=release
 *   bun scripts/build.ts --asan=off test foo.test.ts    # override + build + run
 *   bun scripts/build.ts --target tinycc                # build one dep
 *   bun scripts/build.ts --configure-only               # make the graph, don't run it
 *   bun scripts/build.ts -- --target=browser x.ts       # `--` → rest to runtime
 *
 * Arg routing (see parseArgs): build flags first, then the FIRST arg that
 * isn't a recognized build flag starts exec-args — it and everything
 * after go to the built binary. `--` forces the cutoff. When exec-args are
 * present, build output is suppressed unless the build fails.
 *
 *   -j/-k/-v/-n, -d explain         → here: how the graph is run (build/execute.ts)
 *   -t <tool> [args…]               → here: a question about the graph, instead of a build (build/inspect.ts)
 *   --configure-only, --quiet, --help  → here
 *   --timings                       → here: after the build, where the build directory's time went (build/timings.ts)
 *   --<field>=<v> or --<field> <v>  → here (profile/target/config override)
 *   --<unknown>=<v>                 → error (typo check)
 *   anything else                   → runtime
 */

import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { availableParallelism, constants } from "node:os";
import { join, relative } from "node:path";
import { validateBunConfig } from "./build/bun.ts";
import {
  inheritOrderFile,
  orderFileContext,
  orderFileEligible,
  packageAndUpload,
  publishTimings,
  reportBuildFailure,
  reportNothingToInherit,
  timingsChartName,
} from "./build/ci.ts";
import { formatConfig, formatConfigUnchanged, type Config, type PartialConfig } from "./build/config.ts";
import {
  checkEngineGenerators,
  codegenConfigOf,
  configOf,
  configure,
  configureCodegen,
  modeOf,
  provision,
  summaryFiles,
  type ConfigureInput,
} from "./build/configure.ts";
import { unusableFile, unusableKey } from "./build/engine-store.ts";
import { BuildError } from "./build/error.ts";
import { build } from "./build/execute.ts";
import type { Graph } from "./build/graph.ts";
import { inspector } from "./build/inspect.ts";
import { lockBuildDir } from "./build/lock.ts";
import { Progress } from "./build/progress.ts";
import { chartHtml, formatReport, loadBuild } from "./build/timings.ts";
import { bold, dim, formatElapsed, nameColor, status, useColor } from "./build/tty.ts";
import { isBuildkite, isCI, printEnvironment, startGroup } from "./buildkite.ts";

// ───────────────────────────────────────────────────────────────────────────
// Main
// ───────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // `build.ts … | head`: the reader leaving is no reason to die with commands running.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});

  // Windows: re-exec inside the VS dev shell if not already there.
  // The shell provides PATH (mt.exe, rc.exe, cl.exe), INCLUDE, LIB,
  // WindowsSdkDir — things clang-cl can mostly self-detect but msbuild
  // (local WebKit's ICU) can't. Cheap: VSINSTALLDIR check short-circuits on
  // subsequent runs in the same terminal.
  if (process.platform === "win32" && !process.env.VSINSTALLDIR) {
    const vsShell = join(import.meta.dirname, "vs-shell.ps1");
    const result = spawnSync(
      "pwsh",
      ["-NoProfile", "-NoLogo", "-File", vsShell, process.argv0, import.meta.filename, ...process.argv.slice(2)],
      { stdio: "inherit" },
    );
    if (result.error) {
      throw new BuildError(`Failed to spawn pwsh`, {
        cause: result.error,
        hint: "Is PowerShell 7+ (pwsh) installed?",
      });
    }
    process.exit(result.status ?? 1);
  }

  const inspect = args.tool === undefined ? undefined : inspector(args.tool);
  const configureOnly = args.configureOnly || inspect !== undefined;
  // Only the build's commands use the network, and behind a silent-drop
  // firewall the probe takes its whole 2s.
  if (!configureOnly && !args.dryRun) {
    await maybeBypassProxyForCratesIo();
  }

  const input: ConfigureInput = { profile: args.profile, overrides: args.overrides };
  // A question changes nothing, so it waits for nobody.
  const asking = inspect !== undefined || args.dryRun;
  const lock = async (cfg: { buildDir: string }) => (asking ? () => {} : lockBuildDir(cfg.buildDir, status));
  const writeFiles = (graph: Graph) => (asking ? graph.unwritten() : graph.writeFiles());

  // Quiet mode: suppress build output unless the build fails. Enabled by
  // --quiet or automatically when positionals are present (you want to see
  // your test output, not a wall of [N/M] lines above it).
  // Not with -n, -d explain or -v: what they print is what they were asked for.
  const quiet = (args.quiet || args.execArgs.length > 0) && !(args.dryRun || args.explain || args.verbose);

  /** Returns the exit code, the graph as it ended up and, off a terminal, what the build printed. */
  const run = async (first: Graph, again: () => Graph, env: NodeJS.ProcessEnv, quiet: boolean) => {
    // Buildkite gives a step a terminal, and keeps what is written to it as the log.
    const terminal = !quiet && !isCI && process.stdout.isTTY && process.env.TERM !== "dumb";
    let graph = first;
    let output = "";
    const progress = new Progress({
      write: text => {
        if (!terminal) output += text;
        // In quiet mode stdout is the built binary's.
        write(quiet ? process.stderr : process.stdout, text);
      },
      terminal: terminal ? { columns: () => process.stdout.columns || 80 } : undefined,
      color: useColor && (terminal || quiet),
      quiet,
      verbose: args.verbose,
      failedCommandLines: isCI,
    });
    try {
      const configureAgain = () => {
        graph = again();
        if (!asking) graph.writeFiles();
        return graph;
      };
      const attempt = (graph: Graph) => build(graph, configureAgain, args.targets, { ...args, env, progress });
      const unusable = unusableKey(first.buildDir);
      let exitCode = await attempt(first);
      // Not after a signal.
      if (exitCode > 0 && exitCode < 128 && unusableKey(first.buildDir) !== unusable) {
        status(`[engine] Compiling it instead. Delete ${first.abs(unusableFile)} to try the archive again.`);
        output = "";
        exitCode = await attempt(configureAgain());
      }
      return { exitCode, output, graph };
    } catch (error) {
      if (!(error instanceof BuildError)) throw error;
      write(process.stderr, error.format());
      return { exitCode: 1, output: output + error.format(), graph };
    }
  };

  // mode=codegen: the code generators and nothing else. No toolchain was looked for, and none of what the two
  // paths below do around a native build (artifacts, the symbol order file, a binary to run) applies.
  if (modeOf(input) === "codegen") {
    if (args.execArgs.length > 0) {
      throw new BuildError("mode=codegen builds no binary to run", { hint: "Drop the positional args." });
    }
    const cfg = codegenConfigOf(input);
    const unlock = await lock(cfg);
    const graph = configureCodegen(cfg);
    if (inspect !== undefined) return void process.stdout.write(inspect(graph));
    writeFiles(graph);
    if (!args.quiet) {
      process.stderr.write(`codegen only → ${cfg.codegenDir} (configured in ${Math.round(performance.now())}ms)\n`);
    }
    if (configureOnly) return;
    const built = await run(graph, () => configureCodegen(cfg), commandEnv({}, false), quiet);
    return leave(built.exitCode, unlock);
  }

  const lockAndConfigure = async () => {
    const { cfg: wanted, toolchain } = configOf(input);
    // First: it refuses a build directory that is another checkout's.
    validateBunConfig(wanted);
    const unlock = await lock(wanted);
    const cfg = asking ? wanted : await provision(wanted);
    let result = configure(cfg, toolchain);
    const { engine } = result.output;
    if (!asking && cfg.engineStore !== undefined && engine?.isPublished === false) {
      const lookUp = [
        join(import.meta.dirname, "build", "engine-lookup.ts"),
        JSON.stringify(cfg.engineStore),
        cfg.cacheDir,
        engine.key,
        ...(cfg.buildkite ? ["--wait"] : []),
      ];
      const found = spawnSync(process.execPath, lookUp, {
        env: commandEnv({}, false),
        stdio: ["ignore", "ignore", "inherit"],
      });
      if (found.status === 0) result = configure(cfg, toolchain);
    }
    if (!asking && cfg.webkit === "local" && !result.output.engine?.fromArchive) {
      // Not every target needs ruby: `codegen` does not.
      checkEngineGenerators(configureOnly || args.targets.length > 0 ? ["perl"] : ["perl", "ruby"]);
    }
    const written = writeFiles(result.graph);
    return {
      ...result,
      cfg,
      unlock,
      env: commandEnv(result.env, cfg.windows && cfg.host.os !== "windows"),
      changed: Object.values(summaryFiles(cfg)).some(file => written.has(file)),
      elapsed: Math.round(performance.now()),
    };
  };

  if (inspect !== undefined) return void process.stdout.write(inspect((await lockAndConfigure()).graph));

  if (isCI && !asking) {
    // CI: machine/env dump + collapsible groups + annotation-on-failure.
    printEnvironment();
    const result = await startGroup("Configure", lockAndConfigure);
    if (configureOnly) return;

    // The order file is a link input, so it must land before the build.
    const orderCtx = orderFileContext();
    const runInherit = () =>
      inheritOrderFile(result.cfg, orderCtx).catch(e => {
        console.log(`~ symbol order: inherit failed (${(e as Error)?.message ?? e}); linking unordered`);
        return false;
      });

    const inherited = (await startGroup("Inherit symbol order file", runInherit)) as boolean;

    const built = await startGroup("Build", async () => {
      const start = performance.now();
      const built = await run(result.graph, result.again, result.env, false);
      console.log(`build took ${formatElapsed(performance.now() - start)}`);
      return built;
    });
    if (built.exitCode !== 0) {
      reportBuildFailure(built.output);
      return leave(built.exitCode, result.unlock);
    }

    // No build traces its own binary: the order file is the one a main build's trace-order step published
    // (see "Symbol ordering file" in ci.ts).
    if (orderFileEligible(result.cfg, orderCtx) && result.output.exe && !inherited) {
      reportNothingToInherit(result.cfg);
    }

    // Every CI build says where its time went: nobody can come back to this build directory to ask.
    // It describes a build that already succeeded, so here it never fails one: what goes wrong is printed and the
    // artifacts still upload.
    startGroup("Build timings", () => {
      try {
        reportTimings(result.cfg, built.graph, t => process.stdout.write(t));
      } catch (error) {
        console.log(error instanceof BuildError ? error.format() : `build timings: ${(error as Error).stack ?? error}`);
      }
    });

    // Package + upload zips for downstream test steps.
    if (result.cfg.buildkite) {
      await startGroup("Package and upload", () => packageAndUpload(result.cfg, result.output));
    }
  } else {
    const result = await lockAndConfigure();

    // Configure summary. Full block only when something changed (new
    // profile/flags/sources) — a no-op reconfigure, which happens every
    // run, gets a one-liner with how long it took: a regression there would
    // otherwise be invisible. CI always full. Suppressed entirely in quiet
    // mode.
    if (!quiet) {
      if (result.changed || result.cfg.ci) {
        const o = result.output;
        process.stderr.write(formatConfig(result.cfg, result.exe) + "\n\n");
        process.stderr.write(
          `${o.deps.length} deps, ${o.codegen?.all.length ?? 0} codegen, ${o.objects.length} objects in ${result.elapsed}ms\n\n`,
        );
      } else {
        process.stderr.write(formatConfigUnchanged(result.exe, result.elapsed) + "\n");
      }
    }

    if (configureOnly) {
      result.unlock();
      // The report describes the build directory, so it needs no build: this is how to ask for it without one.
      if (args.timings) reportTimings(result.cfg, result.graph, t => process.stderr.write(t));
      return;
    }

    const built = await run(result.graph, result.again, result.env, quiet);
    if (built.exitCode !== 0) return leave(built.exitCode, result.unlock);

    result.unlock();
    if (args.timings) reportTimings(result.cfg, built.graph, t => write(process.stderr, t));

    if (args.execArgs.length === 0) {
      // Targets named when explicit so it's clear what was actually built.
      const what = args.targets.length > 0 ? ` ${args.targets.map(t => nameColor(t)).join(", ")}` : "";
      status(`[build]${what} done`);
      return;
    }

    // Exec the built binary. result.output.exe is the linked (unstripped)
    // binary — bun-debug for debug, bun-profile for release. That's the one
    // you want for dev iteration (has symbols + assertions in debug).
    const exe = result.output.exe;
    await written();
    const child = spawnSync(exe, args.execArgs, { stdio: "inherit" });
    if (child.error) {
      throw new BuildError(`Failed to exec ${exe}`, { cause: child.error });
    }
    // Signal death: re-raise so our parent sees the same signal (shells
    // show "Segmentation fault" etc. based on this, not exit code).
    if (child.signal) {
      process.kill(process.pid, child.signal);
      return;
    }
    process.exit(child.status ?? 0);
  }
}

/** What is written to a pipe is queued, and goes with the process: wait for `written()` before ending it. */
const lastWrites = new Map<NodeJS.WriteStream, Promise<unknown>>();
function write(stream: NodeJS.WriteStream, text: string): void {
  lastWrites.set(stream, new Promise(done => stream.write(text, done)));
}
const written = () => Promise.all(lastWrites.values());

/** A shell goes on with its loop or script after ^C, unless what it was waiting for died of the signal. */
async function leave(exitCode: number, unlock: () => void): Promise<void> {
  process.exitCode = exitCode;
  // A pager can take its time over the output.
  unlock();
  if (exitCode !== 128 + constants.signals.SIGINT || process.platform === "win32") return;
  await written();
  process.kill(process.pid, "SIGINT");
}

/** The environment of the build's commands: this process's, `env`, and two corrections. */
function commandEnv(env: Record<string, string>, crossCompilingForWindows: boolean): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env, ...env };

  // Bun's bundled BoringSSL doesn't consult the system trust store, so
  // fetch-cli.ts can't download deps behind a TLS-intercepting proxy whose
  // root is installed into the OS bundle (curl works; bun's fetch() doesn't).
  // cargo (libcurl) gets the same roots.
  const systemCA = [
    "/etc/ssl/certs/ca-certificates.crt", // Debian/Ubuntu/Alpine
    "/etc/pki/tls/certs/ca-bundle.crt", // Fedora/RHEL
    "/etc/ssl/cert.pem", // macOS/BSD
  ].find(path => existsSync(path));
  if (systemCA !== undefined) {
    merged.NODE_EXTRA_CA_CERTS ??= systemCA;
    merged.CARGO_HTTP_CAINFO ??= systemCA;
  }

  // GNU-style include-path vars apply to every clang invocation regardless
  // of --target. A machine set up for a gcc toolchain sets them for the
  // *host*, which hijacks <vector> & co. away from the MSVC STL
  // ("'bits/c++config.h' file not found"). Native Windows builds
  // (INCLUDE/LIB from the VS dev shell) and every other target keep the
  // environment as provisioned.
  if (crossCompilingForWindows) {
    for (const name of ["CPATH", "C_INCLUDE_PATH", "CPLUS_INCLUDE_PATH", "OBJC_INCLUDE_PATH"]) {
      delete merged[name];
    }
  }
  return merged;
}

/**
 * `--timings`, and every CI build: print where the build directory's time went, and write the same as a chart. Under
 * Buildkite the chart is uploaded and the build page links to it.
 */
function reportTimings(cfg: Config, graph: Graph, write: (text: string) => void): void {
  const build = loadBuild(graph, cfg.cwd);
  write(formatReport(build, { bold, dim }));
  if (build.runs.length === 0) return;
  const chart = join(cfg.buildDir, timingsChartName());
  writeFileSync(chart, chartHtml(build));
  write(`\n${bold("chart")}  ${relative(process.cwd(), chart)}\n`);
  if (isBuildkite && cfg.buildkite) publishTimings(cfg, chart);
}

/**
 * When an HTTP proxy is configured, cargo's `-Zbuild-std` (release lolhtml)
 * must reach crates.io. Some CI/corporate proxies 403 CONNECT to package
 * registries while direct egress is open. If a proxy is set and crates.io
 * isn't already exempted, probe direct connectivity once: if it works, add
 * crates.io to NO_PROXY so cargo goes direct. If the probe fails (mandatory-
 * egress-proxy topology, firewall drops direct), leave NO_PROXY untouched so
 * cargo keeps using the proxy. Runs once per build; propagates to the
 * build's commands via process.env.
 */
async function maybeBypassProxyForCratesIo(): Promise<void> {
  const proxySet =
    process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
  if (!proxySet) return;

  // Both case variants are honoured by different tools; merge them so we
  // don't clobber one when writing the unified value back to both.
  const bypass = new Set<string>();
  for (const v of [process.env.NO_PROXY, process.env.no_proxy]) {
    for (const entry of (v ?? "").split(",")) {
      const t = entry.trim();
      if (t) bypass.add(t);
    }
  }
  if (bypass.has("crates.io")) return;

  const { connect } = await import("node:net");
  const directReachable = await new Promise<boolean>(resolve => {
    const sock = connect({ host: "index.crates.io", port: 443, timeout: 2000 });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
  if (!directReachable) return;

  for (const h of ["crates.io", "static.crates.io", "index.crates.io"]) bypass.add(h);
  const merged = [...bypass].join(",");
  process.env.NO_PROXY = merged;
  process.env.no_proxy = merged;
}

// ───────────────────────────────────────────────────────────────────────────
// CLI arg parsing
// ───────────────────────────────────────────────────────────────────────────

interface CliArgs {
  profile: string;
  /** PartialConfig overrides from --<field>=<value> flags. */
  overrides: PartialConfig;
  /** Explicit targets from --target=X. Empty = use defaults. */
  targets: string[];
  /** Just configure, don't build. */
  configureOnly: boolean;
  /** Suppress build output unless it fails. Also auto-enabled when execArgs present. */
  quiet: boolean;
  /** After the build (with `configureOnly`: without one), report where the build directory's time went. */
  timings: boolean;
  /** -j<N>, -k<N>, -n and -d explain: `BuildOptions`' fields of these names. */
  jobs: number;
  failures: number;
  dryRun: boolean;
  explain: boolean;
  /** -v */
  verbose: boolean;
  /** `-t <tool> [args…]`: answer this instead of building. */
  tool: string[] | undefined;
  /**
   * Args to exec the built binary with. First bare positional and everything
   * after. Empty = just build, don't exec.
   */
  execArgs: string[];
}

/** How a `--<field>=<value>` is read, which the field's type decides. */
type ConfigFlagKind<T> = [T] extends [boolean] ? "boolean" : [T] extends [number] ? "number" : "string";

/**
 * Every `PartialConfig` field is a `--<field>` flag. The mapped type makes this list complete and correct by
 * construction: a field added to `PartialConfig` without an entry here, or listed with the wrong kind, does not
 * compile.
 */
const configFlags: { [K in keyof Required<PartialConfig>]: ConfigFlagKind<NonNullable<PartialConfig[K]>> } = {
  os: "string",
  arch: "string",
  abi: "string",
  buildType: "string",
  mode: "string",
  lto: "boolean",
  trimmable: "boolean",
  jit: "boolean",
  relr: "boolean",
  pgoGenerate: "string",
  pgoUse: "string",
  asan: "boolean",
  assertions: "boolean",
  logs: "boolean",
  baseline: "boolean",
  canary: "boolean",
  staticSqlite: "boolean",
  staticLibatomic: "boolean",
  tinycc: "boolean",
  valgrind: "boolean",
  fuzzilli: "boolean",
  fuzzilliCompilerOnly: "boolean",
  hardened: "boolean",
  hardenedMalloc: "boolean",
  requireMdwe: "boolean",
  lockEnvironment: "boolean",
  guardedPages: "boolean",
  executeOnlyStart: "boolean",
  socketFaultInjection: "boolean",
  codeGenerationFromStrings: "boolean",
  webAssembly: "boolean",
  shadowRealm: "boolean",
  ffi: "boolean",
  unifiedSources: "boolean",
  archiveDeps: "boolean",
  timeTrace: "boolean",
  jscTests: "boolean",
  rustCodegenUnits: "number",
  rustIncremental: "boolean",
  rustLto: "boolean",
  debugInfo: "string",
  linkerMap: "boolean",
  ci: "boolean",
  buildkite: "boolean",
  webkit: "string",
  engineStore: "string",
  engineOnly: "boolean",
  localDeps: "string",
  packageManager: "string",
  buildDir: "string",
  cacheDir: "string",
  androidNdk: "string",
  androidApiLevel: "number",
  freebsdSysroot: "string",
  freebsdVersion: "string",
  linuxSysroot: "string",
  macosSdk: "string",
  osxDeploymentTarget: "string",
  winsysroot: "string",
  nodejsVersion: "string",
  nodejsAbiVersion: "string",
  nodejsV8Version: "string",
  webkitVersion: "string",
};

/**
 * Parse argv. Format:
 *   --profile=<name>          Profile (default: debug)
 *   --<field>=<value>         Override any PartialConfig field (configFlags)
 *   --target=<name>           Build a specific target (repeatable)
 *   --configure-only          Make the graph, don't run it
 *   --timings                 After the build, report where the build directory's time went
 *   -j<N> / -k<N> / -v / -n / -d explain   How the graph is run
 *   -t <tool> [args…]         Ask about the graph; everything after -t is the tool's
 *   <args...>                 Exec the built binary with these args
 *
 * First bare positional ends flag parsing — everything after goes to the
 * built binary verbatim, so `build.ts test -t foo` passes `-t foo` to bun,
 * not to this parser.
 *
 * Boolean overrides accept: on/off, true/false, yes/no, 1/0.
 */
function parseArgs(argv: string[]): CliArgs {
  let profile = "debug";
  const overrides: PartialConfig = {};
  const targets: string[] = [];
  // Two more than the `compile` pool holds: see compile.ts.
  const limits = { j: availableParallelism() + 2, k: 1 };
  let dryRun = false;
  let explain = false;
  let verbose = false;
  let tool: string[] | undefined;
  const execArgs: string[] = [];
  let configureOnly = false;
  let quiet = false;
  let timings = false;
  let inExec = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (inExec) {
      execArgs.push(arg);
      continue;
    }

    // A tool's arguments are positionals.
    if (arg === "-t") {
      tool = argv.slice(i + 1);
      break;
    }

    // Only `-d explain`: bun's own `-d K:V` (--define) keeps reaching the built binary.
    if (arg === "-d" && argv[i + 1] === "explain") {
      explain = true;
      i++;
      continue;
    }
    // Alone or together: -n, -nv, -vj8.
    const [, switches, limit, count] = /^-(?=.)([nv]*)(?:([jk])(.*))?$/.exec(arg) ?? [];
    if (switches !== undefined) {
      dryRun ||= switches.includes("n");
      verbose ||= switches.includes("v");
      if (limit !== undefined) limits[limit as keyof typeof limits] = parseInteger(`-${limit}`, count!) || Infinity;
      continue;
    }

    // `--` ends flag parsing — everything after goes to the built binary,
    // even args that would otherwise look like build flags. Use when a
    // runtime flag collides with one of ours (e.g. bun-debug's --target).
    if (arg === "--") {
      inExec = true;
      continue;
    }

    if (arg === "--configure-only") {
      configureOnly = true;
      continue;
    }

    if (arg === "--quiet") {
      quiet = true;
      continue;
    }

    if (arg === "--timings") {
      timings = true;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      process.stderr.write(USAGE);
      process.exit(0);
    }

    // --<key>=<value> or --<key> <value>. Space form consumes next argv.
    // Unknown `--<key>` with no value (e.g. `--watch`) falls through to
    // exec args — those are bun-debug flags, not ours.
    const eq = arg.match(/^--([a-zA-Z][a-zA-Z0-9-]*)(?:=(.*))?$/);
    if (!eq) {
      // Not a --flag at all: first bare positional ends flag parsing.
      // Everything after goes to the built binary verbatim.
      execArgs.push(arg);
      inExec = true;
      continue;
    }
    const rawKey = eq[1]!;
    const key = rawKey.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    const kind = Object.hasOwn(configFlags, key) ? configFlags[key as keyof PartialConfig] : undefined;
    const isOurs = key === "profile" || key === "target" || kind !== undefined;

    let value = eq[2];
    if (value === undefined) {
      // No `=`. If this is one of our flags, consume next arg as value.
      // If not (e.g. --print, --watch), it's a bun-debug flag → exec args.
      if (!isOurs) {
        execArgs.push(arg);
        inExec = true;
        continue;
      }
      value = argv[++i];
      if (value === undefined) {
        throw new BuildError(`--${rawKey} requires a value`);
      }
    }

    if (key === "target") {
      targets.push(value);
      continue;
    }
    if (key === "profile") {
      profile = value;
    } else if (kind === undefined) {
      throw new BuildError(`Unknown config field: --${rawKey}`, {
        hint: `Known fields: profile, target, ${Object.keys(configFlags).sort().join(", ")}`,
      });
    } else {
      // The value's type follows `kind`, which `configFlags` ties to the field's declared type.
      (overrides as Record<string, boolean | number | string>)[key] =
        kind === "boolean" ? parseBool(value) : kind === "number" ? parseInteger(`--${rawKey}`, value) : value;
    }
  }

  return {
    profile,
    overrides,
    targets,
    jobs: limits.j,
    failures: limits.k,
    dryRun,
    explain,
    verbose,
    tool,
    execArgs,
    configureOnly,
    quiet,
    timings,
  };
}

function parseInteger(flag: string, v: string): number {
  if (!/^\d+$/.test(v)) throw new BuildError(`${flag} takes a non-negative integer, got: ${JSON.stringify(v)}`);
  return Number(v);
}

function parseBool(v: string): boolean {
  const lower = v.toLowerCase();
  if (["on", "true", "yes", "1"].includes(lower)) return true;
  if (["off", "false", "no", "0"].includes(lower)) return false;
  throw new BuildError(`Invalid boolean value: ${v}`, { hint: "Use on/off, true/false, yes/no, or 1/0" });
}

const USAGE = `\
Usage: bun scripts/build.ts [options] [exec-args...]

Options:
  --profile=<name>        Build profile (default: debug)
                          Profiles: debug, debug-local, debug-no-asan,
                                    release, release-local, release-asan,
                                    release-assertions, ci-*,
                                    windows-{x64,arm64}[-release] (cross-compile
                                    from a non-Windows host)
  --<field>=<value>       Override a config field. Boolean fields take
                          on/off/true/false/yes/no/1/0.
                          Fields: asan, lto, relr, assertions, logs, baseline,
                                  canary, valgrind, hardened, requireMdwe,
                                  lockEnvironment, guardedPages, hardenedMalloc,
                                  executeOnlyStart,
                                  webkit (vendored|prebuilt|local),
                                  local-deps (name=path[,name=path] — build a
                                  vendored dep from a local checkout),
                                  package-manager (bun|npm, installs the
                                  package.json files the build needs),
                                  buildDir, mode (full|codegen),
                                  unifiedSources, timeTrace, rustCodegenUnits
                                  (codegen units a crate), rustIncremental and
                                  rustLto (off: the crates are linked as machine
                                  code), for faster rebuilds,
                                  debugInfo (full|lines|none) and linkerMap,
                                  for faster compiles and links,
                                  os, arch, abi,
                                  winsysroot (Windows cross-compile SDK root)
  --target=<name>         Build a specific target (repeatable)
  --configure-only        Make the graph, don't run it
  --quiet                 Print nothing unless a command fails
  --timings               After the build (or, with --configure-only, without
                          one), report where the time went: totals per rule,
                          the slowest edges, the critical path, and how
                          parallel the last build was; and write the same as
                          a chart. It describes the build
                          directory (the last time every edge ran), so it
                          reads the same after a build with nothing to do.
                          With --time-trace=on, the compilers' phases too.
  -j<N>                   Run N commands at a time (default: cores + 2)
  -k<N>                   Keep going until N commands have failed (default: 1)
                          (0 lifts either limit)
  -v                      Print each command line
  -n                      Print what would run, and run nothing
  -d explain              Print why each command runs
  -t <tool> [args...]     Instead of building: targets [all], query <path>,
                          deps <target>, commands [target]. Paths are from
                          the build directory. Other options go in front,
                          and are the ones it was last configured with.
  --help                  Show this help

Any bare positional and everything after is passed to the built binary:
  bun scripts/build.ts test foo.test.ts   → builds, then runs
                                            ./build/debug/bun-debug test foo.test.ts

Examples:
  bun scripts/build.ts --profile=debug
  bun scripts/build.ts --profile=release --lto=off
  bun scripts/build.ts test foo.test.ts
  bun scripts/build.ts --profile=debug-local run script.ts
  bun scripts/build.ts --local-deps=tinycc=~/code/tinycc test foo.test.ts
  bun scripts/build.ts --target=bun-rust
  bun scripts/build.ts --configure-only
`;

// Entry point — must run after all module-level declarations (USAGE) are
// initialized, otherwise parseArgs hits a TDZ ReferenceError on --help.
try {
  await main();
} catch (err) {
  if (err instanceof BuildError) {
    write(process.stderr, err.format());
    await written();
    process.exit(1);
  }
  throw err;
}
