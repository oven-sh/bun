// Buffer tagging for JSC-serialized transports (advanced IPC, node:v8). JSC has no host-object hook,
// so we ship a [value, buffers] envelope (identity-aliased) and restore Buffer prototypes on receive.
// Node ref: https://github.com/nodejs/node/blob/main/lib/internal/child_process/serialization.js

const { Buffer }: { Buffer: BufferConstructor } = require("node:buffer");
const { isUint8Array } = require("node:util/types");
const BufferPrototype = Buffer.prototype;
const isBuffer = Buffer.isBuffer;
const ObjectSetPrototypeOf = Object.setPrototypeOf;
const findUint8Arrays = $bindgen("StructuredClone.bind.ts", "findUint8Arrays");

/** Returns null when `value` holds no Buffers, else the [value, buffers] envelope. */
function tagBuffers(value: unknown): [unknown, unknown[]] | null {
  const views = findUint8Arrays(value);
  if (views === null) return null;
  const { length } = views;
  let count = 0;
  for (let i = 0; i < length; i++) {
    const view = views[i];
    if (isBuffer(view)) views[count++] = view;
  }
  if (count === 0) return null;
  if (count !== length) views.length = count;
  return [value, views];
}

/**
 * Receive side: restore the Buffer prototype on the envelope's aliased views
 * and hand back the value. The envelope came off a wire or byte blob, so its
 * shape is validated before it is trusted.
 */
function restoreBuffers(envelope: unknown): unknown {
  if (!$isJSArray(envelope) || (envelope as unknown[]).length !== 2 || !$isJSArray((envelope as unknown[])[1])) {
    throw new Error("failed to parse serialized buffer envelope");
  }
  const buffers = (envelope as unknown[])[1] as unknown[];
  // Only a Uint8Array may become a Buffer; the sender tags Buffers and nothing else.
  for (let i = 0; i < buffers.length; i++) {
    if (!isUint8Array(buffers[i])) throw new Error("failed to parse serialized buffer envelope");
  }
  for (let i = 0; i < buffers.length; i++) {
    ObjectSetPrototypeOf(buffers[i], BufferPrototype);
  }
  return (envelope as unknown[])[0];
}

export default { tagBuffers, restoreBuffers };
