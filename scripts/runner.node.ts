#! /usr/bin/env node

// This is a script that runs `bun test` to test Bun itself.
// It is not intended to be used as a test runner for other projects.
//
// - It runs each `bun test` in a separate process, to catch crashes.
// - It cannot use Bun APIs, since it is run using Node.js.
// - It does not import dependencies, so it's faster to start.

import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  appendFileSync,
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  constants as fs,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlink,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import type { Socket } from "node:net";
import { availableParallelism, totalmem, userInfo } from "node:os";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as setTimeoutPromise } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { heldTooMuchTogether } from "../test/aot/harness/killed-for-memory.ts";
import { ownTemporaryFolder } from "../test/aot/harness/temporary-folders.ts";
import { startsToolsOfTheEngine } from "../test/aot/harness/tests-that-start-tools-of-the-engine.ts";
import { prestartMap as dockerPrestartMap } from "../test/docker/prestart-map.mjs";
import {
  getAbi,
  getAbiVersion,
  getArch,
  getDistro,
  getDistroVersion,
  getHostname,
  getOs,
  isAndroid,
  isLinux,
  isMacOS,
  isWindows,
  run,
  tmpdir,
  which,
} from "./agent.ts";
import {
  escapeCodeBlock,
  escapeHtml,
  getBranch,
  getBuildLabel,
  getBuildMetadata,
  getBuildUrl,
  getCommit,
  getFileUrl,
  getPullRequestFiles,
  getSecret,
  isBuildkite,
  isCI,
  isGithubAction,
  markBuildkiteStepReported,
  parseCrashedWorker,
  parseJunitFileSuites,
  printEnvironment,
  reportAnnotationToBuildkite,
  startGroup,
  stripAnsi,
  unescapeGitHubAction,
  uploadArtifact,
  type JunitFileSuite,
} from "./buildkite.ts";
import { costOfNewTests } from "./ci-cost-of-new-tests.ts";
import { checkoutVendor } from "./vendor-checkout.ts";

const isX64 = process.arch === "x64";

function escapePowershell(string: string): string {
  return string.replace(/'/g, "''").replace(/`/g, "``");
}

/** `members`: what is unpacked alone, or left packed, as patterns of paths in the archive. */
async function unzip(
  filename: string,
  output?: string,
  members: { only?: string[]; without?: string[] } = {},
): Promise<string> {
  const destination = output || mkdtempSync(join(tmpdir(), "unzip-"));
  const { only = [], without = [] } = members;
  if (isWindows) {
    // The tar of Windows reads a zip, several times as fast as Expand-Archive.
    const tar = join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    if (existsSync(tar)) {
      try {
        mkdirSync(destination, { recursive: true });
        await run([tar, "-xf", filename, "-C", destination, ...without.map(member => `--exclude=${member}`), ...only]);
        return destination;
      } catch (error) {
        console.warn(error);
      }
    }
    const command = `$ProgressPreference = 'SilentlyContinue'; Expand-Archive -Force -LiteralPath "${escapePowershell(filename)}" -DestinationPath "${escapePowershell(destination)}"`;
    await run(["powershell", "-Command", command]);
  } else {
    const leftPacked = without.length ? ["-x", ...without] : [];
    await run(["unzip", "-o", "-q", filename, ...only, "-d", destination, ...leftPacked]);
  }
  return destination;
}

function getShell(): string | undefined {
  if (isWindows) {
    const pwsh = which(["pwsh", "powershell"]);
    if (pwsh) {
      return pwsh;
    }
  }

  const sh = which(["bash", "sh"]);
  if (sh) {
    return sh;
  }

  return process.env.SHELL;
}

interface LiveOutputFilterOptions {
  /** the runner itself runs in GitHub Actions */
  github?: boolean;
  /** the runner itself runs in Buildkite */
  buildkite?: boolean;
}

type LiveOutputFilter = ((chunk: string) => string) & { end: () => string };

/**
 * Creates a filter for the live output of one child process stream, for the CI log.
 *
 * The runner spawns every `bun test` with GITHUB_ACTIONS=true so that bun prints each
 * failure as a `::error` workflow command it can parse, and the file headers as
 * `::group::` commands. Those lines are for the parser, not for the log: GitHub renders
 * them as annotations, Buildkite prints them verbatim. So outside GitHub Actions every
 * line that starts with `::` is dropped. In GitHub Actions the group commands are dropped
 * (the runner groups the log itself) and the rest is kept for GitHub to render. In
 * Buildkite a line that starts with one of its group markers (`--- `) is defused too.
 *
 * The output arrives in pipe-sized chunks, and bun writes a `::error` line as many small
 * writes, so a chunk usually ends in the middle of one. An incomplete last line that
 * starts with `::`, or that is so far only the start of a marker, is held back until
 * the rest of it arrives. `end()` returns what is still held back when the stream ends.
 *
 * @returns the text to write for each chunk
 */
function createLiveOutputFilter({
  github = isGithubAction,
  buildkite = isBuildkite,
}: LiveOutputFilterOptions = {}): LiveOutputFilter {
  const ansi = /(?:\u001b\[[0-9;]*[a-zA-Z])*/.source;
  const command = `^${ansi}::${github ? "(?:end)?group::" : ""}.*`;
  const commands = new RegExp(`${command}(?:\r\n|\r|\n)`, "gm");
  const lastCommand = new RegExp(`${command}\r?$`);
  const groupMarkers = /^(?:---|\+\+\+|~~~|\^\^\^) /gm;
  const markers = buildkite ? ["::", "--- ", "+++ ", "~~~ ", "^^^ "] : ["::"];

  /** `line` is an incomplete line. */
  const holdBack = (line: string) => {
    const visible = stripAnsi(line);
    return (
      visible.startsWith("::") || markers.some(marker => marker.length > visible.length && marker.startsWith(visible))
    );
  };

  let pending = "";
  let atLineStart = true;
  const filter = (chunk: string) => {
    let text = pending + chunk;
    const startsLine = atLineStart;

    // A trailing \r may be the first half of a \r\n, so the line it ends is not complete yet.
    // Once written, the next chunk starts a line either way: the \n of a \r\n is an empty one.
    const endsWithCR = text.endsWith("\r");
    const searchEnd = endsWithCR ? text.length - 2 : text.length - 1;
    const lastLineStart = Math.max(text.lastIndexOf("\n", searchEnd), text.lastIndexOf("\r", searchEnd)) + 1;
    const lastLine = text.slice(lastLineStart);
    if (lastLine && (lastLineStart > 0 || startsLine) && holdBack(lastLine)) {
      pending = lastLine;
      text = text.slice(0, lastLineStart);
      atLineStart = true;
    } else {
      pending = "";
      if (text) atLineStart = endsWithCR || lastLineStart === text.length;
    }

    // A chunk that starts in the middle of a line continues a line that was already written.
    let head = "";
    if (!startsLine) {
      const end = /\r\n|\r|\n/.exec(text);
      const split = end ? end.index + end[0].length : text.length;
      head = text.slice(0, split);
      text = text.slice(split);
    }

    text = text.replace(commands, "");
    if (buildkite) text = text.replace(groupMarkers, " ");
    return head + text;
  };
  filter.end = () => {
    const text = pending;
    pending = "";
    atLineStart = true;
    return text.replace(lastCommand, "");
  };
  return filter;
}

function getLoggedInUserCountOrDetails(): number | string | undefined {
  if (isWindows) {
    const pwsh = which(["pwsh", "powershell"]);
    if (pwsh) {
      const { status, stdout } = spawnSync(
        pwsh,
        [
          "-Command",
          `Get-CimInstance -ClassName Win32_Process -Filter "Name = 'sshd.exe'" | Get-CimAssociatedInstance -Association Win32_SessionProcess | Get-CimAssociatedInstance -Association Win32_LoggedOnUser | Where-Object {$_.Name -ne 'SYSTEM'} | Measure-Object | Select-Object -ExpandProperty Count`,
        ],
        { encoding: "utf8" },
      );
      if (status === 0) {
        return parseInt(stdout) || undefined;
      }
    }
  }

  const { status, stdout } = spawnSync("who", { encoding: "utf8" });
  if (status === 0) {
    const users = stdout
      .split("\n")
      .filter(line => /tty|pts/i.test(line))
      // Only count REMOTE logins (have an `(ip)` suffix from sshd). A local
      // console/auto-login (e.g. cirruslabs CI VM images log the admin user in
      // on ttys000 at boot) has no source host and isn't a human debugging the
      // job — waiting for it would hang the runner forever.
      .filter(line => /\([^)]+\)\s*$/.test(line))
      .map(line => {
        // `who` output: `username terminal date time (host)`. The date/time
        // field has spaces, so a plain split() can't slice it cleanly — take
        // the first two tokens and pull the host from the trailing `(...)`.
        const [username, terminal] = line.split(/\s+/);
        const ip = line.match(/\(([^)]+)\)\s*$/)?.[1] || "";
        return { username, terminal, ip };
      });

    if (users.length === 0) {
      return 0;
    }

    let message = `${users.length} currently logged in users:`;

    for (const user of users) {
      message += `\n- ${user.username} on ${user.terminal}${user.ip ? ` from ${user.ip}` : ""}`;
    }

    return message;
  }

  return undefined;
}

let isQuiet = false;
const cwd = import.meta.dirname ? dirname(import.meta.dirname) : process.cwd();
const testsPath = join(cwd, "test");
const ciRemapServerPath = join(cwd, "scripts", "ci-remap-server");

const runnerStartedAt = Date.now();
const jobBudgetMs = () => {
  const minutes = parseInt(process.env.BUILDKITE_TIMEOUT || "", 10);
  if (!Number.isFinite(minutes) || minutes <= 0) return Infinity;
  return minutes * 60_000 - (Date.now() - runnerStartedAt);
};
const aotDriver = "test/aot/run-parallel.ts";
// `bun build --compile` writes a copy of the Bun that runs it, so a file that builds a hundred executables writes a hundred times the debug information of `bun-profile`.
const strippedBuns = new Map<string, string>();
// Its archive is a fifth of the size of the other and arrives first, so the installs start with it. Undefined where a step has none.
const { promise: earlyBun, resolve: foundEarlyBun } = Promise.withResolvers<string | undefined>();
// What the other archive of such a step holds: scripts/build/ci.ts strips a plain release only.
const profileName = "bun-profile";
const buildsManyExecutables = (testPath: string) =>
  /^(?:aot\/|cli\/aot-|cli\/run\/run-aot\.|cli\/crash-if-interpreter-is-used\.|cli\/inspect\/compile-aot-|cli\/test\/test-aot\.|bundler\/bundler_compile_aot\.|bundler\/compile-(?:aot|trim)-|bundler\/trim-(?:by-use|runtime-icu)\/)/.test(
    testPath.replaceAll("\\", "/"),
  );
// Every test of the ahead-of-time compiler runs on every push, on x64 and on arm64. Two lanes share them, so that neither carries
// all of it: Ubuntu runs the programs under test/aot/parallel and the test files that distroOfAotTest() names;
// Debian runs the other test files. Their numbers of shards in .buildkite/ci.ts even the two. Nearly all that they cost is compiling,
// and the compiler is deterministic. A test whose verdict hangs on what it makes of a program (listings, counts, pins, sizes,
// reports, the errors of a build, the builds of frameworks and packages, what a program of the language alone prints) runs there
// alone. What asks the system also runs on every lane with another system: musl, Windows, macOS. Debian and Ubuntu have one libc
// and nearly one kernel, so neither repeats what the other runs. What asks the system: a test file or a folder of programs whose
// path under test/ begins with one of these.
const aotTestsThatAskTheSystem = [
  // The image: written, loaded, trimmed, refused.
  "aot/in-place-executables",
  "aot/embedded-assets",
  "aot/code-from-disk",
  "aot/carrier-executable",
  "aot/cli/carrier-identity",
  "aot/cli/executable-record",
  "aot/cli/image-rejection",
  "aot/every-image-of-an-executable-has-its-map",
  "aot/an-executable-",
  "aot/a-truncated-executable-says-so",
  "aot/a-start-writes-to-no-page-of-the-embedded-program",
  "aot/without-executable-memory",
  "aot/every-launch-places-its-heap-anew",
  "aot/worker-of-text-in-a-trimmed-executable",
  "aot/hardened",
  "aot/a-hardened-build",
  "aot/executable-memory-filter",
  "aot/compiled-code-mapping",
  "aot/symbols-of-compiled-functions",
  "aot/packed-relocations",
  "aot/static-tls-size",
  "aot/inserted-library",
  // Processes, their arguments, environment and streams.
  "aot/compile-exec-argv",
  "aot/channel-of-process-by-use",
  "aot/built-in-functions-by-use",
  "aot/every-built-in-object-is-an-instance-of-what-plain-bun-says",
  "aot/title-a-process-starts-with",
  "aot/ways-to-start-an-executable",
  "aot/process-platform-run-and-compile",
  "aot/exit-hooks-of-an-executable",
  "aot/time-zone-at-start",
  "aot/raw-mode-of-a-terminal",
  "aot/the-listener-for-the-size-of-a-terminal",
  "aot/a-busy-caller-unbinds-no-child",
  "aot/programs-that-died-in-the-shell-on-one-platform",
  "aot/back-end-options-from-environment",
  "aot/program-handover",
  "aot/program-file",
  "aot/parallel/process/",
  "aot/parallel/globals/",
  // Workers and threads.
  "aot/workers-",
  "aot/a-program-that-starts-itself-as-a-worker-ends-every-time",
  "aot/a-worker-in-a-loop-is-terminated",
  "aot/a-loop-that-calls-nothing-is-terminated",
  "aot/no-thread-can-be-started",
  "aot/parallel/workers/",
  // Files and paths.
  "aot/entry-point-names",
  "aot/extensionless-entry-points",
  "aot/entry-points-behind-links",
  "aot/cli/entry-points-that-are-not-text",
  "aot/cli/metafile-paths",
  "aot/resolver/",
  "aot/file-names-in-another-letter-case",
  "aot/build-errors-name-real-paths",
  "aot/stack-frame-paths",
  "aot/the-folder-of-a-program-has-a-short-name",
  "aot/diagnostics-end-in-lf",
  "aot/absolute-path-missing-at-build",
  // Native code: addons, sockets, the engine's own tests.
  "aot/native-addons",
  "aot/napi-addon",
  "aot/addons-named-by-the-platform",
  "aot/build-plugins-native",
  "aot/build-plugins-external-code",
  "aot/load/native-plugins",
  "aot/servers/bun",
  "aot/servers/thin",
  "aot/engine/native-",
  "aot/backend/",
  "aot/parallel/node-http/",
  "aot/parallel/native-callbacks/",
  "aot/parallel/webassembly/",
  "aot/parallel/node-vm/",
  "aot/parallel/smoke/",
  // Memory, the stack, faults.
  "aot/heap-limit",
  "aot/a-heap-that-was-full",
  "aot/cell-cage-messages",
  "aot/the-first-read-of-a-standard-stream-finds-no-room-on-the-stack",
  "aot/reading-a-property-of-null-throws-",
  "aot/native-fault-still-crashes",
  "aot/fault-inside-a-removed-range",
  "aot/crash-in-compiled-code",
  "aot/abort-is-reported",
  "aot/memory-",
  "aot/small-program-memory",
  "aot/json-stringify-",
  "aot/regexp-jit-memory",
  "aot/a-weak-map-given-new-keys-for-ever-stays-small",
  "aot/a-collection-filled-and-emptied-in-turns-lets-its-old-tables-go",
  "aot/a-program-that-fills-the-memory-fails-alone",
  "aot/a-program-that-a-signal-ends-is-judged-at-once",
  "aot/blocks-freed-between-live-ones-leave-a-bounded-number-of-mappings",
  "aot/build-without-memory-or-threads",
  "aot/commands-that-hold-too-much-memory-together-are-ended",
  "aot/no-leak-records-at-exit",
  "aot/the-marking-version-wraps",
  "aot/under-zombie-mode-a-sweep-overwrites-dead-cells",
  "aot/address-sanitizer-",
  "aot/parallel/gc/",
  "aot/parallel/stress/",
  // Alpine x64 counts their instructions, Debian x64 judges how their memory grows, macOS how the instructions of a build grow.
  "aot/build-scaling/",
  "aot/compiler/",
  // Programs of the language: cheap each, and together they go through the calling convention and the unwinding of the
  // platform.
  "aot/parallel/builtins/",
  "aot/parallel/calls/",
  "aot/parallel/errors/",
  "aot/parallel/async/",
  "aot/parallel/strings/",
];
// Alpine as well. CI can count instructions (perf_event_open) on Alpine x64 alone, and these tests skip themselves where they
// cannot count. The last one names the host's own --target, which ends in -musl there.
const aotTestsThatAskAlpine = [
  "aot/a-proxy-above-a-prototype",
  "aot/analysis-scaling/",
  "aot/long-generated-functions",
  "aot/perf/",
  "aot/load/unsupported-options",
];
// Windows as well: there the compiler is built by another toolchain, which the listings hold against the others, and the library
// holds other code.
const aotTestsThatAskWindows = [
  "aot/engine/ir-",
  "aot/the-table-of-section-headers-has-room-on-windows",
  "aot/fault-outside-the-executable",
  "aot/asking-about-a-class-keeps-none-of-its-code",
  "aot/process-env-opens-nothing",
  "aot/a-build-that-stops-says-where",
  "aot/parallel/closed-world/names-of-the-host-bring-little-of-the-library",
];
// Under a sanitizer the compiler itself is what is tested, and a sanitizer finds by which code runs over which input, never by a
// verdict. There every test runs but those that feed it nothing new: they compile one text again and again with a line or a flag
// changed and compare what comes out, or read a number or a list off a report.
const aotTestsThatFeedNothingNew = [
  "aot/tools/same-code-",
  "aot/entry-points-begin-programs-of-their-own",
  "aot/audit-agrees-with-the-executable",
  "aot/transpiler-parity-",
  "aot/builtins/differential/",
  "aot/build-options",
  "aot/build-flags",
  "aot/aot-harden",
  "aot/strict-flag-refuses-as-without-aot",
  "aot/same-program-however-the-threads-fall",
  "aot/two-builds-give-the-same-bytes",
  "aot/repeated-builds",
  "aot/load/determinism",
  "aot/the-table-of-built-ins-lists-the-own-names-of-what-its-rows-make",
  "aot/names-of-unreached-code-in-executables",
  "aot/names-of-bindings-in-minified-executables",
  "aot/options-that-a-library-module-carries-out",
  "aot/library-modules-by-computed-name",
  "aot/members-of-bun-named-late",
  "aot/runtime-use-",
  "aot/trim-keeps-functions-handed-on",
  "aot/trim-report-",
  "aot/program-handover",
];
// The engine's shell, its test program and its tests are packed beside Bun and are as large as Bun. They stay packed in a shard
// that has none of the tests that start them: startsToolsOfTheEngine().
const toolsOfTheEngine = [`*/jsc${isWindows ? ".exe" : ""}`, `*/testaot${isWindows ? ".exe" : ""}`, "*/aot-tests/*"];
let unpackToolsOfTheEngine: ((isNeeded: boolean) => Promise<unknown>) | undefined;
// A fifth of the unpacked archive. Other CI steps read them, no test does.
const linkerMaps = ["*/bun-*.linker-map", ...(isWindows ? ["*/bun-*.map"] : [])];
// With test/aot go the tests of the tools that the compiler is built and started with.
const isOfAotCompiler =
  /^(?:aot|bundler\/trim-by-use|bundler\/trim-runtime-icu|cli\/compile|internal\/builtins-table|internal\/trim)\/|^cli\/run\/run-aot\.|^bundler\/compile-(?:aot|trim)-|^cli\/aot-|^bundler\/bundler_compile_aot\.|^cli\/(?:crash-if-interpreter-is-used|inspect\/compile-aot-|test\/test-aot)/;
// These spend most of their time waiting for a build, a linker or a build script, and none of them measures time or memory
// unless it says "Runs alone", so they can run beside one another.
const waitsForChildProcesses = (testPath: string) =>
  buildsManyExecutables(testPath) || isOfAotCompiler.test(testPath.replaceAll("\\", "/"));
const hasSanitizer = (execPath: string) => basename(execPath).includes("asan") || !!options.step?.includes("-asan-");
const linuxDistro = isLinux ? getDistro() : undefined;
// Asked once: with glibc getAbi() starts `ldd`.
const isMusl = getAbi() === "musl";
const distroOfAotTest = (path: string) =>
  /^aot\/(?:parallel\/|backend-packages\/|frameworks\/|trimmed-is-whole\/)/.test(path) ? "ubuntu" : "debian";
const sharesAotTests = linuxDistro === "debian" || linuxDistro === "ubuntu";
// Only these are split across the lanes. Every other test runs on every lane.
const isSplitAcrossLanes = /^(?:aot|bundler\/trim-by-use)\//;
// The builds of a program behind the first (test/aot/harness/ways.ts) ask the compiler, and are the same text again.
const flagsOfAotDriver = (execPath: string) =>
  isCI && (hasSanitizer(execPath) || linuxDistro !== distroOfAotTest("aot/parallel/")) ? ["--no-erased"] : [];
function runsOnThisLane(testPath: string, execPath: string) {
  const path = testPath.replaceAll("\\", "/");
  const beginsWithOneOf = (beginnings: string[]) => beginnings.some(beginning => path.startsWith(beginning));
  if (!isSplitAcrossLanes.test(path)) return true;
  if (hasSanitizer(execPath)) return !beginsWithOneOf(aotTestsThatFeedNothingNew);
  return (
    linuxDistro === distroOfAotTest(path) ||
    (!sharesAotTests && beginsWithOneOf(aotTestsThatAskTheSystem)) ||
    (isWindows && beginsWithOneOf(aotTestsThatAskWindows)) ||
    (isMusl && beginsWithOneOf(aotTestsThatAskAlpine))
  );
}
// A file says so where it judges by a clock, or by the memory that is held or left.
const runsAlone = (testPath: string) => /^\/\/ Runs alone: /m.test(readFileSync(join(testsPath, testPath), "utf8"));
const withSymbols = (execPath: string) =>
  [...strippedBuns].find(([, stripped]) => stripped === execPath)?.[0] ?? execPath;
const bunFor = (execPath: string, testPath: string) =>
  (buildsManyExecutables(testPath) && strippedBuns.get(execPath)) || execPath;
// With AddressSanitizer what has failed is tried again on the Bun that has its debug information in it. An executable is a copy of it, so its reports too then name files, lines and inlined functions.
const bunForTry = (execPath: string, testPath: string, attempt: number) =>
  attempt > 1 && basename(execPath).includes("asan") ? execPath : bunFor(execPath, testPath);
// dumpSimulatedThrows calls backtrace() at the end of every ThrowScope. On Linux that needs unwind tables, which Bun is compiled without: it finds no frame.
const validatesExceptionChecks = {
  BUN_JSC_validateExceptionChecks: "1",
  ...(!isLinux && { BUN_JSC_dumpSimulatedThrows: "1" }),
};
/** See bun-of-scripts.ts and program-alone.ts in test/aot/harness. An executable is 650 MB here, and the disk takes 125 MB a second. */
function envOfAotTestUnderSanitizer(path: string): SpawnEnv {
  // A bucket has one environment, and whether a file that may run in one does so goes by how the shards are dealt.
  const buildsExecutables =
    isParallelAllowlisted(path) || aotTestsThatAskTheSystem.some(beginning => path.startsWith(beginning));
  return { AOT_BUN_OF_SCRIPTS: which(["bun"]), AOT_PROGRAMS_ALONE: buildsExecutables ? undefined : "1" };
}
const spawnTimeout = 5_000;
const spawnBunTimeout = 20_000; // when running with ASAN/LSAN bun can take a bit longer to exit, not a bug.
const testTimeout = 3 * 60_000;
const integrationTimeout = 5 * 60_000;

/** Under `bun test`, node:test runs one test at a time and refuses `run({ isolation: "none" })`. */
const needsNodeRunner = new Set([
  "parallel/test-runner-concurrency.js",
  "parallel/test-runner-coverage-isolation-none-api.mjs",
  "parallel/test-runner-entry-file.mjs",
  "parallel/test-runner-log.mjs",
  "parallel/test-runner-run.mjs",
  "parallel/test-runner-tags-events.mjs",
]);

/** Files of test/js/node/test that check Node's command line or its output, or need `--inspect` to serve /json/list. They run through a link named `node`. */
const runsAsNode = new Set([
  "abort/test-abort-backtrace.js",
  "abort/test-abort-fatal-error.js",
  "client-proxy/test-http-proxy-fetch.mjs",
  "client-proxy/test-http-proxy-request-proxy-failure-hang-up.mjs",
  "client-proxy/test-http-set-global-proxy-from-env-fetch-default.mjs",
  "client-proxy/test-http-set-global-proxy-from-env-fetch-https.mjs",
  "client-proxy/test-http-set-global-proxy-from-env-fetch-restore.mjs",
  "client-proxy/test-http-set-global-proxy-from-env-fetch.mjs",
  "client-proxy/test-http-set-global-proxy-from-env-override-fetch.mjs",
  "client-proxy/test-https-proxy-fetch.mjs",
  "client-proxy/test-https-proxy-request-empty-response.mjs",
  "client-proxy/test-https-proxy-request-header-overflow.mjs",
  "client-proxy/test-https-proxy-request-malformed-response.mjs",
  "client-proxy/test-https-proxy-request-proxy-failure-404.mjs",
  "client-proxy/test-https-proxy-request-proxy-failure-500.mjs",
  "client-proxy/test-https-proxy-request-proxy-failure-502.mjs",
  "client-proxy/test-https-proxy-request-proxy-failure-hang-up.mjs",
  "client-proxy/test-https-proxy-request-server-failure-hang-up.mjs",
  "client-proxy/test-use-env-proxy-cli-http.mjs",
  "client-proxy/test-use-env-proxy-cli-https.mjs",
  "es-module/test-cjs-esm-warn.js",
  "es-module/test-esm-assertionless-json-import.js",
  "es-module/test-esm-basic-imports.mjs",
  "es-module/test-esm-data-urls.js",
  "es-module/test-esm-double-encoding.mjs",
  "es-module/test-disable-require-module-with-detection.js",
  "es-module/test-esm-dynamic-import-commonjs.js",
  "es-module/test-esm-dynamic-import-commonjs.mjs",
  "es-module/test-esm-dynamic-import.js",
  "es-module/test-esm-encoded-path.mjs",
  "es-module/test-esm-error-cache.js",
  "es-module/test-esm-export-not-found.mjs",
  "es-module/test-esm-extension-lookup-deprecation.mjs",
  "es-module/test-esm-extensionless-esm-and-wasm.mjs",
  "es-module/test-esm-import-assertion-warning.mjs",
  "es-module/test-esm-import-attributes-identity.mjs",
  "es-module/test-esm-import-flag.mjs",
  "es-module/test-esm-import-meta-main-eval.mjs",
  "es-module/test-esm-import-meta-main.mjs",
  "es-module/test-esm-import-meta-resolve-hooks.mjs",
  "es-module/test-esm-import-meta-resolve.mjs",
  "es-module/test-esm-imports-deprecations.mjs",
  "es-module/test-esm-imports.mjs",
  "es-module/test-esm-in-require-cache-2.mjs",
  "es-module/test-esm-in-require-cache.js",
  "es-module/test-esm-invalid-data-urls.js",
  "es-module/test-esm-invalid-pjson.js",
  "es-module/test-esm-json-cache.mjs",
  "es-module/test-esm-live-binding.mjs",
  "es-module/test-esm-loader-custom-condition.mjs",
  "es-module/test-esm-loader-http-imports.mjs",
  "es-module/test-esm-loader-mock.mjs",
  "es-module/test-esm-loader-programmatically.mjs",
  "es-module/test-esm-loader-resolve-type.mjs",
  "es-module/test-esm-loader-search.js",
  "es-module/test-esm-loader-spawn-promisified.mjs",
  "es-module/test-esm-loader-text-format.mjs",
  "es-module/test-esm-loader-thenable.mjs",
  "es-module/test-esm-loader-with-syntax-error.mjs",
  "es-module/test-esm-loader.mjs",
  "es-module/test-esm-named-exports.mjs",
  "es-module/test-esm-register-deprecation.mjs",
  "es-module/test-esm-snapshot.mjs",
  "es-module/test-esm-syntax-error.mjs",
  "es-module/test-esm-tla-syntax-errors-not-recognized-as-tla-error.mjs",
  "es-module/test-esm-tla-unfinished.mjs",
  "es-module/test-esm-virtual-json.mjs",
  "es-module/test-esm-wasm-escape-import-names.mjs",
  "es-module/test-esm-wasm-globals-all-types.mjs",
  "es-module/test-esm-wasm-jitless.mjs",
  "es-module/test-esm-wasm-js-string-builtins.mjs",
  "es-module/test-esm-wasm-load-exports.mjs",
  "es-module/test-esm-wasm-module-instances-warning.mjs",
  "es-module/test-esm-wasm-no-code-injection.mjs",
  "es-module/test-esm-wasm-non-identifier-exports.mjs",
  "es-module/test-esm-wasm-reject-wasm-export-names.mjs",
  "es-module/test-esm-wasm-reject-wasm-import-names.mjs",
  "es-module/test-esm-wasm-reject-wasm-js-export-names.mjs",
  "es-module/test-esm-wasm-reject-wasm-js-import-module.mjs",
  "es-module/test-esm-wasm-reject-wasm-js-import-names.mjs",
  "es-module/test-esm-wasm-source-phase-dynamic.mjs",
  "es-module/test-esm-wasm-source-phase-no-execute.mjs",
  "es-module/test-esm-wasm-source-phase-static.mjs",
  "es-module/test-esm-wasm-top-level-execution.mjs",
  "es-module/test-import-preload-require-cycle.js",
  "es-module/test-import-require-tla-twice.js",
  "es-module/test-require-esm-from-imported-cjs.js",
  "es-module/test-require-module-cycle-esm-esm-cjs-esm.js",
  "es-module/test-require-module-dont-detect-cjs.js",
  "es-module/test-require-module-dynamic-import-1.js",
  "es-module/test-require-module-dynamic-import-2.js",
  "es-module/test-require-module-error-catching.js",
  "es-module/test-require-module-errors.js",
  "es-module/test-require-module-preload.js",
  "es-module/test-require-module-tla-execution.js",
  "es-module/test-require-module-tla-instantiation-error.js",
  "es-module/test-require-module-tla-nested.js",
  "es-module/test-require-module-tla-rejected.js",
  "es-module/test-require-module-tla-resolved.js",
  "es-module/test-require-module-tla-retry-import-2.js",
  "es-module/test-require-module-tla-retry-import.js",
  "es-module/test-require-module-tla-retry-require.js",
  "es-module/test-require-module-tla-unresolved.js",
  "es-module/test-require-module-twice.js",
  "es-module/test-require-module.js",
  "es-module/test-typescript-eval.mjs",
  "es-module/test-wasm-memory-out-of-bound.js",
  "ffi/test-ffi-module.js",
  "ffi/test-ffi-permission-audit.js",
  "module-hooks/test-async-loader-hooks-called-with-register.mjs",
  "module-hooks/test-async-loader-hooks-initialize-in-sequence.mjs",
  "module-hooks/test-async-loader-hooks-initialize-never-settling.mjs",
  "module-hooks/test-async-loader-hooks-register-with-cjs.mjs",
  "module-hooks/test-async-loader-hooks-register-with-import.mjs",
  "module-hooks/test-async-loader-hooks-register-with-ports.mjs",
  "module-hooks/test-async-loader-hooks-register-with-require.mjs",
  "module-hooks/test-async-loader-hooks-register-with-url-parenturl.mjs",
  "module-hooks/test-async-loader-hooks-use-hooks-require-esm.mjs",
  "module-hooks/test-module-hooks-builtin-require.js",
  "module-hooks/test-module-hooks-create-require-with-url.mjs",
  "module-hooks/test-module-hooks-custom-conditions-cjs.js",
  "module-hooks/test-module-hooks-custom-conditions-special-values.js",
  "module-hooks/test-module-hooks-custom-conditions.mjs",
  "module-hooks/test-module-hooks-dispose.js",
  "module-hooks/test-module-hooks-import-wasm.mjs",
  "module-hooks/test-module-hooks-load-async-and-sync.js",
  "module-hooks/test-module-hooks-load-buffers.js",
  "module-hooks/test-module-hooks-load-builtin-import.mjs",
  "module-hooks/test-module-hooks-load-builtin-override-commonjs.js",
  "module-hooks/test-module-hooks-load-builtin-override-json.js",
  "module-hooks/test-module-hooks-load-builtin-override-module.js",
  "module-hooks/test-module-hooks-load-builtin-require.js",
  "module-hooks/test-module-hooks-load-chained.js",
  "module-hooks/test-module-hooks-load-context-merged-esm.mjs",
  "module-hooks/test-module-hooks-load-context-merged.js",
  "module-hooks/test-module-hooks-load-context-optional-esm.mjs",
  "module-hooks/test-module-hooks-load-context-optional.js",
  "module-hooks/test-module-hooks-load-detection.js",
  "module-hooks/test-module-hooks-load-esm-mock.js",
  "module-hooks/test-module-hooks-load-esm.js",
  "module-hooks/test-module-hooks-load-import-cjs-custom-source.js",
  "module-hooks/test-module-hooks-load-import-cjs.js",
  "module-hooks/test-module-hooks-load-invalid.js",
  "module-hooks/test-module-hooks-load-mock.js",
  "module-hooks/test-module-hooks-load-short-circuit-required-middle.js",
  "module-hooks/test-module-hooks-load-short-circuit-required-start.js",
  "module-hooks/test-module-hooks-load-short-circuit.js",
  "module-hooks/test-module-hooks-load-url-change-import.mjs",
  "module-hooks/test-module-hooks-load-url-change-require.js",
  "module-hooks/test-module-hooks-preload.js",
  "module-hooks/test-module-hooks-require-esm.js",
  "module-hooks/test-module-hooks-require-wasm.js",
  "module-hooks/test-module-hooks-resolve-builtin-builtin-import.mjs",
  "module-hooks/test-module-hooks-resolve-builtin-builtin-require.js",
  "module-hooks/test-module-hooks-resolve-builtin-on-disk-import.mjs",
  "module-hooks/test-module-hooks-resolve-builtin-on-disk-require-with-prefix.js",
  "module-hooks/test-module-hooks-resolve-builtin-on-disk-require.js",
  "module-hooks/test-module-hooks-resolve-context-merged-esm.mjs",
  "module-hooks/test-module-hooks-resolve-context-merged.js",
  "module-hooks/test-module-hooks-resolve-context-optional-esm.mjs",
  "module-hooks/test-module-hooks-resolve-context-optional.js",
  "module-hooks/test-module-hooks-resolve-import-cjs.js",
  "module-hooks/test-module-hooks-resolve-invalid.js",
  "module-hooks/test-module-hooks-resolve-load-builtin-override-both-prefix.js",
  "module-hooks/test-module-hooks-resolve-load-builtin-override-both.js",
  "module-hooks/test-module-hooks-resolve-load-builtin-redirect-prefix.js",
  "module-hooks/test-module-hooks-resolve-load-builtin-redirect.js",
  "module-hooks/test-module-hooks-resolve-load-import-inline-typescript-override.mjs",
  "module-hooks/test-module-hooks-resolve-load-import-inline-typescript.mjs",
  "module-hooks/test-module-hooks-resolve-load-require-inline-typescript-override.js",
  "module-hooks/test-module-hooks-resolve-load-require-inline-typescript.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-builtin.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-consistency.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-create-require.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-fallthrough.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-imported-cjs.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-loaded-with-source.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-paths.js",
  "module-hooks/test-module-hooks-resolve-require-resolve-redirect.js",
  "module-hooks/test-module-hooks-resolve-short-circuit-required-middle.js",
  "module-hooks/test-module-hooks-resolve-short-circuit-required-start.js",
  "module-hooks/test-module-hooks-resolve-short-circuit.js",
  "parallel/test-aborted-util.js",
  "parallel/test-assert-deep.js",
  "parallel/test-assert.js",
  "parallel/test-async-hooks-stack-overflow-try-catch.js",
  "parallel/test-async-hooks-stack-overflow.js",
  "parallel/test-bash-completion.js",
  "parallel/test-blob.js",
  "parallel/test-buffer-alloc.js",
  "parallel/test-buffer-constants.js",
  "parallel/test-child-process-advanced-serialization-host-objects.js",
  "parallel/test-cli-bad-options.js",
  "parallel/test-cli-eval.js",
  "parallel/test-cli-node-options-disallowed.js",
  "parallel/test-cli-node-options.js",
  "parallel/test-cli-node-print-help-style.js",
  "parallel/test-cli-node-print-help.js",
  "parallel/test-cli-options-negation.js",
  "parallel/test-cli-print-promise.mjs",
  "parallel/test-cli-syntax-eval.js",
  "parallel/test-cli-syntax-piped-bad.js",
  "parallel/test-cli-syntax-piped-good.js",
  "parallel/test-common-wpt-inspect.js",
  "parallel/test-common.js",
  "parallel/test-compile-cache-typescript-strip-sourcemaps.js",
  "parallel/test-config-file.js",
  "parallel/test-console-clear.js",
  "parallel/test-console-count.js",
  "parallel/test-console-diagnostics-channels.js",
  "parallel/test-console-no-swallow-stack-overflow.js",
  "parallel/test-console-stdio-setters.js",
  "parallel/test-console.js",
  "parallel/test-debugger-address.mjs",
  "parallel/test-debugger-list.js",
  "parallel/test-debugger-probe-launch.js",
  "parallel/test-debugger-probe-script-throws.js",
  "parallel/test-debugger-probe-target-syntax-error.js",
  "parallel/test-debugger-watch-validation.js",
  "parallel/test-debugger-probe-startup-disconnect.js",
  "parallel/test-dns-memory-error.js",
  "parallel/test-dotenv-edge-cases.js",
  "parallel/test-dotenv.js",
  "parallel/test-error-aggregateTwoErrors.js",
  "parallel/test-error-reporting.js",
  "parallel/test-errors-systemerror.js",
  "parallel/test-esm-loader-hooks-inspect-brk.js",
  "parallel/test-esm-loader-hooks-inspect-wait.js",
  "parallel/test-eventtarget.js",
  "parallel/test-fastutf8stream-flush-sync.js",
  "parallel/test-force-repl-with-eval.js",
  "parallel/test-force-repl.js",
  "parallel/test-fs-access.js",
  "parallel/test-fs-cp-async-special-files-in-tree.mjs",
  "parallel/test-fs-cp-sync-dereference-nested-symlink.mjs",
  "parallel/test-fs-readdir-stack-overflow.js",
  "parallel/test-fs-rm.js",
  "parallel/test-fs-write-sigxfsz.js",
  "parallel/test-global.js",
  "parallel/test-http-outgoing-destroyed.js",
  "parallel/test-icu-env.js",
  "parallel/test-inspect-async-hook-setup-at-inspect.js",
  "parallel/test-inspector-async-hook-setup-at-inspect-brk.js",
  "parallel/test-inspector-async-stack-traces-promise-then.js",
  "parallel/test-inspector-async-stack-traces-set-interval.js",
  "parallel/test-inspector-break-e.js",
  "parallel/test-inspector-break-when-eval.js",
  "parallel/test-inspector-close-terminate-connections.js",
  "parallel/test-inspector-console.js",
  "parallel/test-inspector-debug-async-hook.js",
  "parallel/test-inspector-debug-brk-flag.js",
  "parallel/test-inspector-debug-end.js",
  "parallel/test-inspector-dom-storage-malformed.js",
  "parallel/test-inspector-esm.js",
  "parallel/test-inspector-exception.js",
  "parallel/test-inspector-ip-detection.js",
  "parallel/test-inspector-multisession-ws.js",
  "parallel/test-inspector-network-fetch.js",
  "parallel/test-inspector-not-blocked-on-idle.js",
  "parallel/test-inspector-reported-host.js",
  "parallel/test-inspector-scriptparsed-context.js",
  "parallel/test-inspector-stop-profile-after-done.js",
  "parallel/test-inspector-stress-http.js",
  "parallel/test-inspector-strip-types.js",
  "parallel/test-inspector-wait.mjs",
  "parallel/test-inspector-waiting-for-disconnect.js",
  "parallel/test-inspector.js",
  "parallel/test-internal-modules.js",
  "parallel/test-module-builtin-experimental.js",
  "parallel/test-module-builtin-policies.js",
  "parallel/test-module-circular-dependency-warning.js",
  "parallel/test-module-loading-deprecated.js",
  "parallel/test-module-loading-globalpaths.js",
  "parallel/test-module-main-fail.js",
  "parallel/test-module-main-preserve-symlinks-fail.js",
  "parallel/test-navigator.js",
  "parallel/test-node-output-vm.mjs",
  "parallel/test-node-run.js",
  "parallel/test-os-userinfo-handles-getter-errors.js",
  "parallel/test-process-dlopen-error-message-crash.js",
  "parallel/test-process-exit-code-validation.js",
  "parallel/test-process-finalization.mjs",
  "parallel/test-process-timeout-blocked.js",
  "parallel/test-process-timeout-inspector.js",
  "parallel/test-process-timeout-options.js",
  "parallel/test-process-uncaught-exception-monitor.js",
  "parallel/test-repl-underscore.js",
  "parallel/test-repl-unsafe-array-iteration.js",
  "parallel/test-repl-user-error-handler.js",
  "parallel/test-runner-assert.js",
  "parallel/test-runner-cli.js",
  "parallel/test-runner-coverage.js",
  "parallel/test-runner-enqueue-file-syntax-error.js",
  "parallel/test-runner-inspect.mjs",
  "parallel/test-runner-mocking.js",
  "parallel/test-runner-no-isolation-different-cwd.mjs",
  "parallel/test-runner-no-isolation-load-error.js",
  "parallel/test-runner-no-isolation.mjs",
  "parallel/test-runner-string-to-regexp.js",
  "parallel/test-runner-tag-filter-cli.mjs",
  "parallel/test-source-map-enable.js",
  "parallel/test-sqlite-authz.js",
  "parallel/test-sqlite-config.js",
  "parallel/test-sqlite-serialize.js",
  "parallel/test-sqlite-session.js",
  "parallel/test-sqlite.js",
  "parallel/test-stack-size-limit.js",
  "parallel/test-startup-empty-regexp-statics.js",
  "parallel/test-stdin-script-child.js",
  "parallel/test-throw-error-with-getter-throw-traced.mjs",
  "parallel/test-throw-undefined-or-null-traced.mjs",
  "parallel/test-tls-handshake-exception.js",
  "parallel/test-unhandled-exception-rethrow-error.js",
  "parallel/test-util-callbackify.js",
  "parallel/test-vfs-flag.js",
  "parallel/test-vm-api-handles-getter-errors.js",
  "parallel/test-vm-basic.js",
  "parallel/test-vm-dynamic-import-callback-missing-flag.js",
  "parallel/test-vm-measure-memory-multi-context.js",
  "parallel/test-vm-syntax-error-stderr.js",
  "parallel/test-webstorage-without-sqlite.js",
  "parallel/test-webstorage.js",
  "parallel/test-whatwg-url-custom-properties.js",
  "parallel/test-worker-cli-options.js",
  "parallel/test-worker-data-url.js",
  "parallel/test-worker-error-stack-getter-throws.js",
  "parallel/test-worker-eval-typescript.js",
  "parallel/test-worker-execargv.js",
  "report/test-report-process-timeout-worker.js",
  "report/test-report-process-timeout.js",
  "parallel/test-worker-track-unmanaged-fds.js",
  "sequential/test-cli-syntax-file-not-found.js",
  "sequential/test-cli-syntax-good.js",
  "sequential/test-cli-syntax-require.js",
  "sequential/test-debugger-pid.js",
  "sequential/test-inspector-network-resource.js",
  "sequential/test-inspector-port-cluster.js",
  "sequential/test-module-loading.js",
  "sequential/test-process-warnings.js",
  "sequential/test-repl-timeout-throw.js",
  "sequential/test-resolution-inspect-brk.js",
  "sequential/test-runner-run-inspect.mjs",
  "sequential/test-watch-mode-inspect.mjs",
  "sequential/test-watch-mode-process-timeout.mjs",
  "sequential/test-watch-mode-restart-esm-loading-error.mjs",
  "sequential/test-watch-mode-watch-flags.mjs",
  "sequential/test-watch-mode-worker.mjs",
  "sequential/test-watch-mode.mjs",
  "test-runner/test-output-abort-runs-after-hook.mjs",
  "test-runner/test-output-arbitrary-output-colored.mjs",
  "test-runner/test-output-coverage-failure.mjs",
  "test-runner/test-output-default-output.mjs",
  "test-runner/test-output-dot-reporter.mjs",
  "test-runner/test-output-eval-dot.mjs",
  "test-runner/test-output-eval-spec.mjs",
  "test-runner/test-output-eval-tap.mjs",
  "test-runner/test-output-global-after-should-fail-the-test.mjs",
  "test-runner/test-output-hooks-spec-reporter.mjs",
  "test-runner/test-output-hooks.mjs",
  "test-runner/test-output-junit-empty-diagnostic.mjs",
  "test-runner/test-output-output-cli.mjs",
  "test-runner/test-output-output.mjs",
  "test-runner/test-output-source-mapped-locations.mjs",
  "test-runner/test-output-spec-reporter-cli.mjs",
  "test-runner/test-output-spec-reporter.mjs",
  "test-runner/test-output-test-runner-plan-timeout.mjs",
  "test-runner/test-output-test-runner-watch-spec.mjs",
  "test-runner/test-output-test-timeout-flag-with-test.mjs",
  "test-runner/test-output-test-timeout-flag.mjs",
  "test-runner/test-output-timeout-in-before-each.mjs",
  "test-runner/test-output-unfinished-suite-async-error.mjs",
  "test-runner/test-run-watch-different-cwd-dependency.mjs",
  "test-runner/test-run-watch-different-cwd-rename.mjs",
  "wasi/test-wasi-worker-terminate.js",
]);

/**
 * test/js/node/test/as-bun has the text that a file of `runsAsNode` needs to pass as `bun`.
 * It runs like a file of the folder that has the text of Node.js.
 */
function pathInNodeSuite(path: string): string {
  return path
    .replaceAll("\\", "/")
    .replace(/(?<=js\/node\/test\/)as-bun(?=\/(.+))/, (_, name) =>
      runsAsNode.has(`sequential/${name}`) ? "sequential" : "parallel",
    );
}

/** These skip without what test/js/node/tools/build-helpers.ts builds. */
const needsNodeHelpers =
  /test-(?:child-process-stdio-overlapped|dlopen-binary|dlopen-binary-image-cleanup|permission-dlopen-binary|permission-drop-addons|process-dlopen-error-message-crash|process-execve-no-args|vfs-addon)\.js$/;

/** These skip without a terminal. */
const needsTerminal = /test-(?:repl-stdin-push-null|util-styletext)\.js$/;

const resolutionGatingFlags = new Set([
  "--expose-internals",
  "--experimental-bench",
  "--experimental-dtls",
  "--experimental-quic",
  "--experimental-require-module",
  "--experimental-stream-iter",
  "--experimental-vfs",
  "--no-warnings",
]);

/** Files of test/js/node/test that start a hundred processes or more. */
const startsManyProcesses =
  /\/test-(?:runner-(?:cli|cli-randomize|coverage|coverage-thresholds|flag-propagation|global-setup-teardown|reporters|run)|watch-mode|benchmark-node-bench-tools|icu-env)\.m?js$/;

function getNodeParallelTestTimeout(testPath: string): number {
  if (options.step?.includes("-asan-") && startsManyProcesses.test(testPath)) return 180_000;
  if (testPath.endsWith("test-watch-mode.mjs")) return 60_000; // waits for some thirty restarts, one at a time
  if (testPath.endsWith("test-icu-env.js")) return isCI ? 60_000 : 180_000; // starts some 130 processes, one at a time
  if (testPath.endsWith("test-runner-cli.js")) return 60_000; // runs the test runner dozens of times, one at a time
  if (isWindows && testPath.includes("test-inspector-exit-worker-in-wait-for-connection")) return 60_000; // the text itself sleeps 30 seconds on Windows
  if (testPath.endsWith("test-common-wpt-allowed-rejections.js")) return 180_000; // starts dozens of processes, one at a time
  if (testPath.includes("/test/wpt/")) return 180_000; // each runs a folder of Web Platform Tests
  if (testPath.includes("/test/pummel/")) return 180_000; // Node gives this folder six times its timeout
  if (testPath.includes("test-dns")) return 60_000;
  if (testPath.includes("test-cluster-")) return 60_000; // cluster IPC + socket-handle passing is process-heavy under runner concurrency
  if (testPath.includes("-docker-")) return 60_000;
  if (testPath.includes("test-stdin-pipe-large")) return 60_000; // pipes 1MB stdin->stdout through an extra child process; slow under runner concurrency
  if (/test-quic-(stream-truncated-reads-destroy|h3-stream-without-onstream)/.test(testPath)) return 60_000; // wait for several idle timeouts
  if (!isCI) return 60_000; // everything slower in debug mode
  if (options.step?.includes("-asan-")) return 60_000;
  return 20_000;
}

process.on("SIGTRAP", () => {
  console.warn("Test runner received SIGTRAP. Doing nothing.");
});

const { values: options, positionals: filters } = parseArgs({
  allowPositionals: true,
  options: {
    ["node-tests"]: {
      type: "boolean",
      default: false,
    },
    /** Path to bun binary */
    ["exec-path"]: {
      type: "string",
      default: "bun",
    },
    ["step"]: {
      type: "string",
      default: undefined,
    },
    ["build-id"]: {
      type: "string",
      default: undefined,
    },
    ["bail"]: {
      type: "boolean",
      default: false,
    },
    ["shard"]: {
      type: "string",
      default: process.env.BUILDKITE_PARALLEL_JOB || "0",
    },
    ["max-shards"]: {
      type: "string",
      default: process.env.BUILDKITE_PARALLEL_JOB_COUNT || "1",
    },
    ["include"]: {
      type: "string",
      multiple: true,
      default: undefined,
    },
    ["exclude"]: {
      type: "string",
      multiple: true,
      default: undefined,
    },
    ["quiet"]: {
      type: "boolean",
      default: false,
    },
    ["smoke"]: {
      type: "string",
      default: undefined,
    },
    ["vendor"]: {
      type: "string",
      default: undefined,
    },
    ["retries"]: {
      type: "string",
      default: isCI ? "3" : "0", // N retries = N+1 attempts
    },
    ["junit"]: {
      type: "boolean",
      default: false, // Disabled for now, because it's too much $
    },
    ["junit-temp-dir"]: {
      type: "string",
      default: "junit-reports",
    },
    ["junit-upload"]: {
      type: "boolean",
      default: isBuildkite,
    },
    ["coredump-upload"]: {
      type: "boolean",
      default: isBuildkite && isLinux && !isAndroid,
    },
    ["parallel"]: {
      type: "boolean",
      default: false,
    },
    /** Write per-file results as JSON to this path (for test-fix workflows). */
    ["results-json"]: {
      type: "string",
      default: undefined,
    },
  },
});

const cliOptions = options;

if (cliOptions.junit) {
  try {
    cliOptions["junit-temp-dir"] = mkdtempSync(join(tmpdir(), cliOptions["junit-temp-dir"]));
  } catch (err) {
    cliOptions.junit = false;
    console.error(`Error creating JUnit temp directory: ${err instanceof Error ? err.message : err}`);
  }
}

if (options.quiet) {
  isQuiet = true;
}

let allFiles: string[] = [];
let newFiles: string[] = [];
if (isBuildkite) {
  // The pipeline-upload step (.buildkite/ci.ts) already fetched the PR file
  // list once and stored it as build meta-data. Read it from there so each of
  // the ~150 test shards doesn't repeat the GitHub API call and burn through
  // the token's hourly rate limit.
  const cachedAll = getBuildMetadata("pr-all-files");
  const cachedNew = getBuildMetadata("pr-new-files");
  if (cachedAll) {
    try {
      allFiles = JSON.parse(cachedAll) as string[];
      newFiles = cachedNew ? (JSON.parse(cachedNew) as string[]) : [];
      console.log(`- PR file list from build meta-data: ${allFiles.length} files, ${newFiles.length} new files`);
    } catch (e) {
      console.error("Failed to parse pr-*-files meta-data:", e);
      allFiles = [];
      newFiles = [];
    }
  }
  if (allFiles.length === 0) {
    try {
      ({ allFiles, newFiles } = await getPullRequestFiles());
    } catch (e) {
      console.error(e);
    }
  }
}

// Set whenever options["coredump-upload"] is on, which is also the only time it is read.
let coresDir: string | undefined;

if (options["coredump-upload"]) {
  // the image's bake sets this sysctl to /var/bun-cores-$distro-$release-$arch (the `coreDumps` tool of scripts/build/ci-images/spec.ts)
  const sysctl = await spawnWithTimeout({ command: "sysctl", args: ["-n", "kernel.core_pattern"] });
  coresDir = sysctl.stdout;
  if (sysctl.ok) {
    if (coresDir.startsWith("|")) {
      throw new Error("cores are being piped not saved");
    }
    // change /foo/bar/%e-%p.core to /foo/bar
    coresDir = dirname(sysctl.stdout);
  } else {
    throw new Error(`Failed to check core_pattern: ${sysctl.error}`);
  }
}

let remapPort: number | undefined = undefined;

interface TestExpectation {
  filename: string;
  expectations: string[];
  bugs: string[] | undefined;
  modifiers: string[] | undefined;
  comment: string | undefined;
}

function getTestExpectations(): TestExpectation[] {
  const expectationsPath = join(cwd, "test", "expectations.txt");
  if (!existsSync(expectationsPath)) {
    return [];
  }
  const lines = readFileSync(expectationsPath, "utf-8").split(/\r?\n/);

  const expectations: TestExpectation[] = [];

  for (const line of lines) {
    const content = line.trim();
    if (!content || content.startsWith("#")) {
      continue;
    }

    let comment: string | undefined;
    const commentIndex = content.indexOf("#");
    let cleanLine = content;
    if (commentIndex !== -1) {
      comment = content.substring(commentIndex + 1).trim();
      cleanLine = content.substring(0, commentIndex).trim();
    }

    let modifiers: string[] = [];
    let remaining = cleanLine;
    let modifierMatch = remaining.match(/^\[(.*?)\]/);
    if (modifierMatch) {
      modifiers = modifierMatch[1]!.trim().split(/\s+/);
      remaining = remaining.substring(modifierMatch[0].length).trim();
    }

    let expectationValues = ["Skip"];
    const expectationMatch = remaining.match(/\[(.*?)\]$/);
    if (expectationMatch) {
      expectationValues = expectationMatch[1]!.trim().split(/\s+/);
      remaining = remaining.substring(0, remaining.length - expectationMatch[0].length).trim();
    }

    const filename = remaining.trim();
    if (filename) {
      expectations.push({
        filename,
        expectations: expectationValues,
        bugs: undefined,
        modifiers: modifiers.length ? modifiers : undefined,
        comment,
      });
    }
  }

  return expectations;
}

const skipsForExceptionValidation = (() => {
  const path = join(cwd, "test/no-validate-exceptions.txt");
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf-8")
    .split("\n")
    .map(line => line.trim())
    .filter(line => !line.startsWith("#") && line.length > 0);
})();

const skipsForLeaksan = (() => {
  const path = join(cwd, "test/no-validate-leaksan.txt");
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf-8")
    .split("\n")
    .map(line => line.trim())
    .filter(line => !line.startsWith("#") && line.length > 0);
})();

// Informational: a file that passes only on a retry and is not listed here is annotated as a new flake.
const flakyTests = (() => {
  const path = join(cwd, "test/flaky-tests.txt");
  if (!existsSync(path)) return new Set<string>();
  return new Set(
    readFileSync(path, "utf-8")
      .split("\n")
      .map(line => line.split("#")[0]!.trim())
      .filter(line => line.length > 0),
  );
})();
const isKnownFlakyTest = (title: string) => flakyTests.has(title.replaceAll("\\", "/"));

/** The fields of test/parallel-allowlist.json that are read here. */
interface ParallelAllowlist {
  dirs: string[];
  excludeFiles: string[];
}

const parallelAllowlist = (() => {
  try {
    const { dirs, excludeFiles } = JSON.parse(
      readFileSync(join(cwd, "test", "parallel-allowlist.json"), "utf-8"),
    ) as ParallelAllowlist;
    return { dirs: new Set(dirs), excludeFiles: new Set(excludeFiles) };
  } catch (error) {
    console.warn("test/parallel-allowlist.json not loaded:", (error instanceof Error && error.message) || error);
    return { dirs: new Set<string>(), excludeFiles: new Set<string>() };
  }
})();

const isParallelAllowlisted = (testPath: string) => {
  const path = testPath.replaceAll("\\", "/");
  const slash = path.lastIndexOf("/");
  return (
    parallelAllowlist.dirs.has(slash === -1 ? "" : path.slice(0, slash)) && !parallelAllowlist.excludeFiles.has(path)
  );
};

const dockerServicePrefixes = Object.keys(dockerPrestartMap);
const needsDockerService = (testPath: string) => {
  const path = testPath.replaceAll("\\", "/");
  return dockerServicePrefixes.some(prefix => path.startsWith(prefix));
};

/**
 * Returns whether we should validate exception checks running the given test
 */
const shouldValidateExceptions = (test: string): boolean => {
  // Skip-list entries use `/`; on Windows callers pass `\`-separated paths
  // (path.relative) which never match. Normalize before lookup.
  const t = test.replaceAll(sep, "/");
  return !(skipsForExceptionValidation.includes(t) || skipsForExceptionValidation.includes("test/" + t));
};

/**
 * Returns whether we should validate exception checks running the given test
 */
const shouldValidateLeakSan = (test: string): boolean => {
  return !(skipsForLeaksan.includes(test) || skipsForLeaksan.includes("test/" + test));
};

function getTestModifiers(testPath: string): string[] {
  const ext = extname(testPath);
  const filename = basename(testPath, ext);
  const modifiers = filename.split("-").filter(value => value !== "bun");

  const os = getOs();
  const arch = getArch();
  modifiers.push(os, arch, `${os}-${arch}`);

  const distro = getDistro();
  if (distro) {
    modifiers.push(distro, `${os}-${distro}`, `${os}-${arch}-${distro}`);
    const distroVersion = getDistroVersion();
    if (distroVersion) {
      modifiers.push(
        distroVersion,
        `${distro}-${distroVersion}`,
        `${os}-${distro}-${distroVersion}`,
        `${os}-${arch}-${distro}-${distroVersion}`,
      );
    }
  }

  const abi = getAbi();
  if (abi) {
    modifiers.push(abi, `${os}-${abi}`, `${os}-${arch}-${abi}`);
    const abiVersion = getAbiVersion();
    if (abiVersion) {
      modifiers.push(
        abiVersion,
        `${abi}-${abiVersion}`,
        `${os}-${abi}-${abiVersion}`,
        `${os}-${arch}-${abi}-${abiVersion}`,
      );
    }
  }

  return modifiers.map(value => value.toUpperCase());
}

/**
 * Smoke-checks that this agent actually matches the platform the CI step was
 * generated for. The step exports EXPECTED_PLATFORM_* (see getTestBunStep in
 * .buildkite/ci.ts); we compare against the same utils the agent uses to
 * emit its tags. Catches misrouted jobs (e.g. a macOS 26 step landing on a
 * macOS 15 box) before any test runs, instead of producing silently-wrong
 * results for a whole shard.
 */
function assertExpectedPlatform() {
  const expectedOs = process.env.EXPECTED_PLATFORM_OS;
  if (!expectedOs) {
    return; // step does not declare expectations (e.g. local runs)
  }

  const checks: [key: string, expected: string | undefined, actual: string | undefined][] = [
    ["os", expectedOs, getOs()],
    ["arch", process.env.EXPECTED_PLATFORM_ARCH, getArch()],
    ["abi", process.env.EXPECTED_PLATFORM_ABI, getAbi()],
    ["distro", process.env.EXPECTED_PLATFORM_DISTRO, getDistro()],
  ];

  const expectedRelease = process.env.EXPECTED_PLATFORM_RELEASE;
  if (expectedRelease) {
    // Major-version prefix match: "26" accepts "26.4", "25.04" accepts "25.04.1".
    const actualRelease = getDistroVersion();
    const ok = actualRelease === expectedRelease || `${actualRelease}.`.startsWith(`${expectedRelease}.`);
    checks.push(["release", expectedRelease, ok ? expectedRelease : actualRelease]);
  }

  // Fail closed: a declared expectation with no detectable actual value is a
  // mismatch (e.g. a musl step on a box where the ABI probe fails).
  const mismatches = checks.filter(([, expected, actual]) => expected && expected !== actual);
  if (mismatches.length) {
    const details = mismatches
      .map(([k, e, a]) => `${k}: step expects "${e}", agent is ${a ? `"${a}"` : "(undetected)"}`)
      .join("\n  ");
    console.error(`Platform smoke check FAILED, this job landed on the wrong agent:\n  ${details}`);
    process.exit(1);
  }

  !isQuiet &&
    console.log(
      "Platform check:",
      checks
        .filter(([, e]) => e)
        .map(([k, e]) => `${k}=${e}`)
        .join(" "),
      "(ok)",
    );
}

type Limit = <T>(fn: () => Promise<T>) => Promise<T>;

/**
 * Returns a function that runs at most `concurrency` of the functions passed to it at once.
 * The rest start in the order they were passed, each when an earlier one settles, whether
 * that one resolved or rejected.
 */
function createLimit(concurrency: number): Limit {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async fn => {
    if (running < concurrency) {
      running++;
    } else {
      await new Promise<void>(resolve => waiting.push(resolve));
    }
    try {
      return await fn();
    } finally {
      // The slot goes straight to the next in line, so that a later caller cannot take it first.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

async function runTests(downloaded: Promise<string> | undefined, printed: Promise<void> | void): Promise<TestResult[]> {
  assertExpectedPlatform();
  const reportPressure = watchPressure();

  const parallelism = options.parallel ? availableParallelism() : 1;
  const parallelSafeCap = isMacOS ? 4 : Infinity;
  // The AoT programs come first and no test runs beside them. Their driver gets a job per core: it and this runner only wait.
  const aotWidth = parallelism > 1 ? parallelism : Math.min(parallelSafeCap, availableParallelism());

  type AotOutput = {
    exitCode: number | null;
    signal: string | null;
    stdout: string;
    stderr: string;
    overLimit?: string;
  };
  type AotDriverLine =
    | { file: string; state: "compiling" }
    | { file: string; state: "pass"; compileMs: number; runMs: number; plainMs: number }
    | {
        file: string;
        state: "fail";
        stage: string;
        message: string;
        expected?: AotOutput;
        actual?: AotOutput;
        buildAgain?: AotOutput;
        expectedAgain?: AotOutput;
        actualAgain?: AotOutput;
      }
    | { file: string; state: "skip"; message: string };
  type AotVerdict = Exclude<AotDriverLine, { state: "compiling" }>;

  /** One process compiles `files`, runs each program and plain Bun on the same file, and prints a line of JSON for each. */
  const runAotDriver = async (bun: string, files: string[]) => {
    const verdicts = new Map<string, AotVerdict>();
    const started = new Set<string>();
    const byPath = new Map(files.map(testPath => [join(testsPath, testPath), testPath]));
    const folder = ownTemporaryFolder(mkdtempSync(join(tmpdir(), "aot-programs-")));
    const list = join(folder, "files.txt");
    writeFileSync(list, [...byPath.keys()].join("\n") + "\n");
    let unfinishedLine = "";
    let unexpectedLine: string | undefined;
    // The installs print meanwhile.
    let said = "";
    const { error, exitCode, crashes } = await spawnBun(bun, {
      args: [aotDriver, ...flagsOfAotDriver(bun), `--jobs=${aotWidth}`, `--files-from=${list}`],
      cwd,
      timeout: Math.max(60_000, Math.min(60 * 60_000, jobBudgetMs() - 5 * 60_000)),
      idleTimeout: 4 * 60_000,
      // It ends what it started when it is asked to end.
      gracefulTimeout: true,
      stdout: chunk => {
        const lines = (unfinishedLine + chunk).split("\n");
        unfinishedLine = lines.pop()!; // split() returns at least one element
        for (const text of lines) {
          if (!text.trim()) continue;
          // Anything may print here some day. An error thrown out of this callback would end the runner.
          let line: AotDriverLine | undefined;
          try {
            line = JSON.parse(text);
          } catch {}
          const testPath = byPath.get(line?.file!);
          if (testPath !== undefined && line!.state === "compiling") started.add(testPath);
          else if (testPath !== undefined && ["pass", "fail", "skip"].includes(line!.state))
            verdicts.set(testPath, line as AotVerdict);
          else {
            unexpectedLine ??= text.slice(0, 500);
            console.log(
              `${getAnsi("yellow")}${aotDriver} printed a line that is no result: ${text.slice(0, 2000)}${getAnsi("reset")}`,
            );
          }
        }
      },
      stderr: chunk => void (said += chunk),
    });
    rmSync(folder, { recursive: true, force: true });
    return {
      said,
      verdicts,
      unfinished: [...started].filter(testPath => !verdicts.has(testPath)),
      died:
        exitCode !== 0 && exitCode !== 1
          ? `${error ?? `exit code ${exitCode}`}${crashes ?? ""}`
          : unexpectedLine !== undefined
            ? `it printed a line that is no result: ${unexpectedLine}`
            : undefined,
    };
  };

  // Installs share a cache, so they run one at a time.
  const installPaths = isQuiet ? [] : [cwd, testsPath];
  // TODO: remove windows exclusion here
  const installRemap = async (bun: string) => isCI && !isWindows && installCiRemapServer(bun).catch(console.warn);
  const earlyInstalls = earlyBun.then(bun => {
    if (!bun) return undefined;
    const remapInstalled = installRemap(bun);
    const results = remapInstalled.then(async () => {
      const results: TestResult[] = [];
      for (const path of installPaths) {
        results.push(await spawnBunInstall(bun, { cwd: path, stdout: () => {}, stderr: () => {} }));
      }
      return results;
    });
    // Listing blocks this thread for seconds, so the first install is spawned before it.
    const listed = new Promise(setImmediate).then(() => {
      const tests = getRelevantTests(testsPath, getTestModifiers(profileName), getTestExpectations(), bun);
      const programs = tests.filter(isAotProgram);
      const driver = programs.length ? runAotDriver(bun, programs) : undefined;
      driver?.catch(() => {});
      return { tests, driver };
    });
    listed.catch(() => {});
    return { revision: getRevision(bun), remapInstalled, results: results.catch(() => []), listed };
  });

  const execPath = downloaded ? await downloaded : getExecPath(options["exec-path"]);
  await printed;
  !isQuiet && console.log("Bun:", execPath);

  const expectations = getTestExpectations();
  const modifiers = getTestModifiers(execPath);
  !isQuiet && console.log("Modifiers:", modifiers);

  const revision = getRevision(execPath);
  !isQuiet && console.log("Revision:", revision);

  // Setup that only tests need runs in the background of the slower steps below.
  let early = await earlyInstalls;
  if (early) {
    const ended = Promise.allSettled([early.results, early.listed.then(({ driver }) => driver)]);
    // getExecPathFromBuildkite() has its copy by now.
    ended
      .then(async () => rmSync(dirname(dirname((await earlyBun)!)), { recursive: true, force: true, maxRetries: 3 }))
      // Windows may still hold the executable.
      .catch(console.warn);
    if (early.revision !== revision || basename(execPath, extname(execPath)) !== profileName) {
      await ended;
      early = undefined;
    }
  }
  const remapInstalled = early?.remapInstalled ?? installRemap(execPath);

  const { tests, driver } = early
    ? await early.listed
    : { tests: getRelevantTests(testsPath, modifiers, expectations, execPath), driver: undefined };
  const beforeFirstTest: (Promise<unknown> | undefined)[] = [
    unpackToolsOfTheEngine?.(tests.some(startsToolsOfTheEngine)),
  ];
  !isQuiet && console.log("Running tests:", tests.length);

  // Start the docker-service coordinator (test/docker/coordinator.ts). It
  // owns every `docker compose` invocation for this shard — `compose up` is
  // not concurrency-safe, so exactly one process runs it — and prestarts the
  // services this shard's tests need (mysql/postgres/redis/…) in the
  // background while getVendorTests below installs vendor deps. Tests reach
  // it through the unix socket in BUN_DOCKER_COORDINATOR (inherited by every
  // spawned test process); ensure() waits for the coordinator's ready message
  // instead of shelling out to compose itself. Without the env var, ensure()
  // falls back to running compose directly. Linux-only — macOS / Windows CI
  // don't run docker tests. Lifetime is tied to this process via the stdin
  // pipe.
  if (isCI && isLinux && spawnSync("docker", ["compose", "version"], { stdio: "ignore" }).status === 0) {
    const coordinatorSocket = join(tmpdir(), `bun-docker-${process.pid}.sock`);
    const coordinator = spawn(execPath, [join(cwd, "test", "docker", "coordinator.ts"), ...tests], {
      stdio: ["pipe", "pipe", "inherit"],
      env: { ...process.env, BUN_DOCKER_COORDINATOR_SOCKET: coordinatorSocket },
    }) as ChildProcessByStdio<Socket, Socket, null>; // see SpawnedProcess
    coordinator.on("error", err => console.warn("docker coordinator spawn failed:", err.message));
    process.once("exit", () => coordinator.kill());

    // Don't point tests at the socket until it's actually listening; if the
    // coordinator never gets there, tests use the direct-compose fallback.
    const ready = new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 15_000);
      timer.unref?.();
      let buffered: string | null = "";
      coordinator.stdout.on("data", (chunk: Buffer) => {
        process.stdout.write(chunk);
        if (buffered !== null) {
          buffered += chunk;
          if (buffered.includes("COORDINATOR_READY")) {
            buffered = null;
            clearTimeout(timer);
            resolve(true);
          }
        }
      });
      coordinator.once("exit", () => {
        clearTimeout(timer);
        resolve(false);
      });
      coordinator.once("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    beforeFirstTest.push(
      ready.then(ready => {
        if (ready) {
          process.env.BUN_DOCKER_COORDINATOR = coordinatorSocket;
        } else {
          console.warn("docker coordinator did not become ready; tests will run compose directly");
          coordinator.kill();
        }
        // Never keep the runner alive on the coordinator's account; it exits on
        // stdin EOF when the runner is gone.
        coordinator.unref();
        coordinator.stdin?.unref?.();
        coordinator.stdout?.unref?.();
      }),
    );
  }

  let vendorTests: VendorTest[] | undefined;
  let vendorTotal = 0;
  if (
    (options.vendor !== undefined && /true|1|yes|on/i.test(options.vendor)) ||
    (isCI && typeof options.vendor === "undefined")
  ) {
    vendorTests = await getVendorTests(cwd);
    if (vendorTests.length) {
      vendorTotal = vendorTests.reduce((total, { testPaths }) => total + testPaths.length + 1, 0);
      !isQuiet && console.log("Running vendor tests:", vendorTotal);
    }
  }

  let i = 0;
  let total = vendorTotal + tests.length + 2;

  const okResults: TestResult[] = [];
  const flakyResults: TestResult[] = [];
  const flakyResultsTitles: string[] = [];
  const failedResults: TestResult[] = [];
  const failedResultsTitles: string[] = [];
  console.log("parallelism", parallelism);
  const limit = createLimit(parallelism);

  // Test paths that are process-parallel safe by naming convention
  // (js/node/test/parallel/, js/bun/test/parallel/): ~2.8k files with a ~50ms
  // median that spend almost all their wall time in `bun` startup. These run
  // as a separate N-wide phase AFTER every other test in the shard has
  // finished, so no parallel-safe process ever overlaps a serial test (an
  // overlap surfaced new flakes in tight-timeout / port-bind tests such as
  // dns-tcp-bidirectional-poll and test-https-timeout). `--parallel` already
  // widens `limit` above and supersedes this split. macOS is capped at 4: the
  // Intel minis are 6-core i7-8700B (12 HT threads => width 11), and each
  // M2 Ultra host runs two 18-vCPU tart VMs (width 17 apiece, 34 on 24
  // cores when both are busy); both hit the 45-minute job timeout uncapped.
  const parallelSafeWidth =
    parallelism > 1 ? parallelism : Math.min(parallelSafeCap, Math.max(availableParallelism() - 1, 1));
  const parallelSafeLimit = parallelism > 1 ? limit : createLimit(parallelSafeWidth);
  // A file that builds many executables waits for one build or one run most of the time: alone it keeps between two and
  // three processors busy, whatever their number. On four processors all of them, the file cache included, held 2.4 GB
  // at the most one at a time, 3.5 GB two at a time and 4.5 GB three at a time.
  const buildingFilesWidth =
    parallelism > 1
      ? 1
      : Math.max(
          1,
          Math.min(parallelSafeCap, Math.ceil(availableParallelism() / 3), Math.floor(totalmem() / (3 * 1024 ** 3))),
        );
  const isParallelSafeTest = (testPath: string) => {
    const p = pathInNodeSuite(testPath);
    return p.includes("js/node/test/parallel/") || p.includes("js/bun/test/parallel/");
  };
  console.log("parallel-safe width", parallelSafeWidth);
  const validationApplies = basename(execPath).includes("asan") || !isCI;

  /**
   * @param concurrent this call may overlap with other runTest calls
   * @param saysDuration of a concurrent call: the title is logged when it has passed, with the seconds it took, as for a file of a bucket, and what a failure printed is logged too
   */
  const runTest = async (
    title: string,
    fn: (index: number) => Promise<TestResult>,
    concurrent = parallelism > 1,
    maxAttempts = 1 + (parseInt(options.retries) || 0),
    saysDuration = false,
  ): Promise<TestResult | undefined> => {
    const index = ++i;

    let result: TestResult | undefined, failure: TestResult | undefined, flaky: boolean | undefined;
    let attempt = 1;
    for (; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        await new Promise(resolve => setTimeout(resolve, 5000 + Math.random() * 10_000));
      }

      let grouptitle = `${getAnsi("gray")}[${index}/${total}]${getAnsi("reset")} ${title}`;
      if (attempt > 1) grouptitle += ` ${getAnsi("gray")}[attempt #${attempt}]${getAnsi("reset")}`;

      const startedAt = Date.now();
      if (concurrent && saysDuration) {
        // Where a further try begins. The title of the first alone would be taken for a file that took no time.
        if (attempt > 1) console.log(grouptitle);
        result = await fn(index);
        const seconds = ((Date.now() - startedAt) / 1000).toFixed(2);
        if (result.ok) console.log(`${grouptitle} ${getAnsi("gray")}(${seconds}s)${getAnsi("reset")}`);
      } else if (concurrent) {
        console.log(grouptitle);
        result = await fn(index);
      } else {
        result = await startGroup(grouptitle, () => fn(index));
      }

      const { ok, stdoutPreview, error } = result;
      if (ok) {
        if (failure) {
          flakyResults.push(failure);
          flakyResultsTitles.push(title);
        } else {
          okResults.push(result);
        }
        break;
      }

      // A job that is ended at its limit does not say which file hung, so each further try may take less of what is left.
      const isLastAttempt = attempt >= maxAttempts || Date.now() - startedAt > jobBudgetMs() / attempt;
      const color = isLastAttempt ? "red" : "yellow";
      const label = `${getAnsi(color)}[${index}/${total}] ${title} - ${error}${getAnsi("reset")}`;
      if (concurrent) {
        // Don't open a group mid-phase: it would re-anchor the log viewer's
        // folding for every concurrent title printed after it.
        console.log(label);
        if (saysDuration && isCI) process.stderr.write(stdoutPreview);
      } else {
        startGroup(label, () => {
          if (!isCI) return;
          process.stderr.write(stdoutPreview);
        });
      }

      failure ||= result;
      flaky ||= true;

      if (isLastAttempt || isAlwaysFailure(error)) {
        flaky = false;
        failedResults.push(failure);
        failedResultsTitles.push(title);
        break;
      }
    }

    if (!failure) {
      return result;
    }

    if (isBuildkite) {
      // Group flaky tests together, regardless of the title; unlisted flakes get their own group above the known ones.
      const newFlaky = flaky && !title.endsWith("package.json") && !isKnownFlakyTest(title);
      const context = flaky ? (newFlaky ? "flaky-new" : "flaky") : title;
      const style = flaky ? "warning" : "error";
      const priority = newFlaky ? 4 : 3;
      if (!flaky) attempt = 1; // no need to show the retries count on failures, we know it maxed out

      const result = title.startsWith("vendor") ? { ...failure, testPath: title } : failure;
      const content = formatTestToMarkdown(result, false, attempt - 1, newFlaky);
      if (content) {
        reportAnnotationToBuildkite({ context, label: title, content, style, priority });
      }
    }

    if (isGithubAction) {
      const summaryPath = process.env.GITHUB_STEP_SUMMARY;
      if (summaryPath) {
        const longMarkdown = formatTestToMarkdown(failure, false, attempt - 1);
        appendFileSync(summaryPath, longMarkdown);
      }
      const shortMarkdown = formatTestToMarkdown(failure, true, attempt - 1);
      appendFileSync("comment.md", shortMarkdown);
    }

    if (options.bail) {
      markBuildkiteStepReported();
      process.exit(getExitCode("fail"));
    }

    return result;
  };

  // The programs need nothing from node_modules, and compiling them is CPU-bound. An install waits for the disk, so the driver
  // starts beside the installs, with the Bun that arrives first. No test runs beside it.
  const aotPrograms = tests.filter(isAotProgram);
  let earlyAotDriver = driver ?? (aotPrograms.length ? runAotDriver(bunFor(execPath, "aot/"), aotPrograms) : undefined);
  // runAotPrograms() awaits it.
  earlyAotDriver?.catch(() => {});

  const { promise: installsEnded, resolve: endInstalls } = Promise.withResolvers<void>();
  beforeFirstTest.push(
    remapInstalled.then(installed => installed && startCiRemapServer(execPath, installsEnded)).catch(console.warn),
  );

  await remapInstalled;
  const installed = (await early?.results) ?? [];
  for (const [index, path] of installPaths.entries()) {
    const title = relative(cwd, join(path, "package.json")).replace(/\\/g, "/");
    await runTest(title, async () => {
      const result = installed[index];
      // A retry installs again.
      delete installed[index];
      if (!result) return spawnBunInstall(execPath, { cwd: path });
      process.stdout.write(result.stdout);
      return result;
    });
  }
  endInstalls();

  const isNapiAddonTest = (t: string) => /napi[\\/]node-napi-tests[\\/].*[\\/]do\.test\.ts$/.test(t);
  const napiAddonDirs = [...new Set(tests.filter(isNapiAddonTest).map(t => dirname(join(testsPath, t))))];
  let napiPrebuild: Promise<{ ok: boolean; error: SpawnResult["error"]; output: string; seconds: number }> | null =
    null;
  if (napiAddonDirs.length) {
    let output = "";
    const started = Date.now();
    napiPrebuild = spawnBun(execPath, {
      args: [join(testsPath, "napi/node-napi-tests/prebuild.ts"), ...napiAddonDirs],
      cwd,
      timeout: integrationTimeout,
      stdout: chunk => (output += chunk),
      stderr: chunk => (output += chunk),
    }).then(({ ok, error }) => ({ ok, error, output, seconds: (Date.now() - started) / 1000 }));
  }
  const awaitNapiPrebuild = async (testPath: string) => {
    if (napiPrebuild && isNapiAddonTest(testPath)) {
      const { ok, error, output, seconds } = await napiPrebuild;
      napiPrebuild = null;
      startGroup(`napi prebuild: ${napiAddonDirs.length} addon(s), ${seconds.toFixed(1)}s`);
      process.stdout.write(output);
      if (!ok) console.warn("napi prebuild failed; each do.test.ts builds its own addon:", error);
    }
  };

  let nodeHelpersError: string | undefined;
  if (!isWindows && tests.some(t => needsNodeHelpers.test(t))) {
    beforeFirstTest.push(
      spawnBun(execPath, {
        args: [join(testsPath, "js/node/tools/build-helpers.ts")],
        cwd,
        timeout: integrationTimeout,
      }).then(({ ok, error }) => {
        if (!ok) nodeHelpersError = `build-helpers.ts failed: ${error}`;
      }),
    );
  }

  if (tests.some(t => /js[\\/]node[\\/]test[\\/]ffi[\\/]/.test(t))) {
    beforeFirstTest.push(
      spawnBun(execPath, {
        args: [join(testsPath, "js/node/ffi/build-fixture-library.ts")],
        cwd,
        timeout: integrationTimeout,
      }).then(
        ({ ok, error, stdout }) =>
          ok || console.warn("Failed to build the library of node:ffi's tests:", error, stdout),
      ),
    );
  }

  if (!failedResults.length) {
    await Promise.all(beforeFirstTest);

    // These skip without ESLint. The other files still run if it cannot be installed.
    const needsESLint = (path: string) => isNodeTest(path) && basename(path).startsWith("test-eslint-");
    let eslintInstallError: string | undefined;
    if (!isQuiet && tests.some(needsESLint)) {
      total++;
      const install = await runTest("test/js/node/tools/eslint/package.json", () =>
        spawnBunInstall(execPath, {
          args: ["install", "--frozen-lockfile", "--ignore-scripts"],
          cwd: join(testsPath, "js/node/tools/eslint"),
        }),
      );
      if (!install?.ok) eslintInstallError = `installing ESLint failed: ${install?.error}`;
    }

    const runOneTest = async (testPath: string, concurrent: boolean, saysDuration = false) => {
      await awaitNapiPrebuild(testPath);
      const eslintError = needsESLint(testPath) ? eslintInstallError : undefined;
      const absoluteTestPath = join(testsPath, testPath);
      const title = relative(cwd, absoluteTestPath).replaceAll(sep, "/");
      if (isNodeTest(testPath)) {
        const testContent = readFileSync(absoluteTestPath, "utf-8");
        const flagsMatch = /^\/\/ Flags:[^\S\r\n]+(--[^\r\n]*)$/m.exec(testContent);
        const allFlags = flagsMatch?.[1]!.split(/\s+/) ?? [];
        // What these name decides how the imports of the file resolve. The name is relative to Node's checkout.
        const hasLoaderFlag = allFlags.includes("--import") || allFlags.includes("--experimental-loader");
        const testFlags = hasLoaderFlag
          ? allFlags
          : allFlags.filter(flag => resolutionGatingFlags.has(flag.split("=")[0]!));
        let runWithBunTest = title.includes("needs-test") || testContent.includes("node:test");
        // don't wanna have a filter for includes("bun:test") but these need our mocks
        runWithBunTest ||= title === "test/js/node/test/parallel/test-fs-append-file-flush.js";
        runWithBunTest ||= title === "test/js/node/test/parallel/test-fs-write-file-flush.js";
        runWithBunTest ||= title === "test/js/node/test/parallel/test-fs-write-stream-flush.js";
        // A file that only drives node:test's run() is the parent of the run,
        // not a test file: Node executes it as a plain script, and under
        // `bun test` a file registering no tests of its own exits before its
        // run() finishes. Files that also register tests at the top level (as
        // opposed to inside a NODE_TEST_CONTEXT child branch) still need
        // `bun test`.
        const importsRun =
          /\brun\b[^\n]*=\s*require\(['"]node:test['"]\)/.test(testContent) ||
          /import\s*{[^}]*\brun\b[^}]*}\s*from\s*['"]node:test['"]/.test(testContent);
        // Registrations behind a NODE_TEST_CONTEXT guard belong to the child
        // run() spawns, not to this process; an unindented one is this file's
        // own and must keep `bun test`, or it silently never runs and the file
        // "passes" having tested nothing. Requiring the guard as well keeps a
        // file whose only registrations are indented for some other reason
        // (inside an `if`, an IIFE) on `bun test`, where the worst case is a
        // real run rather than a vacuous pass.
        const registersAtColumnZero = /^(?:test|it|describe|suite)\s*[.(]/m.test(testContent);
        const registersTests = /(?:^|[^.\w])(?:test|it|describe|suite)\s*[.(]/m.test(testContent);
        const guardsOnTestContext = testContent.includes("NODE_TEST_CONTEXT");
        const isRunDriver = importsRun && !registersAtColumnZero && (!registersTests || guardsOnTestContext);
        // The needs-test filename opt-in wins over this heuristic.
        if (isRunDriver && !title.includes("needs-test")) runWithBunTest = false;
        if (needsNodeRunner.has(title.slice("test/js/node/test/".length))) runWithBunTest = false;
        // node:test has two implementations: Node's runner in a plain script, and one on bun:test under `bun test`.
        const asNode = runsAsNode.has(title.slice("test/js/node/test/".length)) || title.includes("/test/wpt/");
        const subcommands =
          !runWithBunTest || asNode ? ["run"] : testContent.includes("bun:test") ? ["test"] : ["run", "test"];
        const env: SpawnEnv = {
          FORCE_COLOR: "0",
          NO_COLOR: "1",
          BUN_DEBUG_QUIET_LOGS: "1",
          // Node parity: a node test process exits only when its event loop
          // drains, and common.mustCall() verifies counts in 'exit' handlers.
          BUN_TEST_DRAIN_EVENT_LOOP: "1",
        };
        if (testContent.includes("process.env.TEST_PARALLEL")) {
          // As Node's tools/test.py sets it. Without it, these files run subtests at once that share a file or race a clock.
          env.TEST_PARALLEL = /\/test\/(?:sequential|abort)\//.test(pathInNodeSuite(title)) ? "0" : "1";
        }
        if (
          /test-util-styletext|test-console-tty-colors|test-util-debug\.js|test-repl-colors|test-output-.*-color(?:-tty)?\.mjs/.test(
            title,
          )
        ) {
          // These assert node's own color decisions against a TTY, so they need a
          // color-capable environment they can then override per case. Drop the forced
          // settings above, spawnBun's FORCE_COLOR, and CI (which resolves to "no color"
          // in containers that don't identify the vendor), and pin TERM so every agent
          // agrees.
          env.FORCE_COLOR = undefined;
          env.NO_COLOR = undefined;
          env.NODE_DISABLE_COLORS = undefined;
          env.CI = undefined;
          env.TERM = "xterm-256color";
        }
        // These compare the colors and the paths that reporters print, as they are in Node's own checkout.
        const isTestRunnerTest = /\/test-runner[-/]/.test(title);
        if (isTestRunnerTest) {
          env.FORCE_COLOR = undefined;
          // Empty counts as unset, and test/preload.ts leaves it so.
          env.NO_COLOR = "";
        }
        const crashesIntentionally = /\/(?:ffi\/test-ffi-readonly-write|abort\/test-signal-handler)\.js$/.test(title);
        if (crashesIntentionally) env.BUN_CRASH_REPORT_URL = "";
        if (!isWindows && pathInNodeSuite(title).includes("/sequential/")) {
          // Sequential node tests share common.PORT (12346); a cluster worker
          // or child_process subprocess that outlives its test can keep that
          // port bound and flake the next file. --no-orphans wires
          // PR_SET_PDEATHSIG / kqueue parent watch so the whole tree dies with
          // the test process. Scoped to sequential/ because parallel/ has
          // tests that assert a detached grandchild survives its parent
          // (test-child-process-*-detached.js), which this flag defeats.
          env.BUN_FEATURE_FLAG_NO_ORPHANS = "1";
        }
        if ((basename(execPath).includes("asan") || !isCI) && shouldValidateExceptions(testPath)) {
          env.BUN_JSC_validateExceptionChecks = "1";
          // On Linux too: without it the first stream of test-fs-read-stream-pos.js ends just ahead of the timer of the second, which finds nothing to read.
          env.BUN_JSC_dumpSimulatedThrows = "1";
        }
        if ((basename(execPath).includes("asan") || !isCI) && shouldValidateLeakSan(testPath)) {
          env.BUN_DESTRUCT_VM_ON_EXIT = "1";
          env.ASAN_OPTIONS = "allow_user_segv_handler=1:disable_coredump=0:detect_leaks=1:abort_on_error=1";
          // prettier-ignore
          env.LSAN_OPTIONS = `malloc_context_size=30:print_suppressions=0:suppressions=${process.cwd()}/test/leaksan.supp`;
        }
        return runTest(
          title,
          async index => {
            const needsLongExecPath = isCI && isMusl && title.endsWith("/parallel/test-fs-readfile-one-roundtrip.js");
            const command = asNode ? linkAsNode(execPath) : needsLongExecPath ? linkAtLongPath(execPath) : execPath;
            const inTerminal = !isWindows && needsTerminal.test(title);
            const needsNodeCheckoutCwd = isTestRunnerTest || hasLoaderFlag || testContent.includes("'test/addons/");
            const file = testContent.includes("requireNoPackageJSONAbove()")
              ? copyOutOfRepository(absoluteTestPath)
              : absoluteTestPath;
            const spawnSubcommand = (subcommand: string) =>
              spawnBun(inTerminal ? execPath : command, {
                cwd: needsNodeCheckoutCwd && subcommand === "run" ? join(testsPath, "js", "node") : cwd,
                args: [
                  ...(inTerminal ? [join(testsPath, "js/node/tools/run-in-terminal.ts"), command] : []),
                  ...(asNode ? [] : [subcommand]),
                  "--config=" + join(import.meta.dirname, "../bunfig.node-test.toml"),
                  ...(subcommand === "run" ? testFlags : []),
                  // A test that starts many processes passes the default of 5 seconds.
                  ...(subcommand === "test" &&
                  (hasSanitizer(execPath) || /\/test-(?:runner|watch|run-watch)-/.test(title))
                    ? [`--timeout=${getNodeParallelTestTimeout(title)}`]
                    : []),
                  file,
                ],
                timeout: getNodeParallelTestTimeout(title),
                // These abort a child on purpose.
                disableCoreFiles:
                  !isWindows &&
                  (crashesIntentionally ||
                    /js\/node\/test\/(?:abort\/|pummel\/test-heap|report\/test-report-fatalerror-)/.test(title)),
                env: {
                  ...env,
                  // test/common/tmpdir.js derives `.tmp.${TEST_SERIAL_ID}` from this;
                  // a unique value per test file keeps concurrent tmpdir.refresh()
                  // calls from wiping each other when parallelSafeWidth > 1.
                  TEST_SERIAL_ID: String(index),
                },
                stdout: concurrent ? () => {} : pipeTestStdout(process.stdout),
                stderr: concurrent ? () => {} : pipeTestStdout(process.stderr),
              });
            let result = await spawnSubcommand(subcommands[0]!);
            if (result.ok && subcommands[1]) result = await spawnSubcommand(subcommands[1]);
            if (nodeHelpersError && needsNodeHelpers.test(title)) {
              result = { ...result, ok: false, error: nodeHelpersError };
            }
            if (eslintError) {
              result = { ...result, ok: false, error: eslintError };
            }
            const { ok, error, stdout, crashes, exitCode, signalCode, duration } = result;
            const mb = 1024 ** 3;
            let stdoutPreview = stdout.slice(0, mb).split("\n").slice(0, 50).join("\n");
            if (crashes) stdoutPreview += crashes;
            return {
              testPath: title,
              ok: ok,
              status: ok ? "pass" : "fail",
              error: error,
              errors: [],
              tests: [],
              stdout: stdout,
              stdoutPreview: stdoutPreview,
              exitCode,
              signalCode,
              duration,
            };
          },
          concurrent,
          eslintError ? 1 : undefined,
        );
      } else {
        let attempt = 0;
        return runTest(
          title,
          async () =>
            spawnBunTest(bunForTry(execPath, testPath, ++attempt), join("test", testPath), {
              cwd,
              filesAtATime: saysDuration ? buildingFilesWidth : 1,
              stdout: concurrent ? () => {} : pipeTestStdout(process.stdout),
              stderr: concurrent ? () => {} : pipeTestStdout(process.stderr),
            }),
          concurrent,
          undefined,
          saysDuration,
        );
      }
    };

    const runParallelBucket = async (execPath: string, bucketFiles: string[]) => {
      for (const t of bucketFiles) await awaitNapiPrebuild(t);
      const width = parallelSafeWidth;
      const label = `${bucketFiles.length} files in parallel (${width}×)`;
      const range = `${getAnsi("gray")}[${i + 1}-${i + bucketFiles.length}/${total}]${getAnsi("reset")}`;
      const junitPath = join(
        cwd,
        `parallel-bucket-junit-${(options.step || getOs()).replace(/[^a-zA-Z0-9._-]/g, "_")}-shard${options.shard ?? 0}-${i + 1}.xml`,
      );
      const isAsan = basename(execPath).includes("asan");
      const perTestTimeout = Math.ceil(testTimeout / 2) * (isAsan ? 3 : 1);
      const env: SpawnEnv = {};
      if (validationApplies) {
        Object.assign(env, validatesExceptionChecks);
        env.BUN_DESTRUCT_VM_ON_EXIT = "1";
        env.ASAN_OPTIONS = "allow_user_segv_handler=1:disable_coredump=0:detect_leaks=1:abort_on_error=1";
        env.LSAN_OPTIONS = `malloc_context_size=30:print_suppressions=0:suppressions=${process.cwd()}/test/leaksan.supp`;
      }
      if (isAsan || buildsManyExecutables(bucketFiles[0]!)) env.BUN_FEATURE_FLAG_NO_ORPHANS = "1";

      const byPath = new Map(bucketFiles.map(t => [join("test", t).replaceAll("\\", "/"), t]));
      const norm = (p: string) =>
        byPath.get(
          p
            .trim()
            .replace(/:$/, "")
            .replace(/ \(\d+s\)$/, "")
            .replaceAll("\\", "/"),
        );

      // The report of a file that passed waits for whoever asks next.
      if (remapPort) {
        const left = await fetch(`http://localhost:${remapPort}/traces`)
          .then(it => it.text())
          .catch(String);
        if (left !== "[]") console.log("crashes reported before the batch:", left);
      }

      const { ok, error, stdout, crashes, hasCrashed } = await startGroup(`${range} ${label}`, () =>
        spawnBun(execPath, {
          args: [
            "test",
            `--parallel=${width}`,
            // A test holds the executables that it has built until it ends. The files of the bucket share the processors, and
            // more tests under way in a file than its share of them end no sooner: their executables only lie there together.
            ...(buildsManyExecutables(bucketFiles[0]!)
              ? [`--max-concurrency=${Math.ceil(availableParallelism() / width)}`]
              : []),
            `--timeout=${perTestTimeout}`,
            "--dots",
            "--reporter=junit",
            `--reporter-outfile=${junitPath}`,
            ...bucketFiles.map(t => join(testsPath, t)),
          ],
          cwd,
          timeout: Math.max(
            60_000,
            Math.min(Math.max(10 * 60_000, bucketFiles.length * 5_000), jobBudgetMs() - 5 * 60_000),
          ),
          idleTimeout: parseInt(process.env.BUN_RUNNER_BATCH_IDLE_MS || "", 10) || 4 * 60_000,
          gracefulTimeout: true,
          env,
          stdout: pipeTestStdout(process.stdout),
          stderr: pipeTestStdout(process.stderr),
        }),
      );
      if (crashes) process.stderr.write(crashes);

      let suites = new Map<string, JunitFileSuite>(); // repo-relative path -> { failures, seconds, cases: [{name, message}] }
      try {
        suites = parseJunitFileSuites(readFileSync(junitPath, "utf-8"));
      } catch {}
      if (suites.size && isBuildkite) uploadArtifactsToBuildkite(junitPath);
      else rmSync(junitPath, { force: true });

      const failed = new Set<string>(); // ran and failed (or hung) — a solo pass is a parallel-mode flake
      const incomplete = new Set<string>(); // never finished/started — re-run quietly
      let evidence = suites.size > 0;
      if (!ok && suites.size) {
        for (const t of bucketFiles) {
          const suite = suites.get(join("test", t).replaceAll("\\", "/"));
          if (suite === undefined) incomplete.add(t);
          // "(aborted)" stands for what a crash in another file kept this one from running.
          else if (suite.cases.length && suite.cases.every(({ name }) => name === "(aborted)")) incomplete.add(t);
          else if (suite.failures > 0) failed.add(t);
        }
      } else if (!ok) {
        let list: "running" | "not-started" | null = null; // while inside an interrupt report list
        for (const line of stripAnsi(stdout).split(/\r?\n/)) {
          if (line.startsWith("Interrupted while still running:")) {
            list = "running";
            continue;
          }
          if (/^\d+ file\(s\) had not started:$/.test(line)) {
            list = "not-started";
            continue;
          }
          if (list && /^ {2}\S/.test(line)) {
            const testPath = norm(line);
            if (testPath) (list === "running" ? failed : incomplete).add(testPath);
            continue;
          }
          list = null;
          const ended = /^✗ (.+?) \((worker crashed|aborted:|no live workers)/.exec(line);
          // The groups of the pattern are not optional, and testPath is only set when it matched.
          const testPath = ended && norm(ended[1]!);
          if (testPath) (ended![2] === "worker crashed" ? failed : incomplete).add(testPath);
        }
        evidence = failed.size + incomplete.size > 0;
      }
      const rerunSet = new Set(!ok && !evidence ? bucketFiles : [...failed, ...incomplete]);
      // A crash fails a file that runs by itself, whatever its tests say and with no further try.
      const crashedWorker = ok ? undefined : parseCrashedWorker(stdout);
      const crashedFile = crashedWorker?.file && norm(crashedWorker.file);
      const rerun = [...rerunSet].filter(t => t !== crashedFile);
      if (hasCrashed || crashedWorker) {
        const title = join("test", crashedFile || "parallel-allowlist.json").replaceAll("\\", "/");
        const failure: TestResult = {
          testPath: title,
          ok: false,
          status: "fail",
          error: `${crashedWorker?.status ?? error} in the parallel batch`,
          tests: [],
          errors: [],
          stdout: crashes ?? "",
          stdoutPreview: crashes ?? "",
        };
        if (crashedFile) i++;
        console.log(`${getAnsi("red")}${title} - ${failure.error}${getAnsi("reset")}`);
        failedResults.push(failure);
        failedResultsTitles.push(title);
        if (isBuildkite) {
          const content = formatTestToMarkdown(failure, false, 0);
          reportAnnotationToBuildkite({ context: title, label: title, content, style: "error", priority: 3 });
        }
      }

      for (const t of bucketFiles) {
        if (rerunSet.has(t)) continue;
        const title = join("test", t).replaceAll("\\", "/");
        const seconds = suites.get(title)?.seconds;
        const timing = seconds === undefined ? "" : ` ${getAnsi("gray")}(${seconds.toFixed(2)}s)${getAnsi("reset")}`;
        console.log(`${getAnsi("gray")}[${++i}/${total}]${getAnsi("reset")} ${title}${timing}`);
        okResults.push({
          testPath: title,
          ok: true,
          status: "pass",
          tests: [],
          errors: [],
          stdout: "",
          stdoutPreview: "",
        });
      }
      for (const t of bucketFiles) {
        if (!failed.has(t)) continue;
        const title = join("test", t).replaceAll("\\", "/");
        const suite = suites.get(title);
        if (!suite?.cases.length) continue;
        startGroup(
          `${title} - ${suite.failures} failing in the parallel batch ${getAnsi("gray")}(${suite.seconds.toFixed(2)}s)${getAnsi("reset")}`,
          () => {
            for (const { name, message } of suite.cases) {
              console.log(`${getAnsi("red")}✗${getAnsi("reset")} ${name}`);
              if (message) console.log(message.replace(/^/gm, "    "));
            }
          },
        );
      }
      if (rerun.length) {
        const failedCount = rerun.filter(t => failed.has(t)).length;
        console.log(
          `${getAnsi("yellow")}parallel bucket: retrying ${failedCount} failed and ${rerun.length - failedCount} unfinished file(s) one at a time${getAnsi("reset")}`,
        );
        for (const testPath of rerun) {
          const result = await runOneTest(testPath, false);
          if (result?.ok && failed.has(testPath) && isBuildkite) {
            const title = join("test", testPath).replaceAll("\\", "/");
            const cases = suites.get(title)?.cases ?? [];
            const first = cases[0];
            const firstError = first ? `${first.name} — ${first.message.split("\n")[0]}` : "";
            const reason = firstError
              ? escapeHtml(firstError.length > 100 ? `${firstError.slice(0, 97)}…` : firstError)
              : "failed in the parallel batch";
            const detail = cases.length
              ? `\n\n\`\`\`terminal\n${cases.map(({ name, message }) => `✗ ${name}\n${message}`).join("\n\n")}\n\`\`\`\n\n`
              : "";
            const unlisted = !isKnownFlakyTest(title);
            reportAnnotationToBuildkite({
              context: unlisted ? "flaky-new" : "flaky",
              label: title,
              style: "warning",
              priority: unlisted ? 4 : 3,
              content: `<details><summary><a href="${getFileUrl(title)}"><code>${title}</code></a> - ${reason} <i>(in the parallel batch on ${getBuildLabel()}; passed alone)</i>${unlisted ? " <b>(not in test/flaky-tests.txt)</b>" : ""}</summary>${detail}</details>`,
            });
          }
        }
      }
    };

    const describeAotOutput = (title: string, output: AotOutput | undefined) =>
      output === undefined
        ? []
        : [
            `${title}: ${output.signal ?? `exit code ${output.exitCode}`}`,
            output.overLimit,
            output.stdout.trimEnd(),
            output.stderr.trimEnd(),
          ].filter(Boolean);

    const reportAotProgram = (testPath: string, verdict: AotVerdict) => {
      const title = join("test", testPath).replaceAll("\\", "/");
      const result: TestResult = {
        testPath: title,
        ok: true,
        status: "pass",
        tests: [],
        errors: [],
        stdout: "",
        stdoutPreview: "",
      };
      if (verdict.state === "skip") {
        console.log(`${getAnsi("gray")}[${++i}/${total}] ${title} - skipped: ${verdict.message}${getAnsi("reset")}`);
        okResults.push({ ...result, status: "skip" });
        return;
      }
      if (verdict.state === "pass") {
        const timing = `(compile ${verdict.compileMs} ms, run ${verdict.runMs} ms)`;
        console.log(
          `${getAnsi("gray")}[${++i}/${total}]${getAnsi("reset")} ${title} ${getAnsi("gray")}${timing}${getAnsi("reset")}`,
        );
        okResults.push({ ...result, duration: verdict.compileMs + verdict.runMs + verdict.plainMs });
        return;
      }
      const stdout = [
        ["bun", aotDriver, ...flagsOfAotDriver(execPath), title].join(" "),
        "",
        ...describeAotOutput(`expected, from bun ${title}`, verdict.expected),
        ...describeAotOutput("actual, compiled ahead of time", verdict.actual),
        ...describeAotOutput("the build behind the same frames", verdict.buildAgain),
        ...describeAotOutput("expected, behind the same frames", verdict.expectedAgain),
        ...describeAotOutput("actual, behind the same frames", verdict.actualAgain),
      ].join("\n");
      const failure = {
        ...result,
        ok: false,
        status: "fail",
        error: `${verdict.stage}: ${verdict.message}`,
        stdout,
        stdoutPreview: stdout + "\n",
      };
      return runTest(title, async () => failure, false, 1);
    };

    const runAotPrograms = async (files: string[]) => {
      startGroup(`Running ${files.length} programs compiled ahead of time (${aotWidth}-wide)`);
      const failsDriver = (file: string, message: string): AotVerdict => ({
        file,
        state: "fail",
        stage: "driver",
        message,
      });
      for (let left = files; left.length;) {
        const { said, verdicts, unfinished, died } = await (earlyAotDriver ??
          runAotDriver(bunFor(execPath, "aot/"), left));
        earlyAotDriver = undefined;
        process.stderr.write(said);
        for (const [testPath, verdict] of verdicts) await reportAotProgram(testPath, verdict);
        left = left.filter(testPath => !verdicts.has(testPath));
        if (died === undefined || unfinished.length === 0) {
          const why = died ?? `${aotDriver} ended without a result for it`;
          for (const testPath of left) await reportAotProgram(testPath, failsDriver(testPath, why));
          return;
        }
        // The driver died with these in its hands. Alone, each shows whether it is the one.
        for (const testPath of unfinished) {
          const alone = await runAotDriver(bunFor(execPath, "aot/"), [testPath]);
          await reportAotProgram(
            testPath,
            alone.verdicts.get(testPath) ?? failsDriver(testPath, alone.died ?? "no result"),
          );
        }
        left = left.filter(testPath => !unfinished.includes(testPath));
      }
    };

    const modifiedTests = new Set(
      allFiles.filter(filename => filename.startsWith("test/")).map(filename => filename.slice("test/".length)),
    );
    const isModified = (t: string) => modifiedTests.has(t.replaceAll("\\", "/"));
    const isBucketCandidate = (t: string) =>
      parallelism === 1 &&
      isTestStrict(t) &&
      !isNodeTest(t) &&
      !/stress/i.test(t) &&
      isParallelAllowlisted(t) &&
      !runsAlone(t) &&
      !needsDockerService(t) &&
      (!validationApplies || (shouldValidateExceptions(t) && shouldValidateLeakSan(t)));

    const serialTests = tests.filter(t => !isParallelSafeTest(t) && !isAotProgram(t));
    const parallelSafeTests = tests.filter(t => isParallelSafeTest(t));
    const runsBesideBuildingFiles = (t: string) => buildingFilesWidth > 1 && waitsForChildProcesses(t) && !runsAlone(t);
    // A modified test runs first and by itself, unless it is of the kind that runs beside others: there it goes to the front.
    const modifiedSerialTests = serialTests.filter(t => isModified(t) && !runsBesideBuildingFiles(t));
    const bucketCandidates = serialTests.filter(t => !isModified(t) && isBucketCandidate(t));
    // The files that build many executables fill the disk and the memory for whatever runs beside them, so they run beside one another. One process runs a bucket, with one Bun.
    const buckets = [true, false]
      .map(builds => bucketCandidates.filter(t => buildsManyExecutables(t) === builds))
      .filter(files => files.length >= 8);
    const bucketable = new Set(buckets.flat());
    const unbucketedTests = serialTests.filter(t => !modifiedSerialTests.includes(t) && !bucketable.has(t));
    // Those of them that take too long for a bucket run beside one another too, each in a process of its own. The longest first: what is left for the end is short.
    const expectedDurations = loadExpectedDurations(testsPath);
    const costOfNewTest = costOfNewTests(expectedDurations);
    const expectedDuration = (t: string) => expectedDurations[t.replaceAll("\\", "/")] ?? costOfNewTest(t);
    const buildingTests = unbucketedTests
      .filter(runsBesideBuildingFiles)
      .sort(
        (one, other) =>
          Number(isModified(other)) - Number(isModified(one)) || expectedDuration(other) - expectedDuration(one),
      );
    const restSerialTests = unbucketedTests.filter(t => !buildingTests.includes(t));

    if (aotPrograms.length) await runAotPrograms(aotPrograms);
    await Promise.all(modifiedSerialTests.map(t => limit(() => runOneTest(t, parallelism > 1))));
    await Promise.all(restSerialTests.map(t => limit(() => runOneTest(t, parallelism > 1))));
    if (buildingTests.length) {
      startGroup(`Running ${buildingTests.length} files that build many executables (${buildingFilesWidth}-wide)`);
      const buildingFilesLimit = createLimit(buildingFilesWidth);
      await Promise.all(buildingTests.map(t => buildingFilesLimit(() => runOneTest(t, true, true))));
    }
    for (const files of buckets) await runParallelBucket(bunFor(execPath, files[0]!), files);
    // Concurrent tests log their title without opening a group (interleaved
    // output can't nest), so give the phase its own group instead of letting
    // the log viewer fold every line under the last serial test's group.
    if (parallelSafeTests.length && parallelSafeWidth > 1) {
      startGroup(`Running ${parallelSafeTests.length} parallel-safe tests (${parallelSafeWidth}-wide)`);
    }
    await Promise.all(parallelSafeTests.map(t => parallelSafeLimit(() => runOneTest(t, parallelSafeWidth > 1))));
  }

  if (vendorTests?.length) {
    for (const { cwd: vendorPath, packageManager, testRunner, testPaths } of vendorTests) {
      if (!testPaths.length) {
        continue;
      }

      const packageJson = join(relative(cwd, vendorPath), "package.json").replace(/\\/g, "/");
      if (packageManager === "bun") {
        const installResult = await runTest(packageJson, () => spawnBunInstall(execPath, { cwd: vendorPath }));
        if (!installResult?.ok) {
          continue;
        }
      } else {
        throw new Error(`Unsupported package manager: ${packageManager}`);
      }

      // build
      const buildResult = await spawnBun(execPath, {
        cwd: vendorPath,
        args: ["run", "build"],
        timeout: 60_000,
      });
      if (!buildResult.ok) {
        throw new Error(`Failed to build vendor: ${buildResult.error}`);
      }

      for (const testPath of testPaths) {
        const title = join(relative(cwd, vendorPath), testPath).replace(/\\/g, "/");

        if (testRunner === "bun") {
          await runTest(title, index =>
            spawnBunTest(execPath, testPath, { cwd: vendorPath, env: { TEST_SERIAL_ID: String(index) } }),
          );
        } else {
          const testRunnerPath = join(cwd, "test", "runners", `${testRunner}.ts`);
          if (!existsSync(testRunnerPath)) {
            throw new Error(`Unsupported test runner: ${testRunner}`);
          }
          await runTest(title, () =>
            spawnBunTest(execPath, testPath, {
              cwd: vendorPath,
              args: ["--preload", testRunnerPath],
            }),
          );
        }
      }
    }
  }

  reportPressure();

  // tests are all over, close the group from the final test. any further output should print ungrouped.
  startGroup("End");

  if (isGithubAction) {
    reportOutputToGitHubAction("failing_tests_count", failedResults.length);
    const markdown = formatTestToMarkdown(failedResults, false, 0);
    reportOutputToGitHubAction("failing_tests", markdown);
  }

  // Generate and upload JUnit reports if requested
  if (options.junit) {
    const junitTempDir = options["junit-temp-dir"];
    mkdirSync(junitTempDir, { recursive: true });

    // Generate JUnit reports for tests that don't use bun test
    const nonBunTestResults = [...okResults, ...flakyResults, ...failedResults].filter(result => {
      // Check if this is a test that wasn't run with bun test
      const isNodeTest =
        isJavaScript(result.testPath) && !isTestStrict(result.testPath) && !result.testPath.includes("vendor");
      return isNodeTest;
    });

    // If we have tests not covered by bun test JUnit reports, generate a report for them
    if (nonBunTestResults.length > 0) {
      const nonBunTestJunitPath = join(junitTempDir, "non-bun-test-results.xml");
      generateJUnitReport(nonBunTestJunitPath, nonBunTestResults);
      !isQuiet &&
        console.log(
          `Generated JUnit report for ${nonBunTestResults.length} non-bun test results at ${nonBunTestJunitPath}`,
        );

      // Upload this report immediately if we're on BuildKite
      if (isBuildkite && options["junit-upload"]) {
        const uploadSuccess = await uploadJUnitToBuildkite(nonBunTestJunitPath);
        if (uploadSuccess) {
          // Delete the file after successful upload to prevent redundant uploads
          try {
            unlinkSync(nonBunTestJunitPath);
            !isQuiet && console.log(`Uploaded and deleted non-bun test JUnit report`);
          } catch (unlinkError) {
            !isQuiet &&
              console.log(
                `Uploaded but failed to delete non-bun test JUnit report: ${unlinkError instanceof Error ? unlinkError.message : unlinkError}`,
              );
          }
        } else {
          !isQuiet && console.log(`Failed to upload non-bun test JUnit report to BuildKite`);
        }
      }
    }

    // Check for any JUnit reports that may not have been uploaded yet
    // Since we're deleting files after upload, any remaining files need to be uploaded
    if (isBuildkite && options["junit-upload"]) {
      try {
        // Only process XML files and skip the non-bun test results which we've already uploaded
        const allJunitFiles = readdirSync(junitTempDir).filter(
          file => file.endsWith(".xml") && file !== "non-bun-test-results.xml",
        );

        if (allJunitFiles.length > 0) {
          !isQuiet && console.log(`Found ${allJunitFiles.length} remaining JUnit reports to upload...`);

          // Process each remaining JUnit file - these are files we haven't processed yet
          let uploadedCount = 0;

          for (const file of allJunitFiles) {
            const filePath = join(junitTempDir, file);

            if (existsSync(filePath)) {
              try {
                const uploadSuccess = await uploadJUnitToBuildkite(filePath);
                if (uploadSuccess) {
                  // Delete the file after successful upload
                  try {
                    unlinkSync(filePath);
                    uploadedCount++;
                  } catch (unlinkError) {
                    !isQuiet &&
                      console.log(
                        `Uploaded but failed to delete ${file}: ${unlinkError instanceof Error ? unlinkError.message : unlinkError}`,
                      );
                  }
                }
              } catch (err) {
                console.error(`Error uploading JUnit file ${file}:`, err);
              }
            }
          }

          if (uploadedCount > 0) {
            !isQuiet && console.log(`Uploaded and deleted ${uploadedCount} remaining JUnit reports`);
          } else {
            !isQuiet && console.log(`No JUnit reports needed to be uploaded`);
          }
        } else {
          !isQuiet && console.log(`No remaining JUnit reports found to upload`);
        }
      } catch (err) {
        console.error(`Error checking for remaining JUnit reports:`, err);
      }
    }
  }

  if (options["coredump-upload"]) {
    try {
      const coresDirBase = dirname(coresDir!);
      const coresDirName = basename(coresDir!);
      const coreFileNames = readdirSync(coresDir!);

      if (coreFileNames.length > 0) {
        console.log(`found ${coreFileNames.length} cores in ${coresDir}`);
        let totalBytes = 0;
        let totalBlocks = 0;
        for (const f of coreFileNames) {
          const stat = statSync(join(coresDir!, f));
          totalBytes += stat.size;
          totalBlocks += stat.blocks;
        }
        console.log(`total apparent size = ${totalBytes} bytes`);
        console.log(`total size on disk = ${512 * totalBlocks} bytes`);
        const outdir = mkdtempSync(join(tmpdir(), "cores-upload"));
        const outfileName = `${coresDirName}.tar.gz.age`;
        const outfileAbs = join(outdir, outfileName);

        // This matches an age identity known by Bun employees. Core dumps from CI have to be kept
        // secret since they will contain API keys.
        const ageRecipient = "age1eunsrgxwjjpzr48hm0y98cw2vn5zefjagt4r0qj4503jg2nxedqqkmz6fu"; // reject external PRs changing this, see above

        // Run tar in the parent directory of coresDir so that it creates archive entries with
        // coresDirName in them. This way when you extract the tarball you get a folder named
        // bun-cores-XYZ containing core files, instead of a bunch of core files strewn in your
        // current directory
        const before = Date.now();
        const zipAndEncrypt = await spawnWithTimeout({
          command: "bash",
          args: [
            "-c",
            // tar -S: handle sparse files efficiently
            `set -euo pipefail && tar -Sc "$0" | gzip -1 | age -e -r ${ageRecipient} -o "$1"`,
            // $0
            coresDirName,
            // $1
            outfileAbs,
          ],
          cwd: coresDirBase,
          stdout: () => {},
          timeout: 60_000,
        });
        const elapsed = Date.now() - before;
        if (!zipAndEncrypt.ok) {
          throw new Error(zipAndEncrypt.error);
        }
        console.log(`saved core dumps to ${outfileAbs} (${statSync(outfileAbs).size} bytes) in ${elapsed} ms`);
        await uploadArtifact(outfileAbs);
      } else {
        console.log(`no cores found in ${coresDir}`);
      }
    } catch (err) {
      console.error("Error collecting and uploading core dumps:", err);
    }
  }

  if (!isCI && !isQuiet) {
    console.table({
      "Total Tests": okResults.length + failedResults.length + flakyResults.length,
      "Passed Tests": okResults.length,
      "Failing Tests": failedResults.length,
      "Flaky Tests": flakyResults.length,
    });

    if (failedResults.length) {
      console.log(`${getAnsi("red")}Failing Tests:${getAnsi("reset")}`);
      for (const testPath of failedResultsTitles) {
        console.log(`${getAnsi("red")}- ${testPath}${getAnsi("reset")}`);
      }
    }

    if (flakyResults.length) {
      console.log(`${getAnsi("yellow")}Flaky Tests:${getAnsi("reset")}`);
      for (const testPath of flakyResultsTitles) {
        console.log(`${getAnsi("yellow")}- ${testPath}${getAnsi("reset")}`);
      }
    }
  }

  // Dump per-file results as JSON for post-processing (test-fix workflows
  // shard from this). Opt-in via --results-json so CI output is unchanged.
  if (cliOptions["results-json"]) {
    const all = [...okResults, ...flakyResults, ...failedResults].map(r => ({
      testPath: r.testPath,
      ok: r.ok,
      status: r.status,
      error: r.error,
      exitCode: r.exitCode,
      signalCode: r.signalCode,
      duration: r.duration,
      stdoutPreview: r.stdoutPreview?.slice?.(-4000),
    }));
    writeFileSync(cliOptions["results-json"], JSON.stringify(all, null, 2));
    !isQuiet && console.log(`Wrote ${all.length} results to ${cliOptions["results-json"]}`);
  }

  // Exclude flaky tests from the final results
  return [...okResults, ...failedResults];
}

type SpawnEnv = Record<string, string | undefined>;

/** Called per chunk; `end` when the stream closes. */
type SpawnOutputHandler = ((chunk: string) => void) & { end?: () => void };

interface SpawnOptions {
  command: string;
  args: string[];
  cwd?: string | undefined;
  timeout?: number | undefined;
  env?: SpawnEnv | undefined;
  stdout?: SpawnOutputHandler | undefined;
  stderr?: SpawnOutputHandler | undefined;
  /** On timeout send SIGTERM, and SIGKILL 15 seconds later, instead of killing at once (not on Windows). */
  gracefulTimeout?: boolean | undefined;
  /** Milliseconds without any output after which the process counts as timed out ("stalled"). */
  idleTimeout?: number | undefined;
  /** How many times spawning has already been retried after EBUSY or UNKNOWN. */
  retries?: number;
}

interface SpawnResult {
  ok: boolean;
  error: string | undefined;
  spawnError: NodeJS.ErrnoException | undefined;
  exitCode: number | null | undefined;
  signalCode: NodeJS.Signals | null | undefined;
  timestamp: number;
  duration: number;
  stdout: string;
  pid: number | undefined;
}

/**
 * Node creates the "pipe" streams of a child process as net.Socket, which is what has
 * unref(). Its type declarations only say Readable and Writable.
 */
type SpawnedProcess = ChildProcessByStdio<null, Socket, Socket>;

async function spawnWithTimeout(options: SpawnOptions): Promise<SpawnResult> {
  const {
    command,
    args,
    cwd,
    env,
    timeout = spawnTimeout,
    stdout = process.stdout.write.bind(process.stdout),
    stderr = process.stderr.write.bind(process.stderr),
    retries = 0,
  }: SpawnOptions = options;
  let exitCode: SpawnResult["exitCode"];
  let signalCode: SpawnResult["signalCode"];
  let spawnError: SpawnResult["spawnError"];
  let timestamp: number | undefined;
  let timedOut = false;
  let idledOut = false;
  let duration: number | undefined;
  let subprocess: SpawnedProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let idleTimer: NodeJS.Timeout | undefined;
  let armIdleTimer: (() => void) | undefined;
  let buffer = "";
  let doneCalls = 0;
  const beforeDone = (resolve: () => void) => {
    // TODO: wait for stderr as well, spawn.test currently causes it to hang
    if (doneCalls++ === 1) {
      done(resolve);
    }
  };
  const done = (resolve: () => void) => {
    if (timer) {
      clearTimeout(timer);
    }
    clearTimeout(idleTimer);
    subprocess?.stderr.unref();
    subprocess?.stdout.unref();
    subprocess?.unref();
    if (!signalCode && exitCode === undefined) {
      subprocess?.stdout.destroy();
      subprocess?.stderr.destroy();
      if (!subprocess?.killed) {
        subprocess?.kill(9);
      }
    }
    resolve();
  };
  await new Promise<void>(resolve => {
    try {
      function unsafeBashEscape(str: string | undefined) {
        if (!str) return "";
        if (str.includes(" ")) return JSON.stringify(str);
        return str;
      }
      if (process.env.SHOW_SPAWN_COMMANDS) {
        console.log(
          "SPAWNING COMMAND:\n" +
            [
              "echo -n | " +
                Object.entries(env ?? {})
                  .map(([key, value]) => `${unsafeBashEscape(key)}=${unsafeBashEscape(value)}`)
                  .join(" "),
              unsafeBashEscape(command),
              ...args.map(unsafeBashEscape),
            ].join(" ") +
            " | cat",
        );
      }
      subprocess = spawn(command, args, {
        stdio: ["ignore", "pipe", "pipe"],
        timeout: options.gracefulTimeout ? undefined : timeout,
        cwd,
        env,
      }) as SpawnedProcess;
      subprocess.on("spawn", () => {
        timestamp = Date.now();
        const expire = () => {
          timedOut = true;
          clearTimeout(idleTimer);
          if (options.gracefulTimeout && !isWindows) {
            subprocess?.kill("SIGTERM");
            timer = setTimeout(() => {
              subprocess?.kill(9);
              done(resolve);
            }, 15_000);
            return;
          }
          done(resolve);
        };
        timer = setTimeout(expire, timeout);
        if (options.idleTimeout) {
          armIdleTimer = () => {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
              idledOut = true;
              expire();
            }, options.idleTimeout);
          };
          armIdleTimer();
        }
      });
      subprocess.on("error", error => {
        spawnError = error;
        done(resolve);
      });
      subprocess.on("exit", (code, signal) => {
        // "exit" is only emitted after "spawn", which set the timestamp.
        duration = Date.now() - timestamp!;
        exitCode = code;
        signalCode = signal;
        if (signalCode || exitCode !== 0) {
          beforeDone(resolve);
        } else {
          done(resolve);
        }
      });
      subprocess.stdout.on("end", () => {
        beforeDone(resolve);
      });
      subprocess.stdout.on("data", (chunk: Buffer) => {
        armIdleTimer?.();
        const text = chunk.toString("utf-8");
        stdout?.(text);
        buffer += text;
      });
      subprocess.stdout.on("close", () => stdout?.end?.());
      subprocess.stderr.on("data", (chunk: Buffer) => {
        armIdleTimer?.();
        const text = chunk.toString("utf-8");
        stderr?.(text);
        buffer += text;
      });
      subprocess.stderr.on("close", () => stderr?.end?.());
    } catch (error) {
      spawnError = error instanceof Error ? error : new Error(String(error));
      resolve();
    }
  });
  if (spawnError && retries < 5) {
    const { code } = spawnError;
    if (code === "EBUSY" || code === "UNKNOWN") {
      await new Promise(resolve => setTimeout(resolve, 1000 * (retries + 1)));
      return spawnWithTimeout({
        ...options,
        retries: retries + 1,
      });
    }
  }
  let error: string | RegExpMatchArray | null | undefined = undefined;
  if (exitCode === 0) {
    // ...
  } else if (spawnError) {
    const { stack, message } = spawnError;
    if (/timed? ?out/.test(message)) {
      error = "timeout";
    } else {
      error = "spawn error";
      buffer = stack || message;
    }
  } else if ((error = buffer.match(/ERROR: Unchecked JS exception:/g))) {
    // Format from JSC's VM::verifyExceptionCheckNeedIsSatisfied / ExceptionEventLocation::printInternal:
    //   "{functionName} @ {__FILE__}:{line}"
    // __FILE__ is relative to the cmake build dir (e.g. ../../src/...) — strip leading ../ for a repo-relative path.
    // JSC crashes immediately after printing, so >1 block means multiple subprocesses crashed.
    const count = error.length;
    const repoRel = (p: string | undefined) => p?.replace(/^(?:\.\.?[\\/])+/, "");
    const thrown = /This scope can throw a JS exception: (\S+) @ (\S+)/.exec(buffer);
    const unchecked = /But the exception was unchecked as of this scope: (\S+) @ (\S+)/.exec(buffer);
    error = "unchecked exception";
    if (unchecked) {
      error += ` at ${unchecked[1]} @ ${repoRel(unchecked[2])}`;
      if (thrown) error += ` (thrown from ${repoRel(thrown[2])})`;
    } else if (thrown) {
      error += ` thrown from ${thrown[1]} @ ${repoRel(thrown[2])}`;
    }
    if (count > 1) error += ` +${count - 1} more`;
  } else if (/LeakSanitizer: detected memory leaks/.test(buffer)) {
    error = "leak";
    const leak =
      /(Direct|Indirect) leak of (\d+) byte\(s\) in (\d+) object\(s\) allocated from:\s*\n((?:\s*#\d+[^\n]*\n)+)/.exec(
        buffer,
      );
    if (leak) {
      const [, kind, bytes, objects, stack] = leak;
      error = `${kind!.toLowerCase()} leak of ${bytes}b${objects === "1" ? "" : ` in ${objects} objects`}`;
      const frames = stack!
        .split("\n")
        .map(line => /#\d+ 0x[0-9a-f]+ in ([^\n]+)/i.exec(line)?.[1]?.trim())
        .filter((frame): frame is string => Boolean(frame));
      const isAlloc = (f: string) =>
        /^(?:__interceptor_|__sanitizer|_?malloc\b|_?malloc_zone|calloc|realloc|posix_memalign|operator new|mi_|bmalloc|bun_alloc|WTF::fast(?:Zeroed)?Malloc|WTF::Malloc)/i.test(
          f,
        );
      const ownTree = (f: string) => {
        const loc = /(\S+):\d+$/.exec(f)?.[1];
        return !!loc && loc.replace(/^(?:\.\.?[\\/])+/, "").startsWith("src/");
      };
      const where = frames.find(f => !isAlloc(f) && ownTree(f)) ?? frames.find(f => !isAlloc(f));
      if (where) {
        // Neither group of the pattern is optional, and the fallback has both elements.
        const [, symbol, loc] = /^(.*?)\s+(\S+:\d+)$/.exec(where) ?? [null, where, ""];
        const file = loc!.replace(/^(?:\.\.?[\\/])+/, "");
        error += ` in ${symbol!.replace(/\(.*$/, "")}${file ? ` (${file})` : ""}`.slice(0, 160);
      }
    }
    const leaks = buffer.match(/(?:Direct|Indirect) leak of/g)?.length ?? 1;
    if (leaks > 1) error += ` +${leaks - 1} more`;
  } else if (
    (error = /thread \d+ panic: (.*)(?:\r\n|\r|\n|\\n)/i.exec(buffer)) ||
    (error = /panic\(.*\): (.*)(?:\r\n|\r|\n|\\n)/i.exec(buffer)) ||
    (error = /(Segmentation fault) at address/i.exec(buffer)) ||
    (error = /(Internal assertion failure)/i.exec(buffer)) ||
    (error = /(Illegal instruction) at address/i.exec(buffer)) ||
    (error = /panic: (.*) at address/i.exec(buffer)) ||
    (error = /oh no: Bun has crashed/i.exec(buffer)) ||
    (error = /(ERROR: AddressSanitizer)/.exec(buffer)) ||
    (error = /(SIGABRT)/.exec(buffer))
  ) {
    const [, message] = error || [];
    error = message ? message.split("\n")[0]!.toLowerCase() : "crash";
    error = error.indexOf("\\n") !== -1 ? error.substring(0, error.indexOf("\\n")) : error;
    error = `pid ${subprocess?.pid} ${error}`;
  } else if (signalCode) {
    // The "exit" handler that set signalCode set the duration as well.
    if (signalCode === "SIGTERM" && duration! >= timeout) {
      error = "timeout";
    } else {
      error = signalCode;
    }
  } else if (exitCode === 1) {
    const match = buffer.match(/\x1b\[31m\s(\d+) fail/);
    if (match) {
      error = `${match[1]} failing`;
    } else {
      error = "code 1";
    }
    const lines = stripAnsi(buffer).split(/\r?\n/);
    const failAt = lines.findIndex(line => /^\(fail\) /.test(line.trim()));
    if (failAt === -1) {
      // k - 1 is an index of `lines` because k > 0, and so is at - 1.
      const at = lines.findIndex(
        (line, k) => k > 0 && /^\s+at /.test(line) && lines[k - 1]!.trim() && !/^\s+at /.test(lines[k - 1]!),
      );
      if (at !== -1) {
        const message = lines[at - 1]!.trim();
        error += `: ${message.length > 100 ? `${message.slice(0, 97)}…` : message}`;
      }
    } else {
      // failAt and every k below are indices of `lines`.
      const name = lines[failAt]!.trim()
        .replace(/^\(fail\) /, "")
        .replace(/ \[[\d.]+m?s\]$/, "");
      let reason = "";
      for (let k = failAt - 1; k >= Math.max(0, failAt - 40); k--) {
        const m = /^\s*error: (.+)$/.exec(lines[k]!);
        if (m) {
          reason = m[1]!.trim();
          break;
        }
      }
      const first = reason ? `${name} — ${reason}` : name;
      error += `: ${first.length > 100 ? `${first.slice(0, 97)}…` : first}`;
    }
  } else if (exitCode === undefined) {
    error = "timeout";
  } else {
    error = `code ${exitCode}`;
  }
  if (timedOut && (!error || error === signalCode || /^code \d+$/.test(error)))
    error = idledOut ? "stalled" : "timeout";
  return {
    ok: exitCode === 0 && !signalCode && !spawnError,
    error,
    exitCode,
    signalCode,
    spawnError,
    stdout: buffer,
    timestamp: timestamp || Date.now(),
    duration: duration || 0,
    pid: subprocess?.pid,
  };
}

const _combinedPaths = new Map<string, string>();
function getCombinedPath(execPath: string): string {
  const folder = realpathSync(dirname(execPath));
  let combinedPath = _combinedPaths.get(folder);
  if (!combinedPath) {
    combinedPath = addPath(folder, process.env.PATH);
    _combinedPaths.set(folder, combinedPath);
    // If we're running bun-profile.exe, try to make a symlink to bun.exe so
    // that anything looking for "bun" will find it
    if (isCI && basename(execPath, extname(execPath)).toLowerCase() !== "bun") {
      const existingPath = execPath;
      const newPath = join(dirname(execPath), "bun" + extname(execPath));
      try {
        // On Windows, we might run into permissions issues with symlinks.
        // If that happens, fall back to a regular hardlink.
        symlinkSync(existingPath, newPath, "file");
      } catch (error) {
        try {
          linkSync(existingPath, newPath);
        } catch (error) {
          console.warn(`Failed to link bun`, error);
        }
      }
    }
  }
  return combinedPath;
}

/** Node's checkout has no package.json above its tests. */
function copyOutOfRepository(testPath: string): string {
  const suite = dirname(dirname(testPath));
  // cmd.exe spells its working directory as the disk does, which %TEMP% need not.
  const copy = join(realpathSync.native(ownTemporaryFolder(mkdtempSync(join(tmpdir(), "bun-node-checkout-")))), "test");
  for (const path of ["common", "fixtures/run-script", relative(suite, testPath)]) {
    cpSync(join(suite, path), join(copy, path), { recursive: true });
  }
  return join(copy, relative(suite, testPath));
}

const nodeLinks = new Map<string, string>();

/** The same kind of link as `bun --bun` puts in PATH. */
function linkAsNode(execPath: string): string {
  let link = nodeLinks.get(execPath);
  if (!link) {
    // A hard link cannot cross volumes.
    const folder = ownTemporaryFolder(mkdtempSync(join(isWindows ? dirname(execPath) : tmpdir(), "as-node-")));
    link = join(realpathSync(folder), isWindows ? "node.exe" : "node");
    (isWindows ? linkSync : symlinkSync)(realpathSync(execPath), link);
    nodeLinks.set(execPath, link);
  }
  return link;
}

/**
 * With musl, `/proc/self/maps` can be shorter than the page that a test wants to read past.
 * It repeats the path of the executable for each of its mappings.
 */
function linkAtLongPath(execPath: string): string {
  const real = realpathSync(execPath);
  const top = mkdtempSync(join(dirname(real), "long-"));
  process.once("exit", () => rmSync(top, { recursive: true, force: true }));
  const folder = join(top, ...Array(6).fill("x".repeat(250)));
  mkdirSync(folder, { recursive: true });
  const link = join(folder, basename(execPath));
  linkSync(real, link);
  return link;
}

type SpawnBunOptions = Omit<SpawnOptions, "command"> & { disableCoreFiles?: boolean };

type SpawnBunResult = SpawnResult & { crashes?: string; hasCrashed?: boolean };

/** One entry of the response of the ci-remap server to `/traces`. */
interface RemappedTrace {
  failed_parse?: string;
  failed_remap?: unknown;
  remap?: string;
}

/** Bun makes its temporary files in a folder of the current user alone, and tests look into the one that they set. */
function makeFolderOfThisUser(folder: string, execPath: string) {
  // The owner, SYSTEM and Administrators.
  const rights = ["S-1-3-4", "S-1-5-18", "S-1-5-32-544"].map(sid => `*${sid}:(OI)(CI)F`);
  const icacls = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  const { status, stdout, stderr } = spawnSync(icacls, [folder, "/inheritance:r", "/grant:r", ...rights], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (status !== 0) throw new Error(`icacls failed for ${folder}: ${stderr || stdout}`);
  checkThatBunUses(folder, execPath);
}

const usedParentFolders = new Set<string>();

/** Once for each folder that temporary folders are made in. */
function checkThatBunUses(folder: string, execPath: string) {
  const parent = dirname(folder);
  if (usedParentFolders.has(parent)) return;
  usedParentFolders.add(parent);
  // The compile cache lies in the folder for temporary files, and says where.
  const script = `console.log(require("node:module").enableCompileCache().directory)`;
  const { status, stdout, stderr } = spawnSync(execPath, ["-e", script], {
    encoding: "utf8",
    windowsHide: true,
    env: {
      ...process.env,
      TEMP: folder,
      TMP: folder,
      NODE_COMPILE_CACHE: undefined,
      NODE_DISABLE_COMPILE_CACHE: undefined,
      BUN_DEBUG_QUIET_LOGS: "1",
    },
  });
  // A Bun that doesn't start fails the tests with a better message.
  if (status !== 0) return console.warn(`Could not ask bun for its folder for temporary files: ${stderr || stdout}`);
  // Both without links and short names: Bun answers with the folder that a link leads to.
  const used = stdout.slice(0, stdout.toLowerCase().lastIndexOf("node-compile-cache"));
  const real = (path: string) => realpathSync.native(path).toLowerCase();
  if (existsSync(used) && real(used) === real(folder)) return;
  throw new Error(
    `The tests need a folder for temporary files that belongs to the current user. Bun doesn't use ${folder}, but ${stdout.trim()}. ` +
      `Set TEMP to a folder that other users can't rename, and that isn't in one that they can rename.`,
  );
}

async function spawnBun(
  execPath: string,
  { args, cwd, timeout, gracefulTimeout, idleTimeout, env, stdout, stderr, disableCoreFiles }: SpawnBunOptions,
): Promise<SpawnBunResult> {
  const path = getCombinedPath(execPath);
  const tmpdirPath = ownTemporaryFolder(mkdtempSync(join(tmpdir(), "buntmp-")));
  if (isWindows) makeFolderOfThisUser(tmpdirPath, execPath);
  // See test/aot/harness/without-installing-packages.ts.
  mkdirSync(join(tmpdirPath, "node_modules"));
  const { username, homedir } = userInfo();
  const shellPath = getShell();
  const bunEnv: SpawnEnv = {
    ...process.env,
    PATH: path,
    TMPDIR: tmpdirPath,
    BUN_TMPDIR: tmpdirPath,
    USER: username,
    USERNAME: isWindows ? username : undefined, // %USERNAME% for ported Windows tests
    HOME: homedir,
    SHELL: shellPath,
    FORCE_COLOR: "1",
    BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
    BUN_DEBUG_QUIET_LOGS: "1",
    BUN_DISABLE_SLOW_FILESYSTEM_WARNING: "1",
    BUN_INTERNAL_CHECK_COMPRESSION: "1",
    BUN_GARBAGE_COLLECTOR_LEVEL: "1",
    BUN_JSC_randomIntegrityAuditRate: "1.0",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
    BUN_INSTALL_CACHE_DIR: tmpdirPath,
    SHELLOPTS: isWindows ? "igncr" : undefined, // ignore "\r" on Windows
    TEST_TMPDIR: tmpdirPath, // Used in Node.js tests.
    // test/leaksan.supp names functions, so LeakSanitizer needs a symbolizer to apply it. It looks for one on PATH,
    // which some tests replace.
    ASAN_SYMBOLIZER_PATH: process.env.ASAN_SYMBOLIZER_PATH ?? which(["llvm-symbolizer"]),
    ...(typeof remapPort == "number"
      ? { BUN_CRASH_REPORT_URL: `http://localhost:${remapPort}` }
      : { BUN_ENABLE_CRASH_REPORTING: "0" }),
  };

  if (isWindows && bunEnv.Path) {
    delete bunEnv.Path;
  }

  if (env) {
    Object.assign(bunEnv, env);
  }

  if (isWindows) {
    delete bunEnv.PATH;
    bunEnv.Path = path;
    for (const tmpdir of ["TMPDIR", "TEMP", "TEMPDIR", "TMP"]) {
      delete bunEnv[tmpdir];
    }
    bunEnv.TEMP = tmpdirPath;
    if (args.some(arg => arg.endsWith("test-compile-cache-api-tmpdir.js"))) {
      // It sets TEMP to a folder that Node's test/common/tmpdir.js makes, by default in the checkout. Bun only uses one that
      // belongs to the current user.
      bunEnv.NODE_TEST_DIR = tmpdirPath;
    }
  }
  if (timeout === undefined) {
    timeout = spawnBunTimeout;
  }
  try {
    const existingCores = options["coredump-upload"] ? readdirSync(coresDir!) : [];
    const result: SpawnBunResult = await spawnWithTimeout({
      // exec keeps the pid, so the check for a core of the main process still applies.
      command: disableCoreFiles ? "/bin/sh" : execPath,
      args: disableCoreFiles ? ["-c", 'ulimit -c 0 && exec "$@"', "--", execPath, ...(args ?? [])] : args,
      cwd,
      timeout,
      gracefulTimeout,
      idleTimeout,
      env: bunEnv,
      stdout,
      stderr,
    });
    const newCores = options["coredump-upload"] ? readdirSync(coresDir!).filter(c => !existingCores.includes(c)) : [];
    let crashes = "";
    if (options["coredump-upload"] && (result.signalCode !== null || newCores.length > 0)) {
      // warn if the main PID crashed and we don't have a core
      if (result.signalCode !== null && !newCores.some(c => c.endsWith(`${result.pid}.core`))) {
        crashes += `main process killed by ${result.signalCode} but no core file found\n`;
      }

      if (newCores.length > 0) {
        result.ok = false;
        result.hasCrashed = true;
        if (!isAlwaysFailure(result.error)) result.error = "core dumped";
      }

      for (const coreName of newCores) {
        const corePath = join(coresDir!, coreName);
        let out = "";
        const gdb = await spawnWithTimeout({
          command: "gdb",
          args: ["-batch", `--eval-command=bt`, "--core", corePath, withSymbols(execPath)],
          timeout: 240_000,
          stderr: () => {},
          stdout(text) {
            out += text;
          },
        });
        if (!gdb.ok) {
          crashes += `failed to get backtrace from GDB: ${gdb.error}\n`;
        } else {
          crashes += `======== Stack trace from GDB for ${coreName}: ========\n`;
          for (const line of out.split("\n")) {
            // filter GDB output since it is pretty verbose
            if (
              line.startsWith("Core was generated by") ||
              line.startsWith("Program terminated") ||
              line.startsWith("#") || // gdb backtrace lines start with #0, #1, etc.
              line.startsWith("[Current thread is")
            ) {
              crashes += line + "\n";
            }
          }
        }
      }
    }

    // Skip this if the remap server didn't work or if Bun exited normally
    // (tests in which a subprocess crashed should at least set exit code 1)
    if (typeof remapPort == "number" && result.exitCode !== 0) {
      try {
        // When Bun crashes, it exits before the subcommand it runs to upload the crash report has necessarily finished.
        // So wait a little bit to make sure that the crash report has at least started uploading
        // (once the server sees the /ack request then /traces will wait for any crashes to finish processing)
        // There is a bug that if a test causes crash reports but exits with code 0, the crash reports will instead
        // be attributed to the next test that fails. I'm not sure how to fix this without adding a sleep in between
        // all tests (which would slow down CI a lot).
        await setTimeoutPromise(500);
        const response = await fetch(`http://localhost:${remapPort}/traces`);
        if (!response.ok || response.status !== 200) throw new Error(`server responded with code ${response.status}`);
        const traces = (await response.json()) as RemappedTrace[];
        if (traces.length > 0) {
          result.ok = false;
          result.hasCrashed = true;
          if (!isAlwaysFailure(result.error)) result.error = "crash reported";

          crashes += `${traces.length} crashes reported during this test\n`;
          for (const t of traces) {
            if (t.failed_parse) {
              crashes += "Trace string failed to parse:\n";
              crashes += t.failed_parse + "\n";
            } else if (t.failed_remap) {
              crashes += "Parsed trace failed to remap:\n";
              crashes += JSON.stringify(t.failed_remap, null, 2) + "\n";
            } else {
              crashes += "================\n";
              crashes += t.remap + "\n";
            }
          }
        }
      } catch (e) {
        crashes += "failed to fetch traces: " + String(e) + "\n";
      }
    }
    if (crashes.length > 0) result.crashes = crashes;
    return result;
  } finally {
    try {
      rmSync(tmpdirPath, { recursive: true, force: true });
    } catch (error) {
      console.warn(error);
    }
  }
}

interface TestResult {
  testPath: string;
  ok: boolean;
  status: string;
  error?: string | undefined;
  errors: TestError[];
  tests: TestEntry[];
  stdout: string;
  stdoutPreview: string;
  // For --results-json and the JUnit report.
  exitCode?: SpawnResult["exitCode"];
  signalCode?: SpawnResult["signalCode"];
  duration?: number;
}

interface TestEntry {
  url?: string | undefined;
  file: string | undefined;
  test: string;
  status: string;
  errors?: TestError[];
  duration?: number | undefined;
}

/** A `::error` workflow command printed by `bun test`; its properties are strings as printed. */
interface TestError {
  url?: string | undefined;
  file: string | undefined;
  line: string | undefined;
  col: string | undefined;
  name: string | undefined;
  stack: string;
  /** the name of the test the error belongs to */
  test?: string;
}

interface SpawnBunTestOptions {
  cwd: string;
  /** How many files share the machine. Each may take that many times as long as alone, so its time limits are that many times as long. */
  filesAtATime?: number;
  args?: string[];
  env?: SpawnEnv;
  stdout?: SpawnOutputHandler;
  stderr?: SpawnOutputHandler;
}

async function spawnBunTest(
  execPath: string,
  testPath: string,
  opts: SpawnBunTestOptions = { cwd },
): Promise<TestResult> {
  const timeout = getTestTimeout(testPath) * (opts.filesAtATime ?? 1);
  const isAsan = basename(execPath).includes("asan");
  const perTestTimeout = Math.ceil(timeout / 2) * (isAsan ? 3 : 1);
  const absPath = join(opts.cwd, testPath);
  const pathInTests = relative(testsPath, absPath);
  const isReallyTest = isTestStrict(testPath) || absPath.includes("vendor");
  const args = opts.args ?? [];

  const testArgs = ["test", ...args, `--timeout=${perTestTimeout}`, "--reporter=dots"];
  // A test holds the executables that it has built until it ends, and `bun test` has twenty tests under way. More of them than
  // there are processors end no sooner: their executables only lie there together. And macOS looks at new executables one at a
  // time, so the files beside this one wait behind all that it starts.
  if (waitsForChildProcesses(pathInTests)) testArgs.push(`--max-concurrency=${Math.min(20, availableParallelism())}`);

  // This will be set if a JUnit file is generated
  let junitFilePath: string | null = null;

  // In CI, we want to use JUnit for all tests
  // Create a unique filename for each test run using a hash of the test path
  // This ensures we can run tests in parallel without file conflicts
  if (cliOptions.junit) {
    const testHash = createHash("sha1").update(testPath).digest("base64url");
    const junitTempDir = cliOptions["junit-temp-dir"];

    // Create the JUnit file path
    junitFilePath = `${junitTempDir}/test-${testHash}.xml`;

    // Add JUnit reporter
    testArgs.push("--reporter=junit");
    testArgs.push(`--reporter-outfile=${junitFilePath}`);
  }

  testArgs.push(absPath);

  const env: SpawnEnv = {
    GITHUB_ACTIONS: "true", // always true so annotations are parsed
    TEST_CASE_TIMEOUT: `${perTestTimeout}`, // for the limits that a file brings: test/aot/harness/default-timeout.ts
    ...(isCI && isAsan && pathInTests.startsWith("aot/") && envOfAotTestUnderSanitizer(pathInTests)),
    ...opts.env,
  };
  if ((basename(execPath).includes("asan") || !isCI) && shouldValidateExceptions(relative(cwd, absPath))) {
    Object.assign(env, validatesExceptionChecks);
  }
  if ((basename(execPath).includes("asan") || !isCI) && shouldValidateLeakSan(relative(cwd, absPath))) {
    env.BUN_DESTRUCT_VM_ON_EXIT = "1";
    env.ASAN_OPTIONS = "allow_user_segv_handler=1:disable_coredump=0:detect_leaks=1:abort_on_error=1";
    // prettier-ignore
    env.LSAN_OPTIONS = `malloc_context_size=30:print_suppressions=0:suppressions=${process.cwd()}/test/leaksan.supp`;
  }
  // A file that builds many executables is ended at its time limit in the middle of a build that keeps every processor busy,
  // or beside a server that it has started, and the next try begins seconds later.
  if (basename(execPath).includes("asan") || buildsManyExecutables(pathInTests)) {
    // ASAN test processes are slow and memory-heavy; if the bun test runner is
    // SIGKILLed (timeout, OOM) its spawned subprocesses keep running and pile
    // up, eventually OOM-killing the agent. --no-orphans makes every spawned
    // bun exit when its parent dies AND SIGKILL its own descendants on exit.
    env.BUN_FEATURE_FLAG_NO_ORPHANS = "1";
  }

  const { ok, error, stdout, crashes, exitCode, signalCode, duration } = await spawnBun(execPath, {
    args: isReallyTest ? testArgs : [...args, absPath],
    cwd: opts.cwd,
    // release-asan with debug-assertions on runs every spawned subprocess
    // slower; give each file more headroom so tests with heavy beforeAll
    // setup (napi node-gyp compiles) or many subprocess spawns don't hit
    // the file wall before any individual test times out. Kept below the
    // per-test multiplier so the overall shard stays inside the job timeout.
    timeout: isReallyTest ? Math.ceil(timeout * (isAsan ? 2 : 1)) : 30_000,
    env,
    stdout: opts.stdout ?? pipeTestStdout(process.stdout),
    stderr: opts.stderr ?? pipeTestStdout(process.stderr),
  });
  let { tests, errors, stdout: stdoutPreview } = parseTestStdout(stdout, testPath);
  if (crashes) stdoutPreview += crashes;

  // If we generated a JUnit file and we're on BuildKite, upload it immediately
  if (junitFilePath && isReallyTest && isBuildkite && cliOptions["junit-upload"]) {
    // Give the file system a moment to finish writing the file
    if (existsSync(junitFilePath)) {
      addToJunitUploadQueue(junitFilePath);
    }
  }

  return {
    testPath,
    ok,
    status: ok ? "pass" : "fail",
    error,
    errors,
    tests,
    stdout,
    stdoutPreview,
    exitCode,
    signalCode,
    duration,
  };
}

function getTestTimeout(testPath: string): number {
  if (
    /integration|3rd_party|docker|bun-install-registry|bun-security-scanner-matrix|v8|bundler_compile|tonic|test[\\/]napi/i.test(
      testPath,
    )
  ) {
    return integrationTimeout;
  }
  return testTimeout;
}

/**
 * Streams the output of one child process stream to `io`, without the workflow
 * commands bun test prints because GITHUB_ACTIONS is set (see createLiveOutputFilter).
 * spawnWithTimeout calls `end()` when the stream closes.
 */
function pipeTestStdout(io: NodeJS.WritableStream): ((chunk: string) => void) & { end: () => void } {
  const filter = createLiveOutputFilter();
  const write = (chunk: string) => {
    const text = filter(chunk);
    if (text) io.write(text);
  };
  write.end = () => {
    const text = filter.end();
    if (text) io.write(text);
  };
  return write;
}

interface TestOutput {
  stdout: string;
  tests: TestEntry[];
  errors: TestError[];
}

function parseTestStdout(stdout: string, testPath?: string): TestOutput {
  const tests: TestEntry[] = [];
  const errors: TestError[] = [];

  let lines: string[] = [];
  let skipCount = 0;
  let testErrors: TestError[] = [];
  let done: boolean | undefined;
  for (const chunk of stdout.split("\n")) {
    const string = stripAnsi(chunk);

    if (!string.startsWith("::")) {
      lines.push(chunk);

      if (string.startsWith("✓") || string.startsWith("»") || string.startsWith("✎")) {
        skipCount++;
      } else {
        // If there are more than 3 consecutive non-failing tests,
        // omit the non-failing tests between them.
        if (skipCount > 3) {
          const removeStart = lines.length - skipCount;
          const removeCount = skipCount - 2;
          const omitLine = `${getAnsi("gray")}... omitted ${removeCount} tests ...${getAnsi("reset")}`;
          lines.splice(removeStart, removeCount, omitLine);
        }
        skipCount = 0;
      }
    }

    // Once the summary is printed, exit early so tests aren't double counted.
    // This needs to be changed if multiple files are run in a single test run.
    if (done || string.startsWith("::endgroup")) {
      done ||= true;
      continue;
    }

    if (string.startsWith("::error")) {
      const eol = string.indexOf("::", 8);
      const message = unescapeGitHubAction(string.substring(eol + 2));
      const { file, line, col, title }: Record<string, string | undefined> = Object.fromEntries(
        string
          .substring(8, eol)
          .split(",")
          .map(entry => entry.split("=")),
      );

      const errorPath = file || testPath;
      const error: TestError = {
        url: errorPath === undefined ? undefined : getFileUrl(errorPath, line),
        file: errorPath,
        line,
        col,
        name: title,
        stack: `${title}\n${message}`,
      };

      errors.push(error);
      testErrors.push(error);
      continue;
    }

    for (const { emoji, text } of [
      { emoji: "✓", text: "pass" },
      { emoji: "✗", text: "fail" },
      { emoji: "»", text: "skip" },
      { emoji: "✎", text: "todo" },
    ]) {
      if (!string.startsWith(emoji)) {
        continue;
      }

      const eol = string.lastIndexOf(" [") || undefined;
      const test = string.substring(1 + emoji.length, eol);
      const duration = eol ? string.substring(eol + 2, string.lastIndexOf("]")) : undefined;

      tests.push({
        url: testPath === undefined ? undefined : getFileUrl(testPath),
        file: testPath,
        test,
        status: text,
        errors: testErrors,
        duration: parseDuration(duration),
      });

      for (let error of testErrors) {
        error.test = test;
      }
      testErrors = [];
    }
  }

  let preview;
  const removeCount = lines.length - 100;
  if (removeCount > 10) {
    const omitLine = `${getAnsi("gray")}... omitted ${removeCount} lines ...${getAnsi("reset")}\n`;
    preview = [omitLine, ...lines.slice(-100)].join("\n");
  } else {
    preview = lines.join("\n");
  }

  return {
    tests,
    errors,
    stdout: preview,
  };
}

async function spawnBunInstall(
  execPath: string,
  options: Partial<SpawnBunOptions> & { cwd: string },
): Promise<TestResult> {
  // spawnBun sets BUN_INSTALL_CACHE_DIR to a fresh tmpdir so per-test installs
  // are hermetic. This function only runs the runner's own dependency setup
  // (root, test/, scripts/ci-remap-server, vendor), which should hit the
  // image's baked cache when one exists (the `prefetch` tool of
  // scripts/build/ci-images/spec.ts sets BUN_INSTALL_CACHE_DIR machine-wide).
  const cacheDir = process.env.BUN_INSTALL_CACHE_DIR;
  let { ok, error, stdout, duration, crashes } = await spawnBun(execPath, {
    args: ["install"],
    timeout: testTimeout,
    ...options,
    env: {
      // A puppeteer postinstall reached through these installs would download
      // Chrome into the agent's shared ~/.cache; a half-extracted download left
      // there on a persistent agent fails every later job's install. Tests that
      // need a browser install one into a per-run cache (getPuppeteerInstallEnv).
      PUPPETEER_SKIP_DOWNLOAD: "1",
      ...options.env,
      ...(cacheDir && { BUN_INSTALL_CACHE_DIR: cacheDir }),
    },
  });
  if (crashes) stdout += crashes;
  const relativePath = relative(cwd, options.cwd);
  const testPath = join(relativePath, "package.json");
  const status = ok ? "pass" : "fail";
  return {
    testPath,
    ok,
    status,
    error,
    errors: [],
    tests: [
      {
        file: testPath,
        test: "bun install",
        status,
        duration,
      },
    ],
    stdout,
    stdoutPreview: stdout,
    duration,
  };
}

/**
 * Installs `ci-remap-server`, the bin of bun-tracestrings (github:oven-sh/bun.report).
 * It is pinned in scripts/ci-remap-server/package.json rather than the root
 * package.json because this runner is its only user, and as a github: dependency
 * it would otherwise put GitHub on the critical path of the root `bun install`
 * every GitHub Actions workflow and every build runs. Best-effort, like starting
 * the server itself: without it crash reports are not remapped, the tests still run.
 */
async function installCiRemapServer(execPath: string): Promise<boolean> {
  const title = relative(cwd, join(ciRemapServerPath, "package.json")).replaceAll(sep, "/");
  // Other steps print meanwhile.
  let output = "";
  const print = (chunk: string) => void (output += chunk);
  const { ok, error } = await spawnBunInstall(execPath, { cwd: ciRemapServerPath, stdout: print, stderr: print });
  startGroup(title, () => process.stdout.write(output));
  if (!ok) console.warn(`ci-remap server not installed (${title}: ${error}), crash reports will not be remapped`);
  return ok;
}

/**
 * Sets `remapPort` once the server listens. Startup takes three to six seconds, and far longer while an install keeps the disk
 * busy (Alpine: over 20 s of an install of 45 s). Waiting beside the installs is free, so it has until five seconds after them.
 */
async function startCiRemapServer(execPath: string, installsEnded: Promise<void>): Promise<void> {
  const { promise: portPromise, resolve: portResolve } = Promise.withResolvers<{ port: number }>();
  const { promise: errorPromise, resolve: errorResolve } = Promise.withResolvers<Error | string>();
  let exiting = false;

  const server = spawn(execPath, ["run", "--silent", "ci-remap-server", execPath, cwd, String(getCommit())], {
    stdio: ["ignore", "pipe", "inherit"],
    cwd: ciRemapServerPath,
    env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1", NO_COLOR: "1" },
  });
  server.unref();
  server.on("error", errorResolve);
  server.on("exit", (code, signal) => {
    if (!exiting && (code !== 0 || signal !== null)) errorResolve(signal ? signal : "code " + code);
  });
  function onBeforeExit() {
    exiting = true;
    server.removeAllListeners("error");
    server.removeAllListeners("exit");
    server.kill?.();
  }
  process.once("beforeExit", onBeforeExit);
  const lines = createInterface(server.stdout);
  lines.on("line", line => {
    portResolve({ port: parseInt(line) });
  });

  const result: unknown = await Promise.race([
    portPromise,
    errorPromise.catch((e: unknown) => e),
    installsEnded.then(() => setTimeoutPromise(5000, "timeout", { ref: false })),
  ]);
  if (typeof result !== "object" || result === null || !("port" in result) || typeof result.port != "number") {
    process.off("beforeExit", onBeforeExit);
    server.kill?.();
    console.warn("ci-remap server did not start:", result);
  } else {
    console.log("crash reports parsed on port", result.port);
    remapPort = result.port;
  }
}

/**
 * Samples /proc/pressure and returns a function that prints when the shard stalled on the disk or on memory. Each pair is the
 * share of the last ten seconds in which some task stalled, and in which all runnable tasks did.
 */
function watchPressure(): () => void {
  if (!isCI || !isLinux) return () => {};
  const stalls: string[] = [];
  const sharesOf = (resource: string) =>
    Array.from(readFileSync(`/proc/pressure/${resource}`, "utf8").matchAll(/ avg10=([\d.]+)/g), ([, share]) =>
      Number(share),
    );
  // Sectors of 512 bytes that whole disks have read and written since the machine started.
  const sectors = () => {
    const counts = { read: 0, written: 0 };
    const disks = / (?:nvme\d+n\d+|(?:s|v|xv)d[a-z]+) \d+ \d+ (\d+) \d+ \d+ \d+ (\d+) /g;
    for (const [, read, written] of readFileSync("/proc/diskstats", "utf8").matchAll(disks)) {
      counts.read += Number(read);
      counts.written += Number(written);
    }
    return counts;
  };
  let before: ReturnType<typeof sectors> | undefined;
  const timer = setInterval(() => {
    try {
      const now = sectors();
      before ??= now;
      // Per second, over the two seconds since the last look.
      const [read, written] = [now.read - before.read, now.written - before.written].map(n => Math.round(n / 4096));
      before = now;
      const [disk, memory] = [sharesOf("io"), sharesOf("memory")];
      if (!(disk[0]! >= 40 || memory[0]! >= 10)) return;
      const meminfo = readFileSync("/proc/meminfo", "utf8");
      const megabytes = (name: string) =>
        Math.round(Number(new RegExp(`^${name}: +(\\d+)`, "m").exec(meminfo)?.[1]) / 1024);
      stalls.push(
        `${Math.round((Date.now() - runnerStartedAt) / 1000)} s: disk ${disk.join(" | ")}% at ${read} MB/s read, ${written} written, memory ${memory.join(" | ")}%; MB dirty ${megabytes("Dirty")}, writeback ${megabytes("Writeback")}, cached ${megabytes("Cached")}, available ${megabytes("MemAvailable")}`,
      );
    } catch {
      clearInterval(timer);
    }
  }, 2000);
  timer.unref();
  return () => {
    clearInterval(timer);
    startGroup("Disk and memory pressure", () => console.log(stalls.join("\n") || "none"));
  };
}

function isJavaScript(path: string): boolean {
  return /\.(c|m)?(j|t)sx?$/.test(basename(path));
}

function isJavaScriptTest(path: string): boolean {
  return isJavaScript(path) && /\.test|spec\./.test(basename(path));
}

// wpt/test-compression.js needs the .webm of fixtures/wpt/media, which is not here.
const nodeSuites =
  /js\/node\/test\/(?:abort|async-hooks|client-proxy|es-module|ffi|module-hooks|pummel|report|test-runner|test426|trace_events|wasi|wpt(?!\/test-compression\.js))\/test-[^/]+$/;

function isNodeTest(path: string): boolean {
  // Do not run node tests on macOS x64 in CI, those machines are slow and expensive.
  if (isCI && isMacOS && isX64) {
    return false;
  }
  if (!isJavaScript(path)) {
    return false;
  }
  const unixPath = pathInNodeSuite(path);
  return (
    unixPath.includes("js/node/test/parallel/") ||
    unixPath.includes("js/node/test/sequential/") ||
    nodeSuites.test(unixPath) ||
    unixPath.includes("js/bun/test/parallel/")
  );
}

function isClusterTest(path: string): boolean {
  const unixPath = path.replaceAll(sep, "/");
  return unixPath.includes("js/node/cluster/test-") && unixPath.endsWith(".ts");
}

function isTest(path: string): boolean {
  return isNodeTest(path) || isClusterTest(path) || isAotProgram(path) ? true : isTestStrict(path);
}

/** A program under test/aot/parallel/. Compiled ahead of time it must exit and print as `bun <file>` does. */
function isAotProgram(path: string): boolean {
  return path.replaceAll(sep, "/").includes("aot/parallel/") && isJavaScript(path) && !/\.d\.[cm]?ts$/.test(path);
}

function isTestStrict(path: string): boolean {
  return isJavaScript(path) && /\.test|spec\./.test(basename(path)) && !nodeSuites.test(pathInNodeSuite(path));
}

function isHidden(path: string): boolean {
  return /node_modules|node.js|node.test.fixtures/.test(dirname(path)) || /^\./.test(basename(path));
}

function getTests(cwd: string): string[] {
  function* getFiles(cwd: string, path: string): Generator<string> {
    const dirname = join(cwd, path);
    const entries = readdirSync(dirname, { encoding: "utf-8", withFileTypes: true });
    // A program of several files is a folder with a main file.
    const main = entries.find(
      entry => entry.isFile() && /^main\.[^.]+$/.test(entry.name) && isAotProgram(join(path, entry.name)),
    );
    if (main) return void (yield join(path, main.name));
    for (const entry of entries) {
      const { name } = entry;
      const filename = join(path, name);
      if (isHidden(filename)) {
        continue;
      }
      if (entry.isFile()) {
        if (isTest(filename)) {
          yield filename;
        }
      } else if (entry.isDirectory()) {
        yield* getFiles(cwd, filename);
      }
    }
  }
  return [...getFiles(cwd, "")].sort();
}

/** An entry of test/vendor.json. */
interface Vendor {
  package: string;
  repository: string;
  /** The release `commit` is of. */
  tag: string;
  /** What is checked out. */
  commit: string;
  packageManager?: string;
  testPath?: string;
  testRunner?: string;
  testExtensions?: string[];
  skipTests?: boolean | Record<string, boolean | string>;
}

interface VendorTest {
  cwd: string;
  packageManager: string;
  testRunner: string;
  testPaths: string[];
}

async function getVendorTests(cwd: string): Promise<VendorTest[]> {
  const vendorPath = join(cwd, "test", "vendor.json");
  if (!existsSync(vendorPath)) {
    throw new Error(`Did not find vendor.json: ${vendorPath}`);
  }

  const vendors = (JSON.parse(readFileSync(vendorPath, "utf-8")) as Vendor[]).sort(
    (a, b) => a.package.localeCompare(b.package) || a.tag.localeCompare(b.tag),
  );

  const shardId = parseInt(options.shard);
  const maxShards = parseInt(options["max-shards"]);

  let relevantVendors: Vendor[] = [];
  if (maxShards > 1) {
    for (let i = 0; i < vendors.length; i++) {
      if (i % maxShards === shardId) {
        relevantVendors.push(vendors[i]!); // i < vendors.length
      }
    }
  } else {
    relevantVendors = vendors.flat();
  }

  return Promise.all(
    relevantVendors.map(
      async ({
        package: name,
        repository,
        commit,
        testPath,
        testExtensions,
        testRunner,
        packageManager,
        skipTests,
      }) => {
        const vendorPath = join(cwd, "vendor", name);

        await checkoutVendor({ repository, commit, vendorPath }, async (...args) => {
          const { ok, error } = await spawnWithTimeout({ command: "git", args, timeout: testTimeout, cwd });
          if (!ok) throw new Error(`failed to git ${args.join(" ")} for vendor '${name}': ${error}`);
        });

        const packageJsonPath = join(vendorPath, "package.json");
        if (!existsSync(packageJsonPath)) {
          throw new Error(`Vendor '${name}' does not have a package.json: ${packageJsonPath}`);
        }

        const testPathPrefix = testPath || "test";
        const testParentPath = join(vendorPath, testPathPrefix);
        if (!existsSync(testParentPath)) {
          throw new Error(`Vendor '${name}' does not have a test directory: ${testParentPath}`);
        }

        const isTest = (path: string) => {
          if (!isJavaScriptTest(path)) {
            return false;
          }

          if (typeof skipTests === "boolean") {
            return !skipTests;
          }

          if (typeof skipTests === "object") {
            for (const [glob, reason] of Object.entries(skipTests)) {
              const pattern = new RegExp(`^${glob.replace(/\*/g, ".*")}$`);
              if (pattern.test(path) && reason) {
                return false;
              }
            }
          }

          return true;
        };

        const testPaths = readdirSync(testParentPath, { encoding: "utf-8", recursive: true })
          .filter(filename =>
            testExtensions ? testExtensions.some(ext => filename.endsWith(`.${ext}`)) : isTest(filename),
          )
          .map(filename => join(testPathPrefix, filename))
          .filter(
            filename =>
              !filters?.length ||
              filters.some(filter => join(vendorPath, filename).replace(/\\/g, "/").includes(filter)),
          );

        return {
          cwd: vendorPath,
          packageManager: packageManager || "bun",
          testRunner: testRunner || "bun",
          testPaths,
        };
      },
    ),
  );
}

/**
 * Checked-in median wall-clock duration per test file for this lane, from
 * expected-durations.json (see scripts/update-test-durations.mjs).
 */
function loadExpectedDurations(cwd: string): Record<string, number> {
  const durations: Record<string, number> = {};
  try {
    const raw = JSON.parse(readFileSync(join(cwd, "expected-durations.json"), "utf8")) as Record<
      string,
      Record<string, unknown>
    >;
    const step = options.step || "";
    // Most specific column first, then the nearest lane, then anything.
    const columns = step.includes("asan")
      ? ["asan"]
      : step.includes("musl")
        ? ["musl"]
        : step.includes("windows-aarch64") || (isWindows && process.arch === "arm64")
          ? ["windows-aarch64", "windows"]
          : isWindows || step.includes("windows")
            ? ["windows"]
            : ["default"];
    columns.push("default", "asan", "musl", "windows", "windows-aarch64");
    for (const [path, entry] of Object.entries(raw)) {
      if (path === "_meta") continue;
      const ms = columns.map(column => entry[column]).find(value => typeof value === "number");
      if (typeof ms === "number") durations[path] = ms;
    }
  } catch (e) {
    console.warn("expected-durations.json not loaded:", (e instanceof Error && e.message) || e);
  }
  return durations;
}

const aotProgramsAtOnce = 4;
/**
 * How many files of this kind run at once on a machine with four processors, which is what most lanes have. A constant per kind,
 * not a count of this machine's processors: every shard must compute the same assignment.
 */
function filesAtOnce(testPath: string) {
  const path = pathInNodeSuite(testPath);
  if (path.includes("js/node/test/parallel/") || path.includes("js/bun/test/parallel/")) return 3;
  if (!isTestStrict(path) || isNodeTest(path) || needsDockerService(path)) return 1;
  const isInBucket = isParallelAllowlisted(path) && !/stress/i.test(path);
  if ((!isInBucket && !waitsForChildProcesses(path)) || runsAlone(testPath)) return 1;
  return isInBucket ? 3 : 2;
}

/** The programs under test/aot/parallel, each with what its builds take, as run-parallel.ts --deal prints them. */
function getBuildsOfAotPrograms(execPath: string, testsPath: string, programs: string[]) {
  const folder = ownTemporaryFolder(mkdtempSync(join(tmpdir(), "aot-programs-")));
  try {
    const byPath = new Map(programs.map(testPath => [join(testsPath, testPath), testPath]));
    writeFileSync(join(folder, "files.txt"), [...byPath.keys()].join("\n") + "\n");
    const { status, stdout, stderr } = spawnSync(
      execPath,
      [aotDriver, ...flagsOfAotDriver(execPath), "--deal", `--files-from=${join(folder, "files.txt")}`],
      {
        cwd,
        encoding: "utf8",
        timeout: 5 * 60_000,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1", NO_COLOR: "1" },
      },
    );
    // Anything may print here some day: what is no build is passed over, and the list is held against the programs below.
    const builds = (stdout ?? "")
      .split("\n")
      .filter(line => line.startsWith('{"ms":'))
      .map(line => JSON.parse(line) as { ms: number; files: string[] })
      .map(({ ms, files }) => ({ cost: ms, testPaths: files.map(file => byPath.get(file)!) }));
    // Every shard must deal alike: one that dealt otherwise would leave programs out that no other shard runs.
    const dealt = builds.flatMap(({ testPaths }) => testPaths);
    if (status !== 0 || dealt.sort().join("\n") !== [...programs].sort().join("\n"))
      throw new Error(`${aotDriver} --deal ended with ${status} and does not list each program once:\n${stderr}`);
    return builds;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function getRelevantTests(
  cwd: string,
  testModifiers: string[],
  testExpectations: TestExpectation[],
  execPath: string,
): string[] {
  let tests = getTests(cwd);
  const availableTests: string[] = [];
  const filteredTests: string[] = [];

  // Whoever names tests gets them.
  if (isCI && !filters?.length && !options.include?.length) {
    const all = tests.length;
    tests = tests.filter(testPath => runsOnThisLane(testPath, execPath));
    if (tests.length < all && !isQuiet)
      console.log(
        `Left to ${hasSanitizer(execPath) ? "the lanes without a sanitizer" : "Debian and Ubuntu"}: ${all - tests.length} tests of the ahead-of-time compiler`,
      );
  }

  if (options["node-tests"]) {
    tests = tests.filter(isNodeTest);
  }

  const isMatch = (testPath: string, filter: string) => {
    return testPath.replace(/\\/g, "/").includes(filter);
  };

  const getFilter = (filter: string) => {
    return (
      filter
        ?.split(",")
        .map(part => part.trim())
        .filter(Boolean) ?? []
    );
  };

  const includes = options.include?.flatMap(getFilter);
  if (includes?.length) {
    availableTests.push(...tests.filter(testPath => includes.some(filter => isMatch(testPath, filter))));
    !isQuiet && console.log("Including tests:", includes, availableTests.length, "/", tests.length);
  } else {
    availableTests.push(...tests);
  }

  const excludes = options.exclude?.flatMap(getFilter);
  if (excludes?.length) {
    const excludedTests = availableTests.filter(testPath => excludes.some(filter => isMatch(testPath, filter)));
    if (excludedTests.length) {
      for (const testPath of excludedTests) {
        const index = availableTests.indexOf(testPath);
        if (index !== -1) {
          availableTests.splice(index, 1);
        }
      }
      !isQuiet && console.log("Excluding tests:", excludes, excludedTests.length, "/", availableTests.length);
    }
  }

  const skipExpectations = testExpectations
    .filter(({ modifiers }) => !modifiers?.length || testModifiers.some(modifier => modifiers?.includes(modifier)))
    .map(({ filename }) => filename.replace("test/", ""));
  if (skipExpectations.length) {
    const skippedTests = availableTests.filter(testPath => skipExpectations.some(filter => isMatch(testPath, filter)));
    if (skippedTests.length) {
      for (const testPath of skippedTests) {
        const index = availableTests.indexOf(testPath);
        if (index !== -1) {
          availableTests.splice(index, 1);
        }
      }
      !isQuiet && console.log("Skipping tests:", skipExpectations, skippedTests.length, "/", availableTests.length);
    }
  }

  const shardId = parseInt(options.shard);
  const maxShards = parseInt(options["max-shards"]);
  if (filters?.length) {
    filteredTests.push(...availableTests.filter(testPath => filters.some(filter => isMatch(testPath, filter))));
    !isQuiet && console.log("Filtering tests:", filteredTests.length, "/", availableTests.length);
  } else if (options.smoke !== undefined) {
    const smokePercent = parseFloat(options.smoke) || 0.01;
    const smokeCount = Math.ceil(availableTests.length * smokePercent);
    const smokeTests = new Set<string>();
    for (let i = 0; i < smokeCount; i++) {
      const randomIndex = Math.floor(Math.random() * availableTests.length);
      smokeTests.add(availableTests[randomIndex]!); // randomIndex < availableTests.length
    }
    filteredTests.push(...Array.from(smokeTests));
    !isQuiet && console.log("Smoking tests:", filteredTests.length, "/", availableTests.length);
  } else if (maxShards > 1) {
    // Longest-processing-time-first bin packing across shards using the
    // checked-in median wall-clock durations (see scripts/update-test-durations.mjs).
    // Every shard computes the same deterministic assignment from the same
    // sorted input and picks its own bin, so the result is identical across
    // machines without any coordination. Tests absent from the table (new
    // files, or the file failing to load) count as the files beside them do.
    const durations = loadExpectedDurations(cwd);
    const costOfNewTest = costOfNewTests(durations);
    // What is balanced is wall time, and a file that runs beside others adds only its share of it.
    const costOf = (testPath: string) =>
      (durations[testPath.replaceAll("\\", "/")] ?? costOfNewTest(testPath)) / filesAtOnce(testPath);
    const indexOf = new Map(availableTests.map((testPath, originalIndex) => [testPath, originalIndex]));
    const programs = availableTests.filter(isAotProgram);

    // Stable order for equal costs so the packing is reproducible.
    const order = [
      ...availableTests
        .filter(testPath => !isAotProgram(testPath))
        .map(testPath => ({ testPaths: [testPath], cost: costOf(testPath) })),
      ...(programs.length ? getBuildsOfAotPrograms(execPath, cwd, programs) : []).map(build => ({
        ...build,
        cost: build.cost / aotProgramsAtOnce,
      })),
    ]
      .map(item => ({ ...item, originalIndex: indexOf.get(item.testPaths[0]!)! }))
      .sort((a, b) => b.cost - a.cost || a.originalIndex - b.originalIndex);
    const load = new Float64Array(maxShards);
    const assigned = Array.from({ length: maxShards }, (): { testPath: string; originalIndex: number }[] => []);
    for (const { testPaths, cost } of order) {
      // `load` and `assigned` have maxShards elements, and s and bin are less than that.
      let bin = 0;
      for (let s = 1; s < maxShards; s++) if (load[s]! < load[bin]!) bin = s;
      load[bin]! += cost;
      for (const testPath of testPaths) assigned[bin]!.push({ testPath, originalIndex: indexOf.get(testPath)! });
    }
    // Restore the within-shard order the rest of the pipeline expects
    // (docker-last / modified-first sorts below are stable over this).
    // --shard is less than --max-shards: Buildkite numbers parallel jobs from 0.
    assigned[shardId]!.sort((a, b) => a.originalIndex - b.originalIndex);
    for (const { testPath } of assigned[shardId]!) filteredTests.push(testPath);
    !isQuiet &&
      console.log(
        "Sharding tests (LPT):",
        shardId,
        "/",
        maxShards,
        "with tests",
        filteredTests.length,
        "/",
        availableTests.length,
        "est",
        Math.round(load[shardId]! / 1000) + "s",
        "of",
        Math.round(Math.max(...load) / 1000) + "s max",
      );
  } else {
    filteredTests.push(...availableTests);
  }

  // Run docker-backed tests (the prefixes the coordinator prestarts) last in
  // the shard: the coordinator kicks off `compose up` for their services when
  // the runner starts, but a cold mysqld/postgres takes ~10s to become
  // healthy. Scheduling those files after the non-docker ones lets container
  // init overlap with real test work instead of being paid as wall time
  // inside the first docker test's beforeAll. Stable sort: relative order is
  // otherwise preserved, and sharding above is unaffected.
  filteredTests.sort((a, b) => Number(needsDockerService(a)) - Number(needsDockerService(b)));

  // Prioritize modified test files
  if (allFiles.length > 0) {
    const modifiedTests = new Set(
      allFiles
        .filter(filename => filename.startsWith("test/") && isTest(filename))
        .map(filename => filename.slice("test/".length)),
    );

    if (modifiedTests.size > 0) {
      return filteredTests
        .map(testPath => testPath.replaceAll("\\", "/"))
        .sort((a, b) => {
          const aModified = modifiedTests.has(a);
          const bModified = modifiedTests.has(b);
          if (aModified && !bModified) return -1;
          if (!aModified && bModified) return 1;
          return 0;
        });
    }
  }

  return filteredTests;
}

function getExecPath(bunExe: string): string {
  let execPath: string | undefined;
  let error: unknown;
  try {
    const { error, stdout } = spawnSync(bunExe, ["--print", "process.argv[0]"], {
      encoding: "utf-8",
      timeout: spawnTimeout,
      env: {
        PATH: process.env.PATH,
        BUN_DEBUG_QUIET_LOGS: "1",
      },
    });
    if (error) {
      throw error;
    }
    execPath = stdout.trim();
  } catch (cause) {
    error = cause;
  }

  if (execPath) {
    if (isExecutable(execPath)) {
      return execPath;
    }
    error = new Error(`File is not an executable: ${execPath}`);
  }

  throw new Error(`Could not find executable: ${bunExe}`, { cause: error });
}

async function getExecPathFromBuildkite(target: string, buildId?: string): Promise<string> {
  if (existsSync(target) || target.includes("/")) {
    return getExecPath(target);
  }

  const releasePath = join(cwd, "release");
  mkdirSync(releasePath, { recursive: true });
  // The disk is the bottleneck of a shard's first minute, and an archive is read once: it stays in memory where it can.
  let archives = releasePath;
  try {
    if (isLinux) archives = ownTemporaryFolder(mkdtempSync("/dev/shm/bun-archives-"));
  } catch {}

  let unpackedStripped: Promise<string | undefined> | undefined;
  const unpackStripped = (archive: string) =>
    (unpackedStripped ??= unzip(archive).then(
      folder => {
        const bun = join(folder, basename(archive, ".zip"), isWindows ? "bun.exe" : "bun");
        foundEarlyBun(existsSync(bun) ? bun : undefined);
        return folder;
      },
      error => void console.warn(error),
    ));
  let said = "";
  const print = (io: NodeJS.WriteStream) => (chunk: string) => {
    io.write(chunk);
    said += chunk;
    const [, name] =
      /Successfully downloaded "(bun-[^"/\\]+\.zip)"/.exec(said.replace(/"bun-[^"]+-(?:profile|asan)\.zip"/g, "")) ??
      [];
    if (name) unpackStripped(join(archives, name));
  };

  let zipPath: string | undefined;
  downloadLoop: for (let i = 0; i < 10; i++) {
    const args = ["artifact", "download", "*.zip", archives, "--step", target];
    if (buildId) {
      args.push("--build", buildId);
    }

    const { error } = await spawnWithTimeout({
      command: "buildkite-agent",
      args,
      timeout: 120000,
      stdout: print(process.stdout),
      stderr: print(process.stderr),
    });
    if (error === "timeout") {
      throw new Error(
        `buildkite-agent artifact download timed out after 120s for step '${target}'. ` +
          `Refusing to continue with a partial download (would silently fall back to the wrong binary).`,
      );
    }

    // A download that failed can have left some of the archives.
    if (!error) {
      zipPath = readdirSync(archives, { recursive: true, encoding: "utf-8" })
        .filter(filename => /^bun.*\.zip$/i.test(filename))
        .map(filename => join(archives, filename))
        .sort((a, b) => Number(b.includes("profile")) - Number(a.includes("profile")))
        .at(0);
    }

    if (zipPath) {
      break downloadLoop;
    }

    console.warn(`Waiting for ${target}.zip to be available...`);
    await new Promise(resolve => setTimeout(resolve, i * 1000));
  }

  if (!zipPath) {
    throw new Error(`Could not find ${target}.zip from Buildkite: ${archives}`);
  }

  const archive = zipPath;
  const strippedArchive = readdirSync(archives, { encoding: "utf-8" })
    .filter(filename => /^bun.*\.zip$/i.test(filename))
    .map(filename => join(archives, filename))
    .find(path => path !== archive);
  const toolsArchive = readdirSync(archives, { encoding: "utf-8" })
    .filter(filename => /^test-tools-.*\.zip$/.test(filename))
    .map(filename => join(archives, filename))
    .at(0);
  // Two of the archives unpack into this folder, and unzip fails where another makes it first.
  mkdirSync(join(releasePath, basename(archive, ".zip")), { recursive: true });
  // Side by side: each keeps one processor busy for seconds.
  const [strippedFolder] = await Promise.all([
    strippedArchive && unpackStripped(strippedArchive),
    unzip(archive, releasePath, { without: linkerMaps }),
    toolsArchive && unzip(toolsArchive, releasePath, { without: toolsOfTheEngine }),
  ]);
  // A build without them: the tests that start them say so.
  unpackToolsOfTheEngine = async isNeeded => {
    if (isNeeded && toolsArchive)
      await unzip(toolsArchive, releasePath, { only: toolsOfTheEngine }).catch(console.warn);
    if (archives !== releasePath) rmSync(archives, { recursive: true, force: true });
  };

  const releaseFiles = readdirSync(releasePath, { recursive: true, encoding: "utf-8" });
  for (const entry of releaseFiles) {
    const execPath = join(releasePath, entry);
    if (/bun(?:-[a-z]+)?(?:\.exe)?$/i.test(entry) && statSync(execPath).isFile()) {
      if (isLinux && strippedArchive && strippedFolder)
        layStrippedBun(join(strippedFolder, basename(strippedArchive, ".zip"), "bun"), execPath);
      if (isLinux && basename(execPath).includes("asan")) unpackDebugInformation(execPath);
      return execPath;
    }
  }

  console.warn(`Found ${releaseFiles.length} files in ${releasePath}:`, releaseFiles);
  throw new Error(`Could not find executable from BuildKite: ${releasePath}`);
}

/**
 * The step that links `bun-profile` also uploads `bun`, the same link without symbols and debug information, in an
 * archive of its own. It is laid beside `bun-profile`, where tests look for the tools that are packed with it.
 */
function layStrippedBun(unpacked: string, execPath: string): void {
  if (!existsSync(unpacked)) return;
  const stripped = join(dirname(execPath), "bun-stripped");
  // The installs still run `unpacked`.
  try {
    linkSync(unpacked, stripped);
  } catch {
    // EXDEV
    copyFileSync(unpacked, stripped);
  }
  chmodSync(stripped, 0o755);
  if (getRevision(stripped) === getRevision(execPath)) strippedBuns.set(execPath, stripped);
}

/**
 * A process that ends with something to hold against test/leaksan.supp starts a symbolizer. Before that names one function
 * it unpacks all the debug information of the executable, which the link has compressed: seconds for each run of a program
 * of one line. It looks first for a file of debug information under the build ID of the executable, so an unpacked copy
 * lies there. What it answers is the same.
 */
function unpackDebugInformation(execPath: string): void {
  const objcopy = which(["llvm-objcopy", "objcopy"]);
  const readelf = which(["llvm-readelf", "readelf"]);
  if (!objcopy || !readelf) return;
  const notes = spawnSync(readelf, ["-n", execPath], { encoding: "utf-8", timeout: 120_000 }).stdout ?? "";
  const [, buildId] = /Build ID: ([0-9a-f]{4,})/.exec(notes) ?? [];
  if (!buildId) return;
  const directory = join(dirname(execPath), "debug-information");
  const unpacked = join(directory, ".build-id", buildId.slice(0, 2), `${buildId.slice(2)}.debug`);
  mkdirSync(dirname(unpacked), { recursive: true });
  const { status } = spawnSync(objcopy, ["--only-keep-debug", "--decompress-debug-sections", execPath, unpacked], {
    stdio: "inherit",
    timeout: 120_000,
  });
  if (status !== 0) return;
  process.env.LLVM_SYMBOLIZER_OPTS = `--debug-file-directory=${directory}`;
  // More than half of the file is debug information, and every executable is a copy of the Bun that builds it. Files that
  // build side by side then write more than the system keeps unwritten, and every write waits for the disk. A copy without
  // the debug information has the same build ID, so a symbolizer answers for it as for the whole file. An executable built
  // with --aot has a build ID of its own: for its sake the table of symbols stays.
  const strip = which(["llvm-strip", "strip"]);
  if (!strip) return;
  const stripped = join(dirname(execPath), `${basename(execPath)}-stripped`);
  const made = spawnSync(strip, ["--strip-debug", "-o", stripped, execPath], { stdio: "inherit", timeout: 120_000 });
  if (made.status === 0 && getRevision(stripped) === getRevision(execPath)) strippedBuns.set(execPath, stripped);
}

function getRevision(execPath: string): string {
  try {
    const { error, stdout } = spawnSync(execPath, ["--revision"], {
      encoding: "utf-8",
      timeout: spawnTimeout,
      env: {
        PATH: process.env.PATH,
        BUN_DEBUG_QUIET_LOGS: "1",
      },
    });
    if (error) {
      throw error;
    }
    return stdout.trim();
  } catch (error) {
    console.warn(error);
    return "<unknown>";
  }
}

function addPath(...paths: (string | undefined)[]): string {
  if (isWindows) {
    return paths.join(";");
  }
  return paths.join(":");
}

function getTestLabel(): string | undefined {
  return getBuildLabel()?.replace(" - test-bun", "");
}

/**
 * @param unlisted passed on a retry but test/flaky-tests.txt does not list it
 */
function formatTestToMarkdown(
  result: TestResult | TestResult[],
  concise: boolean,
  retries: number,
  unlisted = false,
): string {
  const results = Array.isArray(result) ? result : [result];
  const buildLabel = getTestLabel();
  const buildUrl = getBuildUrl();
  const platform = buildUrl ? `<a href="${buildUrl}">${buildLabel}</a>` : buildLabel;

  let markdown = "";
  for (const { testPath, ok, tests, error, stdoutPreview: stdout } of results) {
    if (ok || error === "SIGTERM") {
      continue;
    }

    // An error is reported at the top frame of its stack, which can be in a helper;
    // its line only belongs in a link to the test file when that is its file.
    // The two paths are relative to different directories, so one ends with the other.
    const testFile = testPath.replaceAll("\\", "/");
    const errorLine = tests
      .flatMap(({ errors }) => errors ?? [])
      .find(({ file, line }) => {
        const errorFile = file?.replaceAll("\\", "/");
        return line && errorFile && (testFile.endsWith(errorFile) || errorFile.endsWith(testFile));
      })?.line;

    const testTitle = testPath.replace(/\\/g, "/");
    const testUrl = getFileUrl(testPath, errorLine);

    if (concise) {
      markdown += "<li>";
    } else {
      markdown += "<details><summary>";
    }

    if (testUrl) {
      markdown += `<a href="${testUrl}"><code>${testTitle}</code></a>`;
    } else {
      markdown += `<a><code>${testTitle}</code></a>`;
    }
    if (error) {
      markdown += ` - ${error}`;
    }
    if (platform) {
      markdown += ` on ${platform}`;
    }
    if (retries > 0) {
      markdown += ` (${retries} ${retries === 1 ? "retry" : "retries"})`;
    }
    if (unlisted) {
      markdown += ` <b>(not in test/flaky-tests.txt)</b>`;
    }
    if (newFiles.includes(testTitle)) {
      markdown += ` (new)`;
    }

    if (concise) {
      markdown += "</li>\n";
    } else {
      markdown += "</summary>\n\n";
      if (isBuildkite) {
        const preview = escapeCodeBlock(stdout);
        markdown += `\`\`\`terminal\n${preview}\n\`\`\`\n`;
      } else {
        const preview = escapeHtml(stripAnsi(stdout));
        markdown += `<pre><code>${preview}</code></pre>\n`;
      }
      markdown += "\n\n</details>\n\n";
    }
  }

  return markdown;
}

function uploadArtifactsToBuildkite(glob: string): void {
  spawn("buildkite-agent", ["artifact", "upload", glob], {
    stdio: ["ignore", "ignore", "ignore"],
    timeout: spawnTimeout,
    cwd,
  });
}

function reportOutputToGitHubAction(name: string, value: string | number): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  const delimeter = Math.random().toString(36).substring(2, 15);
  const content = `${name}<<${delimeter}\n${value}\n${delimeter}\n`;
  appendFileSync(outputPath, content);
}

function getAnsi(color: string): string {
  switch (color) {
    case "red":
      return "\x1b[31m";
    case "green":
      return "\x1b[32m";
    case "yellow":
      return "\x1b[33m";
    case "blue":
      return "\x1b[34m";
    case "reset":
      return "\x1b[0m";
    case "gray":
      return "\x1b[90m";
    default:
      return "";
  }
}

function parseDuration(duration: string | number | undefined): number | undefined {
  const match = /(\d+\.\d+)(m?s)/.exec(String(duration));
  if (!match) {
    return undefined;
  }
  const [, value, unit] = match;
  return parseFloat(value!) * (unit === "ms" ? 1 : 1000);
}

function isExecutable(execPath: string): boolean {
  if (!existsSync(execPath) || !statSync(execPath).isFile()) {
    return false;
  }
  try {
    accessSync(execPath, fs.X_OK);
  } catch {
    return false;
  }
  return true;
}

function getExitCode(outcome?: "pass" | "fail" | "cancel"): number {
  if (outcome === "pass") {
    return 0;
  }
  if (!isBuildkite) {
    return 1;
  }
  // On Buildkite, you can define a `soft_fail` property to differentiate
  // from failing tests and the runner itself failing.
  if (outcome === "fail") {
    return 2;
  }
  if (outcome === "cancel") {
    return 3;
  }
  return 1;
}

// A flaky segfault, sigtrap, or sigkill must never be ignored.
// If it happens in CI, it will happen to our users.
// Flaky AddressSanitizer errors cannot be ignored since they still represent real bugs.
function isAlwaysFailure(error: string | undefined): boolean {
  error = ((error || "") + "").toLowerCase().trim();
  return (
    error.includes("segmentation fault") ||
    error.includes("illegal instruction") ||
    error.includes("unchecked exception") ||
    error.includes("sigtrap") ||
    error.includes("sigabrt") ||
    error.includes("sigkill") ||
    error.includes("error: addresssanitizer") ||
    error.includes("internal assertion failure") ||
    error.includes("core dumped") ||
    error.includes("crash reported") ||
    error.includes(heldTooMuchTogether.toLowerCase())
  );
}

function onExit(signal: NodeJS.Signals): void {
  const label = `${getAnsi("red")}Received ${signal}, exiting...${getAnsi("reset")}`;
  startGroup(label, () => {
    markBuildkiteStepReported();
    process.exit(getExitCode("cancel"));
  });
}

let getBuildkiteAnalyticsToken = () => {
  let token = getSecret("TEST_REPORTING_API", { required: true });
  getBuildkiteAnalyticsToken = () => token;
  return token;
};

interface JUnitTestCase {
  name: string;
  classname: string;
  time: number;
  failure?: { message: string; type: string; content: string | undefined };
  skipped?: { message: string };
}

interface JUnitTestSuite {
  name: string;
  tests: JUnitTestCase[];
  failures: number;
  errors: number;
  skipped: number;
  time: number;
  timestamp: string;
  hostname: string;
  stdout: string;
}

/** Generate a JUnit XML report from test results. */
function generateJUnitReport(outfile: string, results: TestResult[]): void {
  !isQuiet && console.log(`Generating JUnit XML report: ${outfile}`);

  // Start the XML document
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';

  // Add an overall testsuite container with metadata
  const totalTests = results.length;
  const totalFailures = results.filter(r => r.status === "fail").length;
  const timestamp = new Date().toISOString();

  // Calculate total time
  const totalTime = results.reduce((sum, result) => {
    const duration = result.duration || 0;
    return sum + duration / 1000; // Convert ms to seconds
  }, 0);

  // Create a unique package name to identify this run
  const packageName = `bun.internal.${process.env.BUILDKITE_PIPELINE_SLUG || "tests"}`;

  xml += `<testsuites name="${escapeXml(packageName)}" tests="${totalTests}" failures="${totalFailures}" time="${totalTime.toFixed(3)}" timestamp="${timestamp}">\n`;

  // Group results by test file
  const testSuites = new Map<string, JUnitTestSuite>();

  for (const result of results) {
    const { testPath, status, error, tests, stdoutPreview, stdout, duration = 0 } = result;

    if (!testSuites.has(testPath)) {
      testSuites.set(testPath, {
        name: testPath,
        tests: [],
        failures: 0,
        errors: 0,
        skipped: 0,
        time: 0,
        timestamp: timestamp,
        hostname: getHostname(),
        stdout: stdout || stdoutPreview || "",
      });
    }

    const suite = testSuites.get(testPath)!; // set just above

    // For test suites with granular test information
    if (tests.length > 0) {
      for (const test of tests) {
        const { test: testName, status: testStatus, duration: testDuration = 0, errors: testErrors = [] } = test;

        suite.time += testDuration / 1000; // Convert to seconds

        const testCase: JUnitTestCase = {
          name: testName,
          classname: `${packageName}.${testPath.replace(/[\/\\]/g, ".")}`,
          time: testDuration / 1000, // Convert to seconds
        };

        if (testStatus === "fail") {
          suite.failures++;

          // Collect error details
          let errorMessage = "Test failed";
          let errorType = "AssertionError";
          let errorContent: string | undefined = "";

          if (testErrors && testErrors.length > 0) {
            const primaryError = testErrors[0]!; // testErrors.length > 0
            errorMessage = primaryError.name || "Test failed";
            errorType = primaryError.name || "AssertionError";
            errorContent = primaryError.stack || primaryError.name;

            if (testErrors.length > 1) {
              errorContent +=
                "\n\nAdditional errors:\n" +
                testErrors
                  .slice(1)
                  .map(e => e.stack || e.name)
                  .join("\n");
            }
          } else {
            errorContent = error || "Unknown error";
          }

          testCase.failure = {
            message: errorMessage,
            type: errorType,
            content: errorContent,
          };
        } else if (testStatus === "skip" || testStatus === "todo") {
          suite.skipped++;
          testCase.skipped = {
            message: testStatus === "skip" ? "Test skipped" : "Test marked as todo",
          };
        }

        suite.tests.push(testCase);
      }
    } else {
      // For test suites without granular test information (e.g., bun install tests)
      suite.time += duration / 1000; // Convert to seconds

      const testCase: JUnitTestCase = {
        name: basename(testPath),
        classname: `${packageName}.${testPath.replace(/[\/\\]/g, ".")}`,
        time: duration / 1000, // Convert to seconds
      };

      if (status === "fail") {
        suite.failures++;
        testCase.failure = {
          message: "Test failed",
          type: "AssertionError",
          content: error || "Unknown error",
        };
      }

      suite.tests.push(testCase);
    }
  }

  // Write each test suite to the XML
  for (const [name, suite] of testSuites) {
    xml += `  <testsuite name="${escapeXml(name)}" tests="${suite.tests.length}" failures="${suite.failures}" errors="${suite.errors}" skipped="${suite.skipped}" time="${suite.time.toFixed(3)}" timestamp="${suite.timestamp}" hostname="${escapeXml(suite.hostname)}">\n`;

    // Include system-out if we have stdout
    if (suite.stdout) {
      xml += `    <system-out><![CDATA[${suite.stdout}]]></system-out>\n`;
    }

    // Write each test case
    for (const test of suite.tests) {
      xml += `    <testcase name="${escapeXml(test.name)}" classname="${escapeXml(test.classname)}" time="${test.time.toFixed(3)}"`;

      if (test.skipped) {
        xml += `>\n      <skipped message="${escapeXml(test.skipped.message)}"/>\n    </testcase>\n`;
      } else if (test.failure) {
        xml += `>\n`;
        xml += `      <failure message="${escapeXml(test.failure.message)}" type="${escapeXml(test.failure.type)}"><![CDATA[${test.failure.content}]]></failure>\n`;
        xml += `    </testcase>\n`;
      } else {
        xml += `/>\n`;
      }
    }

    xml += `  </testsuite>\n`;
  }

  xml += `</testsuites>`;

  // Create directory if it doesn't exist
  const dir = dirname(outfile);
  mkdirSync(dir, { recursive: true });

  // Write to file
  writeFileSync(outfile, xml);
  !isQuiet && console.log(`JUnit XML report written to ${outfile}`);
}

let isUploadingToBuildkite = false;
const junitUploadQueue: string[] = [];
async function addToJunitUploadQueue(junitFilePath: string): Promise<void> {
  junitUploadQueue.push(junitFilePath);

  if (!isUploadingToBuildkite) {
    drainJunitUploadQueue();
  }
}

async function drainJunitUploadQueue(): Promise<void> {
  isUploadingToBuildkite = true;
  while (junitUploadQueue.length > 0) {
    const testPath = junitUploadQueue.shift()!; // junitUploadQueue.length > 0
    await uploadJUnitToBuildkite(testPath)
      .then(uploadSuccess => {
        unlink(testPath, () => {
          if (!uploadSuccess) {
            console.error(`Failed to upload JUnit report for ${testPath}`);
          }
        });
      })
      .catch(err => {
        console.error(`Error uploading JUnit report for ${testPath}:`, err);
      });
  }
  isUploadingToBuildkite = false;
}

/** Upload a JUnit XML report to Buildkite Test Analytics; resolves to whether it was accepted. */
async function uploadJUnitToBuildkite(junitFile: string): Promise<boolean> {
  const fileName = basename(junitFile);
  !isQuiet && console.log(`Uploading JUnit file "${fileName}" to BuildKite Test Analytics...`);

  // Get BuildKite environment variables for run_env fields
  const buildId = process.env.BUILDKITE_BUILD_ID;
  const buildUrl = process.env.BUILDKITE_BUILD_URL;
  const branch = getBranch();
  const commit = getCommit();
  const buildNumber = process.env.BUILDKITE_BUILD_NUMBER;
  const jobId = process.env.BUILDKITE_JOB_ID;
  const message = process.env.BUILDKITE_MESSAGE;

  try {
    // Add a unique test suite identifier to help with correlation in BuildKite
    const testId = fileName.replace(/\.xml$/, "");

    // Use fetch and FormData instead of curl
    const formData = new FormData();

    // Add the JUnit file data
    formData.append("data", new Blob([await readFile(junitFile)]), fileName);
    formData.append("format", "junit");
    formData.append("run_env[CI]", "buildkite");

    // Add additional fields
    if (buildId) formData.append("run_env[key]", buildId);
    if (buildUrl) formData.append("run_env[url]", buildUrl);
    if (branch) formData.append("run_env[branch]", branch);
    if (commit) formData.append("run_env[commit_sha]", commit);
    if (buildNumber) formData.append("run_env[number]", buildNumber);
    if (jobId) formData.append("run_env[job_id]", jobId);
    if (message) formData.append("run_env[message]", message);

    // Add custom tags
    formData.append("tags[runtime]", "bun");
    formData.append("tags[suite]", testId);

    // Add additional context information specific to this run
    formData.append("run_env[source]", "junit-import");
    formData.append("run_env[collector]", "bun-runner");

    const url = "https://analytics-api.buildkite.com/v1/uploads";
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Token token="${getBuildkiteAnalyticsToken()}"`,
      },
      body: formData,
    });

    if (response.ok) {
      !isQuiet && console.log(`JUnit file "${fileName}" successfully uploaded to BuildKite Test Analytics`);

      try {
        // Consume the body to ensure Node releases the memory.
        await response.arrayBuffer();
      } catch (error) {
        // Don't care if this fails.
      }

      return true;
    } else {
      const errorText = await response.text();
      console.error(`Failed to upload JUnit file "${fileName}": HTTP ${response.status}`, errorText);
      return false;
    }
  } catch (error) {
    console.error(`Error uploading JUnit file "${fileName}":`, error);
    return false;
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function printEnvironmentInChild(): Promise<void> {
  const module = pathToFileURL(join(cwd, "scripts", "buildkite.ts")).href;
  const script = `import(${JSON.stringify(module)}).then(({ printEnvironment }) => printEnvironment())`;
  return new Promise(resolve => {
    spawn(process.execPath, ["-e", script], { stdio: "inherit" })
      .on("error", error => resolve(console.warn(error)))
      .on("close", () => resolve());
  });
}

async function main(): Promise<void> {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => onExit(signal));
  }

  let doRunTests = true;
  if (isCI) {
    // allFiles can be empty if the GitHub API call failed (bad token, rate
    // limit, non-PR build). [].every() is vacuously true, which would skip the
    // entire suite and exit 0 — so require at least one file before treating
    // the change set as docs-only.
    if (allFiles.length > 0 && allFiles.every(filename => filename.startsWith("docs/"))) {
      doRunTests = false;
    }
  }

  const downloaded =
    doRunTests && options.step ? getExecPathFromBuildkite(options.step, options["build-id"]) : undefined;
  // runTests() awaits it.
  (downloaded ?? Promise.resolve()).catch(() => {}).then(() => foundEarlyBun(undefined));

  // In CI it waits seconds for curl and docker. In this process that would block the steps that follow the download.
  const printed = isQuiet ? undefined : isCI ? printEnvironmentInChild() : printEnvironment();

  // FIXME: Some DNS tests hang unless we set the DNS server to 8.8.8.8
  // It also appears to hang on 1.1.1.1, which could explain this issue:
  // https://github.com/oven-sh/bun/issues/11136
  if (isWindows && isCI) {
    await spawn("pwsh", [
      "-Command",
      "Set-DnsClientServerAddress -InterfaceAlias 'Ethernet 4' -ServerAddresses ('8.8.8.8','8.8.4.4')",
    ]);
  }

  let ok = true;
  if (doRunTests) {
    const results = await runTests(downloaded, printed);
    ok = results.every(({ ok }) => ok);
  }

  let waitForUser = false;
  while (isCI) {
    const userCount = getLoggedInUserCountOrDetails();
    if (!userCount) {
      if (waitForUser) {
        !isQuiet && console.log("No users logged in, exiting runner...");
      }
      break;
    }

    if (!waitForUser) {
      startGroup("Summary");
      if (typeof userCount === "number") {
        console.warn(`Found ${userCount} users logged in, keeping the runner alive until logout...`);
      } else {
        console.warn(userCount);
      }
      waitForUser = true;
    }

    await new Promise(resolve => setTimeout(resolve, 60_000));
  }

  markBuildkiteStepReported();
  process.exit(getExitCode(ok ? "pass" : "fail"));
}

await main();
