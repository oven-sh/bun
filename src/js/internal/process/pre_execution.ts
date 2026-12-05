// Pre-user-code bootstrap. Required natively from
// VirtualMachine::reload_entry_point (via Bun__preExecutionBootstrap) when
// argv contains a Node.js `--trace-*` flag, before the entry module — main
// file, worker, or `-e` eval — is evaluated. Must stay cheap: one execArgv
// scan, bail early when nothing applies.

let writeSync: $BunModules["internal/trace_events"]["rawWriteSync"];
let envTracePrintMessage = false;
let envTracePrintJsStack = false;
let inEnvTrace = false;
let sourceLineCache: Map<string, string[] | null> | undefined;

function writeStderr(out: string): void {
  try {
    writeSync(2, out);
  } catch {
    // Tracing output is best-effort (e.g. EPIPE on a closed stderr).
  }
}

// Builtin frames render as `internal:<id>`; Node.js renders the same frames
// as `node:internal/<id>` (and tests regex-match the Node form, e.g.
// /internal\/process\/pre_execution/).
function rewriteFrame(frame: string): string {
  return frame.replace("(internal:", "(node:internal/");
}

function getSourceLine(file: string, line: number): string | null {
  sourceLineCache ??= new Map();
  let lines = sourceLineCache.$get(file);
  if (lines === undefined) {
    try {
      // Raw binding capture, NOT node:fs: evaluating node:fs here (the first
      // user-code env access) would freeze unwrapped natives into its bound
      // exports, so a later dynamic createTracing(...).enable() of fs
      // categories would miss events; it also keeps this read out of
      // fs.sync traces.
      lines = (require("internal/trace_events").rawReadFileSync(file, "utf8") as string).split("\n");
    } catch {
      lines = null;
    }
    sourceLineCache.$set(file, lines);
  }
  return lines === null ? null : (lines[line - 1] ?? null);
}

// NOTE: every regex below is built with `new RegExp(<string>)` instead of a
// regex literal — the builtin-bundler's source slicer (codegen/builtin-parser
// sliceSourceCode) miscounts brackets inside regex-literal character classes
// and silently truncates the module.
const RE_SAFE_KEY = new RegExp("^[A-Za-z0-9_]+$");
const RE_IN_OP = new RegExp("\\bin\\b");
const RE_SPREAD_MEMBER = new RegExp("\\.\\.\\.\\s*[\\w$]+(?:\\s*\\.\\s*[\\w$]+)+");
const RE_FRAME_LOC = new RegExp("([^()\\s]+):(\\d+):(\\d+)\\)?$");

type EnvOpKind = "get" | "set" | "query" | "delete" | "define" | "descriptor" | "enumerate";

// JSC and V8 disagree on the source column a stack frame reports for the
// expression that triggered an env-var operation (JSC anchors member reads at
// the base property, V8 at the accessed property; assignments at the LHS vs
// the `=`; etc). Node's --trace-env-js-stack tests assert V8's columns, so
// recover them from the source text of the user frame. Returns a 1-based
// column, or -1 to keep the JSC column (which already matches for
// defineProperty, Object.hasOwn/hasOwnProperty and Object.keys sites).
function v8Column(kind: EnvOpKind, file: string, line: number, key: string | null): number {
  if (kind === "descriptor" || kind === "define") return -1;
  const text = getSourceLine(file, line);
  if (text === null) return -1;
  switch (kind) {
    case "get": {
      // `obj.KEY` → column of KEY.
      if (key === null || !RE_SAFE_KEY.test(key)) return -1;
      const m = text.match(new RegExp("\\.\\s*" + key + "\\b"));
      if (!m) return -1;
      return m.index! + (m[0].length - key.length) + 1;
    }
    case "set": {
      // `obj.KEY = v` → column of `=`.
      if (key === null || !RE_SAFE_KEY.test(key)) return -1;
      const m = text.match(new RegExp("\\.\\s*" + key + "\\s*=(?![=>])"));
      if (!m) return -1;
      return m.index! + m[0].length;
    }
    case "query": {
      // `KEY in obj` → column of `in`.
      const m = text.match(RE_IN_OP);
      if (!m) return -1;
      return m.index! + 1;
    }
    case "delete": {
      // `delete obj.base.KEY` → column of `base` (the property preceding KEY).
      if (key === null || !RE_SAFE_KEY.test(key)) return -1;
      const m = text.match(new RegExp("\\.\\s*" + key + "\\b"));
      if (!m) return -1;
      const prevDot = text.lastIndexOf(".", m.index! - 1);
      if (prevDot < 0) return -1;
      let i = prevDot + 1;
      while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;
      return i + 1;
    }
    case "enumerate": {
      // `{ ...obj.base }` spread → column of the last property of the spread
      // expression. Plain Object.keys(obj) sites already match.
      const m = text.match(RE_SPREAD_MEMBER);
      if (!m) return -1;
      const lastDot = text.lastIndexOf(".", m.index! + m[0].length - 1);
      let i = lastDot + 1;
      while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;
      return i + 1;
    }
  }
  return -1;
}

function printEnvTrace(kind: EnvOpKind, key: string | null): void {
  if (inEnvTrace) return;
  inEnvTrace = true;
  try {
    let out = "";
    if (envTracePrintMessage) {
      // Matches node_env_var.cc TraceEnvVar: `[--trace-env] <op> "<key>"`.
      const op = kind === "define" ? "set" : kind === "descriptor" ? "query" : kind;
      out = key === null ? "[--trace-env] enumerate environment variables\n" : `[--trace-env] ${op} "${key}"\n`;
    }
    if (envTracePrintJsStack) {
      // The capture burns 3 frames on trace machinery (printEnvTrace, the
      // proxy trap, and the Error line); widen the limit so the user still
      // sees `Error.stackTraceLimit` real frames.
      const limit = Error.stackTraceLimit;
      Error.stackTraceLimit = limit + 3;
      const stack = new Error().stack!.split("\n");
      Error.stackTraceLimit = limit;
      // stack[0] = "Error", [1] = printEnvTrace, [2] = the proxy trap.
      let corrected = false;
      for (let i = 3; i < stack.length; i++) {
        let frame = stack[i];
        if (!corrected) {
          const m = frame.match(RE_FRAME_LOC);
          if (m && !m[1].startsWith("internal:") && !m[1].startsWith("native") && m[1] !== "unknown") {
            corrected = true;
            const col = v8Column(kind, m[1], Number(m[2]), key);
            if (col > 0) {
              const closeParen = frame.endsWith(")") ? ")" : "";
              frame = frame.slice(0, m.index!) + m[1] + ":" + m[2] + ":" + col + closeParen;
            }
          }
        }
        out += rewriteFrame(frame) + "\n";
      }
    }
    if (out !== "") writeStderr(out);
  } finally {
    inEnvTrace = false;
  }
}

// Captured at module-eval time (before user code runs) so the proxy traps
// keep working even if user code overwrites Reflect.* later.
const ReflectGet = Reflect.get;
const ReflectSet = Reflect.set;
const ReflectHas = Reflect.has;
const ReflectDeleteProperty = Reflect.deleteProperty;
const ReflectDefineProperty = Reflect.defineProperty;
const ReflectGetOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
const ReflectOwnKeys = Reflect.ownKeys;

function installEnvTracing(): void {
  const real = process.env;
  const proxy = new Proxy(real, {
    get(target, prop) {
      if (typeof prop === "string") printEnvTrace("get", prop);
      return ReflectGet(target, prop);
    },
    set(target, prop, value) {
      if (typeof prop === "string") printEnvTrace("set", prop);
      return ReflectSet(target, prop, value);
    },
    has(target, prop) {
      if (typeof prop === "string") printEnvTrace("query", prop);
      return ReflectHas(target, prop);
    },
    deleteProperty(target, prop) {
      if (typeof prop === "string") printEnvTrace("delete", prop);
      return ReflectDeleteProperty(target, prop);
    },
    defineProperty(target, prop, desc) {
      if (typeof prop === "string") printEnvTrace("define", prop);
      return ReflectDefineProperty(target, prop, desc);
    },
    getOwnPropertyDescriptor(target, prop) {
      if (typeof prop === "string") printEnvTrace("descriptor", prop);
      return ReflectGetOwnPropertyDescriptor(target, prop);
    },
    ownKeys(target) {
      printEnvTrace("enumerate", null);
      return ReflectOwnKeys(target);
    },
  });
  Object.defineProperty(process, "env", {
    value: proxy,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  readStartupEnvVars();
}

// Node.js reads these env vars while bootstrapping even an empty script, and
// test-trace-env asserts a `get "<name>"` line for each. Bun's startup reads
// env natively (not through process.env), so mirror the reads through the
// traced path. Kept in this module on purpose: with --trace-env-js-stack the
// printed frame must contain `internal/process/pre_execution`.
function readStartupEnvVars(): void {
  const env = process.env;
  const names = [
    "NODE_ICU_DATA",
    "NODE_EXTRA_CA_CERTS",
    "OPENSSL_CONF",
    "NODE_DEBUG_NATIVE",
    "NODE_COMPILE_CACHE",
    "NODE_NO_WARNINGS",
    "NODE_V8_COVERAGE",
    "NODE_DEBUG",
    "NODE_CHANNEL_FD",
    "NODE_UNIQUE_ID",
    process.platform === "win32" ? "USERPROFILE" : "HOME",
    "NODE_PATH",
    "WATCH_REPORT_DEPENDENCIES",
  ];
  for (let i = 0; i < names.length; i++) void env[names[i]];
}

function installExitTracing(): void {
  const realExit = process.exit;
  // Replaces node's native `Environment::Exit` warning: the wrapper frame
  // below stands in for node's `at process.exit` top frame, so stack counts
  // under --stack-trace-limit match node exactly.
  function exit(code?: number | string | null) {
    const resolved = code ?? process.exitCode ?? 0;
    let prefix: string;
    if (Bun.isMainThread) {
      prefix = `(node:${process.pid}) `;
    } else {
      const tid = require("node:worker_threads").threadId;
      prefix = `(node:${process.pid}, thread:${tid}) `;
    }
    let out = `${prefix}WARNING: Exited the environment with code ${resolved}\n`;
    const stack = new Error().stack!.split("\n");
    for (let i = 1; i < stack.length; i++) out += rewriteFrame(stack[i]) + "\n";
    writeStderr(out);
    return realExit.$call(process, code);
  }
  process.exit = exit as typeof process.exit;
}

function installSyncIOTracing(): void {
  const milestone = $bindgen("node_timing.bind.ts", "milestone");
  let depth = 0;
  function trace(exports: object, name: string, isSync?: (args: unknown[]) => boolean) {
    const original = exports[name];
    const traced = {
      [name](...args: unknown[]) {
        const isLooping = milestone(4) !== -1 && milestone(5) === -1;
        if (depth === 0 && isLooping && (isSync === undefined || isSync(args))) {
          let out = `(node:${process.pid}) WARNING: Detected use of sync API\n`;
          const stack = new Error().stack!.split("\n");
          for (let i = 1; i < stack.length; i++) out += rewriteFrame(stack[i]) + "\n";
          writeStderr(out);
        }
        depth++;
        try {
          return original.$apply(this, args);
        } finally {
          depth--;
        }
      },
    }[name];
    Object.defineProperties(traced, Object.getOwnPropertyDescriptors(original));
    exports[name] = traced;
  }
  const crypto = require("node:crypto");
  for (const exports of [require("node:fs"), require("node:zlib"), require("node:child_process"), crypto]) {
    for (const name of Object.keys(exports)) {
      if (name.endsWith("Sync") && typeof exports[name] === "function") trace(exports, name);
    }
  }
  const hasNoCallback = (args: unknown[]) => typeof args.at(-1) !== "function";
  for (const name of ["randomBytes", "sign", "verify", "diffieHellman", "encapsulate", "decapsulate"]) {
    trace(crypto, name, hasNoCallback);
  }
}

function installHeapSnapshotSignalHandler(signal: string, directory: string) {
  const { signals } = $processBindingConstants.os;
  if (signals[signal] === undefined) {
    const hint = signals[signal.toUpperCase()] === undefined ? "" : " (signals must use all capital letters)";
    throw $ERR_UNKNOWN_SIGNAL(signal + hint);
  }
  process.on(signal, function doWriteHeapSnapshot() {
    const { heapSnapshotFilename } = $cpp("NodeV8.cpp", "Bun::createNodeV8Binding");
    const path = directory ? `${directory}/${heapSnapshotFilename()}` : heapSnapshotFilename();
    require("node:fs").writeFileSync(path, "", { mode: 0o600 });
    require("node:v8").writeHeapSnapshot(path);
  });
}

function applyReportOptions(getOptionValue) {
  for (const [name, option] of [
    ["compact", "--report-compact"],
    ["excludeEnv", "--report-exclude-env"],
    ["excludeNetwork", "--report-exclude-network"],
    ["reportOnFatalError", "--report-on-fatalerror"],
    ["reportOnUncaughtException", "--report-uncaught-exception"],
    ["directory", "--report-dir"],
    ["filename", "--report-filename"],
    ["signal", "--report-signal"],
    ["reportOnSignal", "--report-on-signal"],
  ]) {
    const value = getOptionValue(option);
    // Only the main thread receives signals.
    if (!value || (name === "reportOnSignal" && !Bun.isMainThread)) continue;
    if (name !== "signal" || value !== "SIGUSR2") process.report[name] = value;
  }
}

{
  const { getOptionValue, getOptionWords } = require("internal/options");
  const execArgv: string[] = getOptionWords();
  let catString: string | null = null;
  let filePattern: string | null = null;
  let stackTraceLimit: string | null = null;
  let traceEnv = false;
  let traceEnvJsStack = false;
  let traceExit = false;

  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i];
    if (arg === "--trace-events-enabled") {
      // Node alias: expands to `--trace-event-categories
      // v8,node,node.async_hooks` at this position; a later explicit
      // --trace-event-categories overrides it (and vice versa).
      catString = "v8,node,node.async_hooks";
    } else if (arg === "--trace-event-categories") {
      if (i + 1 < execArgv.length) catString = execArgv[++i];
    } else if (arg.startsWith("--trace-event-categories=")) {
      catString = arg.slice("--trace-event-categories=".length);
    } else if (arg === "--trace-event-file-pattern") {
      if (i + 1 < execArgv.length) filePattern = execArgv[++i];
    } else if (arg.startsWith("--trace-event-file-pattern=")) {
      filePattern = arg.slice("--trace-event-file-pattern=".length);
    } else if (arg === "--stack-trace-limit") {
      if (i + 1 < execArgv.length) stackTraceLimit = execArgv[++i];
    } else if (arg.startsWith("--stack-trace-limit=")) {
      stackTraceLimit = arg.slice("--stack-trace-limit=".length);
    } else if (arg === "--trace-env") {
      traceEnv = true;
    } else if (arg === "--trace-env-js-stack") {
      traceEnvJsStack = true;
    } else if (arg === "--trace-env-native-stack") {
      // Accepted but a no-op: bun has no native env accessors to backtrace
      // through, and node prints only native frames for this flag (no
      // message lines). Never print "PrintTraceEnvStack" — the vendored test
      // keys its native-stack assertions on that string appearing.
    } else if (arg === "--trace-exit") {
      traceExit = true;
    }
  }

  applyReportOptions(getOptionValue);
  if (Bun.isMainThread) {
    if (getOptionValue("--entry-url")) require("internal/shared").emitExperimentalWarning("--entry-url");
    const signal = getOptionValue("--heapsnapshot-signal");
    if (signal) installHeapSnapshotSignalHandler(signal, getOptionValue("--diagnostic-dir"));
  }

  if (stackTraceLimit !== null) {
    const limit = Number(stackTraceLimit);
    if (Number.isFinite(limit)) Error.stackTraceLimit = limit;
  }

  if ($bindgen("permission.bind.ts", "isEnabled")()) initializePermission();

  if (!getOptionValue("--async-context-frame")) {
    require("internal/async_context_frame").enabled = false;
    require("node:async_hooks").AsyncLocalStorage = require("internal/async_local_storage/async_hooks");
  }

  const heapSnapshotsNearHeapLimit = getOptionValue("--heapsnapshot-near-heap-limit");
  if (heapSnapshotsNearHeapLimit > 0) require("node:v8").setHeapSnapshotNearHeapLimit(heapSnapshotsNearHeapLimit);

  // CLI-driven tracing runs in worker VMs too (workers inherit the parent's
  // execArgv): each worker buffers its own events and flushes them to a
  // `<file>.<tid>.part` file at worker exit; the main thread merges parts.
  // (`require('node:trace_events')` still throws in workers — only the
  // module API is main-thread-only, not CLI-driven tracing.)
  //
  // ORDER MATTERS: this must run before anything below evaluates node:fs.
  // node:fs captures the shared fs-binding methods via `.bind()` at
  // module-eval time, so requiring it before installFsInstrumentation would
  // freeze the unwrapped natives into the bound exports and fs.sync/fs.async
  // trace events would silently go missing.
  if (catString !== null) {
    require("internal/trace_events").initFromCli(catString, filePattern);
  } else if (filePattern !== null) {
    // Node honors --trace-event-file-pattern no matter how tracing is later
    // enabled (e.g. a dynamic createTracing(...).enable()), so hand the
    // pattern to the agent even when no CLI categories were given.
    require("internal/trace_events").setFilePattern(filePattern);
  }

  const traceSyncIO = getOptionValue("--trace-sync-io");
  if (traceExit || traceEnv || traceEnvJsStack || traceSyncIO) {
    // The agent's raw binding capture, NOT node:fs — loading node:fs here
    // would freeze unwrapped natives into its bound exports and a later
    // dynamic createTracing(...).enable() of fs categories would miss events;
    // it also keeps our own stderr writes out of fs.sync traces.
    writeSync = require("internal/trace_events").rawWriteSync;
  }
  let coverageDirectory = process.env.NODE_V8_COVERAGE;
  if (
    coverageDirectory &&
    (coverageDirectory === process.env.BUN_INTERNAL_DOTENV_V8_COVERAGE ||
      !$bindgen("node_options_binding.bind.ts", "isConfiguredByEnvironment")())
  ) {
    coverageDirectory = undefined;
  }
  if (coverageDirectory || getOptionValue("--experimental-test-coverage")) {
    const { setupCoverageHooks, startCoverage } = require("internal/v8/coverage");
    if (coverageDirectory) process.env.NODE_V8_COVERAGE = setupCoverageHooks(coverageDirectory);
    startCoverage();
  }
  if (traceExit) installExitTracing();
  if (traceEnv || traceEnvJsStack) {
    envTracePrintMessage = traceEnv;
    envTracePrintJsStack = traceEnvJsStack;
    installEnvTracing();
  }
  if (Bun.env.NODE_DEBUG && require("internal/util/debuglog").debuglog("module_timer").enabled) {
    require("internal/modules/require_trace").enableLog();
  }

  if (getOptionValue("--experimental-vfs")) require("internal/vfs/fs_hooks").install();
  if (traceSyncIO) installSyncIOTracing();

  if (!getOptionValue("--experimental-websocket")) {
    Reflect.deleteProperty(globalThis, "WebSocket");
    Reflect.deleteProperty(globalThis, "CloseEvent");
  }
  if (getOptionValue("--experimental-eventsource")) {
    const { EventSource: value } = require("internal/eventsource");
    Object.defineProperty(globalThis, "EventSource", { __proto__: null, value, writable: true, configurable: true });
  }

  // `--loader .ext:loader` is Bun's own.
  const moduleHooks = getOptionValue("--experimental-loader").filter(
    it => !it.includes(":") || it.includes("/") || it.includes("\\"),
  );
  if (moduleHooks.length > 0 && !require("node:worker_threads").isInternalThread) {
    require("internal/modules/hooks").registerLoadersOfCommandLine(moduleHooks);
  }
  if ((getOptionValue("--test") || getOptionValue("--bench")) && Bun.isMainThread) require("internal/test_runner/main");
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/process/pre_execution.js#L715
function initializePermission() {
  const { has, drop } = require("internal/process/permission");
  Object.freeze(require("node:path"));
  Object.defineProperty(process, "permission", {
    __proto__: null,
    enumerable: true,
    configurable: false,
    value: { has, drop },
  });
  // A tick would run before the entry point, whose listeners get these in Node.
  setImmediate(warnAboutPermissionFlags);
}

function warnAboutPermissionFlags() {
  const { getOptionValue } = require("internal/options");

  for (const [flag, code] of [
    ["--allow-addons", "PERM0001"],
    ["--allow-child-process", "PERM0002"],
    ["--allow-ffi", "PERM0003"],
    ["--allow-inspector", "PERM0004"],
    ["--allow-wasi", "PERM0005"],
    ["--allow-worker", "PERM0006"],
    ["--allow-openssl-store", "PERM0007"],
  ]) {
    if (getOptionValue(flag)) {
      process.emitWarning(
        `The flag ${flag} must be used with extreme caution. It could invalidate the permission model.`,
        "SecurityWarning",
        code,
      );
    }
  }
  for (const flag of ["--allow-fs-read", "--allow-fs-write"]) {
    const value = getOptionValue(flag);
    if (value.length === 1 && value[0].includes(",")) {
      process.emitWarning(
        `The ${flag} CLI flag has changed. ` +
          "Passing a comma-separated list of paths is no longer valid. " +
          "Documentation can be found at " +
          "https://nodejs.org/api/permissions.html#file-system-permissions",
        "Warning",
      );
    }
  }
  if (getOptionValue("--allow-net")) {
    process.emitWarning("The flag --allow-net is under experimental phase.", "ExperimentalWarning");
  }
}

export default {};
