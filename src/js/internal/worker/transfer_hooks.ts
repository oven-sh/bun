// What structured_clone/transferable.rs calls for the objects of internal/worker/js_transferable.
const {
  kClone,
  kDeserialize,
  kTransfer,
  kTransferList,
  kOwnedDescriptor,
  kOwnedSocket,
} = require("internal/worker/js_transferable");
require("internal/worker/transfer_streams");

function load(id: string) {
  switch (id) {
    case "internal/abort_controller":
      return require("internal/abort_controller");
    case "internal/fs/promises":
      return require("node:fs").promises.$data;
    case "internal/webstreams/readablestream":
      return require("internal/webstreams/readablestream");
    case "internal/webstreams/transformstream":
      return require("internal/webstreams/transformstream");
    case "internal/webstreams/writablestream":
      return require("internal/webstreams/writablestream");
    case "net":
      return require("node:net");
  }
  throw new TypeError(`Missing internal module '${id}'`);
}

function serializeWithMethod(object, method) {
  const result = $isCallable(method) ? method.$call(object) : undefined;
  if (!$isObject(result)) throw new DOMException("Cannot clone object of unsupported type.", "DataCloneError");
  const socket = result[kOwnedSocket];
  return {
    data: result.data,
    deserializeInfo: result.deserializeInfo,
    descriptor: socket ?? result[kOwnedDescriptor],
    isSocket: socket !== undefined,
  };
}

export default {
  transferList(object) {
    const method = object[kTransferList];
    return $isCallable(method) ? method.$call(object) : undefined;
  },
  transfer(object) {
    return serializeWithMethod(object, object[kTransfer]);
  },
  clone(object) {
    return serializeWithMethod(object, object[kClone]);
  },
  create(deserializeInfo: string) {
    const { 0: id, 1: name } = deserializeInfo.split(":", 2);
    const Constructor = load(id)[name];
    // FileHandle gets the method with its first instance.
    const object = typeof Constructor === "function" ? new Constructor() : undefined;
    if (typeof object?.[kDeserialize] !== "function") throw new Error(`Unknown deserialize spec ${deserializeInfo}`);
    return object;
  },
  deserialize(object, data) {
    const method = object[kDeserialize];
    if ($isCallable(method)) method.$call(object, data);
  },
};
