// From Bun's src/js/node/v8 by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_NOT_BUILDING_SNAPSHOT, $arrayPush, $isTypedArrayView, $natives } = require("internal/node-natives");
var kept_stream, kept_os, kept_internal_bun_serialization_buffers, kept_worker_threads, kept_fs;
var { hideFromStack, throwNotImplemented } = require("internal/bun/shared"), { validateString, validateOneOf } = require("internal/bun/validators"), { isDataView, isAnyArrayBuffer } = require("util/types"), jsc = require("bun:jsc"), {
  isStringOneByteRepresentation,
  startGCProfiler,
  stopGCProfiler,
  discardGCProfiler
} = $natives.createNodeV8Binding, setNewContextsHaveGC = $natives.jsFunctionSetNewContextsHaveGC, DateNow = Date.now, ObjectGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor, Uint8ArrayCtor = Uint8Array, BufferAllocUnsafe = Buffer.allocUnsafe, TypedArrayProto = Object.getPrototypeOf(Uint8ArrayCtor.prototype), TypedArrayPrototypeGetBuffer = ObjectGetOwnPropertyDescriptor(TypedArrayProto, "buffer").get, TypedArrayPrototypeGetByteOffset = ObjectGetOwnPropertyDescriptor(TypedArrayProto, "byteOffset").get, TypedArrayPrototypeGetByteLength = ObjectGetOwnPropertyDescriptor(TypedArrayProto, "byteLength").get, TypedArrayPrototypeSet = TypedArrayProto.set, DataViewPrototypeGetBuffer = ObjectGetOwnPropertyDescriptor(DataView.prototype, "buffer").get, DataViewPrototypeGetByteOffset = ObjectGetOwnPropertyDescriptor(DataView.prototype, "byteOffset").get, DataViewPrototypeGetByteLength = ObjectGetOwnPropertyDescriptor(DataView.prototype, "byteLength").get, Uint8ArrayPrototypeSubarray = Uint8ArrayCtor.prototype.subarray;
function notimpl(message) {
  throwNotImplemented("node:v8 " + message);
}

class Deserializer {
  constructor() {
    notimpl("Deserializer");
  }
}

class Serializer {
  constructor() {
    notimpl("Serializer");
  }
}

class DefaultDeserializer extends Deserializer {
}

class DefaultSerializer extends Serializer {
}
function gcHeapSnapshot(used, capacity, external) {
  let available = capacity > used ? capacity - used : 0;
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
      usedGlobalHandlesSize: 0
    },
    heapSpaceStatistics: [
      {
        spaceName: "heap",
        spaceSize: capacity,
        spaceUsedSize: used,
        spaceAvailableSize: available,
        physicalSpaceSize: capacity
      }
    ]
  };
}
var kGCProfilerSession = Symbol("kGCProfilerSession"), kGCProfilerStartTime = Symbol("kGCProfilerStartTime"), gcProfilerRegistry;

class GCProfiler {
  constructor() {
    this[kGCProfilerSession] = null, this[kGCProfilerStartTime] = 0;
  }
  start() {
    if (this[kGCProfilerSession] !== null)
      return;
    this[kGCProfilerStartTime] = DateNow();
    let id = startGCProfiler();
    this[kGCProfilerSession] = id, (gcProfilerRegistry ??= new FinalizationRegistry(discardGCProfiler)).register(this, id, this);
  }
  stop() {
    let session = this[kGCProfilerSession];
    if (session === null)
      return;
    this[kGCProfilerSession] = null, gcProfilerRegistry.unregister(this);
    let events = stopGCProfiler(session), statistics = [];
    for (let i = 0;i < events.length; i++) {
      let event = events[i];
      $arrayPush(statistics, {
        gcType: event.isFullCollection ? "MarkSweepCompact" : "Scavenge",
        cost: event.cost,
        beforeGC: gcHeapSnapshot(event.usedBefore, event.capacityBefore, event.externalBefore),
        afterGC: gcHeapSnapshot(event.usedAfter, event.capacityAfter, event.externalAfter)
      });
    }
    return {
      version: 1,
      startTime: this[kGCProfilerStartTime],
      endTime: DateNow(),
      statistics
    };
  }
  [Symbol.dispose]() {
    this.stop();
  }
}
var versionTagFlags = "", versionTag;
function cachedDataVersionTag() {
  return versionTag ??= Bun.hash.crc32(`bun ${Bun.version}-${Bun.revision}${versionTagFlags}`), versionTag;
}
var HeapSnapshotReadable_;
function getHeapSnapshot() {
  if (!HeapSnapshotReadable_) {
    let Readable = ((kept_stream ??= require.toKeep("stream")) ?? require("stream")).Readable;

    class HeapSnapshotReadable extends Readable {
      constructor() {
        super();
        this.push(Bun.generateHeapSnapshot("v8")), this.push(null);
      }
    }
    HeapSnapshotReadable_ = HeapSnapshotReadable;
  }
  return new HeapSnapshotReadable_;
}
var totalmem_ = -1;
function totalmem() {
  if (totalmem_ === -1)
    totalmem_ = ((kept_os ??= require.toKeep("os")) ?? require("os")).totalmem();
  return totalmem_;
}
function getHeapStatistics() {
  let stats = jsc.heapStats(), memory = jsc.memoryUsage();
  return {
    total_heap_size: stats.heapSize,
    total_heap_size_executable: stats.heapSize >> 1,
    total_physical_size: memory.peak,
    total_available_size: totalmem() - stats.heapSize,
    used_heap_size: stats.heapSize,
    total_allocated_bytes: stats.heapCapacity,
    heap_size_limit: Math.min(memory.peak * 10, totalmem()),
    malloced_memory: stats.heapSize,
    peak_malloced_memory: memory.peak,
    does_zap_garbage: 0,
    number_of_native_contexts: stats.globalObjectCount,
    number_of_detached_contexts: 0,
    total_global_handles_size: 8192,
    used_global_handles_size: 2208,
    external_memory: stats.extraMemorySize
  };
}
var kHeapSpaces = [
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
  "trusted_large_object_space"
];
function getHeapSpaceStatistics() {
  let stats = jsc.heapStats(), spaces = [];
  for (let i = 0;i < kHeapSpaces.length; i++) {
    let space_name = kHeapSpaces[i], isHeap = space_name === "old_space", used = isHeap ? stats.heapSize : 0, size = isHeap ? stats.heapCapacity : 0;
    $arrayPush(spaces, {
      space_name,
      space_size: size,
      space_used_size: used,
      space_available_size: size > used ? size - used : 0,
      physical_space_size: size
    });
  }
  return spaces;
}
function getHeapCodeStatistics() {
  return {
    code_and_metadata_size: 0,
    bytecode_and_metadata_size: 0,
    external_script_source_size: 0,
    cpu_profiler_metadata_size: 0
  };
}
function setFlagsFromString(flags) {
  validateString(flags, "flags"), versionTagFlags += ` ${flags}`, versionTag = void 0;
  for (let flag of flags.replaceAll("_", "-").split(/\s+/))
    if (flag === "--expose-gc")
      setNewContextsHaveGC(!0);
    else if (flag === "--no-expose-gc" || flag === "--noexpose-gc")
      setNewContextsHaveGC(!1);
}
function getCppHeapStatistics(type = "detailed") {
  return validateOneOf(type, "type", ["brief", "detailed"]), {
    committed_size_bytes: 0,
    resident_size_bytes: 0,
    used_size_bytes: 0,
    space_statistics: [],
    type_names: [],
    detail_level: type
  };
}
var kBufferEnvelopeMagic = [255, 66, 85, 78, 1];
function hasBufferEnvelopeMagic(view) {
  if (TypedArrayPrototypeGetByteLength.call(view) < kBufferEnvelopeMagic.length)
    return !1;
  for (let i = 0;i < kBufferEnvelopeMagic.length; i++)
    if (view[i] !== kBufferEnvelopeMagic[i])
      return !1;
  return !0;
}
function deserialize(value) {
  let view;
  if ($isTypedArrayView(value))
    view = new Uint8ArrayCtor(TypedArrayPrototypeGetBuffer.call(value), TypedArrayPrototypeGetByteOffset.call(value), TypedArrayPrototypeGetByteLength.call(value));
  else if (isDataView(value))
    view = new Uint8ArrayCtor(DataViewPrototypeGetBuffer.call(value), DataViewPrototypeGetByteOffset.call(value), DataViewPrototypeGetByteLength.call(value));
  else if (isAnyArrayBuffer(value))
    view = new Uint8ArrayCtor(value);
  else
    return jsc.deserialize(value);
  if (hasBufferEnvelopeMagic(view)) {
    let envelope = jsc.deserialize(Uint8ArrayPrototypeSubarray.call(view, kBufferEnvelopeMagic.length));
    return ((kept_internal_bun_serialization_buffers ??= require.toKeep("internal/bun/serialization_buffers")) ?? require("internal/bun/serialization_buffers")).restoreBuffers(envelope);
  }
  return jsc.deserialize(value);
}
function takeCoverage() {
  notimpl("takeCoverage");
}
function stopCoverage() {
  notimpl("stopCoverage");
}
function serialize(arg1) {
  let tagged = ((kept_internal_bun_serialization_buffers ??= require.toKeep("internal/bun/serialization_buffers")) ?? require("internal/bun/serialization_buffers")).tagBuffers(arg1);
  if (tagged === null)
    return jsc.serialize(arg1, { binaryType: "nodebuffer" });
  let payload = jsc.serialize(tagged, { binaryType: "nodebuffer" }), framed = BufferAllocUnsafe(kBufferEnvelopeMagic.length + TypedArrayPrototypeGetByteLength.call(payload));
  for (let i = 0;i < kBufferEnvelopeMagic.length; i++)
    framed[i] = kBufferEnvelopeMagic[i];
  return TypedArrayPrototypeSet.call(framed, payload, kBufferEnvelopeMagic.length), framed;
}
function getDefaultHeapSnapshotPath() {
  let date = /* @__PURE__ */ new Date, thread_id = ((kept_worker_threads ??= require.toKeep("worker_threads")) ?? require("worker_threads")).threadId, yyyy = date.getFullYear(), mm = date.getMonth().toString().padStart(2, "0"), dd = date.getDate().toString().padStart(2, "0"), hh = date.getHours().toString().padStart(2, "0"), MM = date.getMinutes().toString().padStart(2, "0"), ss = date.getSeconds().toString().padStart(2, "0");
  return `Heap-${yyyy}${mm}${dd}-${hh}${MM}${ss}-${process.pid}-${thread_id}.heapsnapshot`;
}
function writeHeapSnapshot(path, _options) {
  if (path !== void 0) {
    if (typeof path !== "string")
      throw $ERR_INVALID_ARG_TYPE("path", "string", path);
    if (!path)
      throw $ERR_INVALID_ARG_VALUE("path", path, "must be a non-empty string");
  } else
    path = getDefaultHeapSnapshotPath();
  return ((kept_fs ??= require.toKeep("fs")) ?? require("fs")).writeFileSync(path, Bun.generateHeapSnapshot("v8"), "utf-8"), path;
}
function setHeapSnapshotNearHeapLimit() {
  notimpl("setHeapSnapshotNearHeapLimit");
}
function throwNotBuildingSnapshot() {
  throw $ERR_NOT_BUILDING_SNAPSHOT("Operation cannot be invoked when not building startup snapshot");
}
var promiseHooks = {
  createHook: () => {
    notimpl("createHook");
  },
  onInit: () => {
    notimpl("onInit");
  },
  onBefore: () => {
    notimpl("onBefore");
  },
  onAfter: () => {
    notimpl("onAfter");
  },
  onSettled: () => {
    notimpl("onSettled");
  }
}, startupSnapshot = {
  addDeserializeCallback: throwNotBuildingSnapshot,
  addSerializeCallback: throwNotBuildingSnapshot,
  setDeserializeMainFunction: throwNotBuildingSnapshot,
  isBuildingSnapshot: () => !1
}, in_default = {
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
  promiseHooks,
  startupSnapshot,
  Deserializer,
  Serializer,
  DefaultDeserializer,
  DefaultSerializer
};
hideFromStack(notimpl, throwNotBuildingSnapshot, cachedDataVersionTag, getHeapSnapshot, getHeapStatistics, getHeapSpaceStatistics, getHeapCodeStatistics, getCppHeapStatistics, setFlagsFromString, deserialize, takeCoverage, stopCoverage, serialize, writeHeapSnapshot, setHeapSnapshotNearHeapLimit, Deserializer, Serializer, DefaultDeserializer, DefaultSerializer);
module.exports = in_default;
