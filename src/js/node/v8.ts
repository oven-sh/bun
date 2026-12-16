// Hardcoded module "node:v8"

// This is a stub! None of this is actually implemented yet.
const { cpuProfiler, hideFromStack, throwNotImplemented, kEmptyObject } = require("internal/shared");
const {
  getValidatedFsPath,
  validateBoolean,
  validateFunction,
  validateNumber,
  validateObject,
  validateOneOf,
  validateString,
} = require("internal/validators");
const { isDataView, isAnyArrayBuffer, isUint8Array } = require("node:util/types");
interface GCEvent {
  isFullCollection: boolean;
  cost: number;
  usedBefore: number;
  capacityBefore: number;
  externalBefore: number;
  usedAfter: number;
  capacityAfter: number;
  externalAfter: number;
}

const {
  isStringOneByteRepresentation,
  startGCProfiler,
  stopGCProfiler,
  discardGCProfiler,
  queryObjects: findObjectsWithPrototype,
  heapSnapshotFilename,
}: {
  isStringOneByteRepresentation(content: string): boolean;
  /** The session's id. */
  startGCProfiler(): number;
  stopGCProfiler(session: number): GCEvent[];
  discardGCProfiler(session: number): void;
  queryObjects(prototype: unknown): object[];
  heapSnapshotFilename(): string;
} = $cpp("NodeV8.cpp", "Bun::createNodeV8Binding");

const setNewContextsHaveGC = $newCppFunction("NodeVM.cpp", "jsFunctionSetNewContextsHaveGC", 1);

const writeHeapSnapshotsNearHeapLimit = $newCppFunction("NodeV8.cpp", "jsFunctionSetHeapSnapshotNearHeapLimit", 2);
const writeHeapProfilesNearHeapLimit = $newCppFunction("NodeV8.cpp", "jsFunctionSetHeapProfileNearHeapLimit", 2);
const generateHeapSnapshotWithNumericValues = $newCppFunction(
  "NodeV8.cpp",
  "jsFunctionGenerateHeapSnapshotWithNumericValues",
  0,
);
/** Under --max-old-space-size or resourceLimits, `old` and `young` are what counts toward the limit. Else `limit` and `young` are 0. */
const getHeapSizes: () => Record<
  "limit" | "old" | "oldCapacity" | "young" | "capacity" | "external" | "contexts",
  number
> = $newCppFunction("NodeV8.cpp", "jsFunctionGetHeapSizes", 0);

const DateNow = Date.now;
const ObjectGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const Uint8ArrayCtor = Uint8Array;
const TypedArrayProto = Object.getPrototypeOf(Uint8ArrayCtor.prototype);
type ViewGetter<T> = (this: ArrayBufferView) => T;
const TypedArrayPrototypeGetBuffer: ViewGetter<ArrayBufferLike> = ObjectGetOwnPropertyDescriptor(
  TypedArrayProto,
  "buffer",
)!.get!;
const TypedArrayPrototypeGetByteOffset: ViewGetter<number> = ObjectGetOwnPropertyDescriptor(
  TypedArrayProto,
  "byteOffset",
)!.get!;
const TypedArrayPrototypeGetByteLength: ViewGetter<number> = ObjectGetOwnPropertyDescriptor(
  TypedArrayProto,
  "byteLength",
)!.get!;
const DataViewPrototypeGetBuffer: ViewGetter<ArrayBufferLike> = ObjectGetOwnPropertyDescriptor(
  DataView.prototype,
  "buffer",
)!.get!;
const DataViewPrototypeGetByteOffset: ViewGetter<number> = ObjectGetOwnPropertyDescriptor(
  DataView.prototype,
  "byteOffset",
)!.get!;
const DataViewPrototypeGetByteLength: ViewGetter<number> = ObjectGetOwnPropertyDescriptor(
  DataView.prototype,
  "byteLength",
)!.get!;
const Uint8ArrayPrototypeSubarray = Uint8ArrayCtor.prototype.subarray;

function notimpl(message) {
  throwNotImplemented("node:v8 " + message);
}

const {
  DefaultDeserializer,
  DefaultSerializer,
  Deserializer,
  Serializer,
  deserialize: deserializeV8,
  serialize: serializeV8,
} = require("internal/v8/serdes");

// JSC manages one undivided heap, so a record carries a single space instead
// of V8's thirteen, and counters JSC does not track are reported as 0 rather
// than invented.
function gcHeapSnapshot(used, capacity, external) {
  const available = capacity > used ? capacity - used : 0;
  return {
    heapStatistics: {
      totalHeapSize: capacity,
      totalHeapSizeExecutable: 0,
      totalPhysicalSize: capacity,
      totalAvailableSize: available,
      usedHeapSize: used,
      heapSizeLimit: 0,
      mallocedMemory: 0,
      peakMallocedMemory: 0,
      externalMemory: external,
      totalGlobalHandlesSize: 0,
      usedGlobalHandlesSize: 0,
    },
    heapSpaceStatistics: [
      {
        spaceName: "heap",
        spaceSize: capacity,
        spaceUsedSize: used,
        spaceAvailableSize: available,
        physicalSpaceSize: capacity,
      },
    ],
  };
}

const kGCProfilerSession = Symbol("kGCProfilerSession");
const kGCProfilerStartTime = Symbol("kGCProfilerStartTime");

// A profiler that is started and then dropped without stop() would otherwise
// leave its native session open for the life of the VM; the registry releases
// it when the wrapper is collected, matching node's BaseObject finalizer.
let gcProfilerRegistry: FinalizationRegistry<number> | undefined;

class GCProfiler {
  constructor() {
    this[kGCProfilerSession] = null;
    this[kGCProfilerStartTime] = 0;
  }

  start() {
    if (this[kGCProfilerSession] !== null) return;
    this[kGCProfilerStartTime] = DateNow();
    const id = startGCProfiler();
    this[kGCProfilerSession] = id;
    (gcProfilerRegistry ??= new FinalizationRegistry(discardGCProfiler)).register(this, id, this);
  }

  stop() {
    const session = this[kGCProfilerSession];
    if (session === null) return undefined;
    this[kGCProfilerSession] = null;
    gcProfilerRegistry!.unregister(this);

    const events = stopGCProfiler(session);
    const statistics = [];
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      $arrayPush(statistics, {
        // A JavaScriptCore eden collection only scans newly allocated objects,
        // and a full collection sweeps the whole heap, so they line up with
        // V8's minor and major collection types.
        gcType: event.isFullCollection ? "MarkSweepCompact" : "Scavenge",
        cost: event.cost,
        beforeGC: gcHeapSnapshot(event.usedBefore, event.capacityBefore, event.externalBefore),
        afterGC: gcHeapSnapshot(event.usedAfter, event.capacityAfter, event.externalAfter),
      });
    }

    return {
      version: 1,
      startTime: this[kGCProfilerStartTime],
      endTime: DateNow(),
      statistics,
    };
  }

  [Symbol.dispose]() {
    this.stop();
  }
}

// Node derives this tag from the V8 version, command-line flags, and CPU
// features; Bun mirrors that with its own version plus the flags recorded by
// setFlagsFromString, so the tag is stable until the flags change.
let versionTagFlags = "";
let versionTag: number | undefined;
function cachedDataVersionTag() {
  versionTag ??= Bun.hash.crc32(`bun ${Bun.version}-${Bun.revision}${versionTagFlags}`);
  return versionTag;
}
var HeapSnapshotReadable_: (new (snapshot: string) => $Node.Readable) | undefined;
function getHeapSnapshot(options?) {
  const generate = getHeapSnapshotGenerator(options);
  if (!HeapSnapshotReadable_) {
    const Readable = require("node:stream").Readable;
    class HeapSnapshotReadable extends Readable {
      constructor(snapshot: string) {
        super();
        this.push(snapshot);
        this.push(null);
      }
    }
    HeapSnapshotReadable_ = HeapSnapshotReadable;
  }

  return new HeapSnapshotReadable_(generate());
}

let totalmem_ = -1;

function totalmem() {
  if (totalmem_ === -1) {
    totalmem_ = require("node:os").totalmem();
  }
  return totalmem_;
}

function getHeapStatistics() {
  const sizes = getHeapSizes();
  const memory = require("bun:jsc").memoryUsage();
  const used = sizes.old + sizes.young;

  // These numbers need to be plausible, even if incorrect
  // From npm's codebase:
  //
  // > static #heapLimit = Math.floor(getHeapStatistics().heap_size_limit)
  //
  return {
    total_heap_size: used,
    total_heap_size_executable: used >> 1,
    total_physical_size: memory.peak,
    total_available_size: Math.max((sizes.limit || totalmem()) - used, 0),
    used_heap_size: used,
    total_allocated_bytes: sizes.capacity,
    heap_size_limit: sizes.limit || Math.min(memory.peak * 10, totalmem()),
    malloced_memory: used,
    peak_malloced_memory: memory.peak,

    // -- Copied from Node:
    does_zap_garbage: 0,
    number_of_native_contexts: sizes.contexts,
    number_of_detached_contexts: 0,
    total_global_handles_size: 8192,
    used_global_handles_size: 2208,
    // ---- End of copied from Node

    external_memory: sizes.external,
  };
}
// V8 divides its heap into fixed spaces; JSC manages one undivided heap, so
// the JSC totals are reported under "old_space" and the other V8 space names
// exist for shape compatibility.
const kHeapSpaces = [
  "read_only_space",
  "new_space",
  "old_space",
  "code_space",
  "shared_space",
  "trusted_space",
  "new_large_object_space",
  "large_object_space",
  "code_large_object_space",
  "shared_large_object_space",
  "shared_trusted_space",
  "shared_trusted_large_object_space",
  "trusted_large_object_space",
];
function getHeapSpaceStatistics() {
  const sizes = getHeapSizes();
  const spaces = [];
  for (let i = 0; i < kHeapSpaces.length; i++) {
    const space_name = kHeapSpaces[i];
    const isHeap = space_name === "old_space";
    const young = space_name === "new_space" ? sizes.young : 0;
    const used = isHeap ? sizes.old : young;
    const size = isHeap ? sizes.oldCapacity : young;
    $arrayPush(spaces, {
      space_name,
      space_size: size,
      space_used_size: used,
      space_available_size: size > used ? size - used : 0,
      physical_space_size: size,
    });
  }
  return spaces;
}
// JSC does not expose a per-category code size breakdown; report zeros rather
// than invented numbers, like node does for counters V8 is not tracking
// (e.g. cpu_profiler_metadata_size).
function getHeapCodeStatistics() {
  return {
    code_and_metadata_size: 0,
    bytecode_and_metadata_size: 0,
    external_script_source_size: 0,
    cpu_profiler_metadata_size: 0,
  };
}
function setFlagsFromString(flags) {
  validateString(flags, "flags");
  // V8 flags have no JSC equivalent; record them so cachedDataVersionTag
  // changes like node's does, and otherwise ignore them.
  versionTagFlags += ` ${flags}`;
  versionTag = undefined;

  // Except this one: `vm.runInNewContext("gc")` right after it is how a program gets gc() without a command-line flag.
  for (const flag of flags.replaceAll("_", "-").split(/\s+/)) {
    if (flag === "--expose-gc") setNewContextsHaveGC(true);
    else if (flag === "--no-expose-gc" || flag === "--noexpose-gc") setNewContextsHaveGC(false);
  }
}
// Bun has no cppgc (Oilpan) C++ heap, so the statistics are always empty;
// this matches node's shape with nothing allocated through cppgc.
function getCppHeapStatistics(type = "detailed") {
  validateOneOf(type, "type", ["brief", "detailed"]);
  return {
    committed_size_bytes: 0,
    resident_size_bytes: 0,
    used_size_bytes: 0,
    space_statistics: [],
    type_names: [],
    detail_level: type,
  };
}
// Not the native function itself: among the operands of hideFromStack() it would have all of them compiled by `--aot`.
function serialize(value) {
  return serializeV8(value);
}

// Earlier versions of serialize() wrote the format of bun:jsc, which never starts with 0xFF, and
// MAGIC + version + that format of [value, buffers] where there were Buffers.
const kBufferEnvelopeMagic = [0xff, 0x42, 0x55, 0x4e, 0x01]; // 0xFF "BUN" v1

function hasBufferEnvelopeMagic(view: Uint8Array) {
  // In-bounds integer-indexed reads on a typed array never consult the
  // prototype chain, so the indexing is tamper-proof as-is.
  if (TypedArrayPrototypeGetByteLength.$call(view) < kBufferEnvelopeMagic.length) return false;
  for (let i = 0; i < kBufferEnvelopeMagic.length; i++) {
    if (view[i] !== kBufferEnvelopeMagic[i]) return false;
  }
  return true;
}

function deserialize(value) {
  // What serialize() returns needs no second view.
  if (isUint8Array(value) && value[0] === 0xff && value[1] !== kBufferEnvelopeMagic[1]) return deserializeV8(value);
  let view: Uint8Array;
  if ($isTypedArrayView(value)) {
    view = new Uint8ArrayCtor(
      TypedArrayPrototypeGetBuffer.$call(value),
      TypedArrayPrototypeGetByteOffset.$call(value),
      TypedArrayPrototypeGetByteLength.$call(value),
    );
  } else if (isDataView(value)) {
    // $isTypedArrayView excludes DataView, whose accessors live on its own
    // prototype rather than %TypedArray%.prototype.
    view = new Uint8ArrayCtor(
      DataViewPrototypeGetBuffer.$call(value),
      DataViewPrototypeGetByteOffset.$call(value),
      DataViewPrototypeGetByteLength.$call(value),
    );
  } else if (isAnyArrayBuffer(value)) {
    view = new Uint8ArrayCtor(value);
  } else {
    return deserializeV8(value);
  }
  if (hasBufferEnvelopeMagic(view)) {
    const envelope = require("bun:jsc").deserialize(
      Uint8ArrayPrototypeSubarray.$call(view, kBufferEnvelopeMagic.length),
    );
    return require("internal/serialization_buffers").restoreBuffers(envelope);
  }
  if (view[0] === 0xff) return deserializeV8(view);
  return require("bun:jsc").deserialize(value as ArrayBuffer);
}
function takeCoverage() {
  require("internal/shared").v8Coverage.take?.();
}
function stopCoverage() {
  require("internal/shared").v8Coverage.stop?.();
}

// The options select details that only V8 includes in a snapshot.
function getHeapSnapshotGenerator(options = kEmptyObject): () => string {
  validateObject(options, "options");
  const { exposeInternals = false, exposeNumericValues = false } = options;
  validateBoolean(exposeInternals, "options.exposeInternals");
  validateBoolean(exposeNumericValues, "options.exposeNumericValues");
  return exposeNumericValues ? generateHeapSnapshotWithNumericValues : () => Bun.generateHeapSnapshot("v8");
}

function writeHeapSnapshot(path?, options?) {
  if (path !== undefined) path = getValidatedFsPath(path, "path");
  else if (!IS_COMPILED_AHEAD_OF_TIME) require("internal/process/permission").check("fs.write", process.cwd());
  const generate = getHeapSnapshotGenerator(options);
  path ??= heapSnapshotFilename();

  require("node:fs").writeFileSync(path, generate(), "utf-8");

  return path;
}
function checkDiagnosticDirectory() {
  if (IS_COMPILED_AHEAD_OF_TIME) return;
  const directory = require("internal/options").getOptionValue("--diagnostic-dir") || process.cwd();
  require("internal/process/permission").check("fs.write", directory);
  return directory;
}
function setHeapSnapshotNearHeapLimit(limit) {
  require("internal/validators").validateUint32(limit, "limit", true);
  writeHeapSnapshotsNearHeapLimit(limit, checkDiagnosticDirectory());
}
function setHeapProfileNearHeapLimit(limit) {
  require("internal/validators").validateUint32(limit, "limit", true);
  writeHeapProfilesNearHeapLimit(limit, checkDiagnosticDirectory());
}

const startCPUProfiler = $newCppFunction("JSInspectorProfiler.cpp", "jsFunction_startCPUProfiler", 0);
const stopCPUProfiler = $newCppFunction("JSInspectorProfiler.cpp", "jsFunction_stopCPUProfiler", 0);
const setCPUSamplingInterval = $newCppFunction("JSInspectorProfiler.cpp", "jsFunction_setCPUSamplingInterval", 1);
const isCPUProfilerRunning = $newCppFunction("JSInspectorProfiler.cpp", "jsFunction_isCPUProfilerRunning", 0);

class SyncProfileHandle {
  #stop: (() => string) | undefined;

  constructor(stop: () => string) {
    this.#stop = stop;
  }

  stop() {
    const stop = this.#stop;
    this.#stop = undefined;
    return stop?.();
  }

  [Symbol.dispose]() {
    this.stop();
  }
}
class SyncCPUProfileHandle extends SyncProfileHandle {}
class SyncHeapProfileHandle extends SyncProfileHandle {}

function startCpuProfile(options = kEmptyObject) {
  validateObject(options, "options");
  const { sampleInterval, maxBufferSize } = options;
  if (sampleInterval !== undefined) validateNumber(sampleInterval, "options.sampleInterval", 0, 0x7fffffff / 1000);
  if (maxBufferSize !== undefined) validateNumber(maxBufferSize, "options.maxBufferSize", 1, 0xffffffff);
  // JSC has one sampling profiler for each VM.
  if (isCPUProfilerRunning()) throw $ERR_CPU_PROFILE_TOO_MANY("There are too many CPU profiles");
  setCPUSamplingInterval(sampleInterval ? Math.max(Math.floor(sampleInterval * 1000), 1) : 1000);
  startCPUProfiler();
  cpuProfiler.isUsedByNodeV8 = true;
  return new SyncCPUProfileHandle(() => {
    cpuProfiler.isUsedByNodeV8 = false;
    return stopCPUProfiler();
  });
}

function startHeapProfile(options?) {
  const { startSampling, stopSampling, normalizeHeapProfileOptions } = require("internal/v8/heap_profile");
  const { sampleInterval, stackDepth } = normalizeHeapProfileOptions(options);
  if (!startSampling(sampleInterval, stackDepth)) {
    throw $ERR_HEAP_PROFILE_HAVE_BEEN_STARTED("Heap profile has been started");
  }
  return new SyncHeapProfileHandle(stopSampling);
}

function queryObjects(ctor, options = kEmptyObject) {
  validateFunction(ctor, "constructor");
  validateObject(options, "options");
  const format = options.format || "count";
  if (format !== "count" && format !== "summary") {
    throw $ERR_INVALID_ARG_VALUE("options.format", format);
  }
  require("internal/shared").emitExperimentalWarning("v8.queryObjects()");
  const objects = findObjectsWithPrototype(ctor.prototype);
  if (format === "count") return objects.length;
  const { inspect } = require("node:util");
  return objects.map(object => inspect(object, { depth: 0 }));
}

const isBuildingSnapshot: () => boolean = $newCppFunction("StartupSnapshot.cpp", "jsFunctionIsBuildingSnapshot", 0);
// Loaded by native code, so that no compiled program holds it.
const loadBuilder: () => typeof import("internal/v8/startup_snapshot").default = $newCppFunction(
  "StartupSnapshot.cpp",
  "jsFunctionLoadSnapshotBuilder",
  0,
);
function getBuilder() {
  if (!isBuildingSnapshot()) {
    throw $ERR_NOT_BUILDING_SNAPSHOT("Operation cannot be invoked when not building startup snapshot");
  }
  return loadBuilder();
}

const promiseHooks = require("internal/promise_hooks"),
  startupSnapshot = {
    addDeserializeCallback(callback, data) {
      getBuilder().addDeserializeCallback(callback, data);
    },
    addSerializeCallback(callback, data) {
      getBuilder().addSerializeCallback(callback, data);
    },
    setDeserializeMainFunction(callback, data) {
      getBuilder().setDeserializeMainFunction(callback, data);
    },
    isBuildingSnapshot,
  };

export default {
  cachedDataVersionTag,
  GCProfiler,
  isStringOneByteRepresentation,
  getHeapSnapshot,
  getHeapStatistics,
  getHeapSpaceStatistics,
  getHeapCodeStatistics,
  getCppHeapStatistics,
  setFlagsFromString,
  deserialize,
  takeCoverage,
  stopCoverage,
  serialize,
  writeHeapSnapshot,
  setHeapSnapshotNearHeapLimit,
  setHeapProfileNearHeapLimit,
  startCpuProfile,
  startHeapProfile,
  queryObjects,
  promiseHooks,
  startupSnapshot,
  Deserializer,
  Serializer,
  DefaultDeserializer,
  DefaultSerializer,
};

hideFromStack(
  notimpl,
  getBuilder,
  cachedDataVersionTag,
  getHeapSnapshot,
  getHeapStatistics,
  getHeapSpaceStatistics,
  getHeapCodeStatistics,
  getCppHeapStatistics,
  setFlagsFromString,
  deserialize,
  takeCoverage,
  stopCoverage,
  serialize,
  writeHeapSnapshot,
  setHeapSnapshotNearHeapLimit,
  setHeapProfileNearHeapLimit,
  startCpuProfile,
  startHeapProfile,
  queryObjects,
);
