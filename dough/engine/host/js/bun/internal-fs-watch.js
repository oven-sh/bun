// From Bun's src/js/internal/fs/watch by tools/port-node.ts
"use strict";
const { $ERR_INTERNAL_ASSERTION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $isArray } = require("internal/node-natives");
var EventEmitter = require("events"), { basename } = require("path"), fs = binding.fs();
function makeGlobMatcher(glob) {
  return function matchGlob(filename) {
    return glob.match(filename);
  };
}
function makeGlobOrBasenameMatcher(glob) {
  return function matchGlobOrBasename(filename) {
    return glob.match(filename) || glob.match(basename(filename));
  };
}
function makeRegexMatcher(matcher) {
  return function matchRegex(filename) {
    return matcher.exec(filename) !== null;
  };
}
function createIgnoreMatcher(ignore) {
  if (ignore == null)
    return null;
  let matchers = $isArray(ignore) ? ignore : [ignore], compiled = [];
  for (let matcher of matchers)
    if (typeof matcher === "string") {
      if (matcher.length === 0)
        throw $ERR_INVALID_ARG_VALUE("options.ignore", matcher, "must not be empty");
      let glob = new Bun.Glob(matcher);
      if (matcher.includes("/"))
        compiled.push(makeGlobMatcher(glob));
      else
        compiled.push(makeGlobOrBasenameMatcher(glob));
    } else if (matcher instanceof RegExp)
      compiled.push(makeRegexMatcher(matcher));
    else if (typeof matcher === "function")
      compiled.push(matcher);
    else
      throw $ERR_INVALID_ARG_TYPE("options.ignore", ["string", "RegExp", "Function"], matcher);
  return function isIgnored(filename) {
    if (typeof filename !== "string")
      filename = String(filename);
    for (let match of compiled)
      if (match(filename))
        return !0;
    return !1;
  };
}
var kFSWatchStart = Symbol("kFSWatchStart"), closeNativeWatcher, closeNativeWatcherWithoutEvent, dispatchNativeEvent, refNativeWatcher, unrefNativeWatcher, uvErrorMap;
function makeWatchUVException(status, filename) {
  uvErrorMap ??= process.binding("uv").getErrorMap();
  let entry = uvErrorMap.get(status), code = entry ? entry[0] : "UNKNOWN", description = entry ? entry[1] : "unknown error", err = Error(`${code}: ${description}, watch '${filename}'`);
  return err.errno = status, err.code = code, err.syscall = "watch", err.path = filename, err.filename = filename, err;
}

class FSEvent {
  #owner;
  constructor(owner) {
    this.#owner = owner;
  }
  onchange(status, eventType, filename) {
    let owner = this.#owner;
    if (status < 0) {
      closeNativeWatcherWithoutEvent(owner), owner._handle = null, owner.emit("error", makeWatchUVException(status, filename));
      return;
    }
    dispatchNativeEvent(owner, eventType, filename);
  }
  close() {
    closeNativeWatcher(this.#owner);
  }
  ref() {
    refNativeWatcher(this.#owner);
  }
  unref() {
    unrefNativeWatcher(this.#owner);
  }
}
function assertFSEventHandle(handle) {
  if (!(handle instanceof FSEvent))
    throw $ERR_INTERNAL_ASSERTION("handle must be a FSEvent" + require("internal/bun/shared").kInternalAssertionSuffix);
}

class FSWatcher extends EventEmitter {
  #watcher;
  #listener;
  #ignoreMatcher;
  #silentClose = !1;
  _handle;
  constructor(path, options, listener) {
    super();
    if (typeof path !== "string")
      path = require("internal/bun/url").toPathIfFileURL(path);
    else if (path.startsWith("file:"))
      path = Bun.fileURLToPath(path);
    if (typeof options === "function")
      listener = options, options = {};
    else if (typeof options === "string")
      options = { encoding: options };
    if (typeof listener !== "function")
      listener = () => {};
    this.#ignoreMatcher = createIgnoreMatcher(options?.ignore), this.#listener = listener;
    try {
      this.#watcher = fs.watch(path, options || {}, this.#onEvent.bind(this));
    } catch (e) {
      if (e.path = path, e.filename = path, options?.throwIfNoEntry !== void 0 && !options.throwIfNoEntry && e.code === "ENOENT") {
        this._handle = new FSEvent(this);
        return;
      }
      throw e;
    }
    this._handle = new FSEvent(this);
  }
  #onEvent(eventType, filenameOrError, fromAbort = !1) {
    if (eventType === "close") {
      if (this.#silentClose)
        return;
      queueMicrotask(() => {
        this.emit("close", filenameOrError);
      });
      return;
    } else if (eventType === "error") {
      if (fromAbort) {
        if (this.listenerCount("error") === 0)
          return;
      } else if (filenameOrError.code === "EACCES")
        filenameOrError.code = "EPERM";
      this.emit(eventType, filenameOrError);
    } else {
      if (filenameOrError != null && this.#ignoreMatcher?.(filenameOrError))
        return;
      this.emit("change", eventType, filenameOrError), this.#listener(eventType, filenameOrError);
    }
  }
  close() {
    if (this._handle === null)
      return;
    assertFSEventHandle(this._handle), this._handle.close();
  }
  ref() {
    let handle = this._handle;
    if (handle)
      handle.ref();
    return this;
  }
  unref() {
    let handle = this._handle;
    if (handle)
      handle.unref();
    return this;
  }
  start() {}
  [kFSWatchStart]() {
    if (this._handle === null)
      return;
    assertFSEventHandle(this._handle);
  }
  static {
    dispatchNativeEvent = function dispatchNativeEvent(watcher, eventType, filename) {
      if (filename != null && watcher.#ignoreMatcher?.(filename))
        return;
      watcher.emit("change", eventType, filename), watcher.#listener(eventType, filename);
    }, closeNativeWatcher = function closeNativeWatcher(watcher) {
      watcher.#watcher?.close(), watcher.#watcher = null;
    }, closeNativeWatcherWithoutEvent = function closeNativeWatcherWithoutEvent(watcher) {
      watcher.#silentClose = !0, watcher.#watcher?.close(), watcher.#watcher = null;
    }, refNativeWatcher = function refNativeWatcher(watcher) {
      watcher.#watcher?.ref();
    }, unrefNativeWatcher = function unrefNativeWatcher(watcher) {
      watcher.#watcher?.unref();
    };
  }
}
function watch(path, options, listener) {
  return new FSWatcher(path, options, listener);
}
var in_default = { watch, createIgnoreMatcher };
module.exports = in_default;
