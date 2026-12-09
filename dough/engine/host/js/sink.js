"use strict";
// Reading from a descriptor that can make us wait.

function bytesOf(chunk) {
  if (typeof chunk === "string" || chunk instanceof String) return Buffer.from(`${chunk}`);
  if (ArrayBuffer.isView(chunk)) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  if (require("internal/types").isAnyArrayBuffer(chunk)) return new Uint8Array(chunk);
  throw binding.coded(new TypeError("write() expects a string, ArrayBufferView, or ArrayBuffer"), chunk == null ? "ERR_STREAM_NULL_VALUES" : "ERR_INVALID_ARG_TYPE");
}

/** Calls `take` with each chunk, then with null or an error. It pauses when that gives false. */
class Reader {
  constructor(handle, take) {
    Object.assign(this, { handle, take });
  }

  resume() {
    this.handle.once(false, () => this.step() && this.resume());
  }

  /** True if more is wanted. */
  step() {
    let chunk;
    try {
      chunk = this.handle.read();
    } catch (e) {
      chunk = e.code === "ECONNRESET" || e.code === "EIO" ? null : e;
    }
    if (chunk === undefined) return true;
    if (chunk instanceof Uint8Array) return this.take(chunk) !== false;
    this.close();
    this.take(chunk);
    return false;
  }

  reference(yes) {
    this.handle.reference(yes);
  }

  close() {
    this.handle.close();
  }
}

module.exports = { Reader, bytesOf };
