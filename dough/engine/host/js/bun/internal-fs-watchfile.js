// From Bun's src/js/internal/fs/watchfile by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE } = require("internal/node-natives");
var EventEmitter = require("events"), AsyncContextFrame = require("internal/bun/async_context_frame"), { getValidatedPath, throwIfNullBytesInFileName } = require("internal/bun/validators"), fs = binding.fs();
function emitStop(self) {
  self.emit("stop");
}

class StatWatcher extends EventEmitter {
  _handle;
  constructor(path, options) {
    super();
    this._handle = fs.watchFile(path, options, this.#onChange.bind(this));
  }
  #onChange(curr, prev) {
    this.emit("change", curr, prev);
  }
  start() {}
  stop() {
    if (!this._handle)
      return;
    process.nextTick(emitStop, this), this._handle.close(), this._handle = null;
  }
  ref() {
    this._handle?.ref();
  }
  unref() {
    this._handle?.unref();
  }
}
var realmStatWatchers = /* @__PURE__ */ new Map, graphStatWatchers = /* @__PURE__ */ new WeakMap;
function statWatchersOfCaller() {
  let graph = AsyncContextFrame.currentGraph();
  if (graph === void 0)
    return realmStatWatchers;
  let watchers = graphStatWatchers.get(graph);
  if (!watchers)
    graphStatWatchers.set(graph, watchers = /* @__PURE__ */ new Map);
  return watchers;
}
function watchFile(filename, options, listener) {
  if (filename = getValidatedPath(filename), typeof options === "function")
    listener = options, options = {};
  if (typeof listener !== "function")
    throw $ERR_INVALID_ARG_TYPE("listener", "function", listener);
  let statWatchers = statWatchersOfCaller();
  var stat = statWatchers.get(filename);
  if (!stat)
    stat = new StatWatcher(filename, options), statWatchers.set(filename, stat);
  return stat.addListener("change", listener), stat;
}
function unwatchFile(filename, listener) {
  filename = getValidatedPath(filename);
  let statWatchers = statWatchersOfCaller();
  var stat = statWatchers.get(filename);
  if (!stat)
    return throwIfNullBytesInFileName(filename);
  if (listener) {
    if (stat.removeListener("change", listener), stat.listenerCount("change") !== 0)
      return;
  } else
    stat.removeAllListeners("change");
  stat.stop(), statWatchers.delete(filename);
}
var in_default = { watchFile, unwatchFile };
module.exports = in_default;
