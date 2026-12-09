// From Bun's src/js/internal/stream.promises by tools/port-node.ts
"use strict";
var ArrayPrototypePop = Array.prototype.pop, { isIterable, isNodeStream, isWebStream } = require("internal/bun/streams/utils"), { pipelineImpl: pl } = require("internal/bun/streams/pipeline"), { finished } = require("internal/bun/streams/end-of-stream");
function pipeline(...streams) {
  return new Promise((resolve, reject) => {
    let signal, end, lastArg = streams[streams.length - 1];
    if (lastArg && typeof lastArg === "object" && !isNodeStream(lastArg) && !isIterable(lastArg) && !isWebStream(lastArg)) {
      let options = ArrayPrototypePop.call(streams);
      signal = options.signal, end = options.end;
    }
    pl(streams, (err, value) => {
      if (err)
        reject(err);
      else
        resolve(value);
    }, { signal, end });
  });
}
var in_default = {
  finished,
  pipeline
};
module.exports = in_default;
