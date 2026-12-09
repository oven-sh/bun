// From Bun's src/js/internal/serialization_buffers by tools/port-node.ts
"use strict";
const { $arrayPush, $isJSArray, $isMap, $isSet, $isTypedArrayView } = require("internal/node-natives");
var { Buffer } = require("buffer"), { isUint8Array } = require("util/types"), { prototype: BufferPrototype, isBuffer } = Buffer, { keys: ObjectKeys, getOwnPropertyDescriptor: ObjectGetOwnPropertyDescriptor, setPrototypeOf: ObjectSetPrototypeOf } = Object, ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, SafeSet = Set;
function tagBuffers(value) {
  let buffers = null, visited = null, stack = [value];
  while (stack.length !== 0) {
    let current = stack[stack.length - 1];
    if (stack.length--, current === null || typeof current !== "object")
      continue;
    if (visited ??= new SafeSet, visited.has(current))
      continue;
    if (visited.add(current), $isTypedArrayView(current)) {
      if (isBuffer(current))
        $arrayPush(buffers ??= [], current);
      continue;
    }
    if ($isMap(current)) {
      current.forEach((entry, key) => {
        $arrayPush(stack, key), $arrayPush(stack, entry);
      });
      continue;
    }
    if ($isSet(current)) {
      current.forEach((entry) => $arrayPush(stack, entry));
      continue;
    }
    let keys = ObjectKeys(current);
    for (let i = 0;i < keys.length; i++) {
      let desc = ObjectGetOwnPropertyDescriptor(current, keys[i]);
      if (desc && ObjectPrototypeHasOwnProperty.call(desc, "value"))
        $arrayPush(stack, desc.value);
    }
  }
  return buffers === null ? null : [value, buffers];
}
function restoreBuffers(envelope) {
  if (!$isJSArray(envelope) || envelope.length !== 2 || !$isJSArray(envelope[1]))
    throw Error("failed to parse serialized buffer envelope");
  let buffers = envelope[1];
  for (let i = 0;i < buffers.length; i++)
    if (!isUint8Array(buffers[i]))
      throw Error("failed to parse serialized buffer envelope");
  for (let i = 0;i < buffers.length; i++)
    ObjectSetPrototypeOf(buffers[i], BufferPrototype);
  return envelope[0];
}
var in_default = { tagBuffers, restoreBuffers };
module.exports = in_default;

// From src/js/internal/serialization_buffers.ts:
// Buffer tagging for JSC-serialized transports (advanced IPC, node:v8). JSC has no host-object hook,
// so we ship a [value, buffers] envelope (identity-aliased) and restore Buffer prototypes on receive.
// Node ref: https://github.com/nodejs/node/blob/main/lib/internal/child_process/serialization.js
