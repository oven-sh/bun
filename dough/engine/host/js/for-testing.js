"use strict";
// `bun:internal-for-testing`
const { unsupported } = require("internal/errors");
const queued = [];

function withoutFaults() {
  throw new Error("socket fault injection was not compiled into this build (build with --socket-fault-injection=on)");
}

/** The cells whose addresses have been asked for */
const told = new Map();

module.exports = {
  internalSourceMap: binding.newSourceMapInternals(),
  get SQL() {
    return require("internal/node-natives").$natives.createJSSQLStatementConstructor;
  },
  setSQLiteColumnNameTransform: (statement, transform) => binding.setColumnNameTransform.call(statement.native, transform),
  get dgramInternals() {
    const { dgramNewSocketFd, dgramCloseFd } = binding.net().datagrams;
    return { newRawSocketFd: dgramNewSocketFd, closeRawFd: dgramCloseFd };
  },
  createStatsForIno: (ino, isBig) => binding.fs().createStatsForIno(ino, isBig),
  memfd_create: size => binding.fs().createMemfdForTesting(size),
  arrayBufferViewHasBuffer: binding.hasBuffer,
  isolatedModuleCacheSourceType: key => binding.mocking().kindOfKept(key),
  isASANEnabled: () => false,
  upgrade_test_helpers: { openTempDirWithoutSharingDelete() {}, closeTempDirHandle() {} },
  fileSinkInternals: { liveCount: () => binding.net().countOfSinks() },
  getCounters: () => ({ ...require("internal/spawn").counters }),
  subprocessInternals: {
    injectStdioReadError(child, kind) {
      if (kind !== "stdout" && kind !== "stderr") throw new Error("second argument must be 'stdout' or 'stderr'");
      return require("internal/spawn").partsOf(child)[kind]?.fail() ?? false;
    },
    closeStdinWriter(child) {
      const { sink } = require("internal/spawn").partsOf(child);
      if (sink !== undefined) binding.net().closeWriterOf(sink);
      return sink !== undefined;
    },
  },
  highwayStringsForTesting: binding.runKernel,
  stringsInternals: { toUTF16AllocSentinel: bytes => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) },
  hasNonReifiedStatic: binding.isUnfinished,
  nativeFrameForTesting: binding.nativeFrameForTesting,
  heapProfilerHasSnapshot: () => binding.keptSnapshot !== undefined,
  structuredCloneAdvanced(value, transfer, isForProcess, isStored, context) {
    if (arguments.length < 4) throw new TypeError("structuredCloneAdvanced requires 3 arguments");
    if (typeof context === "string" && !/^(worker|window|postMessage|default)$/.test(context)) throw new TypeError("invalid serialization context");
    transfer = Array.isArray(transfer) ? transfer.filter(each => Object(each) === each) : [];
    if (!isForProcess && !isStored) return structuredClone(value, { transfer });
    const { serialize, deserialize } = require("internal/messages");
    const bytes = serialize(value, !!isStored, !!isForProcess);
    structuredClone(undefined, { transfer });
    return deserialize(bytes);
  },
  /** Errors are values here. Nothing else knows of this queue. */
  putBoringSSLErrorForTesting: () => void queued.push("error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT"),
  takeBoringSSLErrorQueueForTesting: () => queued.splice(0),
  setSyntheticAllocationLimitForTesting: binding.limitAllocations,
  semverIntersects: binding.semverIntersects,
  shellInternals: {
    lex: (a, ...b) => binding.shellLex(a.raw, b),
    parse: (a, ...b) => binding.shellParse(a.raw, b),
    builtinDisabled: name => name === "cat" || name === "cp",
  },
  createSocketPair: () => binding.socketPair(true).map(end => end.release()),
  jscInternals: {
    isLatin1String: binding.hasOneByteUnits,
    isUTF16String: text => !binding.hasOneByteUnits(text),
    rawCellAddress(cell) {
      const address = BigInt(binding.placeInHeap(cell)) * 16n;
      told.set(address, binding.weakly(cell));
      return address;
    },
    isLiveCellAtRawAddress: address => told.get(address)?.deref() !== undefined,
    collectSyncWithoutSweep: () => void binding.gc(),
  },
  lowercaseHeaderNameSIMD: unsupported("lowercaseHeaderNameSIMD"),
  socketFaultInjection: { available: () => false, set: withoutFaults, clear: withoutFaults },
  /** The loop goes on for so many milliseconds while the caller is on the stack. */
  turnEventLoopFor: binding.turnFor,
  xxHash3ForTesting(bytes, seed) {
    if (seed !== undefined && typeof seed !== "number" && typeof seed !== "bigint") throw new TypeError("seed must be a number or bigint");
    return binding.xxHash3(bytes, seed);
  },
};
Object.assign(module.exports, require("internal/bun/exposed"), require("internal/net-testing"));
module.exports.timerInternals = {
  timerClockMs: binding.timerClock,
  monotonicNowMs: () => Math.floor(binding.now()),
  setNextTimerId: binding.setNextTimerId,
};
Object.assign(module.exports, {
  emitMemoryPressure: level => void binding.emitOnProcess("memoryPressure", level === "warning" ? level : "critical"),
  isMemoryPressureWatcherInstalled: () => process.listenerCount("memoryPressure") > 0,
  memoryPressureWatcherHasOsBackend: binding.seesPressure,
  memoryPressurePsiTrigger: () => Buffer.from(binding.psiTrigger()),
  memoryPressurePsiFilter: binding.psiFilter,
});
module.exports.runWhenProcessExits = run => void (binding.whenProcessExits = run);
const UNSUPPORTED =
  "escapeRegExp escapeRegExpForPackageNameMatching " +
  "highlightJavaScript highlightJavaScriptRedacted " +
  "bytecodeOrderNames declaredResults describeCheckerQueries describeCodeGraph describeRejectedValuesWithoutScript internalModuleBytecode " +
  "internalModulesCompiledFromSource internalModulesLoadedFromBytecode membersUnderNamesOfTheRuntime privateGlobalFunctions readTrimTable " +
  "resolveComputedSpecifier sourceHasLineStarts trimExecutable spawnThreadsForTesting";
for (const name of UNSUPPORTED.split(" ")) module.exports[name] = unsupported("bun:internal-for-testing." + name);
module.exports.internalModulesCompiledFromSource = () => binding.countOfBuiltins(true);
module.exports.internalModulesLoadedFromBytecode = () => binding.countOfBuiltins(false);
module.exports.fakeLibraryTimers = binding.fakeLibraryTimers;
module.exports.napiThreadsafeFunctionLiveCount = () => binding.countOfSharedFunctions();
module.exports.isModuleResolveFilenameSlowPathEnabled = binding.resolvesElsewhere;
module.exports.translateNtStatusToE = () => {};
module.exports.bindgen = undefined;
// As in a Bun without `--aot`
for (const name of ["aotBuiltinMismatches", "aotRunEveryLibraryModule", "builtinFeatureUses"]) module.exports[name] = () => [];
for (const name of ["aotBuiltinValue", "aotNameClass"]) module.exports[name] = () => {};
module.exports.aotBuiltinEntries = () => ({ hash: "", entries: [], classes: [], layouts: [] });

const of = (file, names) =>
  Object.fromEntries(
    names
      .split(" ")
      .map(name => name.split("="))
      .map(([name, as = name]) => [as, `${file}.${name}`]),
  );
const BOUND = {
  ...of("install_binding", "installTestHelpers=install_test_helpers"),
  ...of(
    "npm_jsc",
    "npmManifestTestHelpers=npm_manifest_test_helpers architectureIsMatch=isArchitectureMatch operatingSystemIsMatch=isOperatingSystemMatch",
  ),
  ...of("pack_command", "readTarball"),
  ...of("crash_handler_jsc", "crashHandler=crash_handler"),
  ...of("ArchiveInternals", "readTar writeTar"),
  ...of("MarkdownObjectInternals", "setMaxMarkdownBlockBytesForTesting"),
  ...of("bun_string_jsc", "escapeRegExp escapeRegExpForPackageNameMatching"),
  ...of("DevServer", "getDeinitCountForTesting=getDevServerDeinitCount"),
  ...of("BytecodeOrderRecorder", "namesForTesting=bytecodeOrderNames"),
  ...of("linear_fifo_testing", "orderedRemoveProbe=linearFifoOrderedRemoveProbe"),
  ...of("checker_queries_testing", "describeCheckerQueries"),
  frameworkRouterInternals: {
    parseRoutePattern: "FrameworkRouter.parseRoutePattern",
    FrameworkRouter: "filesystem_router.FrameworkFileSystemRouter",
  },
  hostedGitInfo: of("hosted_git_info_jsc", "parseUrl fromUrl"),
  iniInternals: of("ini_jsc", "parse loadNpmrc"),
  patchInternals: of("patch_testing", "parse apply makeDiff"),
  cssInternals: of(
    "css_internals",
    "minifyTestWithOptions minifyErrorTestWithOptions testWithOptions prefixTestWithOptions minifyTest prefixTest test=_test attrTest",
  ),
};
function bind(to, table) {
  for (const [name, key] of Object.entries(table)) {
    if (typeof key === "object") to[name] = bind({}, key);
    else Object.defineProperty(to, name, { __proto__: null, get: () => require("internal/bindings").bound(key), enumerable: true });
  }
  return to;
}
if (binding.hasTranslated) {
  bind(module.exports, BOUND);
  const trimming = (name, ...given) => JSON.parse(require("internal/bindings").bound("trim_testing." + name)(...given));
  module.exports.trimExecutable = (path, out, names, used = []) => trimming("trimExecutable", path, out, names.join("\n"), used.join("\n"));
  module.exports.readTrimTable = function (path) {
    const table = trimming("readTrimTable", path);
    table.featuresHash = BigInt(table.featuresHash);
    return table;
  };
  const resolving = (name, ...given) => JSON.parse(require("internal/bindings").bound("code_resolver_testing." + name)(...given));
  module.exports.resolveComputedSpecifier = (from, prefix, suffix, kind = "import") => resolving("resolveComputedSpecifier", from, prefix, suffix, kind);
  module.exports.describeCodeGraph = function (entries, { conditions = [], threads = 0, defines = {}, features = [], workingDirectory = "" } = {}) {
    const defined = Object.entries(defines).map(pair => pair.join("="));
    return resolving("describeCodeGraph", entries.join("\n"), conditions.join("\n"), threads, defined.join("\n"), features.join("\n"), workingDirectory);
  };
  module.exports.bundlerWorkerLiveCount = () => +binding.translated().keepsBundler();
  const formatter = how => code => require("internal/bindings").bound("fmt_jsc.fmtString")(code, how);
  module.exports.highlightJavaScript = formatter("highlight-javascript");
  module.exports.highlightJavaScriptRedacted = formatter("highlight-javascript-redacted");
  module.exports.escapePowershell = formatter("escape-powershell");
}

Object.defineProperty(module.exports, "Dequeue", { __proto__: null, get: () => require("internal/bun/fifo"), enumerable: true });
module.exports.noOpForTesting = () => {};
const ABOUT_WHAT_IS_NOT_HERE =
  "BunString_makeThreadShareableRefCountDelta BunString_threadIsolatedCopyRefCountDelta nativeStackTrace readFreedStringUnderASAN " +
  "sigactionLayout sourceHasLineStarts internalModuleBytecode";
for (const name of ABOUT_WHAT_IS_NOT_HERE.split(" ")) module.exports[name] = unsupported("bun:internal-for-testing." + name);
