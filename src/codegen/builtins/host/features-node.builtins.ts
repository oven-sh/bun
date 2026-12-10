import * as b from "bun-builtins-table";
import { pathOfNativeBinding } from "../paths.ts";
import { externalValueFeatures } from "./external-values.ts";

const extendAll = (uses: readonly b.FeatureUseSpec[], ...paths: readonly b.BuiltinPath[]) =>
  paths.flatMap(path => b.extend(path, { usesFeature: uses }));

const nativeBindings = (kind: b.NativeCallKind, file: string, ...symbols: readonly string[]) =>
  symbols.map(symbol => pathOfNativeBinding(kind, file, symbol));

export default b.declarations(
  extendAll(
    ["NodeQuic", "TlsSockets", "X509", "Tls", "NetAddresses", "Buffer"],
    ...nativeBindings("Bindgen", "node_quic_binding.bind.ts", "binding"),
  ),
  extendAll(["NodeQuic"], "node:quic", "%QuicEndpoint%", "%QuicSession%", "%QuicStream%"),

  extendAll(
    ["NodeDtls", "TlsSockets", "X509", "Tls", "NetAddresses", "Buffer"],
    ...nativeBindings("Bindgen", "dtls.bind.ts", "DTLSContext", "DTLSEndpointHandle"),
  ),
  extendAll(["NodeDtls"], "node:dtls", "%DTLSContext%", "%DTLSEndpointHandle%", "%DTLSSessionHandle%"),

  extendAll(["NodeHttp2", "Buffer"], ...nativeBindings("Bindgen", "h2_frame_parser.bind.ts", "H2FrameParser")),
  extendAll(["NodeHttp2"], "node:http2", "%H2FrameParser%"),

  extendAll(
    ["NodeAssert"],
    ...nativeBindings("Bindgen", "node_assert_binding.bind.ts", "myersDiff", "printMyersDiff", "printSimpleMyersDiff"),
  ),

  extendAll(
    ["NodeVm", "RuntimeTranspiler", "Macros", "Buffer", "RegExp", "BuiltinSourceText"],
    ...nativeBindings("Cpp", "NodeVM.cpp", "Bun::createNodeVMBinding"),
  ),
  extendAll(["NodeVm"], "node:vm"),

  extendAll(["DataFileLoaders"], "node:module._load"),

  extendAll(
    ["NodeZlib"],
    "%NativeZlib%",
    ...nativeBindings("Bindgen", "node_zlib_binding.bind.ts", "crc32"),
    ...nativeBindings("Bindgen", "node_zlib_binding.bind.ts", "NativeZlib"),
  ),
  extendAll(
    ["NodeZlibBrotli", "BrotliEncoder", "BrotliDecoder", "NodeZlib"],
    "%NativeBrotli%",
    ...nativeBindings("Bindgen", "node_zlib_binding.bind.ts", "NativeBrotli"),
  ),
  extendAll(
    ["NodeZlibZstd", "ZstdCompressor", "NodeZlib"],
    "%NativeZstd%",
    ...nativeBindings("Bindgen", "node_zlib_binding.bind.ts", "NativeZstd"),
  ),
  extendAll(
    ["NodeZlibZip", "LibdeflateCompressor", "ZstdCompressor", "Buffer"],
    "%ZipEncoder%",
    "%ZipIndex%",
    "%ZipMember%",
    "%ZipReader%",
    "%ZipWriter%",
    ...nativeBindings(
      "Bindgen",
      "node_zip_binding.bind.ts",
      "createEncoder",
      "createMember",
      "createWriter",
      "openIndex",
      "openIndexSync",
      "readIndex",
    ),
  ),

  extendAll(
    ["Histogram"],
    "%Histogram%",
    "%RecordableHistogram%",
    "%ELDHistogram%",
    "%SlidingWindowHistogram%",
    ...nativeBindings(
      "Bindgen",
      "histogram.bind.ts",
      "createRecordable",
      "createInterval",
      "createSlidingWindow",
      "importRecordable",
    ),
  ),

  extendAll(
    ["NodeV8"],
    ...nativeBindings("Cpp", "NodeV8.cpp", "Bun::createNodeV8Binding"),
    ...nativeBindings(
      "NewCppFunction",
      "NodeV8.cpp",
      "jsFunctionGenerateHeapSnapshotWithNumericValues",
      "jsFunctionGetHeapSizes",
      "jsFunctionSetHeapProfileNearHeapLimit",
      "jsFunctionSetHeapSnapshotNearHeapLimit",
    ),
    ...nativeBindings(
      "NewCppFunction",
      "StartupSnapshot.cpp",
      "jsFunctionCreateUnbufferedMeasure",
      "jsFunctionIsBuildingSnapshot",
      "jsFunctionLoadSnapshotBuilder",
    ),
    ...nativeBindings(
      "Bindgen",
      "Timer.bind.ts",
      "firstTimerId",
      "markAsFired",
      "replaceNextTimerId",
      "timerDelay",
      "timerRepeats",
      "timerWasCleared",
    ),
  ),
  extendAll(externalValueFeatures, ...nativeBindings("Cpp", "NodeV8Serdes.cpp", "Bun::createV8SerdesBinding")),
  extendAll(["ParseArgs"], ...nativeBindings("Bindgen", "parse_args.bind.ts", "parseArgs")),

  extendAll(
    ["NodeCrypto", "X509", "Buffer"],
    ...nativeBindings("Cpp", "node_crypto_binding.cpp", "createNodeCryptoBinding"),
  ),
  extendAll(["NodeCrypto", "Buffer"], ...nativeBindings("Bindgen", "node_crypto_binding.bind.ts", "crypto")),
  extendAll(["NodeCrypto"], "node:crypto"),

  extendAll(
    ["NodeOs"],
    ...nativeBindings(
      "Bindgen",
      "node_os.bind.ts",
      "cpus",
      "freemem",
      "getPriority",
      "homedir",
      "hostCpuCount",
      "hostname",
      "loadavg",
      "networkInterfaces",
      "release",
      "setPriority",
      "totalmem",
      "uptime",
      "userInfo",
      "version",
    ),
  ),

  extendAll(
    ["NodeFs", "FsStats", "Buffer"],
    "%NodeJSFS%",
    ...nativeBindings(
      "Bindgen",
      "node_fs_binding.bind.ts",
      "binding",
      "appendFileSync",
      "chmodSync",
      "closeSync",
      "existsSync",
      "fstatSync",
      "fsyncSync",
      "lstatSync",
      "lstatSyncUnchecked",
      "openSync",
      "readFileSync",
      "readdirSync",
      "statSync",
      "unlinkSync",
    ),
  ),
  extendAll(["NodeFs", "FsStats"], "%StatWatcher%"),
  extendAll(["NodeFs"], "%FSWatcher%"),

  extendAll(["HttpParser"], "%HTTPParser%", "node:_http_common", "node:_http_client", "node:_http_server"),

  extendAll(["StringDecoder", "Buffer"], "node:string_decoder"),

  extendAll(
    ["NodeCluster"],
    ...nativeBindings(
      "Bindgen",
      "node_cluster_binding.bind.ts",
      "channelIgnoreOneDisconnectEventListener",
      "onInternalMessageChild",
      "onInternalMessagePrimary",
      "setRef",
    ),
    ...nativeBindings("Bindgen", "node_cluster_binding.bind.ts", "sendHelperPrimary"),
  ),

  extendAll(["NodeUrl"], ...nativeBindings("Cpp", "NodeURL.cpp", "Bun::createNodeURLBinding")),

  extendAll(["NodeHttp", "Buffer"], ...nativeBindings("Cpp", "NodeHTTP.cpp", "createNodeHTTPInternalBinding")),
  extendAll(
    ["NodeHttp"],
    "%NodeHTTPResponse%",
    ...nativeBindings(
      "Bindgen",
      "node_http_binding.bind.ts",
      "closedWithAllDataSent",
      "insecureHTTPParser",
      "getMaxHTTPHeaderSize",
      "sendWebSocketFrame",
      "setBunServerSocketHandlers",
      "setMaxHTTPHeaderSize",
      "setServerAppFlags",
      "setServerCustomOptions",
      "setServerMaxHeadersCount",
      "upgradeSocketToWebSocket",
      "websocketMask",
    ),
  ),

  extendAll(
    ["NetAddresses"],
    "%BlockList%",
    "%SocketAddress%",
    ...nativeBindings("Bindgen", "BlockList.bind.ts", "BlockList"),
    ...nativeBindings("Bindgen", "SocketAddress.bind.ts", "SocketAddress"),
  ),

  extendAll(
    ["NodePath"],
    ...nativeBindings(
      "Bindgen",
      "node_path.bind.ts",
      "basenamePosix",
      "dirnamePosix",
      "extnamePosix",
      "isAbsolutePosix",
      "joinPosix",
      "joinUnnormalizedPosix",
      "normalizePosix",
      "parsePosix",
      "relativePosix",
      "relativeOfResolvedPosix",
      "resolvePosix",
      "resolveWithCwdPosix",
      "tryJoinPosix",
      "tryRelativePosix",
      "tryResolvePosix",
      "basenameWin32",
      "dirnameWin32",
      "extnameWin32",
      "isAbsoluteWin32",
      "joinWin32",
      "joinUnnormalizedWin32",
      "normalizeWin32",
      "parseWin32",
      "relativeWin32",
      "relativeOfResolvedWin32",
      "resolveWin32",
      "resolveWithCwdWin32",
      "tryJoinWin32",
      "tryRelativeWin32",
      "tryResolveWin32",
      "driveCwd",
      "joinWithOriginalNormalize",
      "registerModule",
      "resolveWithRealCwd",
      "toForeignCwd",
      "removedInitialCwd",
    ),
  ),

  extendAll(
    ["NodeValidators"],
    ...nativeBindings(
      "Bindgen",
      "node_validators.bind.ts",
      "checkRangesOrGetDefault",
      "validateAbortSignal",
      "validateArray",
      "validateBuffer",
      "validateEncoding",
      "validateFiniteNumber",
      "validateInt32",
      "validateInteger",
      "validateNumber",
      "validateObject",
      "validateOneOf",
      "validatePort",
      "validateUint32",
    ),
  ),

  extendAll(
    ["NodeUtil"],
    ...nativeBindings(
      "Bindgen",
      "node_util_binding.bind.ts",
      "assertEncodingValid",
      "bodyOfDataURL",
      "diffNumbers",
      "ecanceledErrorCode",
      "enobufsErrorCode",
      "etimedoutErrorCode",
      "extractedSplitNewLinesFastPathStringsOnly",
      "getDuplicateErrorFrameRanges",
      "internalErrorEntries",
      "internalErrorName",
      "mimeTypeOfDataURL",
      "normalizeEncoding",
      "parseEnv",
      "sizeOfBlobToShow",
      "uvTranslateSysError",
    ),
    ...nativeBindings("NewCppFunction", "JSEventTarget.cpp", "jsEventTargetGetEventListenersCount"),
    ...nativeBindings(
      "NewCppFunction",
      "JSEventTargetNode.cpp",
      "jsFunctionEventTargetGetMaxListeners",
      "jsFunctionEventTargetSetMaxListeners",
      "jsFunctionNodeEventsGetEventListeners",
    ),
    ...nativeBindings("NewCppFunction", "NodeUtilTypesModule.cpp", "jsFunctionIsError"),
    ...nativeBindings("NewCppFunction", "UtilInspect.cpp", "jsFunctionGetOwnNonIndexProperties"),
    ...nativeBindings("NewCppFunction", "UtilInspect.cpp", "jsFunctionSourceOfCallTo"),
  ),

  extendAll(["NodeSmallModules"], "node:util/types", "node:constants"),

  extendAll(["Buffer"], "Buffer", "internal/stream", "internal/streams/legacy", "internal/streams/readable"),
  extendAll(["NodeBufferModule", "Buffer"], "node:buffer"),

  extendAll(["NodeFetch"], "node-fetch", ...nativeBindings("Cpp", "NodeFetch.cpp", "createNodeFetchInternalBinding")),

  extendAll(
    ["Undici", "TlsSockets", "X509", "Tls", "Buffer"],
    ...nativeBindings("Cpp", "Undici.cpp", "createUndiciInternalBinding"),
  ),

  extendAll(["NodeEvents"], "node:events"),
  extendAll(["NodeRepl"], "node:repl"),

  extendAll(
    ["TlsSockets", "X509", "Tls"],
    ...nativeBindings("Bindgen", "socket_body.bind.ts", "answerTLSCallback", "enableTLSCallbacks", "enableTLSTrace"),
  ),
  extendAll(
    ["Tls"],
    ...nativeBindings(
      "Bindgen",
      "node_tls_binding.bind.ts",
      "getCertificateCompressionAlgorithms",
      "startLoadingCertificatesOffThread",
    ),
  ),
  extendAll(
    ["Sockets"],
    ...nativeBindings("Bindgen", "socket_body.bind.ts", "writeBypassingTLS"),
    ...nativeBindings("Bindgen", "ipc_host.bind.ts", "duplicateSocket"),
    ...nativeBindings("Bindgen", "node_cluster_binding.bind.ts", "releaseNamedPipe", "reserveNamedPipe"),
    ...nativeBindings("NewCppFunction", "node/NodeTimers.cpp", "functionSetNativeImmediate"),
  ),
  extendAll(["RuntimeTranspiler"], ...nativeBindings("Bindgen", "node_module_binding.bind.ts", "stripTypeScriptTypes")),
  extendAll(
    ["NodeModuleHooks"],
    ...nativeBindings(
      "Bindgen",
      "resolver_jsc.bind.ts",
      "keyOfBuiltinModule",
      "packageJSONPath",
      "packageScope",
      "resolveInPackageJSON",
    ),
    ...nativeBindings(
      "NewCppFunction",
      "ModuleHooks.cpp",
      "Bun::jsFunctionAbandonImport",
      "Bun::jsFunctionClaimOfPlugins",
      "Bun::jsFunctionDefaultLoaderOfPath",
      "Bun::jsFunctionFetchModuleAfterLoadHooks",
      "Bun::jsFunctionHasImportSuffix",
      "Bun::jsFunctionImportModuleByKey",
      "Bun::jsFunctionResolveImportWithOnResolve",
      "Bun::jsFunctionResolveImportWithoutHooks",
      "Bun::jsFunctionResolveRequireWithoutHooks",
      "Bun::jsFunctionResolverConditions",
      "Bun::jsFunctionSetModuleHooks",
    ),
  ),
  extendAll(
    ["NodeAsyncHooks"],
    ...nativeBindings(
      "NewCppFunction",
      "NodeAsyncHooks.cpp",
      "jsEnqueueUntrackedMicrotask",
      "jsSetAsyncHooksSink",
      "jsSetPromiseHooks",
      "jsWatchCollectedResources",
    ),
  ),
  extendAll(
    ["NodeOptions"],
    ...nativeBindings(
      "Bindgen",
      "node_options_binding.bind.ts",
      "aliasTable",
      "allowedEnvironmentFlags",
      "getOptionValue",
      "optionTable",
      "presetWords",
    ),
    ...nativeBindings("Bindgen", "permission.bind.ts", "accessError", "drop", "has"),
  ),
  extendAll(
    ["WebLocks"],
    ...nativeBindings(
      "NewCppFunction",
      "WebLocks.cpp",
      "jsFunctionWebLocksEnqueue",
      "jsFunctionWebLocksQuery",
      "jsFunctionWebLocksRelease",
      "jsFunctionWebLocksTakeDecision",
      "jsFunctionWebLocksThreadId",
    ),
  ),
  extendAll(
    ["NodeUtil"],
    ...nativeBindings(
      "NewCppFunction",
      "UtilInspect.cpp",
      "jsFunctionGetSourceConstructorName",
      "jsFunctionPreviewEntries",
    ),
    ...nativeBindings("Cpp", "JSMIMEParams.cpp", "createJSMIMEBinding"),
    ...nativeBindings("NewCppFunction", "JSFetchHeaders.cpp", "jsFunctionPreviewFetchHeaders"),
    ...nativeBindings("NewCppFunction", "JSURLSearchParams.cpp", "jsFunctionPreviewURLSearchParamsIterator"),
  ),
  extendAll(
    ["NodeRepl"],
    ...nativeBindings(
      "NewCppFunction",
      "NodeVM.cpp",
      "jsFunctionGlobalLexicalScopeNames",
      "jsFunctionIsExposedModuleGlobal",
      "jsFunctionIsStrictFunction",
      "jsFunctionReadBinding",
    ),
    ...nativeBindings(
      "NewCppFunction",
      "vm/SigintWatcher.cpp",
      "jsFunctionStartSigintWatchdog",
      "jsFunctionStopSigintWatchdog",
    ),
  ),
  extendAll(["NodeWorker"], ...nativeBindings("Cpp", "Worker.cpp", "createNodeWorkerBootstrapBinding")),
  extendAll(
    ["MessageChannel", "StructuredClone"],
    ...nativeBindings(
      "NewCppFunction",
      "Worker.cpp",
      "jsFunctionMoveMessagePortToVMContext",
      "jsFunctionTransferMessagePort",
    ),
  ),
  extendAll(
    ["ProcessInformation"],
    ...nativeBindings("Bindgen", "node_process.bind.ts", "activeResourceCount"),
    ...nativeBindings("NewCppFunction", "BunProcess.cpp", "jsFunctionEntriesOfWeakMap"),
  ),
  extendAll(
    ["PerformanceTimeline"],
    ...nativeBindings("Bindgen", "node_timing.bind.ts", "didLoadPerfHooks", "loopCounters", "loopTimes", "milestone"),
    ...nativeBindings("NewCppFunction", "GCPerformanceEntries.cpp", "jsFunctionSetGCPerformanceEntryListener"),
  ),
  extendAll(["SourceMaps"], ...nativeBindings("Bindgen", "sourcemap.bind.ts", "ownSourceMap", "readSourceMap")),
  extendAll(["NodePath"], ...nativeBindings("NewCppFunction", "BunProcess.cpp", "jsFunctionGetEnvUnlessOfProcess")),
  extendAll(
    ["WebStreams", "StructuredClone"],
    ...nativeBindings("NewCppFunction", "streams/JSReadableStream.cpp", "jsFunctionReadableStreamTee"),
  ),
  extendAll(
    ["NodeWasi"],
    ...nativeBindings("NewCppFunction", "NodeWASI.cpp", "Bun::jsFunctionWASIPoll"),
    ...nativeBindings("Bindgen", "CryptoInternals.bind.ts", "fillRandom"),
  ),
  extendAll(
    ["NodeAsyncHooks"],
    ...nativeBindings(
      "NewCppFunction",
      "BunProcess.cpp",
      "jsFunctionAbortsOnUncaughtException",
      "jsFunctionSetDomainErrorHandler",
    ),
  ),
  extendAll(
    ["StructuredClone"],
    ...nativeBindings(
      "NewCppFunction",
      "StructuredClone.cpp",
      "jsFunctionMarkTransferMode",
      "jsFunctionSetSidesOfTransferredTransformStream",
    ),
  ),
  extendAll(
    ["AbortSignal"],
    ...nativeBindings("NewCppFunction", "JSAbortSignal.cpp", "jsFunctionAbortSignalWithReason"),
  ),
);
