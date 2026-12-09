// From Bun's src/js/internal/worker/stdio by tools/port-node.ts
"use strict";
var kFlushSync = Symbol("kFlushSync");
function makePortReadable(port, incrementsPortRef, receiveMessageOnPort) {
  let ended = !1, startedReading = !1;
  function onMessage(event) {
    let payload = event.data;
    if (payload === null) {
      if (ended === !1)
        ended = !0, stream.push(null);
      port.removeEventListener("message", onMessage);
    } else if (ended === !1)
      for (let i = 0;i < payload.length; i++)
        stream.push(Buffer.from(payload[i]));
  }
  let stream = new (require("internal/bun/streams/readable"))({
    read() {
      if (startedReading === !1 && incrementsPortRef)
        startedReading = !0, port.ref();
      if (ended === !1)
        port.postMessage(!0);
    }
  });
  return port.addEventListener("message", onMessage), port.unref(), stream.on("close", () => {
    if (ended = !0, port.removeEventListener("message", onMessage), startedReading && incrementsPortRef)
      startedReading = !1, port.unref();
  }), stream.endFromOwner = function() {
    try {
      let entry;
      while (ended === !1 && (entry = receiveMessageOnPort?.(port)) !== void 0)
        onMessage({ data: entry.message });
    } finally {
      if (ended === !1)
        ended = !0, stream.push(null), port.removeEventListener("message", onMessage);
    }
  }, stream;
}
function makePortWritable(port) {
  let Writable = require("internal/bun/streams/writable"), pendingWriteCallback = null;
  function onAck() {
    let cb = pendingWriteCallback;
    if (cb !== null)
      pendingWriteCallback = null, port.unref(), cb();
  }
  port.addEventListener("message", onAck), port.unref();
  let stream = new Writable({
    decodeStrings: !1,
    writev(chunks, cb) {
      let payload = Array(chunks.length);
      for (let i = 0;i < chunks.length; i++) {
        let { chunk, encoding } = chunks[i];
        payload[i] = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
      }
      if (port.postMessage(payload), process._exiting)
        cb();
      else
        pendingWriteCallback = cb, port.ref();
    },
    final(cb) {
      port.postMessage(null), cb();
    },
    destroy(err, cb) {
      let pending = pendingWriteCallback;
      if (pending !== null)
        pendingWriteCallback = null, port.unref(), pending(err);
      port.removeEventListener("message", onAck), cb(err);
    }
  });
  return stream[kFlushSync] = onAck, stream;
}
function makeEndedReadable() {
  return new (require("internal/bun/streams/readable"))({
    read() {
      this.push(null);
    }
  });
}
var in_default = {
  kFlushSync,
  makePortReadable,
  makePortWritable,
  makeEndedReadable
};
module.exports = in_default;
