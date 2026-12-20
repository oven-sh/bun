import * as b from "bun-builtins-table";
import lightStreams from "../../../js/ahead-of-time/internal/streams/load_all.ts";
import { pathOfNativeFunction } from "../paths.ts";
import {
  asyncContextCell,
  callbacksOfFsCell,
  closesChannelCell,
  coercesEnvironmentValueCell,
  disabledWarningsCell,
  drainMicrotasksCell,
  editsWindowsEnvironmentCell,
  emitsProcessEventCell,
  emitsWarningCell,
  environmentCell,
  featuresCell,
  flushesDirectStreamCell,
  handedWarningsCell,
  inspectCell,
  inspectOptionsCell,
  madeWarningsCell,
  needsWholeInputStreamCell,
  needsWholeOutputStreamCell,
  nextTickQueueCell,
  nodePerformanceCells,
  onWarningCell,
  randomIntCallbackCell,
  readsWindowSizeCell,
  releaseCell,
  reportsExceptionCell,
  resetsEnvironmentValueCell,
  sendsOverChannelCell,
  sentHandlesCell,
  sentMessagesCell,
  sentOptionsCell,
  setModuleWrapperCell,
  standardErrorCell,
  standardInputCell,
  standardOutputCell,
  stylizeWithColorCell,
  stylizeWithNoColorCell,
  throwsWarningCell,
  tickShownToHooksCell,
  versionsCell,
  windowsEnvironmentNamesCell,
  windowsEnvironmentStorageCell,
  writeWarningCell,
  writesToStandardSinkCell,
} from "./native-cells.ts";

const functionsIn = (file: string, ...names: readonly string[]): b.FunctionRef[] =>
  names.map(name => b.functionIn(file, name));

const evaluates = (...modules: readonly string[]): b.ModuleLoadSpec[] =>
  modules.map(module => ({ module, exports: [] }));

const channelModules = evaluates(
  "node:net",
  "node:dgram",
  "internal/dgram",
  "node:fs",
  "internal/serialization_buffers",
);

const standardStreamModules = evaluates("node:tty", "node:fs", "internal/fs/streams");
const standardStreamModulesThatTestsCanWatch = standardStreamModules.map(load => ({
  ...load,
  when: b.whenTestsReplaceBuiltins,
}));

// Any event target leads to Performance.prototype, so its members cannot load a module. The build names this entry for a program that has one of their names.
const nodePerformance = "%NodePerformance%";
const nodePerformanceModule: b.ModuleLoadSpec = {
  module: "internal/perf/performance",
  exports: Object.entries(nodePerformanceCells).map(([name, cell]) => b.exportRead(name, b.keptIn(cell))),
};

const loadedModulesByPath: Readonly<Record<b.BuiltinPath, readonly b.ModuleLoadSpec[]>> = {
  "node:fs/promises": evaluates("internal/fifo"),
  "node:perf_hooks": [nodePerformanceModule],
  "node:repl": standardStreamModules,
  "node:worker_threads": evaluates("internal/worker/stdio"),
  "process.channel": evaluates("node:events"),
  "process.nextTick": [
    {
      module: "internal/process/next_tick_queue",
      exports: [
        b.exportRead("nextTick", b.isValueOf("process.nextTick")),
        b.exportRead("whileHooked", b.memberOfValue("push", b.keptIn(tickShownToHooksCell))),
      ],
    },
  ],
  "process.openStdin": standardStreamModules,
  "console._stderr": standardStreamModulesThatTestsCanWatch,
  "console._stdout": standardStreamModulesThatTestsCanWatch,
  "process.stderr": standardStreamModulesThatTestsCanWatch,
  "process.stdin": [
    ...standardStreamModulesThatTestsCanWatch,
    ...standardStreamModules.map(load => ({ ...load, when: b.whenProgramStores("process.nextTick") })),
  ],
  "process.stdout": standardStreamModulesThatTestsCanWatch,
};

const pluginFunctionsOfBuild = functionsIn(
  "builtins/BundlerPlugin",
  "runOnEndCallbacks",
  "runOnLoadPlugins",
  "runOnResolvePlugins",
  "runSetupFunction",
);
const bundlerPluginFunctions = [
  ...functionsIn("builtins/BundlerPlugin", "loadAndResolvePluginsForServe"),
  ...pluginFunctionsOfBuild,
];

// A server runs the plugins that bunfig names, which are code from outside the executable.
const pluginFunctionsOfServer = bundlerPluginFunctions.map(called => ({
  function: called,
  when: b.whenBuildAdmitsRuntimeCode,
}));

// ipc_host.rs do_send: serialize() gets the message, the handle and the options of the send() that is under way, and nothing else.
const channelFunctions: readonly { function: b.FunctionRef; uses?: readonly b.HostUseSpec[] }[] = [
  ...functionsIn("builtins/Ipc", "parseHandle", "restoreAdvancedBuffers", "tagAdvancedBuffers").map(called => ({
    function: called,
  })),
  b.functionUsed(
    b.functionIn("builtins/Ipc", "serialize"),
    b.calledByHost({
      times: "Repeatedly",
      this: b.undefined,
      args: [sentMessagesCell, sentHandlesCell, sentOptionsCell].map(cell => b.nativeCell(cell)),
    }),
  ),
];

const whenChannelEvent = b.whenOperandOfCallOn("process", "event", "message", "disconnect");

// What process.send and process.disconnect hold. A read of either property makes the function: a call of the function opens the channel.
const functionsOfChannel = [
  pathOfNativeFunction("BunProcess.cpp", "jsSend"),
  pathOfNativeFunction("BunProcess.cpp", "Bun__Process__disconnect"),
];

// js_bun_spawn_bindings.rs: the child has a channel where `ipc` of the options is a function. Without one, disconnect() of the Subprocess finds no channel and runs nothing of the library, and send() queues its callback with the error.
const spawnsWithChannel = ["commandOrOptions", "options"].map(operand => ({
  path: "Bun.spawn",
  when: b.whenOperandHasProperty(operand, "ipc"),
}));

// Not process.connected: its getter answers a flag of native code and its setter does nothing (BunProcess.cpp processConnected, setProcessConnected): neither opens the channel.
// Not process.channel: its ref() and unref() say whether the channel keeps the process alive (node_cluster_binding.rs set_ref), open or not.
// Not node:child_process: its code is compiled with the program, and the one channel it opens is that of its own Bun.spawn with `ipc`.
const channelUsers: readonly b.CallingEntrySpec[] = [
  ...spawnsWithChannel,
  "node:cluster",
  ...functionsOfChannel.map(path => ({ path, when: b.whenCallRunsOtherCode })),
  ...["addListener", "on", "once", "prependListener", "prependOnceListener"].map(name => ({
    path: `%EventEmitter%.prototype.${name}`,
    when: whenChannelEvent,
  })),
];

const processObject = b.builtin("process");
const globalObject = b.builtin("globalThis");
const consoleObject = b.builtin("console");
const processInternal = (name: string) => b.functionIn("builtins/ProcessObjectInternals", name);

const kindOfDescriptor = b.int(0, 2);

// In a worker of node:worker_threads the stream goes to a port of the parent, which native code has from the Worker's options.
// Once the program has the stream, the function that prints a warning writes through it.
const writtenByWarnings = b.memberOfValue(
  "write",
  b.calledByHost({ times: "Repeatedly", this: b.nativeCell(standardErrorCell), args: [b.string], result: b.dropped }),
);

// Whatever makes a standard stream, the property of `process` holds it from then on, and so does the one of `console`.
const usesOfStandardStream: readonly (readonly b.HostUseSpec[])[] = [
  [b.keptIn(standardInputCell)],
  [b.keptIn(standardOutputCell), b.isValueOf("console._stdout")],
  [b.keptIn(standardErrorCell), b.isValueOf("console._stderr"), writtenByWarnings],
];

const streamOfWorker = (descriptor: number) =>
  b.functionUsed(
    processInternal("getNodeWorkerStdioStream"),
    b.calledByHost({
      times: "Once",
      this: globalObject,
      args: [processObject, b.int(descriptor, descriptor), b.nativeMemory],
      result: usesOfStandardStream[descriptor],
    }),
  );

const wholeInputStream = b.functionUsed(
  processInternal("getStdinStream"),
  b.calledByHost({
    times: "Once",
    this: globalObject,
    args: [processObject, b.int(0, 0), b.bool, kindOfDescriptor],
    result: usesOfStandardStream[0],
  }),
);

// The function answers the stream and its sink, in which native code sets a flag.
const wholeOutputStream = (descriptor: 1 | 2) =>
  b.functionUsed(
    processInternal("getStdioWriteStream"),
    b.calledByHost({
      times: "Once",
      this: globalObject,
      args: [processObject, b.int(descriptor, descriptor), b.bool, kindOfDescriptor],
      result: [b.memberOfValue(0, ...usesOfStandardStream[descriptor]), b.memberOfValue(1, b.inspectedByHost)],
    }),
  );

// BunProcess.cpp constructStdioWriteStream() and constructStdin(): where the function above is not in the executable, native code makes the stream with one of these.
// Each hands out proxies that answer a few members by themselves. Every other trap of it calls the function in the cell, and on that call hangs what makes the whole stream.
const lightInputStream = b.functionUsed(
  b.functionIn("builtins/stdio", "getLightStdinStream"),
  b.calledByHost({
    times: "Once",
    this: globalObject,
    args: [b.bool, b.nativeCell(needsWholeInputStreamCell)],
    result: usesOfStandardStream[0],
  }),
);

// The first read of either output makes both.
const lightOutputStreams = b.functionUsed(
  b.functionIn("builtins/stdio", "getLightStdioWriteStreams"),
  b.calledByHost({
    times: "Once",
    this: globalObject,
    args: [
      b.bool,
      b.bool,
      b.bool,
      b.bool,
      b.nativeCell(needsWholeOutputStreamCell),
      b.nativeCell(writesToStandardSinkCell),
      b.nativeCell(readsWindowSizeCell),
    ],
    result: [
      b.memberOfValue("stdout", ...usesOfStandardStream[1]),
      b.memberOfValue("stderr", ...usesOfStandardStream[2]),
      b.memberOfValue(
        "listenForSizeOfTerminal",
        b.calledByHost({ times: "Repeatedly", this: b.any, args: [b.int(1, 2)], result: b.dropped }),
      ),
    ],
  }),
);

// The modules of the whole stream call built-in functions as they load, so a test that has replaced one can tell a light stream from the whole one.
// The whole stream for input queues a tick when it is made.
const inputStream = [
  lightInputStream,
  { ...wholeInputStream, when: b.whenTestsReplaceBuiltins },
  { ...wholeInputStream, when: b.whenProgramStores("process.nextTick") },
];
const outputStreams = [
  lightOutputStreams,
  { ...wholeOutputStream(1), when: b.whenTestsReplaceBuiltins },
  { ...wholeOutputStream(2), when: b.whenTestsReplaceBuiltins },
];

const needsWholeInputStream = pathOfNativeFunction("BunProcess.cpp", "Process_functionNeedsWholeInputStream");
const needsWholeOutputStream = pathOfNativeFunction("BunProcess.cpp", "Process_functionNeedsWholeOutputStream");
// One function makes both outputs, so an executable has it for both or for neither.
// The traps of a light stream call the function whatever they are asked, and go by the same lists: so it is called only where a stream is asked for more than they name.
const madeWholeBy = [
  {
    path: needsWholeInputStream,
    functions: [wholeInputStream],
    whenAskedForMore: [b.whenAskedForOtherNames("process.stdin", lightStreams.servedByLightInput)],
  },
  {
    path: needsWholeOutputStream,
    functions: [wholeOutputStream(1), wholeOutputStream(2)],
    whenAskedForMore: ["process.stdout", "process.stderr", "console._stdout", "console._stderr"].map(stream =>
      b.whenAskedForOtherNames(stream, lightStreams.servedByLightOutputs),
    ),
  },
];

// Native code makes the value of the property by a call without operands, or with `process`.
const builtBy = (name: string, property: b.BuiltinPath, ...args: readonly b.TableType[]) => [
  b.functionUsed(
    processInternal(name),
    b.calledByHost({ times: "Once", this: globalObject, args, result: [b.isValueOf(property)] }),
  ),
];

// The object of the function is what the property holds.
const heldAs = (called: b.FunctionRef, property: b.BuiltinPath) => b.functionUsed(called, b.isValueOf(property));

// The host brings the list behind `module.children` up to date: (list, child). What the program has stored in the list's place is out of sight from the store on, and the analysis lets the children go with it.
const moduleChildrenFunctions = [
  b.functionUsed(
    b.functionIn("builtins/CompiledCommonJS", "pushObservableChild"),
    b.calledByHost({
      times: "Repeatedly",
      args: [b.instance("Array").holding({ element: b.builtin("%ModuleObject%") }), b.builtin("%ModuleObject%")],
      result: b.dropped,
    }),
  ),
];

const requireCacheFunctions = [
  ...functionsIn("builtins/CompiledCommonJS", "createRequireCacheOverCompiledProgram"),
  ...moduleChildrenFunctions,
];

// JSCommonJSExtensions.cpp builtinLoader(): the functions under ".js", ".ts" and ".json" call it for a file that turns out to be an ES module. Nobody has one of them but from the table of loaders.
const functionsOfDefaultLoaders = functionsIn("builtins/CommonJS", "requireESMFromHijackedExtension");

const streamedModuleFunctions = functionsIn("builtins/WasmStreaming", "consumeStream");

const moduleLoaderFunctions = functionsIn(
  "builtins/CommonJS",
  "internalRequire",
  "loadEsmIntoCjs",
  "overridableRequire",
  "require",
  "requireESM",
);

// A module of the library that they have mocked is required of the loader.
const mocksOfModules = [
  "bun:test.mock.module",
  ...["jest", "vi"].flatMap(api => [`bun:test.${api}.mock`, `bun:test.${api}.doMock`]),
];

const calledFunctionsByPath: Readonly<Record<b.BuiltinPath, readonly b.CalledFunctionSpec[]>> = {
  ...Object.fromEntries(mocksOfModules.map(path => [path, moduleLoaderFunctions])),
  "%ModuleObject%.children": moduleChildrenFunctions,
  "%ModuleObject%.parent": moduleChildrenFunctions,
  "%ModuleRequire%.cache": requireCacheFunctions,
  "%ModuleRequire%.extensions": functionsOfDefaultLoaders,
  "%ModuleRequire%.main": [...functionsIn("builtins/CommonJS", "main"), ...moduleChildrenFunctions],
  "%ModuleRequire%.resolve": functionsIn("builtins/CommonJS", "requireResolve"),
  "%ModuleRequirePrototype%.cache": requireCacheFunctions,
  "%ModuleRequirePrototype%.extensions": functionsOfDefaultLoaders,
  // In an executable the getter is native code.
  "%ModuleRequirePrototype%.main": moduleChildrenFunctions,
  "%ModuleRequirePrototype%.resolve": functionsIn("builtins/CommonJS", "requireResolve"),
  "Math.max": functionsIn("prelude/written-lists", "maxOfList"),
  "Math.min": functionsIn("prelude/written-lists", "minOfList"),
  "Array.prototype.sort": functionsIn(
    "prelude/array-sort",
    "sort",
    "sortByDifference",
    "sortByReversedDifference",
    "sortByKeys",
  ).map(called => ({
    ...called,
    when: b.whenCallRunsOtherCode,
  })),
  "Array.prototype.toSorted": functionsIn(
    "prelude/array-sort",
    "toSorted",
    "toSortedByDifference",
    "toSortedByKeys",
    "toSortedByReversedDifference",
  ).map(called => ({ ...called, when: b.whenCallRunsOtherCode })),
  "Buffer.from": functionsIn("builtins/JSBufferConstructor", "from"),
  "Buffer.isBuffer": functionsIn("builtins/JSBufferConstructor", "isBuffer"),
  "Buffer.prototype.offset": functionsIn("builtins/JSBufferPrototype", "offset"),
  "Buffer.prototype.parent": functionsIn("builtins/JSBufferPrototype", "parent"),
  "Buffer.prototype.toJSON": functionsIn("builtins/JSBufferPrototype", "toJSON"),
  "Bun.$": functionsIn("builtins/shell", "createBunShellTemplateFunction"),
  "Bun.Glob": functionsIn("builtins/Glob", "scan", "scanSync"),
  "Bun.build": pluginFunctionsOfBuild,
  "Bun.peek": [heldAs(b.functionIn("builtins/Peek", "peek"), "Bun.peek"), b.functionIn("builtins/Peek", "peekStatus")],
  "Bun.plugin": bundlerPluginFunctions,
  "Bun.serve": pluginFunctionsOfServer,
  "WebAssembly.compileStreaming": streamedModuleFunctions,
  "WebAssembly.instantiateStreaming": streamedModuleFunctions,
  // The getter calls it on `console`, with `console`, and what it answers takes the getter's place.
  "console.Console": [
    b.functionUsed(
      b.functionIn("builtins/ConsoleObject", "createConsoleConstructor"),
      b.calledByHost({
        times: "Once",
        this: consoleObject,
        args: [consoleObject],
        result: [b.isValueOf("console.Console")],
      }),
    ),
  ],
  // They read process.stderr and process.stdout, and hold what they find.
  "console._stderr": outputStreams,
  "console._stdout": outputStreams,
  // setStdioPorts(), which the binding holds: from that call on the three properties are made of the ports.
  "native:Bindgen:Worker.bind.ts:binding": [streamOfWorker(0), streamOfWorker(1), streamOfWorker(2)],
  "node:fs/promises": functionsIn("builtins/Fifo", "createFIFO"),
  "node:module.wrapper": [
    b.functionUsed(
      b.functionIn("builtins/CommonJS", "getWrapperArrayProxy"),
      b.calledByHost({
        times: "Repeatedly",
        this: b.undefined,
        args: [b.nativeCell(setModuleWrapperCell), b.string, b.string],
        result: [b.isValueOf("node:module.wrapper")],
      }),
    ),
  ],
  "node:module._initPaths": [heldAs(b.functionIn("builtins/NodeModuleObject", "_initPaths"), "node:module._initPaths")],
  "node:module._cache": requireCacheFunctions,
  "node:module._extensions": functionsOfDefaultLoaders,
  "native:NewCppFunction:BunProcess.cpp:jsFunctionGetEnvOverride": [
    {
      ...b.functionUsed(
        processInternal("getEnvAsString"),
        b.calledByHost({
          times: "Repeatedly",
          this: b.undefined,
          args: [processObject, b.string],
          result: [b.inspectedByHost],
        }),
      ),
      when: b.whenProgramStores("process.env"),
    },
  ],
  "process._rawDebug": [heldAs(processInternal("rawDebug"), "process._rawDebug")],
  "process.allowedNodeEnvironmentFlags": builtBy(
    "buildAllowedNodeEnvironmentFlags",
    "process.allowedNodeEnvironmentFlags",
  ),
  "process.channel": builtBy("getChannel", "process.channel"),
  "process.finalization": builtBy("createProcessFinalization", "process.finalization", processObject),
  "process.loadEnvFile": [heldAs(processInternal("loadEnvFile"), "process.loadEnvFile")],
  "process.mainModule": moduleChildrenFunctions,
  // It reads process.stdin and calls resume() of it. What says that the stream was left out names every entry that makes it.
  "process.openStdin": [wholeInputStream, lightInputStream],
  "process.stderr": outputStreams,
  "process.stdin": inputStream,
  "process.stdout": outputStreams,
};

const inBindings = (file: string): string => `src/jsc/bindings/${file}`;

// The object warns about a value that is stored into it and is no string, number or boolean. A read of it runs nothing. A report hands out the very object, under `environmentVariables`.
const environmentObjects = ["%ImportMeta%.env", "Bun.env", "process.env", "process.report.getReport"].map(path => ({
  path,
  when: b.whenObjectNobodyKnowsIsWritten,
}));

const workerConstructors = ["Worker", "native:Bindgen:Worker.bind.ts:nodeWorkerConstructor"];
// Naming the class starts no worker. The binding is read where a worker is made.
const startedWorkers: readonly b.CallingEntrySpec[] = [
  { path: "Worker", when: b.whenCallRunsOtherCode },
  "native:Bindgen:Worker.bind.ts:nodeWorkerConstructor",
];

const messagePortSources = ["MessageChannel", "MessagePort", "native:Bindgen:Worker.bind.ts:binding"];

const directStreamReaders: readonly b.CallingEntrySpec[] = [
  "ReadableStream",
  "Request.prototype.clone",
  "Response.prototype.clone",
  { path: "Request", when: b.whenCallRunsOtherCode },
];

// An instance of a class counts as a use of the class and of those above it, whoever hands it out.
const eventTargetSources = [
  "AbortController",
  "AbortSignal",
  "BroadcastChannel",
  "Bun.WebView",
  "EventTarget",
  "Performance",
  "WebSocket",
  "addEventListener",
  "native:Bindgen:WebSocket.bind.ts:createWebSocket",
  "native:Bindgen:WebSocket.bind.ts:createWebSocketOverStream",
  "onerror",
  "onmessage",
  "EventTarget.prototype.addEventListener",
  "Performance.prototype.onresourcetimingbufferfull",
  ...messagePortSources,
  ...workerConstructors,
];

const nodeCryptoBinding = ["native:Cpp:node_crypto_binding.cpp:createNodeCryptoBinding"];

// The run time warns of a promise that is rejected without a handler, and of one that gets its handler afterwards, only where `--unhandled-rejections` is set. No text can name this entry: the build names it for the option.
const warningsOfRejections = "%WarningsOfRejections%";
const promises = [warningsOfRejections];

// A test run may run a file from source. Compiled code never calls these functions: the interpreter does. No text can name these entries: the build names them for test runs.
// The second function calls functions of others, which only code that the build did not see keeps.
const interpretedFiles = "%InterpretedFiles%";
const moduleLoaderOfTestRuns = "%ModuleLoaderOfTestRuns%";
const functionsOfInterpreter = [
  b.functionIn("IteratorHelpers", "performIteration"),
  b.functionIn("DisposableStackPrototype", "getDisposeMethod"),
];
const interpretedAsyncFiles = "%InterpretedAsyncFiles%";
const asyncFunctionsOfInterpreter = [b.functionIn("DisposableStackPrototype", "getAsyncDisposeMethod")];

// The overload for a delay that fits a timer says that it runs no code.
const timersWithOtherDelays = [
  "setInterval",
  "setTimeout",
  "native:NewCppFunction:node/NodeTimers.cpp:functionSetTimeout",
].map(path => ({ path, when: b.whenCallRunsOtherCode }));

// Each takes its callback first, and queues it with the error where it fails before anything is scheduled.
const fsMethodsTakingCallback = [
  "access",
  "appendFile",
  "close",
  "copyFile",
  "exists",
  "chown",
  "chmod",
  "fchmod",
  "fchown",
  "fstat",
  "fsync",
  "ftruncate",
  "futimes",
  "lchmod",
  "lchown",
  "link",
  "lstat",
  "mkdir",
  "mkdtemp",
  "open",
  "read",
  "write",
  "readFile",
  "writeFile",
  "readlink",
  "rm",
  "rmdir",
  "realpath",
  "realpathNative",
  "rename",
  "stat",
  "statfs",
  "symlink",
  "truncate",
  "unlink",
  "utimes",
  "lutimes",
  "writev",
  "readv",
  "fdatasync",
  "readdir",
].map(name => `%NodeJSFS%.prototype.${name}Cb`);

// What it answers is process.nextTick.
const nextTickMadeBy = (...otherUses: readonly b.HostUseSpec[]) => [
  b.functionUsed(
    processInternal("initializeNextTickQueue"),
    b.calledByHost({
      times: "Once",
      this: globalObject,
      args: [processObject, b.nativeCell(nextTickQueueCell), b.nativeCell(drainMicrotasksCell)],
      result: [b.isValueOf("process.nextTick"), ...otherUses],
    }),
  ),
];
const nextTickMaker = nextTickMadeBy();
// Native code reads process.nextTick and queues with it the functions that it was handed, each with what it was handed for them.
const tickFunctions = nextTickMadeBy(
  b.calledByHost({
    times: "Repeatedly",
    this: b.undefined,
    args: [b.nativeMemory],
    otherArgs: b.nativeMemory,
    result: b.dropped,
  }),
);

// Where native code queues a function of its own, the function is known, whatever it is queued with.
const queuedByNativeCode = (cell: string, ...args: readonly b.PlaceLike[]) =>
  nextTickMadeBy(
    b.calledByHost({ times: "Repeatedly", this: b.undefined, args: [b.nativeCell(cell), ...args], result: b.dropped }),
  );

// What it answers prints a warning. The listener that is on `process` from the start hands it what the listener is called with, and answers what it answers.
// It gets the list of --disable-warning where there is one.
const warningPrinterCalledWith = (...warnings: readonly b.PlaceLike[]) => [
  b.functionUsed(
    processInternal("createOnWarning"),
    ...[b.undefined, b.nativeCell(disabledWarningsCell)].map(disabledWarnings =>
      b.calledByHost({
        times: "Once",
        this: b.undefined,
        args: [processObject, b.string.or(b.undefined), disabledWarnings, b.nativeCell(writeWarningCell)],
        result: [
          b.keptIn(onWarningCell),
          ...warnings.map(warning => b.calledByHost({ times: "PerEvent", this: processObject, args: [warning] })),
        ],
      }),
    ),
  ),
];
// A program that emits the event by itself, or takes the listener out of the list and calls it, passes what it likes.
const warningPrinterFunctions = warningPrinterCalledWith(b.nativeMemory);

// A warning is emitted on the next tick, to a listener that is on `process` from the start: native code queues a function of its own with the warning.
const emittedWarnings = [madeWarningsCell, handedWarningsCell].map(cell => b.nativeCell(cell));
const queuedWithWarning = (cell: string) =>
  emittedWarnings.map(warning =>
    b.calledByHost({ times: "Repeatedly", this: b.undefined, args: [b.nativeCell(cell), warning], result: b.dropped }),
  );
const warningFunctions = [
  ...warningPrinterCalledWith(...emittedWarnings),
  ...nextTickMadeBy(...queuedWithWarning(emitsWarningCell), ...queuedWithWarning(throwsWarningCell)),
];
// Of native code that nothing describes, nobody knows what it emits as a warning.
const warningFunctionsOfUndeclaredCode = [...warningPrinterFunctions, ...tickFunctions];

// On Windows the object is a proxy that the function makes.
const environmentObjectUsed = (result: readonly b.HostUseSpec[] | undefined) => [
  b.functionUsed(
    processInternal("windowsEnv"),
    b.calledByHost({
      times: "Once",
      this: globalObject,
      args: [
        b.nativeCell(windowsEnvironmentStorageCell),
        b.nativeCell(windowsEnvironmentNamesCell),
        b.nativeCell(editsWindowsEnvironmentCell),
        b.nativeCell(coercesEnvironmentValueCell),
        b.nativeCell(resetsEnvironmentValueCell),
        b.symbol,
      ],
      result,
    }),
  ),
];
const environmentObjectMade = (...otherUses: readonly b.HostUseSpec[]) =>
  environmentObjectUsed([b.keptIn(environmentCell), ...otherUses]);
// The report holds the object under `environmentVariables`.
const environmentObjectHandedOut = environmentObjectUsed(undefined);

// getOwnPropertyNames() of the enumerable names, then get() of each.
const listedWithValues = b.passedTo("Object.entries", 0);

const nativeCalls = [
  b.nativeCalls({
    through: ["ensureOnWarning"],
    calls: warningPrinterFunctions,
    otherMentions: [{ file: inBindings("BunProcess.cpp") }, { file: inBindings("BunProcess.h") }],
    callers: [
      {
        file: inBindings("BunProcess.cpp"),
        caller: "Process_functionDefaultOnWarning",
        onBehalfOf: [
          "%EventEmitter%.prototype.emit",
          "%EventEmitter%.prototype.listeners",
          "%EventEmitter%.prototype.rawListeners",
        ],
      },
    ],
  }),
  b.nativeCalls({
    through: [
      "Bun__Process__emitWarning",
      "Bun__promises__emitUnhandledRejectionWarning",
      "emitWarning",
      "emitWarningErrorInstance",
      "emit_warning",
    ],
    calls: warningFunctions,
    otherMentions: [
      { file: "src/jsc/JSGlobalObject.rs", times: 3 },
      { file: "src/jsc/VirtualMachine.rs" },
      // One is behind a listening inspector, and is left out of a compiled program.
      { file: inBindings("BunProcess.cpp"), times: 7 },
      { file: inBindings("BunProcess.h"), times: 2 },
      // DEP0005 is left out of a compiled program.
      { file: inBindings("JSBuffer.cpp") },
    ],
    callers: [
      { file: "src/jsc/VirtualMachine.rs", caller: "unhandled_rejection_owned", times: 4, onBehalfOf: promises },
      {
        file: inBindings("BunProcess.cpp"),
        caller: "Bun__promises__emitUnhandledRejectionWarning",
        times: 2,
        onBehalfOf: promises,
      },
      { file: inBindings("BunProcess.cpp"), caller: "Bun__emitHandledPromiseEvent", onBehalfOf: promises },
      { file: inBindings("BunProcess.cpp"), caller: "Process_emitWarning", onBehalfOf: ["process.emitWarning"] },
      { file: inBindings("BunProcess.cpp"), caller: "Process_functionBinding", onBehalfOf: ["process.binding"] },
      { file: inBindings("BunProcess.cpp"), caller: "Process_functionExecve", onBehalfOf: ["process.execve"] },
      {
        file: inBindings("JSEnvironmentVariableMap.cpp"),
        caller: "maybeEmitEnvNonstringDeprecation",
        onBehalfOf: environmentObjects,
      },
      {
        file: inBindings("NodeRequireModule.cpp"),
        caller: "prepareVMDefaultLoaderImport",
        onBehalfOf: ["native:Cpp:NodeVM.cpp:Bun::createNodeVMBinding"],
      },
      { file: inBindings("ProcessBindingUV.cpp"), caller: "jsErrname", onBehalfOf: ["process.binding"] },
      {
        file: inBindings("node/crypto/JSKeyObjectConstructor.cpp"),
        caller: "jsKeyObjectConstructor_from",
        onBehalfOf: nodeCryptoBinding,
      },
      {
        file: inBindings("node/crypto/KeyObject.cpp"),
        caller: "emitCryptoKeyDeprecationWarning",
        onBehalfOf: nodeCryptoBinding,
      },
      {
        file: "src/jsc/webcore/EventTarget.rs",
        caller: "warn_of_missing_listener",
        onBehalfOf: ["EventTarget.prototype.addEventListener", "addEventListener", ...messagePortSources],
      },
      {
        file: "src/jsc/webcore/EventTarget.rs",
        caller: "emit_max_listeners_warning",
        onBehalfOf: ["EventTarget.prototype.addEventListener", ...messagePortSources],
      },
      {
        file: "src/jsc/webcore/MessagePort.rs",
        caller: "close_with_warning",
        onBehalfOf: messagePortSources,
      },
      { file: "src/runtime/ipc.rs", caller: "on_ack_nack", onBehalfOf: channelUsers },
      { file: "src/runtime/timer/Timer.rs", caller: "warn_invalid_countdown", onBehalfOf: timersWithOtherDelays },
      {
        file: "src/runtime/valkey_jsc/js_valkey.rs",
        caller: "dispatch",
        onBehalfOf: ["Bun.RedisClient.prototype.subscribe"],
      },
    ],
  }),
  b.nativeCalls({
    through: ["constructNextTickFn"],
    calls: nextTickMaker,
    otherMentions: [{ file: inBindings("BunProcess.cpp") }, { file: inBindings("BunProcess.h") }],
    callers: [
      { file: inBindings("BunProcess.cpp"), caller: "constructProcessNextTickFn", onBehalfOf: ["process.nextTick"] },
    ],
  }),
  b.nativeCalls({
    through: [
      "Bun__Process__queueNextTick1",
      "Bun__Process__queueNextTick2",
      "call_next_tick_1",
      "call_next_tick_2",
      "emitOnNextTick",
      "queueNextTick",
    ],
    calls: tickFunctions,
    otherMentions: [
      { file: "src/jsc/JSValue.rs", times: 3 },
      { file: inBindings("BunProcess.cpp"), times: 13 },
      { file: inBindings("BunProcess.h"), times: 4 },
      { file: inBindings("webcore/streams/JSDirectStreamController.cpp") },
      { file: "src/runtime/node/node_crypto_binding.rs", times: 4 },
    ],
    callers: [
      // These two queue the operands of the program, as process.nextTick does. The second stands in its place under fake timers: whoever calls it has read that name.
      {
        file: inBindings("BunProcess.cpp"),
        caller: "jsFunctionNextTickInDefaultRealm",
        onBehalfOf: ["process.nextTick"],
        calls: nextTickMaker,
      },
      {
        file: inBindings("node/NodeTimers.cpp"),
        caller: "functionFakeNextTick",
        onBehalfOf: ["process.nextTick"],
        calls: nextTickMaker,
      },
      {
        file: "src/jsc/webcore/EventTarget.rs",
        caller: "report_rejection_on_next_tick",
        onBehalfOf: eventTargetSources,
        calls: queuedByNativeCode(reportsExceptionCell, b.nativeMemory),
      },
      {
        file: inBindings("BunProcess.cpp"),
        caller: "Bun__Process__emitWorkerEvent",
        onBehalfOf: workerConstructors,
        calls: queuedByNativeCode(emitsProcessEventCell, b.string, b.nativeMemory),
      },
      {
        file: inBindings("webcore/streams/JSDirectStreamController.cpp"),
        caller: "JSDirectStreamController::armEndOfTickFlush",
        onBehalfOf: directStreamReaders,
        calls: queuedByNativeCode(flushesDirectStreamCell, b.undefined, b.nativeMemory),
      },
      { file: "src/runtime/ipc.rs", caller: "call_back", onBehalfOf: channelUsers },
      { file: "src/runtime/ipc.rs", caller: "call_next_tick", times: 2, onBehalfOf: channelUsers },
      { file: "src/runtime/ipc.rs", caller: "on_ack_nack", onBehalfOf: channelUsers },
      {
        file: "src/runtime/ipc_host.rs",
        caller: "do_send_err",
        times: 2,
        onBehalfOf: [...channelUsers, "%Subprocess%.prototype.send"],
      },
      { file: "src/runtime/ipc_host.rs", caller: "handle_ipc_close", onBehalfOf: channelUsers },
      {
        file: "src/runtime/node/node_crypto_binding.rs",
        caller: "random_int",
        onBehalfOf: ["native:Bindgen:node_crypto_binding.bind.ts:crypto"],
        calls: queuedByNativeCode(randomIntCallbackCell, b.undefined, b.f64),
      },
      {
        file: "src/runtime/node/node_fs_binding.rs",
        caller: "reject_before_schedule",
        onBehalfOf: fsMethodsTakingCallback,
        calls: queuedByNativeCode(callbacksOfFsCell, b.nativeMemory),
      },
    ],
  }),
  b.nativeCalls({
    through: [
      "createEnvironmentVariablesMap",
      "m_processEnvObject.get",
      "m_processEnvObject.getInitializedOnMainThread",
      "processEnvObject",
    ],
    calls: environmentObjectMade(),
    otherMentions: [
      { file: inBindings("BunProcess.cpp"), times: 2 },
      { file: inBindings("JSEnvironmentVariableMap.cpp"), times: 3 },
      { file: inBindings("JSEnvironmentVariableMap.h") },
      { file: inBindings("JSPropertyIterator.cpp") },
      // Only for an executable that was started as `node`.
      { file: inBindings("NodeCommandLine.cpp") },
      { file: inBindings("ZigGlobalObject.cpp"), times: 4 },
      { file: inBindings("ZigGlobalObject.h") },
    ],
    callers: [
      { file: inBindings("BunObject.cpp"), caller: "constructEnvObject", onBehalfOf: ["Bun.env"] },
      { file: inBindings("BunProcess.cpp"), caller: "Process_functionExecve", onBehalfOf: ["process.execve"] },
      { file: inBindings("BunProcess.cpp"), caller: "constructEnv", onBehalfOf: ["process.env"] },
      {
        file: inBindings("BunProcess.cpp"),
        caller: "constructReportObjectComplete",
        onBehalfOf: ["process.report.getReport"],
        calls: environmentObjectHandedOut,
      },
      {
        file: inBindings("BunProcessReportObjectWindows.cpp"),
        caller: "constructReportObjectWindows",
        onBehalfOf: ["process.report.getReport"],
        calls: environmentObjectHandedOut,
      },
      { file: inBindings("ImportMetaEnv.cpp"), caller: "ImportMetaEnv::processEnv", onBehalfOf: ["%ImportMeta%.env"] },
      {
        file: inBindings("ImportMetaObject.cpp"),
        caller: "jsImportMetaObjectGetter_env",
        onBehalfOf: ["%ImportMeta%.env"],
      },
      {
        file: inBindings("JSEnvironmentVariableMap.cpp"),
        caller: "ensureSharedEnvStoreForWorker",
        onBehalfOf: startedWorkers,
        calls: environmentObjectMade(listedWithValues),
      },
      // The constructor copies the object that the thread has. It makes none.
      {
        file: inBindings("JSEnvironmentVariableMap.cpp"),
        caller: "Bun__ProcessEnv__ifCreated",
        onBehalfOf: startedWorkers,
        calls: environmentObjectMade(listedWithValues),
      },
      // vi.stubEnv stores into the object. Whoever sees it has read one of the names above.
      { file: inBindings("ViUtils.cpp"), caller: "processEnv", onBehalfOf: ["process.env"] },
    ],
  }),
];

// Whoever names it calls `inspect` of a start-up module: the host where it calls the custom inspect method of an operand, the prompt, which no executable has, and the method by which a class of the host prints itself.
const callsOfInspect = b.nativeCalls({
  through: ["utilInspectFunction"],
  calls: [],
  otherMentions: [
    // The second is inspectLikeNode(), which no compiled program reaches.
    { file: inBindings("UtilInspect.cpp"), times: 2 },
    { file: inBindings("ZigGlobalObject.cpp"), times: 3 },
    { file: inBindings("ZigGlobalObject.h") },
    { file: inBindings("webcore/streams/WebStreamsInspectCustom.cpp") },
  ],
  callers: [],
});

const customInspect = "@@@nodejs.util.inspect.custom";

// Stands for the native code behind a call that nothing describes: a native binding without a signature, an overload without a declaration.
const undeclaredNativeCode = "%UndeclaredNativeCode%";

export default b.declarations(
  b.namespace(undeclaredNativeCode, {}, { callsFunctions: warningFunctionsOfUndeclaredCode }),
  b.namespace(warningsOfRejections, {}, { listsAllMembers: true }),
  b.namespace(nodePerformance, {}, { loads: [nodePerformanceModule] }),
  b.namespace(interpretedFiles, {}, { callsFunctions: functionsOfInterpreter }),
  b.namespace(interpretedAsyncFiles, {}, { callsFunctions: asyncFunctionsOfInterpreter }),
  b.namespace(
    moduleLoaderOfTestRuns,
    {},
    {
      callsFunctions: [...moduleLoaderFunctions, ...functionsIn("builtins/CommonJS", "requireResolve")],
    },
  ),
  ...nativeCalls,
  callsOfInspect,
  Object.entries(loadedModulesByPath).flatMap(([path, loads]) => b.extend(path, { loads })),
  Object.entries(calledFunctionsByPath).flatMap(([path, callsFunctions]) => b.extend(path, { callsFunctions })),
  madeWholeBy.flatMap(({ path, functions, whenAskedForMore }) =>
    b.extend(path, {
      loads: whenAskedForMore.flatMap(when => standardStreamModules.map(load => ({ ...load, when }))),
      callsFunctions: whenAskedForMore.flatMap(when => functions.map(called => ({ ...called, when }))),
    }),
  ),
  // getWindowSize of the functions that node:tty has from ProcessBindingTTYWrap.cpp: what native-bindings.builtins.ts says of it.
  b.hostFunction(readsWindowSizeCell, "BunProcess.cpp", "Process_functionInternalGetWindowSize", {
    args: { fd: b.any, size: b.any },
    returns: b.bool,
    capability: "js",
    runsOnlyOperandCode: true,
    throws: true,
    uses: {
      fd: [b.readsContents(), b.runs("ToPrimitive")],
      size: [b.readsContents(), b.writesContents(), b.storedByKey(b.indexKeys, b.f64)],
    },
    reads: ["ExternalState"],
    implementation: b.hostCall,
  }),
  // write() of the FileSink of the descriptor: what the row of %FileSink%.prototype.write says.
  b.hostFunction(writesToStandardSinkCell, "BunProcess.cpp", "Process_functionWriteToStandardSink", {
    args: { descriptor: b.any, data: b.any },
    returns: b.union(b.bool, b.f64, b.instance("Promise").holding({ value: b.f64, reason: b.any })).fresh,
    capability: "js",
    throws: true,
    uses: { descriptor: b.inspected, data: [b.retained, b.runs("ToPrimitive")] },
    implementation: b.hostCall,
  }),
  [
    [needsWholeInputStreamCell, "Process_functionNeedsWholeInputStream"],
    [needsWholeOutputStreamCell, "Process_functionNeedsWholeOutputStream"],
  ].flatMap(([cell, symbol]) =>
    b.hostFunction(cell, "BunProcess.cpp", symbol, {
      returns: b.never,
      capability: "js",
      throws: true,
      implementation: b.hostCall,
    }),
  ),
  [...functionsOfChannel.map(path => ({ path, when: b.whenCallRunsOtherCode })), ...spawnsWithChannel].flatMap(
    ({ path, when }) => b.extend(path, { loads: channelModules.map(load => ({ ...load, when })) }),
  ),
  channelUsers.flatMap(user =>
    typeof user === "string"
      ? b.extend(user, { callsFunctions: channelFunctions })
      : b.extend(user.path, {
          callsFunctions: channelFunctions.map(called => ({ ...called, when: user.when })),
        }),
  ),
  // JSEnvironmentVariableMap.cpp: the object never holds anything but strings, whatever is stored. On Windows windowsEnv() makes what lies in the cell.
  b.hostObject(environmentCell, {
    otherNames: b.string,
    keepsStringsOfStoredValues: true,
    nativeAccessors: ["TZ", "NODE_TLS_REJECT_UNAUTHORIZED", "BUN_CONFIG_VERBOSE_FETCH"],
    locked: { holder: "process.env", names: [] },
    platforms: ["Darwin", "Linux", "FreeBSD", "Android"],
  }),
  b.hostObject(windowsEnvironmentStorageCell, { otherNames: b.string }),
  b.hostObject(windowsEnvironmentNamesCell, {
    prototype: "Array.prototype",
    fields: { length: b.int(0, 2 ** 32 - 1) },
    otherNames: b.string,
  }),
  b.hostFunction(editsWindowsEnvironmentCell, "JSEnvironmentVariableMap.cpp", "jsEditWindowsEnvVar", {
    args: { name: b.string, value: b.string.or(b.null) },
    returns: b.undefined,
    capability: "heap",
    throws: true,
    implementation: b.hostCall,
  }),
  b.hostFunction(coercesEnvironmentValueCell, "JSEnvironmentVariableMap.cpp", "jsProcessEnvCoerceForWrite", {
    args: { name: b.any.optional, value: b.any.optional },
    returns: b.string,
    capability: "js",
    throws: true,
    uses: { name: b.inspected, value: [b.runs("ToPrimitive")] },
    implementation: b.hostCall,
  }),
  b.hostFunction(resetsEnvironmentValueCell, "JSEnvironmentVariableMap.cpp", "jsProcessEnvResetForDelete", {
    args: { name: b.any.optional },
    returns: b.undefined,
    capability: "heap",
    throws: true,
    uses: { name: b.inspected },
    implementation: b.hostCall,
  }),
  // BunProcess.cpp constructVersions, constructProcessReleaseObject, constructFeatures: ordinary objects. Which versions and features there are differs between platforms and builds.
  b.hostObject(versionsCell, { otherNames: b.string, locked: { holder: "process.versions", names: ["node", "bun"] } }),
  b.hostObject(releaseCell, {
    fields: { name: b.string, sourceUrl: b.string, headersUrl: b.string },
    locked: { holder: "process.release", names: ["name"] },
  }),
  b.hostObject(featuresCell, { otherNames: [b.bool, b.string] }),
  // `$asyncContext`: its field holds the frame of AsyncLocalStorage that is current, undefined from the start.
  b.hostObject(asyncContextCell, { prototype: null, internalFields: { 0: [b.inspectedByHost] } }),
  b.hostObject(nextTickQueueCell, {
    prototype: null,
    internalFields: { 2: [b.calledByHost({ times: "Repeatedly", this: b.undefined, args: [], result: b.dropped })] },
  }),
  b.hostFunction(drainMicrotasksCell, "BunProcess.cpp", "jsFunctionDrainMicrotaskQueue", {
    returns: b.undefined,
    capability: "js",
    throws: true,
    implementation: b.hostCall,
  }),
  // disabled_warnings() in node_process.rs makes an array of them.
  b.hostObject(disabledWarningsCell, {
    prototype: "Array.prototype",
    fields: { length: b.int(0, 2 ** 32 - 1) },
    otherNames: b.string,
  }),
  // Process::emitWarning makes an Error and defines the name, and the code and the detail where it has them.
  b.hostObject(madeWarningsCell, {
    prototype: "Error.prototype",
    fields: {
      name: b.string,
      message: b.string,
      code: b.string.or(b.undefined),
      detail: b.string.or(b.undefined),
      stack: b.nativeMemory,
    },
  }),
  // It reports what the promise of a listener was rejected with, as an exception that nobody has caught.
  b.hostFunction(reportsExceptionCell, "GeneratedEventTarget.cpp", "Bun__EventTarget__reportRejection", {
    args: { exception: b.any.optional },
    returns: b.undefined,
    capability: "js",
    throws: true,
    uses: { exception: [b.retained] },
    implementation: b.hostCall,
  }),
  b.hostFunction(
    flushesDirectStreamCell,
    "JSDirectStreamController.cpp",
    "jsWebStreamsHandler_onDirectEndOfTickFlush",
    {
      args: { ignored: b.any.optional, controller: b.any.optional },
      returns: b.undefined,
      capability: "js",
      throws: true,
      uses: { ignored: b.inspected, controller: [b.retained] },
      implementation: b.hostCall,
    },
  ),
  // It calls what it finds as process.emit, with its own operands.
  b.hostFunction(emitsProcessEventCell, "BunProcess.cpp", "Process_functionEmitHelper", {
    args: { operands: b.any.rest },
    returns: b.any,
    capability: "js",
    throws: true,
    uses: { operands: [b.retained] },
    implementation: b.hostCall,
  }),
  // ipc_host.rs send: it opens the channel, has the library turn a handle into what goes over it, writes the message as JSON.stringify or the structured clone does, and queues the callback.
  b.hostFunction(sendsOverChannelCell, "BunProcess.cpp", "jsSend", {
    args: { message: b.any.optional, handle: b.any.optional, options: b.any.optional, callback: b.any.optional },
    returns: b.bool,
    capability: "js",
    throws: true,
    uses: {
      message: [b.retained, b.storedIn(b.nativeCell(sentMessagesCell))],
      handle: [b.retained, b.storedIn(b.nativeCell(sentHandlesCell))],
      options: [b.retained, b.storedIn(b.nativeCell(sentOptionsCell))],
      callback: [b.retained],
    },
    implementation: b.hostCall,
  }),
  // It opens the channel to close it, or emits an error on process where the channel is closed already.
  b.hostFunction(closesChannelCell, "BunProcess.cpp", "Bun__Process__disconnect", {
    returns: b.undefined,
    capability: "js",
    throws: true,
    implementation: b.hostCall,
  }),
  // It emits the event: the listeners of the program get the warning like anything that native code holds.
  b.hostFunction(emitsWarningCell, "BunProcess.cpp", "jsFunction_emitWarning", {
    args: { warning: b.any.optional },
    returns: b.undefined,
    capability: "js",
    throws: true,
    uses: { warning: [b.retained] },
    implementation: b.hostCall,
  }),
  b.hostFunction(throwsWarningCell, "BunProcess.cpp", "jsFunction_throwValue", {
    args: { warning: b.any.optional },
    returns: b.never,
    capability: "heap",
    throws: true,
    uses: { warning: [b.retained] },
    implementation: b.hostCall,
  }),
  // Where it is handed the name of a file it appends to that. Else, until the program has read or replaced process.stderr, it writes to the descriptor itself.
  b.hostFunction(writeWarningCell, "BunProcess.cpp", "Process_functionWriteWarning", {
    args: { text: b.any.optional, file: b.any.optional },
    returns: b.union(b.bool, b.undefined),
    capability: "js",
    throws: true,
    uses: { text: [b.retained, b.runs("ToPrimitive")], file: b.inspected },
    implementation: b.hostCall,
  }),
  b.hostFunction(setModuleWrapperCell, "NodeModuleModule.cpp", "jsFunctionSetCJSWrapperItem", {
    args: { start: b.string.loose, end: b.string.loose },
    returns: b.undefined,
    capability: "js",
    throws: true,
    runsOnlyOperandCode: true,
    writes: ["ExternalState"],
    implementation: b.hostCall,
  }),
  b.hostObject(inspectOptionsCell, {
    fields: {
      stylize: [b.nativeCell(stylizeWithColorCell), b.nativeCell(stylizeWithNoColorCell)],
      depth: b.f64,
      colors: b.bool,
    },
  }),
  b.startup({
    loads: [{ module: "internal/util/inspect", exports: [b.exportRead("inspect", b.keptIn(inspectCell))] }],
    functionsCalledWithLoads: [
      b.functionUsed(
        b.functionIn("builtins/UtilInspect", "getStylizeWithColor"),
        b.calledByHost({
          times: "Once",
          this: b.strictNull,
          args: [b.nativeCell(inspectCell)],
          result: [b.keptIn(stylizeWithColorCell)],
        }),
      ),
      b.functionUsed(b.functionIn("builtins/UtilInspect", "stylizeWithNoColor"), b.keptIn(stylizeWithNoColorCell)),
    ],
    namesOfMethodsCallingLoads: [customInspect],
    // The object behind `require.cache` prints a copy of itself.
    functionsLayingSuchMethods: functionsIn("builtins/CompiledCommonJS", "createRequireCacheOverCompiledProgram"),
    moduleLoaderFunctions,
  }),
  b.excluded("builtins/Bake", "renderRoutesForProdStatic"),
  b.excluded("builtins/CommonJS", "createRequireCache"),
  // The test runner's own. In the program it would be compiled with the files under test, which are to come out as in an executable.
  b.excluded("builtins/useFakeTimers", "createPerformance"),
);
