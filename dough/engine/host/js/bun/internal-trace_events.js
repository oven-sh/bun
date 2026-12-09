// From Bun's src/js/internal/trace_events by tools/port-node.ts
"use strict";
const { $isArray, $natives } = require("internal/node-natives");
var {
  categoryRefs,
  events,
  now,
  setTid,
  getTid,
  isCategoryGroupEnabled,
  emitEvent,
  emitEventWithArgs
} = require("internal/bun/trace_event_recorder"), categoryBuffers = /* @__PURE__ */ new Map, everEnabled = /* @__PURE__ */ new Set, activated = !1, initialTitle, filePattern = null, nextAsyncId = 2, kPlatformWorkerTid = 2147483647, fileWriteRequested = !1, suppressFsEvents = !1, fsBinding = binding.fs(), rawWriteSync = fsBinding.writeSync.bind(fsBinding), rawReadFileSync = fsBinding.readFileSync.bind(fsBinding), kAsyncHooksCat = "node,node.async_hooks", kFsSyncCat = "node,node.fs,node.fs.sync", kFsAsyncCat = "node,node.fs,node.fs.async", kFsDirAsyncCat = "node,node.fs_dir,node.fs_dir.async", kConsoleCat = "node,node.console", kRejectionsCat = "node,node.promises.rejections", kThreadpoolAsyncCat = "node,node.threadpoolwork,node.threadpoolwork.async", kThreadpoolSyncCat = "node,node.threadpoolwork,node.threadpoolwork.sync", kEnvironmentCat = "node,node.environment", kBootstrapCat = "node,node.bootstrap";
function isTraceCategoryEnabled(category) {
  return categoryRefs.has(category);
}
function enableCategories(categories) {
  fileWriteRequested = !0, enableCategoriesImpl(categories);
}
function enableCategoriesImpl(categories) {
  for (let category of categories) {
    let refs = categoryRefs.get(category);
    if (refs === void 0) {
      categoryRefs.set(category, 1), everEnabled.add(category);
      let buffer = categoryBuffers.get(category);
      if (buffer)
        buffer[0] = 1;
    } else
      categoryRefs.set(category, refs + 1);
  }
  if (categories.length !== 0)
    activate(), installInstrumentation();
}
function disableCategories(categories) {
  for (let category of categories) {
    let refs = categoryRefs.get(category);
    if (refs === void 0)
      continue;
    if (refs <= 1) {
      categoryRefs.delete(category);
      let buffer = categoryBuffers.get(category);
      if (buffer)
        buffer[0] = 0;
    } else
      categoryRefs.set(category, refs - 1);
  }
}
function getEnabledCategories() {
  if (categoryRefs.size === 0)
    return;
  return Array.from(categoryRefs.keys()).join(",");
}
function getCategoryEnabledBuffer(category) {
  let buffer = categoryBuffers.get(category);
  if (!buffer)
    buffer = new Uint8Array(1), buffer[0] = categoryRefs.has(category) ? 1 : 0, categoryBuffers.set(category, buffer);
  return buffer;
}
function trace(phase, cat, name, id, data) {
  if (!isCategoryGroupEnabled(cat))
    return;
  emitEvent(String.fromCharCode(phase), cat, name, id, data);
}
function setFilePattern(pattern) {
  filePattern = pattern;
}
function initFromCli(catString, pattern) {
  if (filePattern = pattern, fileWriteRequested = !0, !Bun.isMainThread)
    setTid(require("worker_threads").threadId + 1);
  let categories = catString.split(",").filter((category) => category.length !== 0);
  enableCategoriesImpl(categories), activate();
}
function activate() {
  if (activated)
    return;
  activated = !0, initialTitle = process.title, process.on("exit", flush), installTimerInstrumentation(), installInstrumentation();
}
var fsInstrumented = !1, consoleInstrumented = !1, rejectionsInstrumented = !1, threadpoolInstrumented = !1;
function installInstrumentation() {
  if (!fsInstrumented && (isCategoryGroupEnabled(kFsSyncCat) || isCategoryGroupEnabled(kFsAsyncCat) || isCategoryGroupEnabled(kFsDirAsyncCat)))
    fsInstrumented = !0, installFsInstrumentation();
  if (!consoleInstrumented && isCategoryGroupEnabled(kConsoleCat))
    consoleInstrumented = !0, installConsoleInstrumentation();
  if (!rejectionsInstrumented && categoryRefs.has("node.promises.rejections"))
    rejectionsInstrumented = !0, installRejectionInstrumentation();
  if (!threadpoolInstrumented && (isCategoryGroupEnabled(kThreadpoolAsyncCat) || isCategoryGroupEnabled(kThreadpoolSyncCat)))
    threadpoolInstrumented = !0, installThreadpoolInstrumentation();
}
function flush() {
  if (!fileWriteRequested)
    return;
  let prevSuppress = suppressFsEvents;
  suppressFsEvents = !0;
  try {
    flushImpl();
  } finally {
    suppressFsEvents = prevSuppress;
  }
}
function flushImpl() {
  let fileName = filePattern ?? "node_trace.${rotation}.log";
  if (fileName = fileName.replaceAll("${pid}", String(process.pid)).replaceAll("${rotation}", "1"), !Bun.isMainThread) {
    try {
      require("fs").writeFileSync(`${fileName}.${process.pid}.${getTid()}.part`, JSON.stringify(events));
    } catch {}
    return;
  }
  if (isCategoryGroupEnabled(kEnvironmentCat)) {
    let names = [
      "Environment",
      "RunAndClearNativeImmediates",
      "CheckImmediate",
      "RunTimers",
      "BeforeExit",
      "RunCleanup",
      "AtExit"
    ];
    for (let name of names)
      emitEvent("b", kEnvironmentCat, name), emitEvent("e", kEnvironmentCat, name);
  }
  if (isCategoryGroupEnabled(kBootstrapCat)) {
    let names = ["nodeStart", "v8Start", "environment", "loopStart", "loopExit", "bootstrapComplete"];
    for (let name of names)
      emitEvent("b", kBootstrapCat, name), emitEvent("e", kBootstrapCat, name);
  }
  if (emitMetadata(), everEnabled.has("v8"))
    events.push({
      pid: process.pid,
      tid: getTid(),
      ts: now(),
      ph: "I",
      cat: "v8",
      name: "V8.GCScavenger",
      args: {}
    });
  mergeWorkerParts(fileName);
  try {
    require("fs").writeFileSync(fileName, JSON.stringify({ traceEvents: events }));
  } catch {}
}
function mergeWorkerParts(fileName) {
  let fs = require("fs"), path = require("path"), dir = path.dirname(fileName), base = path.basename(fileName) + "." + process.pid + ".", names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (let name of names) {
    if (!name.startsWith(base) || !name.endsWith(".part"))
      continue;
    let partPath = path.join(dir, name);
    try {
      let parsed = JSON.parse(fs.readFileSync(partPath, "utf8"));
      if ($isArray(parsed))
        for (let event of parsed)
          events.push(event);
      fs.unlinkSync(partPath);
    } catch {}
  }
}
function emitMetadata(target = events) {
  let pid = process.pid;
  function meta(name, args, metaTid = getTid()) {
    target.push({ pid, tid: metaTid, ts: 0, ph: "M", cat: "__metadata", name, args });
  }
  meta("thread_name", { name: "JavaScriptMainThread" }, getTid()), meta("thread_name", { name: "PlatformWorkerThread" }, kPlatformWorkerTid), meta("version", { node: process.versions.node });
  let release = { name: process.release.name }, { lts } = process.release;
  if (lts)
    release.lts = lts;
  meta("node", {
    process: {
      versions: process.versions,
      arch: $natives.arch,
      platform: "linux",
      release
    }
  }), meta("process_name", { name: initialTitle });
  let { title } = process;
  if (title !== initialTitle)
    meta("process_name", { name: title });
}
function emitWorkerThreadName(name, threadId) {
  if (!activated)
    return;
  events.push({
    pid: process.pid,
    tid: threadId + 1,
    ts: 0,
    ph: "M",
    cat: "__metadata",
    name: "thread_name",
    args: { name: `[worker ${threadId}] ${typeof name === "string" && name.length !== 0 ? name : "WorkerThread"}` }
  });
}
var inspectorCategories = null, inspectorStartIndex = 0;
function inspectorStart(categories) {
  if (inspectorCategories !== null)
    return !1;
  return inspectorCategories = categories.slice(), enableCategoriesImpl(inspectorCategories), inspectorStartIndex = events.length, !0;
}
function eventMatchesCategories(cat, set) {
  if (set.has(cat))
    return !0;
  if (!cat.includes(","))
    return !1;
  for (let part of cat.split(","))
    if (set.has(part))
      return !0;
  return !1;
}
function inspectorStop() {
  let collected = [];
  if (inspectorCategories !== null) {
    let sessionCats = new Set(inspectorCategories);
    disableCategories(inspectorCategories), inspectorCategories = null;
    let kept = [];
    for (let i = inspectorStartIndex;i < events.length; i++) {
      let event = events[i], forSession = eventMatchesCategories(event.cat, sessionCats);
      if (forSession)
        collected.push(event);
      if (!forSession || isCategoryGroupEnabled(event.cat))
        kept.push(event);
    }
    events.length = inspectorStartIndex;
    for (let event of kept)
      events.push(event);
  }
  let metadata = [];
  return emitMetadata(metadata), { collected, metadata };
}
var timersInstrumented = !1, kTimerSpan = Symbol("traceTimerSpan");
function installTimerInstrumentation() {
  if (timersInstrumented)
    return;
  timersInstrumented = !0, globalThis.setTimeout = wrapTimerFunction(globalThis.setTimeout, !1), globalThis.setInterval = wrapTimerFunction(globalThis.setInterval, !0), globalThis.clearTimeout = wrapClearFunction(globalThis.clearTimeout), globalThis.clearInterval = wrapClearFunction(globalThis.clearInterval);
}
function wrapTimerFunction(original, isInterval) {
  function wrapped(callback, delay, ...args) {
    let span = null;
    if (typeof callback === "function" && isCategoryGroupEnabled(kAsyncHooksCat)) {
      let asyncId = nextAsyncId++;
      span = { id: asyncId, open: !0 }, emitEvent("b", kAsyncHooksCat, "Timeout", asyncId, {
        executionAsyncId: 1,
        triggerAsyncId: 1
      });
      let inner = callback, capturedSpan = span;
      callback = function(...callbackArgs) {
        try {
          return inner.apply(this, callbackArgs);
        } finally {
          if (!isInterval && capturedSpan.open)
            capturedSpan.open = !1, emitEvent("e", kAsyncHooksCat, "Timeout", capturedSpan.id);
        }
      };
    }
    let timer = original(callback, delay, ...args);
    if (span !== null && typeof timer === "object" && timer !== null)
      timer[kTimerSpan] = span;
    return timer;
  }
  for (let key of Reflect.ownKeys(original)) {
    if (key === "prototype")
      continue;
    let desc = Object.getOwnPropertyDescriptor(original, key);
    if (desc)
      Object.defineProperty(wrapped, key, desc);
  }
  return wrapped;
}
function wrapClearFunction(original) {
  function wrapped(timer) {
    if (typeof timer === "object" && timer !== null) {
      let span = timer[kTimerSpan];
      if (span !== void 0 && span.open)
        span.open = !1, emitEvent("e", kAsyncHooksCat, "Timeout", span.id);
    }
    return original(timer);
  }
  for (let key of Reflect.ownKeys(original)) {
    if (key === "prototype")
      continue;
    let desc = Object.getOwnPropertyDescriptor(original, key);
    if (desc)
      Object.defineProperty(wrapped, key, desc);
  }
  return wrapped;
}
function installFsInstrumentation() {
  let binding2 = fsBinding;
  binding2.expectTracing();
  let syncOps = {
    accessSync: ["access"],
    appendFileSync: ["open", "write", "close"],
    chmodSync: ["chmod"],
    chownSync: ["chown"],
    closeSync: ["close"],
    copyFileSync: ["copyfile"],
    fchmodSync: ["fchmod"],
    fchownSync: ["fchown"],
    fdatasyncSync: ["fdatasync"],
    fstatSync: ["fstat"],
    fsyncSync: ["fsync"],
    ftruncateSync: ["ftruncate"],
    futimesSync: ["futimes"],
    lchownSync: ["lchown"],
    linkSync: ["link"],
    lstatSync: ["lstat"],
    lutimesSync: ["lutimes"],
    mkdirSync: ["mkdir"],
    mkdtempSync: ["mkdtemp"],
    openSync: ["open"],
    readFileSync: ["open", "fstat", "read", "close"],
    readSync: ["read"],
    readdirSync: ["readdir"],
    readlinkSync: ["readlink"],
    realpathNativeSync: ["realpath"],
    realpathSync: ["realpath"],
    renameSync: ["rename"],
    rmdirSync: ["rmdir"],
    statSync: ["stat"],
    symlinkSync: ["symlink"],
    truncateSync: ["ftruncate"],
    unlinkSync: ["unlink"],
    utimesSync: ["utimes"],
    writeFileSync: ["open", "write", "close"],
    writeSync: ["write"]
  }, asyncOps = {
    access: ["access"],
    appendFile: ["open", "write", "close"],
    chmod: ["chmod"],
    chown: ["chown"],
    close: ["close"],
    copyFile: ["copyfile"],
    fchmod: ["fchmod"],
    fchown: ["fchown"],
    fdatasync: ["fdatasync"],
    fstat: ["fstat"],
    fsync: ["fsync"],
    ftruncate: ["ftruncate"],
    futimes: ["futime"],
    lchown: ["lchown"],
    link: ["link"],
    lstat: ["lstat"],
    lutimes: ["lutime"],
    mkdir: ["mkdir"],
    mkdtemp: ["mkdtemp"],
    open: ["open"],
    read: ["read"],
    readFile: ["open", "fstat", "read", "close"],
    readdir: ["scandir"],
    readlink: ["readlink"],
    realpath: ["realpath"],
    realpathNative: ["realpath"],
    rename: ["rename"],
    rmdir: ["rmdir"],
    stat: ["stat"],
    symlink: ["symlink"],
    truncate: ["ftruncate"],
    unlink: ["unlink"],
    utimes: ["utime"],
    write: ["write"],
    writeFile: ["open", "write", "close"]
  };
  for (let method in syncOps) {
    let original = binding2[method];
    if (typeof original === "function")
      binding2[method] = wrapFsSyncMethod(original, syncOps[method]);
  }
  for (let method in asyncOps) {
    let original = binding2[method];
    if (typeof original === "function")
      binding2[method] = wrapFsAsyncMethod(original, asyncOps[method]);
    let originalCb = binding2[method + "Cb"];
    if (typeof originalCb === "function")
      binding2[method + "Cb"] = wrapFsCallbackMethod(originalCb, asyncOps[method]);
  }
  let fsExports = require("fs"), originalOpendir = fsExports.opendir;
  if (typeof originalOpendir === "function")
    fsExports.opendir = function opendir(...args) {
      if (isCategoryGroupEnabled(kFsDirAsyncCat))
        emitEvent("b", kFsDirAsyncCat, "opendir"), emitEvent("e", kFsDirAsyncCat, "opendir");
      return originalOpendir.apply(this, args);
    };
}
function wrapFsSyncMethod(original, names) {
  return function(...args) {
    if (suppressFsEvents || !isCategoryGroupEnabled(kFsSyncCat))
      return original.apply(this, args);
    for (let i = 0;i < names.length; i++)
      emitEvent("B", kFsSyncCat, "fs.sync." + names[i]);
    try {
      return original.apply(this, args);
    } finally {
      for (let i = names.length - 1;i >= 0; i--)
        emitEvent("E", kFsSyncCat, "fs.sync." + names[i]);
    }
  };
}
function emitFsAsyncEnd(names) {
  for (let i = names.length - 1;i >= 0; i--)
    emitEvent("e", kFsAsyncCat, names[i]);
}
function wrapFsAsyncMethod(original, names) {
  return function(...args) {
    if (suppressFsEvents || !isCategoryGroupEnabled(kFsAsyncCat))
      return original.apply(this, args);
    for (let i = 0;i < names.length; i++)
      emitEvent("b", kFsAsyncCat, names[i]);
    let result;
    try {
      result = original.apply(this, args);
    } catch (err) {
      throw emitFsAsyncEnd(names), err;
    }
    if (result && typeof result.then === "function")
      return result.then((value) => (emitFsAsyncEnd(names), value), (err) => {
        throw emitFsAsyncEnd(names), err;
      });
    return emitFsAsyncEnd(names), result;
  };
}
function wrapFsCallbackMethod(original, names) {
  return function(callback, ...args) {
    if (suppressFsEvents || !isCategoryGroupEnabled(kFsAsyncCat))
      return original.apply(this, arguments);
    for (let i = 0;i < names.length; i++)
      emitEvent("b", kFsAsyncCat, names[i]);
    try {
      return original.call(this, function() {
        return emitFsAsyncEnd(names), callback.apply(void 0, arguments);
      }, ...args);
    } catch (err) {
      throw emitFsAsyncEnd(names), err;
    }
  };
}
function installConsoleInstrumentation() {
  let counts = /* @__PURE__ */ new Map, timeLabels = /* @__PURE__ */ new Set, { count: originalCount, countReset: originalCountReset, time: originalTime, timeLog: originalTimeLog, timeEnd: originalTimeEnd } = console;
  console.count = function count(label = "default") {
    let key = `${label}`, value = (counts.get(key) ?? 0) + 1;
    if (counts.set(key, value), isCategoryGroupEnabled(kConsoleCat))
      emitEvent("C", kConsoleCat, "count::" + key, 0, value);
    return originalCount.call(this, label);
  }, console.countReset = function countReset(label = "default") {
    let key = `${label}`;
    if (counts.has(key)) {
      if (counts.delete(key), isCategoryGroupEnabled(kConsoleCat))
        emitEvent("C", kConsoleCat, "count::" + key, 0, 0);
    }
    return originalCountReset.call(this, label);
  }, console.time = function time(label = "default") {
    let key = `${label}`;
    if (!timeLabels.has(key)) {
      if (timeLabels.add(key), isCategoryGroupEnabled(kConsoleCat))
        emitEvent("b", kConsoleCat, "time::" + key, 0);
    }
    return originalTime.call(this, label);
  }, console.timeLog = function timeLog(label = "default", ...data) {
    let key = `${label}`;
    if (timeLabels.has(key) && isCategoryGroupEnabled(kConsoleCat))
      emitEvent("n", kConsoleCat, "time::" + key, 0);
    return originalTimeLog.call(this, label, ...data);
  }, console.timeEnd = function timeEnd(label = "default") {
    let key = `${label}`;
    if (timeLabels.delete(key) && isCategoryGroupEnabled(kConsoleCat))
      emitEvent("e", kConsoleCat, "time::" + key, 0);
    return originalTimeEnd.call(this, label);
  };
}
function installRejectionInstrumentation() {
  let unhandled = 0, handledAfter = 0;
  function emitRejectionsCounter() {
    if (!isCategoryGroupEnabled(kRejectionsCat))
      return;
    events.push({
      pid: process.pid,
      tid: getTid(),
      ts: now(),
      ph: "C",
      cat: kRejectionsCat,
      name: "rejections",
      args: { unhandled, handledAfter }
    });
  }
  process.on("unhandledRejection", function() {
    unhandled++, emitRejectionsCounter();
  }), process.on("rejectionHandled", function() {
    handledAfter++, emitRejectionsCounter();
  });
}
function installThreadpoolInstrumentation() {
  let zlibExports = require("zlib"), zlibAsyncMethods = [
    "deflate",
    "gzip",
    "deflateRaw",
    "unzip",
    "inflate",
    "gunzip",
    "inflateRaw",
    "brotliCompress",
    "brotliDecompress",
    "zstdCompress",
    "zstdDecompress"
  ];
  for (let method of zlibAsyncMethods) {
    let original = zlibExports[method];
    if (typeof original === "function")
      zlibExports[method] = wrapThreadpoolMethod(original, "zlib");
  }
  let cryptoExports = require("crypto");
  if (typeof cryptoExports.hkdf === "function")
    cryptoExports.hkdf = wrapThreadpoolMethod(cryptoExports.hkdf, "crypto");
}
function wrapThreadpoolMethod(original, traceName) {
  return function(...args) {
    let callback = args[args.length - 1];
    if (typeof callback !== "function")
      return original.apply(this, args);
    let asyncEnabled = isCategoryGroupEnabled(kThreadpoolAsyncCat), syncEnabled = isCategoryGroupEnabled(kThreadpoolSyncCat);
    if (!asyncEnabled && !syncEnabled)
      return original.apply(this, args);
    if (asyncEnabled)
      emitEvent("b", kThreadpoolAsyncCat, traceName);
    args[args.length - 1] = function(...callbackArgs) {
      if (syncEnabled)
        emitEvent("b", kThreadpoolSyncCat, traceName), emitEvent("e", kThreadpoolSyncCat, traceName);
      if (asyncEnabled)
        emitEvent("e", kThreadpoolAsyncCat, traceName);
      return callback.apply(this, callbackArgs);
    };
    try {
      return original.apply(this, args);
    } catch (err) {
      if (asyncEnabled)
        emitEvent("e", kThreadpoolAsyncCat, traceName);
      throw err;
    }
  };
}
var in_default = {
  enableCategories,
  disableCategories,
  getEnabledCategories,
  getCategoryEnabledBuffer,
  isTraceCategoryEnabled,
  isCategoryGroupEnabled,
  emitEvent,
  emitEventWithArgs,
  trace,
  initFromCli,
  setFilePattern,
  emitWorkerThreadName,
  inspectorStart,
  inspectorStop,
  rawWriteSync,
  rawReadFileSync
};
module.exports = in_default;
