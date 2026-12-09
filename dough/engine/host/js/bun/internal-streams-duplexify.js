// From Bun's src/js/internal/streams/duplexify by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_RETURN_VALUE, $inheritsBlob, $makeAbortError } = require("internal/node-natives");
var {
  isReadable,
  isWritable,
  isIterable,
  isNodeStream,
  isReadableNodeStream,
  isWritableNodeStream,
  isDuplexNodeStream,
  isReadableStream,
  isWritableStream
} = require("internal/bun/streams/utils"), eos = require("internal/bun/streams/end-of-stream"), { destroyer } = require("internal/bun/streams/destroy"), Duplex = require("internal/bun/streams/duplex"), Readable = require("internal/bun/streams/readable"), Writable = require("internal/bun/streams/writable"), from = require("internal/bun/streams/from"), PromiseWithResolvers = Promise.withResolvers.bind(Promise);

class Duplexify extends Duplex {
  constructor(options) {
    super(options);
    if (options?.readable === !1)
      this._readableState.readable = !1, this._readableState.ended = !0, this._readableState.endEmitted = !0;
    if (options?.writable === !1)
      this._writableState.writable = !1, this._writableState.ending = !0, this._writableState.ended = !0, this._writableState.finished = !0;
  }
}
function duplexify(body, name) {
  if (isDuplexNodeStream(body))
    return body;
  if (isReadableNodeStream(body))
    return _duplexify({ readable: body });
  if (isWritableNodeStream(body))
    return _duplexify({ writable: body });
  if (isNodeStream(body))
    return _duplexify({ writable: !1, readable: !1 });
  if (isReadableStream(body))
    return _duplexify({ readable: Readable.fromWeb(body) });
  if (isWritableStream(body))
    return _duplexify({ writable: Writable.fromWeb(body) });
  if (typeof body === "function") {
    let { value, write, final, destroy } = fromAsyncGen(body);
    if (isDuplexNodeStream(value))
      return value;
    if (isIterable(value))
      return from(Duplexify, value, {
        objectMode: !0,
        write,
        final,
        destroy
      });
    let then = value?.then;
    if (typeof then === "function") {
      let d, promise = then.call(value, (val) => {
        if (val != null)
          throw $ERR_INVALID_RETURN_VALUE("nully", "body", val);
      }, (err) => {
        destroyer(d, err);
      });
      return d = new Duplexify({
        objectMode: !0,
        readable: !1,
        write,
        final(cb) {
          final(async () => {
            try {
              await promise, process.nextTick(cb, null);
            } catch (err) {
              process.nextTick(cb, err);
            }
          });
        },
        destroy
      });
    }
    throw $ERR_INVALID_RETURN_VALUE("Iterable, AsyncIterable or AsyncFunction", name, value);
  }
  if ($inheritsBlob(body))
    return duplexify(body.arrayBuffer());
  if (isIterable(body))
    return from(Duplexify, body, {
      objectMode: !0,
      writable: !1
    });
  if (isReadableStream(body?.readable) && isWritableStream(body?.writable))
    return Duplexify.fromWeb(body);
  if (typeof body?.writable === "object" || typeof body?.readable === "object") {
    let readable = body?.readable ? isReadableNodeStream(body?.readable) ? body?.readable : duplexify(body.readable) : void 0, writable = body?.writable ? isWritableNodeStream(body?.writable) ? body?.writable : duplexify(body.writable) : void 0;
    return _duplexify({ readable, writable });
  }
  let then = body?.then;
  if (typeof then === "function") {
    let d;
    return then.call(body, (val) => {
      if (val != null)
        d.push(val);
      d.push(null);
    }, (err) => {
      destroyer(d, err);
    }), d = new Duplexify({
      objectMode: !0,
      writable: !1,
      read() {}
    });
  }
  throw $ERR_INVALID_ARG_TYPE(name, [
    "Blob",
    "ReadableStream",
    "WritableStream",
    "Stream",
    "Iterable",
    "AsyncIterable",
    "Function",
    "{ readable, writable } pair",
    "Promise"
  ], body);
}
function fromAsyncGen(fn) {
  let {
    promise,
    resolve
  } = PromiseWithResolvers(), ac = new AbortController, signal = ac.signal;
  return {
    value: fn(async function* () {
      while (!0) {
        let _promise = promise;
        promise = null;
        let { chunk, done, cb } = await _promise;
        if (process.nextTick(cb), done)
          return;
        if (signal.aborted)
          throw $makeAbortError(void 0, { cause: signal.reason });
        ({ promise, resolve } = PromiseWithResolvers()), yield chunk;
      }
    }(), { signal }),
    write(chunk, encoding, cb) {
      let _resolve = resolve;
      resolve = null, _resolve({ chunk, done: !1, cb });
    },
    final(cb) {
      let _resolve = resolve;
      resolve = null, _resolve({ done: !0, cb });
    },
    destroy(err, cb) {
      if (ac.abort(err), resolve !== null) {
        let _resolve = resolve;
        resolve = null, _resolve({ __proto__: null, done: !0, cb() {} });
      }
      cb(err);
    }
  };
}
function _duplexify(pair) {
  let r = pair.readable && typeof pair.readable.read !== "function" ? Readable.wrap(pair.readable) : pair.readable, w = pair.writable, readable = !!isReadable(r), writable = !!isWritable(w), ondrain, onfinish, onreadable, onclose, d;
  function onfinished(err) {
    let cb = onclose;
    if (onclose = null, cb)
      cb(err);
    else if (err)
      d.destroy(err);
  }
  if (d = new Duplexify({
    readableObjectMode: !!r?.readableObjectMode,
    writableObjectMode: !!w?.writableObjectMode,
    readable,
    writable
  }), writable)
    eos(w, (err) => {
      if (writable = !1, err)
        destroyer(r, err);
      onfinished(err);
    }), d._write = function(chunk, encoding, callback) {
      if (w.write(chunk, encoding))
        callback();
      else
        ondrain = callback;
    }, d._final = function(callback) {
      w.end(), onfinish = callback;
    }, w.on("drain", function() {
      if (ondrain) {
        let cb = ondrain;
        ondrain = null, cb();
      }
    }), w.on("finish", function() {
      if (onfinish) {
        let cb = onfinish;
        onfinish = null, cb();
      }
    });
  if (readable)
    eos(r, (err) => {
      if (readable = !1, err)
        destroyer(w, err);
      onfinished(err);
    }), r.on("readable", function() {
      if (onreadable) {
        let cb = onreadable;
        onreadable = null, cb();
      }
    }), r.on("end", function() {
      d.push(null);
    }), d._read = function() {
      while (!0) {
        let buf = r.read();
        if (buf === null) {
          onreadable = d._read;
          return;
        }
        if (!d.push(buf))
          return;
      }
    };
  return d._destroy = function(err, callback) {
    if (!err && onclose !== null)
      err = $makeAbortError();
    if (onreadable = null, ondrain = null, onfinish = null, onclose === null)
      callback(err);
    else
      onclose = callback, destroyer(w, err), destroyer(r, err);
  }, d;
}
var in_default = duplexify;
module.exports = in_default;
