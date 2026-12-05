// The native functions that Bun's own modules make with $newCppFunction, each from the code of the function.
import * as b from "bun-builtins-table";
import {
  framesOfModuleGraphsCell,
  linkAboveNativeEmitterCell,
  moduleGraphsCell,
  targetsOfEventsCell,
} from "./native-cells.ts";
import {
  answering,
  comparedDeeply,
  comparedDeeplyCalling,
  deepComparison,
  retainedByNativeCode,
} from "./native-code.ts";

const cpp = (file: string, symbol: string): b.BuiltinPath => `native:NewCppFunction:${file}:${symbol}`;

const externalState = ["ExternalState"];
const operandCodeOnly = { capability: "js", throws: true, runsOnlyOperandCode: true } as const;
const newArrayOf = (elements: b.TableType) => b.instance("Array").holding({ element: elements }).fresh;
const converted = [b.runs("ToPrimitive")];

// It compares the type of a cell.
const testsKindOfCell = {
  args: { value: b.any.optional },
  returns: b.bool,
  capability: "none",
  uses: { value: b.inspected },
  implementation: b.hostCall,
} satisfies b.FunctionField;

const listsCertificates = {
  returns: newArrayOf(b.string),
  capability: "heap",
  throws: true,
  reads: externalState,
  implementation: b.hostCall,
} satisfies b.FunctionField;

// Until the program has made a Bun.ModuleGraph they answer at once.
const looksForModuleGraph = (returns: b.TableType, uses: readonly b.UseSpec[]) =>
  ({
    args: { frame: b.any.optional },
    returns,
    capability: "none",
    uses: { frame: uses },
    reads: ["ObjectFields", "NamedProperties", ...externalState],
    implementation: b.hostCall,
  }) satisfies b.FunctionField;

// Functions on which the host puts members that have no entry yet: Bun.peek.status, Bun.cron.parse .. Bun.$ and Bun.sql are callable objects of classes of the library, and require.resolve inherits `paths` from an object of its own.
const functionsWithUndeclaredMembers = [
  "%ModuleRequire%.resolve",
  "%ModuleRequirePrototype%.resolve",
  "Bun.$",
  "Bun.cron",
  "Bun.peek",
  "Bun.sql",
];

const functionsBelowOtherObjects = ["%ModuleRequire%.resolve", "%ModuleRequirePrototype%.resolve", "Bun.$", "Bun.sql"];

// src/jsc/modules/NodeUtilTypesModule.cpp. Each looks at the type or the C++ class of a cell, isAsyncFunction also at what lies above a function.
const typeTestsOfNode = [
  "isAnyArrayBuffer",
  "isArgumentsObject",
  "isArrayBuffer",
  "isArrayBufferView",
  "isAsyncFunction",
  "isBigInt64Array",
  "isBigIntObject",
  "isBigUint64Array",
  "isBooleanObject",
  "isBoxedPrimitive",
  "isCryptoKey",
  "isDataView",
  "isDate",
  "isEventTarget",
  "isExternal",
  "isFloat16Array",
  "isFloat32Array",
  "isFloat64Array",
  "isGeneratorFunction",
  "isGeneratorObject",
  "isInt16Array",
  "isInt32Array",
  "isInt8Array",
  "isKeyObject",
  "isMap",
  "isMapIterator",
  "isModuleNamespaceObject",
  "isNativeError",
  "isNumberObject",
  "isPromise",
  "isProxy",
  "isRegExp",
  "isSet",
  "isSetIterator",
  "isSharedArrayBuffer",
  "isStringObject",
  "isSymbolObject",
  "isTypedArray",
  "isUint16Array",
  "isUint32Array",
  "isUint8Array",
  "isUint8ClampedArray",
  "isWeakMap",
  "isWeakSet",
];

const typedArrays = [
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
] as const;

// The classes whose instances a test answers true for, and no others.
const classesToldApart: Readonly<Record<string, readonly b.ClassName[]>> = {
  isAnyArrayBuffer: ["ArrayBuffer", "SharedArrayBuffer"],
  isArgumentsObject: ["Arguments"],
  isArrayBuffer: ["ArrayBuffer"],
  isArrayBufferView: [...typedArrays, "DataView"],
  isBigIntObject: ["BigInt"],
  isBooleanObject: ["Boolean"],
  isBoxedPrimitive: ["BigInt", "Boolean", "Number", "String", "Symbol"],
  isDataView: ["DataView"],
  isDate: ["Date"],
  isMap: ["Map"],
  isMapIterator: ["MapIterator"],
  isNativeError: ["Error"],
  isNumberObject: ["Number"],
  isPromise: ["Promise"],
  isProxy: ["Proxy"],
  isRegExp: ["RegExp"],
  isSet: ["Set"],
  isSetIterator: ["SetIterator"],
  isSharedArrayBuffer: ["SharedArrayBuffer"],
  isStringObject: ["String"],
  isSymbolObject: ["Symbol"],
  isTypedArray: typedArrays,
  isWeakMap: ["WeakMap"],
  isWeakSet: ["WeakSet"],
  ...Object.fromEntries(typedArrays.map(name => [`is${name}`, [name]])),
};

const testOf = (name: string) => {
  const classes = classesToldApart[name];
  if (classes === undefined) return testsKindOfCell;
  const [first, ...others] = classes.map(b.instance);
  return { ...testsKindOfCell, answersWhetherInstance: { value: b.union(first, ...others) } };
};

// What the code of each answers.
const answersOfNativeFunctions: readonly (readonly [b.BuiltinPath, b.TableType])[] = [
  [cpp("BunDebugger.cpp", "jsFunction_closeNodeInspector"), b.undefined],
  [cpp("BunDebugger.cpp", "jsFunction_disconnectInProcessInspector"), b.any],
  [cpp("BunDebugger.cpp", "jsFunction_dispatchInProcessInspectorMessage"), b.any],
  [cpp("BunDebugger.cpp", "jsFunction_drainInProcessInspectorMessages"), b.any],
  [cpp("BunDebugger.cpp", "jsFunction_getNodeInspectorUrl"), b.any],
  [cpp("BunDebugger.cpp", "jsFunction_inspectorConsoleCall"), b.any],
  // The error is handed back for open() to throw.
  [
    cpp("BunDebugger.cpp", "jsFunction_openNodeInspector"),
    b.union(b.string, b.null, b.undefined, b.instance("EvalError")),
  ],
  [cpp("BunDebugger.cpp", "jsFunction_postNodeInspectorControl"), b.bool],
  [cpp("BunDebugger.cpp", "jsFunction_waitForNodeInspectorConnection"), b.undefined],
  [cpp("BunHeapSampler.cpp", "jsFunctionGetSamplingHeapProfile"), b.union(b.string, b.undefined)],
  [cpp("BunHeapSampler.cpp", "jsFunctionStartSamplingHeap"), b.bool],
  [cpp("BunHeapSampler.cpp", "jsFunctionStopSamplingHeap"), b.undefined],
  [cpp("JSInspectorProfiler.cpp", "jsFunction_collectPreciseCoverage"), b.union(b.string, b.null)],
  [cpp("JSInspectorProfiler.cpp", "jsFunction_startV8Coverage"), b.undefined],
  [cpp("JSInspectorProfiler.cpp", "jsFunction_startCPUProfiler"), b.undefined],
  [cpp("JSInspectorProfiler.cpp", "jsFunction_startPreciseCoverage"), b.undefined],
  [cpp("JSInspectorProfiler.cpp", "jsFunction_stopCPUProfiler"), b.string],
  [cpp("JSInspectorProfiler.cpp", "jsFunction_stopPreciseCoverage"), b.undefined],
  [cpp("Worker.cpp", "jsFunctionMoveMessagePortToVMContext"), b.undefined],
  [cpp("Worker.cpp", "jsFunctionPostMessage"), b.undefined],
  [cpp("Worker.cpp", "jsFunctionTransferMessagePort"), b.any],
];

export default b.declarations(
  answersOfNativeFunctions.flatMap(([path, returns]) => b.static(path, answering(returns, b.hostCall))),
  typeTestsOfNode.flatMap(name => b.static(`node:util/types.${name}`, { ...testOf(name), implementation: b.generic })),
  // Nothing leads from the realm to a member of a module: its native code tells which function it is. That of these two belongs to the functions below.
  typeTestsOfNode
    .filter(name => name !== "isMapIterator" && name !== "isSetIterator")
    .flatMap(name =>
      b.extend(`node:util/types.${name}`, {
        functionObjectCode: {
          symbol: `jsFunction${name[0].toUpperCase()}${name.slice(1)}`,
          header: "NodeUtilTypesModule.h",
        },
        length: 1,
      }),
    ),
  functionsWithUndeclaredMembers.flatMap(path => b.extend(path, { hasUndeclaredMembers: true })),
  // The others are ordinary native functions, so `call`, `apply` and `bind` are found above them.
  functionsWithUndeclaredMembers
    .filter(path => !functionsBelowOtherObjects.includes(path))
    .flatMap(path => b.inherits(path, "Function.prototype")),

  b.static(cpp("NodeUtilTypesModule.cpp", "jsFunctionIsMapIterator"), testOf("isMapIterator")),
  b.static(cpp("NodeUtilTypesModule.cpp", "jsFunctionIsSetIterator"), testOf("isSetIterator")),
  // It looks for @@toStringTag without running a getter, and asks for the prototype, which a proxy answers with its trap.
  b.static(cpp("NodeUtilTypesModule.cpp", "jsFunctionIsError"), {
    ...operandCodeOnly,
    args: { value: b.any.optional },
    returns: b.bool,
    uses: { value: [b.runs("PrototypeChain")] },
    implementation: b.hostCall,
  }),
  // Bun__deepEquals() in bindings.cpp with checkPrototypes: what Bun.deepEquals does, and of each object it reads `constructor` and @@toStringTag and asks what stands above it. Two KeyObjects are compared by their handles.
  b.static(
    cpp("NodeUtilTypesModule.cpp", "jsFunction_isDeepStrictEqual"),
    deepComparison(
      { actual: b.any.optional, expected: b.any.optional, skipsPrototypes: b.any.optional },
      { actual: comparedDeeply, expected: comparedDeeply, skipsPrototypes: b.inspected },
    ),
  ),
  b.static(
    cpp("NodeUtilTypesModule.cpp", "jsFunctionIsDeepEqual"),
    deepComparison(
      { actual: b.any.optional, expected: b.any.optional },
      { actual: comparedDeeply, expected: comparedDeeply },
    ),
  ),
  // compareBranch(): of two KeyObjects, wherever it meets them, it calls `equals` of the one in `actual` with the one in `expected`.
  b.static(
    cpp("NodeUtilTypesModule.cpp", "jsFunction_isPartialDeepStrictEqual"),
    deepComparison(
      { actual: b.any.optional, expected: b.any.optional },
      {
        actual: comparedDeeplyCalling("equals"),
        expected: [...comparedDeeply, b.retained, b.reachableValuesStoredIn(b.nativeMemory)],
      },
    ),
  ),
  b.static(cpp("UtilInspect.cpp", "jsFunctionSourceOfCallTo"), {
    ...operandCodeOnly,
    args: { fn: b.any.optional },
    uses: { fn: b.inspected },
    returns: b.any,
    implementation: b.hostCall,
  }),
  // src/runtime/node/node_assert.rs, emit(): what printMyersDiff of node_assert_binding.bind.ts answers.
  b.layout("PrintedMyersDiff", { message: b.string, skipped: b.bool }),
  b.static(cpp("JSAbortSignal.cpp", "jsFunctionIsAbortSignal"), testsKindOfCell),
  // It does nothing once there is compiled code.
  b.static(cpp("StructuredClone.cpp", "jsFunctionMarkTransferMode"), {
    args: { object: b.any.optional, mode: b.any.optional },
    returns: b.undefined,
    capability: "none",
    uses: { object: b.inspected, mode: b.inspected },
    implementation: b.hostCall,
  }),
  // What a collection or an iterator of one holds, in a new array, or that array and a boolean in another.
  b.static(cpp("UtilInspect.cpp", "jsFunctionPreviewEntries"), {
    args: { value: b.any.optional, isIterator: b.any.optional },
    returns: b.union(newArrayOf(b.anyMadeOf("Array")), b.undefined),
    capability: "heap",
    throws: true,
    uses: {
      value: [b.readsContents(), b.retained, b.reachableValuesStoredIn(b.nativeMemory)],
      isIterator: b.inspected,
    },
    reads: externalState,
    implementation: b.hostCall,
  }),
  // internal/locks hands them strings, numbers and booleans.
  Object.entries({
    Enqueue: b.f64,
    Query: b.plainData.fresh,
    Release: b.bool,
    TakeDecision: b.f64,
    ThreadId: b.f64,
  }).flatMap(([name, returns]) =>
    b.static(cpp("WebLocks.cpp", `jsFunctionWebLocks${name}`), {
      ...operandCodeOnly,
      args: { operands: b.any.rest },
      returns,
      uses: { operands: converted },
      reads: externalState,
      writes: externalState,
      implementation: b.hostCall,
    }),
  ),
  // What util.inspect shows of a Headers and of an iterator of URLSearchParams: strings, in an object and in arrays.
  [
    cpp("JSFetchHeaders.cpp", "jsFunctionPreviewFetchHeaders"),
    cpp("JSURLSearchParams.cpp", "jsFunctionPreviewURLSearchParamsIterator"),
  ].flatMap(path =>
    b.static(path, {
      args: { value: b.any.optional },
      returns: b.union(b.plainData.fresh, b.undefined),
      capability: "heap",
      throws: true,
      reads: externalState,
      uses: { value: b.inspected },
      implementation: b.hostCall,
    }),
  ),
  // src/runtime/node/histogram.rs, QrdeJob::to_js().
  b.layout("QuantileDensityEstimate", {
    probabilities: b.instance("Float64Array"),
    quantiles: b.instance("Float64Array"),
    densities: b.instance("Float64Array"),
    count: b.bigint,
    bucketCount: b.f64,
    corrections: b.f64,
    dequantize: b.string,
  }),
  b.static(cpp("UtilInspect.cpp", "jsFunctionGetSourceConstructorName"), {
    args: { value: b.any },
    returns: b.union(b.string, b.undefined),
    uses: { value: b.inspected },
    capability: "none",
    reads: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("UtilInspect.cpp", "jsFunctionGetOwnNonIndexProperties"), {
    ...operandCodeOnly,
    args: { object: b.any.optional, filter: b.any.optional },
    returns: newArrayOf(b.union(b.string, b.symbol)),
    uses: { object: [b.runs("OwnKeys"), b.readsContents()], filter: converted },
    implementation: b.hostCall,
  }),
  // The second of each pair in the view says what to wait for, and then what has happened.
  b.static(cpp("NodeWASI.cpp", "Bun::jsFunctionWASIPoll"), {
    args: { fds: b.any.optional, timeoutMs: b.any.optional },
    returns: b.f64,
    capability: "none",
    uses: { fds: [b.readsContents(), b.writesContents()], timeoutMs: b.inspected },
    reads: ["TypedArrayStorage", "TypedArrayElements", ...externalState],
    writes: ["TypedArrayElements", ...externalState],
    implementation: b.hostCall,
  }),
  // It lists the own keys of the holder and asks first `except` and then the holder for the property under each: no getter of either runs. Of each function that the holder has for a value it reads `length`, and those without parameters it calls on the receiver. Of an object that such a call answers it asks whether it has @@iterator.
  // The list holds keys of the holder and, behind each, the function that the holder has under it: no function but those.
  b.static(cpp("BunCompiledModules.cpp", "jsFunctionCallOwnFunctionsWithoutParameters"), {
    args: { holder: b.object, except: b.object, receiver: b.any.optional },
    returns: b.instance("Array").fresh.dense,
    capability: "js",
    throws: true,
    uses: {
      holder: [
        b.runs("OwnKeys"),
        b.runsOnContents(b.named("length")),
        b.memberCalled([b.everyOwnValue], {
          times: "Repeatedly",
          this: b.operand("receiver"),
          args: [],
          result: "AskedWhetherIterable",
        }),
        b.createdIn(b.union(b.string, b.symbol), b.resultSlot("element")),
        b.contentsStoredIn(b.resultSlot("element")),
      ],
      except: b.ownPropertyTraps,
      receiver: b.inspected,
    },
    implementation: b.hostCall,
  }),
  // It lists the own keys of the source and asks first the target, then the source and then `replacements` for the property under each: no getter of any runs. What the target lacks is defined on it as it stands on the source, a value with the value that `replacements` has under the key.
  b.static(cpp("BunCompiledModules.cpp", "jsFunctionDefineMissingProperties"), {
    ...operandCodeOnly,
    args: { target: b.object, source: b.object, replacements: b.union(b.object, b.undefined) },
    returns: b.undefined,
    runsUnseenCode: false,
    uses: {
      target: [b.definedFrom("source"), b.definedFrom("replacements"), ...b.ownPropertyTraps],
      source: b.inspected,
      replacements: b.inspected,
    },
    reads: ["ObjectFields", "ShapeWords", "OrderWords", "NamedProperties", "Elements", "ArrayStorage"],
    writes: ["MemberGuards"],
    implementation: b.hostCall,
  }),
  // It keeps the function. Whoever looks under the symbol with a key that is a value calls it first, on the object that has a field under the symbol.
  b.static(cpp("BunCompiledModules.cpp", "jsFunctionPrepareHoldersBeforeLookupsUnder"), {
    args: { symbol: b.symbol, prepare: b.callable },
    returns: b.undefined,
    capability: "none",
    marks: ["RegistersPreparationOfHolders"],
    uses: {
      symbol: b.inspected,
      prepare: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "Later",
          this: b.any,
          args: [],
          result: "Ignored",
        }),
      ],
    },
    writes: externalState,
    implementation: b.hostCall,
  }),
  // It keeps the function. The process object calls it when the process or the worker starts to exit: inside process.exit() and process.reallyExit(), and when nothing is left to do.
  b.static(cpp("BunProcess.cpp", "jsFunctionRunWhenProcessExits"), {
    // It refuses nothing: what is no object is as good as nothing.
    args: { run: b.any },
    returns: b.undefined,
    capability: "none",
    uses: {
      run: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "PerEvent",
          this: b.undefined,
          args: [],
          result: "Ignored",
        }),
      ],
    },
    writes: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("BunProcess.cpp", "jsFunctionGetEnvUnlessOfProcess"), {
    args: { name: b.string },
    returns: b.union(b.string, b.null, b.undefined),
    capability: "js",
    throws: true,
    implementation: b.hostCall,
  }),
  // It asks what stands above `process`. Unless that is Object.prototype, or has the operand above it already, the operand goes above it: from then on whoever climbs from `process` or
  // from a native emitter comes by the operand. `process` is the object of the realm, whatever the global of that name holds. Code runs only where a program has laid a proxy above `process`.
  b.static(cpp("BunProcess.cpp", "jsFunctionMakeProcessInheritFrom"), {
    // It refuses nothing: what is no object goes nowhere.
    args: { prototype: b.any.optional, processIfReachable: b.any.optional },
    returns: b.undefined,
    capability: "js",
    // It compares the first operand with what stands above `process` and makes it a link: it reads no member of it, calls nothing of it and hands it to nobody.
    // Whoever walks up from `process` later, this function at its next call among them, walks on from the operand.
    uses: {
      prototype: [b.storedIn(b.nativeCell(linkAboveNativeEmitterCell)), b.runs("PrototypeChain")],
      processIfReachable: [b.retained],
    },
    marks: ["LaysOperandAbovePrototype"],
    implementation: b.hostCall,
  }),
  b.static(cpp("JSEventTarget.cpp", "jsEventTargetGetEventListenersCount"), {
    ...operandCodeOnly,
    args: { target: b.any.optional, type: b.any.optional },
    returns: b.union(b.f64, b.undefined),
    uses: { target: b.inspected, type: converted },
    reads: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("JSEventTargetNode.cpp", "jsFunctionEventTargetGetMaxListeners"), {
    args: { target: b.any.optional },
    returns: b.union(b.f64, b.undefined),
    capability: "none",
    uses: { target: b.inspected },
    reads: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("JSEventTargetNode.cpp", "jsFunctionEventTargetSetMaxListeners"), {
    args: { target: b.any.optional, count: b.any.optional },
    returns: b.undefined,
    capability: "none",
    uses: { target: b.inspected, count: b.inspected },
    writes: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("JSEventTargetNode.cpp", "jsFunctionCallAbortListener"), {
    ...operandCodeOnly,
    args: { signal: b.any.optional, listener: b.any.optional },
    returns: b.undefined,
    uses: {
      signal: [...retainedByNativeCode, b.storedIn(b.nativeCell(targetsOfEventsCell))],
      listener: [
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "Once",
          this: b.undefined,
          args: [b.instance("Event")],
          result: "Ignored",
        }),
      ],
    },
    implementation: b.hostCall,
  }),
  // It keeps three functions of node:domain. What reports an uncaught exception asks the second whether a domain takes it, and hands it to the first. The third gets unhandled rejections.
  b.static(cpp("BunProcess.cpp", "jsFunctionSetDomainErrorHandler"), {
    args: { handler: b.any.optional, wouldClaim: b.any.optional, rejectionHandler: b.any.optional },
    returns: b.undefined,
    capability: "none",
    uses: {
      handler: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "PerEvent",
          this: b.any,
          args: [b.any, b.bool],
          result: "Tested",
        }),
      ],
      wouldClaim: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "PerEvent",
          this: b.any,
          args: [b.bool],
          result: "Tested",
        }),
      ],
      rejectionHandler: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "PerEvent",
          this: b.any,
          args: [b.any],
          result: "Tested",
        }),
      ],
    },
    writes: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("BunProcess.cpp", "jsFunctionAbortsOnUncaughtException"), {
    args: {},
    returns: b.bool,
    capability: "none",
    reads: externalState,
    implementation: b.hostCall,
  }),
  // It keeps the function. In an executable that was compiled ahead of time, what reports an uncaught exception calls it, and what emits `beforeExit`.
  b.static(cpp("NodeAsyncHooks.cpp", "jsSetAsyncHooksSink"), {
    args: { sink: b.any },
    returns: b.bool,
    capability: "none",
    uses: {
      sink: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "PerEvent",
          this: b.undefined,
          args: [b.any, b.any, b.any],
          result: "Tested",
        }),
      ],
    },
    writes: externalState,
    implementation: b.hostCall,
  }),
  // It holds the function weakly (the module that sets it keeps it alive), or lets go of the realm's one when it gets undefined. On a later tick the function is called once for each collection: with the start, the duration, and whether it was full and forced.
  b.static(cpp("GCPerformanceEntries.cpp", "jsFunctionSetGCPerformanceEntryListener"), {
    args: { listener: b.union(b.callable, b.undefined) },
    returns: b.undefined,
    capability: "none",
    uses: {
      listener: [
        b.retained,
        b.called({
          afterwards: "TouchesOnlyWhatRowNames",
          times: "PerEvent",
          this: b.undefined,
          args: [b.f64, b.f64, b.bool, b.bool],
          result: "Ignored",
        }),
      ],
    },
    writes: externalState,
    implementation: b.hostCall,
  }),
  b.static(cpp("NodeAsyncHooks.cpp", "jsSetAsyncHooksEnabled"), {
    args: { enabled: b.any },
    returns: b.undefined,
    capability: "none",
    uses: { enabled: b.inspected },
    writes: externalState,
    implementation: b.hostCall,
  }),
  // Answers the handle of the native source that the stream holds, if it has one that nothing has read from.
  b.static(cpp("streams/BunStreamConsumers.cpp", "jsFunctionTransferToNativeReadableStream"), {
    args: { stream: b.any.optional },
    returns: b.any,
    capability: "heap",
    uses: { stream: b.retainedByNativeCode },
    writes: externalState,
    implementation: b.hostCall,
  }),

  b.static(cpp("ModuleGraph.cpp", "jsFunctionIsFrameOfStoppedModuleGraph"), looksForModuleGraph(b.bool, b.inspected)),
  // The graph need not be one that this program has made: where the programs of a test run share a realm, the library is in one and
  // `new Bun.ModuleGraph()` in another. So the answer is an object whoever reads Bun.ModuleGraph.
  b.static(
    cpp("ModuleGraph.cpp", "jsFunctionModuleGraphOfFrame"),
    looksForModuleGraph(b.union(b.object, b.undefined), [
      b.createdIn(b.object, b.nativeCell(moduleGraphsCell)),
      b.returnedFrom(moduleGraphsCell),
    ]),
  ),
  // The frame it answers is the operand or one below it: one that native code has made, or the copy of one that node:async_hooks has made.
  b.static(
    cpp("ModuleGraph.cpp", "jsFunctionModuleGraphFrameOfFrame"),
    looksForModuleGraph(b.union(b.object, b.undefined), [
      b.returned,
      b.reachableValuesStoredIn(b.result),
      b.returnedFrom(framesOfModuleGraphsCell),
    ]),
  ),

  // What Bun.jest answers. It has no feature: the `require` that gets its names at run time calls it, and such a name keeps nothing.
  b.static(cpp("JSCommonJSModule.cpp", "jsFunctionRequireTestModule"), {
    args: { filename: b.any.optional },
    returns: b.union(b.builtin("bun:test"), b.object),
    capability: "js",
    throws: true,
    uses: { filename: converted },
    implementation: b.hostCall,
  }),
  b.static(cpp("NodeTLS.cpp", "getBundledRootCertificates"), listsCertificates),
  b.static(cpp("NodeTLS.cpp", "getExtraCACertificates"), listsCertificates),
  b.static(cpp("NodeTLS.cpp", "getOpenSSLDefaultCertificates"), listsCertificates),
  b.static(cpp("NodeTLS.cpp", "getSystemCACertificates"), listsCertificates),
  // The value under the name that fits best, of a Map that is walked without its iterator.
  b.static(cpp("NodeTLS.cpp", "selectServerName"), [
    {
      args: { names: b.instance("Map"), servername: b.any.optional },
      returns: b.union(b.slot("names", "value"), b.undefined),
      capability: "heap",
      throws: true,
      uses: { names: [b.readsContents()], servername: b.inspected },
      implementation: b.hostCall,
    },
    {
      args: { names: b.any.optional, servername: b.any.optional },
      returns: b.undefined,
      capability: "none",
      uses: { names: b.inspected, servername: b.inspected },
      implementation: b.hostCall,
    },
  ]),
);
