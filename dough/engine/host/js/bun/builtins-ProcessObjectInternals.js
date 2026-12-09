// From Bun's src/js/builtins/ProcessObjectInternals by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $natives, $private } = require("internal/node-natives");
function getStdioWriteStream(process2, fd, isTTY, fdType) {
  let stream;
  if (isTTY)
    stream = new (require("tty")).WriteStream(fd), stream.readable = !0, process2.on("SIGWINCH", () => {
      stream._refreshSize();
    }), stream._type = "tty";
  else if (stream = new (require("fs")).WriteStream(null, { autoClose: !1, fd, [$private.fastPath]: !0 }), stream.readable = !1, stream._type = "fs", fdType === 1 /* pipe */ || fdType === 2 /* socket */)
    stream[Symbol.asyncIterator] = function() {
      return async function* () {}();
    };
  else
    stream._writableState.autoDestroy = !0;
  if (fd === 1 || fd === 2)
    stream.destroySoon = stream.destroy, stream._destroy = function(err, cb) {
      if (cb(err), this._undestroy(), !this._writableState.emitClose)
        process2.nextTick(() => {
          this.emit("close");
        });
    };
  if (stream._isStdio = !0, stream.fd = fd, isTTY || fdType !== 0 /* file */) {
    let setStdioBlocking = $natives.setStdioBlocking, hasRef = !0;
    stream._handle = {
      fd,
      setBlocking: (blocking) => setStdioBlocking(fd, !!blocking),
      ref: () => void (hasRef = !0),
      unref: () => void (hasRef = !1),
      hasRef: () => hasRef
    };
  }
  let underlyingSink = stream[require("internal/bun/fs/streams").kWriteStreamFastPath];
  return [stream, underlyingSink];
}
function getNodeWorkerStdioStream(process2, fd, ports) {
  let stdio = require("internal/bun/worker/stdio");
  if (fd === 0)
    return ports.stdin ? stdio.makePortReadable(ports.stdin, !0) : stdio.makeEndedReadable();
  let stream = stdio.makePortWritable(fd === 1 ? ports.stdout : ports.stderr);
  return process2.on("exit", stream[stdio.kFlushSync]), stream;
}
function getStdinStream(process2, fd, isTTY, fdType) {
  let native = Bun.stdin.stream(), source = binding.streams().internals.sourceOf(native);
  var reader;
  let needsInternalReadRefresh = !1, forceUnref = !1;
  function own() {
    if (stream_reachedEof)
      return;
    if (reader ??= native.getReader(), source.updateRef(forceUnref ? !1 : !0), needsInternalReadRefresh)
      needsInternalReadRefresh = !1, internalRead(stream);
  }
  function disown(wasHeldByAnotherReader = !reader && native.locked) {
    if (reader || wasHeldByAnotherReader || !native.locked)
      source?.setFlowing?.(!1);
    if (wasHeldByAnotherReader)
      source?.updateRef?.(!1);
    if (reader)
      reader.releaseLock(), reader = void 0, source?.updateRef?.(!forceUnref);
  }
  let stream = new (isTTY ? require("tty").ReadStream : (require("fs")).ReadStream)(null, { fd, autoClose: !1 }), originalOn = stream.on, stream_destroyed = !1, stream_reachedEof = !1;
  if (stream.addListener = stream.on = function(event, listener) {
    if (event === "readable")
      own();
    return originalOn.call(this, event, listener);
  }, stream.fd = fd, stream._destroy = function(err, cb) {
    cb(err);
  }, isTTY || fdType !== 0 /* file */)
    stream.ref = function() {
      return forceUnref = !1, own(), this;
    }, stream.unref = function() {
      return forceUnref = !0, source?.updateRef?.(!1), this;
    };
  let originalPause = stream.pause;
  stream.pause = function() {
    return originalPause.call(this);
  };
  let originalResume = stream.resume;
  stream.resume = function() {
    return own(), originalResume.call(this);
  };
  let originalRead = stream.read;
  stream.read = function(size) {
    let ret = originalRead.call(this, size);
    if (size !== 0 && reader === void 0 && !stream_destroyed)
      own();
    return ret;
  };
  function rethrowUncaught(err) {
    throw err;
  }
  async function internalRead(stream) {
    let readerForThisRead = reader, value;
    try {
      ({ value } = await readerForThisRead.read());
    } catch (err) {
      if (readerForThisRead !== reader) {
        triggerRead.call(stream, void 0);
        return;
      }
      stream.destroy(err);
      return;
    }
    try {
      if (value)
        stream.push(value);
      else
        stream_reachedEof = !0, disown(), stream.push(null);
    } catch (err) {
      if (value)
        triggerRead.call(stream, void 0);
      process2.nextTick(rethrowUncaught, err);
    }
  }
  function triggerRead(_size) {
    if (reader)
      internalRead(this);
    else
      needsInternalReadRefresh = !0;
  }
  return stream._read = triggerRead, stream.on("resume", () => {
    if (stream.isPaused())
      return;
    if (stream_reachedEof)
      return;
    own(), stream._undestroy(), stream_destroyed = !1;
  }), stream._readableState.reading = !1, stream.on("pause", () => {
    let wasHeldByAnotherReader = !reader && native.locked;
    process2.nextTick(() => {
      if (!stream.readableFlowing)
        stream._readableState.reading = !1, disown(wasHeldByAnotherReader);
    });
  }), stream.on("end", () => {
    if (!stream_destroyed)
      stream_destroyed = !0, process2.nextTick(() => {
        stream.destroy();
      });
  }), stream.on("close", () => {
    if (!stream_destroyed)
      stream_destroyed = !0, process2.nextTick(() => {
        stream.destroy(), disown();
      });
  }), stream;
}
function getChannel() {
  let EventEmitter = require("events"), setRef = $natives.setRef;
  return new class Control extends EventEmitter {
    constructor() {
      super();
    }
    ref() {
      setRef(!0);
    }
    unref() {
      setRef(!1);
    }
  };
}
function rawDebug() {
  let { formatWithOptions } = require("util"), { writeSync } = require("fs"), { EOL } = require("os");
  try {
    writeSync(2, formatWithOptions({}, ...arguments) + EOL);
  } catch {}
}
function createOnWarning(processObject, redirectPath, disabledArr, writeWarning) {
  let disabled = disabledArr && disabledArr.length ? new Set(disabledArr) : null, traceWarningHelperShown = !1;
  function writeOut(message) {
    if (redirectPath) {
      writeWarning(message + `
`, redirectPath);
      return;
    }
    let { stderr } = processObject, onConsoleError = require("internal/bun/shared").builtinChannel("console.error");
    if (onConsoleError.hasSubscribers) {
      let args = [message];
      onConsoleError.publish(args), message = require("internal/bun/util/inspect").format.apply(void 0, args);
    }
    stderr.write(message + `
`);
  }
  return function onWarning(warning) {
    if (!(warning instanceof Error))
      return;
    let name = warning.name || "Warning", isDeprecation = name === "DeprecationWarning";
    if (isDeprecation && processObject.noDeprecation)
      return;
    let code = warning.code;
    if (disabled && (disabled.has(name) || code && disabled.has(code)))
      return;
    let trace = processObject.traceProcessWarnings || isDeprecation && processObject.traceDeprecation, msg = `(node:${processObject.pid}) `;
    if (code)
      msg += `[${code}] `;
    if (trace && warning.stack)
      msg += warning.stack;
    else {
      let s = typeof warning.toString === "function" ? warning.toString() : `${name}: ${warning.message}`;
      msg += s;
    }
    let detail = warning.detail;
    if (typeof detail === "string")
      msg += `
${detail}`;
    if (!trace && !traceWarningHelperShown) {
      traceWarningHelperShown = !0;
      let argv0 = processObject.argv0 || "node", program = typeof argv0 !== "string" ? require("path").basename(argv0) : ((path) => /([^/]*)\/*$/.exec(path)[1])(argv0);
      msg += `
(Use \`${program} --trace-warnings ...\` to show where the warning was created)`;
    }
    writeOut(msg);
  };
}
function loadEnvFile(path) {
  if (path === void 0)
    path = ".env";
  else {
    let { validateString } = require("internal/bun/validators");
    validateString(path, "path");
  }
  let content = require("fs").readFileSync(path, "utf8"), parsed = require("util").parseEnv(content), env = process.env;
  for (let key of Object.keys(parsed))
    if (env[key] === void 0)
      env[key] = parsed[key];
}
function createProcessFinalization(process2) {
  let entries = [], installed = !1;
  function validateRef(obj) {
    if (obj === null || typeof obj !== "object" && typeof obj !== "function")
      throw $ERR_INVALID_ARG_TYPE("obj", "object", obj);
  }
  function runFinalization(event) {
    let toRun = [];
    entries = entries.filter((e) => {
      if (e.evt !== event)
        return !0;
      return toRun.push(e), !1;
    });
    for (let entry of toRun) {
      let obj = entry.ref.deref();
      if (obj !== void 0)
        entry.fn(obj, event);
    }
  }
  function ensureInstalled() {
    if (installed)
      return;
    installed = !0, process2.on("exit", () => runFinalization("exit")), process2.on("beforeExit", () => runFinalization("beforeExit"));
  }
  function registerWithEvent(ref, fn, evt) {
    validateRef(ref), ensureInstalled(), entries.push({ ref: new WeakRef(ref), fn, evt });
  }
  return {
    register(ref, fn) {
      registerWithEvent(ref, fn, "exit");
    },
    registerBeforeExit(ref, fn) {
      registerWithEvent(ref, fn, "beforeExit");
    },
    unregister(ref) {
      validateRef(ref), entries = entries.filter((entry) => {
        let target = entry.ref.deref();
        return target !== void 0 && target !== ref;
      });
    }
  };
}
function buildAllowedNodeEnvironmentFlags() {
  let canonical = [
    "--conditions",
    "--diagnostic-dir",
    "--disable-warning",
    "--dns-result-order",
    "--enable-source-maps",
    "--import",
    "--inspect",
    "--inspect-brk",
    "--inspect-port",
    "--max-http-header-size",
    "--no-addons",
    "--no-deprecation",
    "--no-warnings",
    "--pending-deprecation",
    "--perf-basic-prof",
    "--perf-basic-prof-only-functions",
    "--perf-prof",
    "--perf-prof-unwinding-info",
    "--preserve-symlinks",
    "--preserve-symlinks-main",
    "--redirect-warnings",
    "--require",
    "-r",
    "--stack-trace-limit",
    "--throw-deprecation",
    "--title",
    "--trace-deprecation",
    "--trace-warnings",
    "--use-bundled-ca",
    "--use-openssl-ca",
    "--use-system-ca",
    "--zero-fill-buffers"
  ], canonicalSet = new Set(canonical);

  class NodeEnvironmentFlagsSet extends Set {
    add() {
      return this;
    }
    delete() {
      return !1;
    }
    clear() {}
    has(key) {
      if (typeof key === "string") {
        if (key = key.replaceAll("_", "-"), /^--?[^-]/.test(key))
          return key = key.replace(/=.*$/, ""), canonicalSet.has(key);
        if (!key.startsWith("-")) {
          if (canonicalSet.has(`--${key}`))
            return !0;
          return canonicalSet.has(`-${key}`);
        }
      }
      return !1;
    }
    forEach(callback, thisArg) {
      for (let flag of canonical)
        callback.call(thisArg, flag, flag, this);
    }
    get size() {
      return canonicalSet.size;
    }
    *[Symbol.iterator]() {
      yield* canonical;
    }
    *values() {
      yield* canonical;
    }
    *keys() {
      yield* canonical;
    }
    *entries() {
      for (let flag of canonical)
        yield [flag, flag];
    }
  }
  return Object.freeze(NodeEnvironmentFlagsSet.prototype.constructor), Object.freeze(NodeEnvironmentFlagsSet.prototype), Object.freeze(new NodeEnvironmentFlagsSet);
}
module.exports = {
  buildAllowedNodeEnvironmentFlags,
  createOnWarning,
  createProcessFinalization,
  getChannel,
  getNodeWorkerStdioStream,
  getStdinStream,
  getStdioWriteStream,
  loadEnvFile,
  rawDebug
};

// From src/js/builtins/ProcessObjectInternals.ts:
/*
 * Copyright Joyent, Inc. and other Node contributors.
 * Copyright 2023 Codeblog Corp. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
