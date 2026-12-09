// From Bun's src/js/internal/streams/add-abort-signal by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $makeAbortError, $webStreamControllerError } = require("internal/node-natives");
var { isNodeStream, isWebStream, kControllerErrorFunction } = require("internal/bun/streams/utils"), eos = require("internal/bun/streams/end-of-stream"), SymbolDispose = Symbol.dispose, addAbortListener, validateAbortSignal = (signal, name) => {
  if (typeof signal !== "object" || !("aborted" in signal))
    throw $ERR_INVALID_ARG_TYPE(name, "AbortSignal", signal);
};
function addAbortSignal(signal, stream) {
  if (validateAbortSignal(signal, "signal"), !isNodeStream(stream) && !isWebStream(stream))
    throw $ERR_INVALID_ARG_TYPE("stream", ["ReadableStream", "WritableStream", "Stream"], stream);
  return addAbortSignalNoValidate(signal, stream);
}
function addAbortSignalNoValidate(signal, stream) {
  if (typeof signal !== "object" || !("aborted" in signal))
    return stream;
  let onAbort = isNodeStream(stream) ? () => {
    stream.destroy($makeAbortError(void 0, { cause: signal.reason }));
  } : () => {
    let error = $makeAbortError(void 0, { cause: signal.reason });
    if (stream[kControllerErrorFunction] !== void 0)
      stream[kControllerErrorFunction](error);
    else
      $webStreamControllerError(stream, error);
  };
  if (signal.aborted)
    onAbort();
  else {
    addAbortListener ??= require("internal/bun/abort_listener").addAbortListener;
    let disposable = addAbortListener(signal, onAbort);
    eos(stream, disposable[SymbolDispose]);
  }
  return stream;
}
var in_default = {
  addAbortSignal,
  addAbortSignalNoValidate
};
module.exports = in_default;
