// From Bun's src/js/node/inspector by tools/port-node.ts
"use strict";
const { $ERR_INSPECTOR_ALREADY_ACTIVATED, $ERR_INSPECTOR_ALREADY_CONNECTED, $ERR_INSPECTOR_COMMAND, $ERR_INSPECTOR_NOT_ACTIVE, $ERR_INSPECTOR_NOT_CONNECTED, $ERR_INSPECTOR_NOT_WORKER, $ERR_INVALID_ARG_TYPE, $ERR_OUT_OF_RANGE, $ERR_WORKER_UNSUPPORTED_OPERATION, $isArray, $natives } = require("internal/node-natives");
var { hideFromStack } = require("internal/bun/shared"), { validateString, validateFunction } = require("internal/bun/validators"), { SafeSet } = require("internal/bun/primordials"), EventEmitter = require("events"), { pathToFileURL } = require("url"), { isAbsolute } = require("path"), DateNow = Date.now, kProtocolError = Symbol("kProtocolError"), startCPUProfiler = $natives.jsFunction_startCPUProfiler, stopCPUProfiler = $natives.jsFunction_stopCPUProfiler, setCPUSamplingInterval = $natives.jsFunction_setCPUSamplingInterval, isCPUProfilerRunning = $natives.jsFunction_isCPUProfilerRunning, startPreciseCoverage = $natives.jsFunction_startPreciseCoverage, stopPreciseCoverage = $natives.jsFunction_stopPreciseCoverage, collectPreciseCoverage = $natives.jsFunction_collectPreciseCoverage, waitForNodeInspectorConnection = $natives.jsFunction_waitForNodeInspectorConnection, postNodeInspectorControl = $natives.jsFunction_postNodeInspectorControl, closeNodeInspector = $natives.jsFunction_closeNodeInspector, activeInspectorUrl;
function open(port, host, wait) {
  if (activeInspectorUrl !== void 0)
    throw $ERR_INSPECTOR_ALREADY_ACTIVATED();
  if (!Bun.isMainThread)
    throw $ERR_WORKER_UNSUPPORTED_OPERATION("inspector.open() is not supported in workers");
  if (port !== void 0 && port !== null) {
    if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65535)
      throw $ERR_OUT_OF_RANGE("port", ">= 0 && <= 65535", port);
  }
  let portNumber = port === void 0 || port === null ? process.debugPort : port, hostname = typeof host === "string" && host.length > 0 ? host : "127.0.0.1", requestedUrl = `ws://${hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname}:${portNumber}/${globalThis.crypto.randomUUID()}`, disposable = {
    __proto__: null,
    [Symbol.dispose]() {
      close();
    }
  }, openNodeInspector = $natives.jsFunction_openNodeInspector, resolvedUrl;
  try {
    resolvedUrl = openNodeInspector(requestedUrl);
  } catch (e) {
    let raw = e?.message ?? String(e), prefix = "Failed to start inspector: ", detail = raw.startsWith("Failed to start inspector: ") ? raw.slice(27) : raw;
    return process.stderr.write(`Starting inspector on ${hostname}:${portNumber} failed: ${detail}
`), disposable;
  }
  if (resolvedUrl === void 0)
    return disposable;
  if (typeof resolvedUrl === "object" && resolvedUrl !== null)
    throw resolvedUrl;
  if (resolvedUrl === null)
    throw $ERR_INSPECTOR_ALREADY_ACTIVATED("An inspector was already started via --inspect and cannot be reopened from node:inspector");
  activeInspectorUrl = resolvedUrl;
  try {
    process.debugPort = Number(new URL(resolvedUrl).port);
  } catch {}
  if (wait)
    waitForNodeInspectorConnection();
  return disposable;
}
function close() {
  if (activeInspectorUrl === void 0)
    return;
  closeNodeInspector(), activeInspectorUrl = void 0;
}
function url() {
  return activeInspectorUrl;
}
function waitForDebugger() {
  if (activeInspectorUrl === void 0)
    throw $ERR_INSPECTOR_NOT_ACTIVE();
  waitForNodeInspectorConnection();
}
var runtimeEnabledSessions = new SafeSet, hookedConsoleMethods = [], CONSOLE_API_TYPES = {
  __proto__: null,
  log: "log",
  info: "info",
  warn: "warning",
  error: "error",
  debug: "debug",
  trace: "trace",
  dir: "dir",
  table: "table",
  group: "startGroup",
  groupCollapsed: "startGroupCollapsed",
  groupEnd: "endGroup"
};
function toRemoteObject(arg) {
  switch (typeof arg) {
    case "string":
      return { type: "string", value: arg };
    case "number":
      if (Object.is(arg, -0))
        return { type: "number", unserializableValue: "-0", description: "-0" };
      return Number.isFinite(arg) ? { type: "number", value: arg, description: String(arg) } : {
        type: "number",
        unserializableValue: String(arg),
        description: String(arg)
      };
    case "boolean":
      return { type: "boolean", value: arg };
    case "undefined":
      return { type: "undefined" };
    case "bigint":
      return {
        type: "bigint",
        unserializableValue: `${arg}n`,
        description: `${arg}n`
      };
    case "symbol":
      return { type: "symbol", description: String(arg) };
    case "function":
      return {
        type: "function",
        description: Function.prototype.toString.call(arg)
      };
    default:
      if (arg === null)
        return { type: "object", subtype: "null", value: null };
      return {
        type: "object",
        description: Object.prototype.toString.call(arg)
      };
  }
}
var emittingConsoleAPI = !1;
function emitConsoleAPICalled(type, args) {
  if (emittingConsoleAPI)
    return;
  emittingConsoleAPI = !0;
  try {
    let timestamp = DateNow();
    for (let session of runtimeEnabledSessions)
      try {
        let message = {
          method: "Runtime.consoleAPICalled",
          params: {
            type,
            args: args.map(toRemoteObject),
            executionContextId: 1,
            timestamp
          }
        };
        session.emit("Runtime.consoleAPICalled", message), session.emit("inspectorNotification", message);
      } catch (e) {
        let warning;
        try {
          warning = e instanceof Error ? e : Error(String(e));
        } catch {
          warning = Error("Runtime.consoleAPICalled handler threw a value that could not be stringified");
        }
        process.emitWarning(warning);
      }
  } finally {
    emittingConsoleAPI = !1;
  }
}
function makeConsoleHook(type, original) {
  return function(...args) {
    return emitConsoleAPICalled(type, args), original.apply(this, args);
  };
}
function installConsoleHooks() {
  if (hookedConsoleMethods.length > 0)
    return;
  let consoleObject = globalThis.console;
  for (let method in CONSOLE_API_TYPES) {
    let original = consoleObject[method];
    if (typeof original !== "function")
      continue;
    let hook = makeConsoleHook(CONSOLE_API_TYPES[method], original);
    hookedConsoleMethods.push([method, original, hook]), consoleObject[method] = hook;
  }
}
function removeConsoleHooks() {
  let consoleObject = globalThis.console;
  for (let i = 0;i < hookedConsoleMethods.length; i++) {
    let entry = hookedConsoleMethods[i];
    if (consoleObject[entry[0]] === entry[2])
      consoleObject[entry[0]] = entry[1];
  }
  hookedConsoleMethods.length = 0;
}
function buildScriptCoverageList(rawScripts, callCount, detailed) {
  let result = [];
  for (let script of rawScripts) {
    let { scriptId, sourceLength } = script;
    if (sourceLength === 0)
      continue;
    let { url } = script;
    if (url && isAbsolute(url))
      url = pathToFileURL(url).href;
    let functions = script.functions.sort((a, b) => a[0] - b[0] || b[1] - a[1]), blocks = script.blocks.sort((a, b) => a[0] - b[0] || b[1] - a[1]), blocksPerFunction = functions.map(() => []), topLevelBlocks = [], stack = [], nextFunction = 0;
    for (let block of blocks) {
      if (block[0] === 0 && block[1] === sourceLength) {
        topLevelBlocks.push(block);
        continue;
      }
      while (nextFunction < functions.length && functions[nextFunction][0] <= block[0])
        stack.push(nextFunction), nextFunction++;
      while (stack.length > 0 && functions[stack[stack.length - 1]][1] <= block[0])
        stack.pop();
      let owner = -1;
      for (let i = stack.length - 1;i >= 0; i--)
        if (functions[stack[i]][1] >= block[1]) {
          owner = stack[i];
          break;
        }
      if (owner === -1)
        topLevelBlocks.push(block);
      else
        blocksPerFunction[owner].push(block);
    }
    let scriptExecuted = blocks.some(([, , count]) => count > 0) ? 1 : 0, entries = [], toRanges = (outer, inner) => {
      let ranges = [], enclosing = [];
      for (let [startOffset, endOffset, blockCount] of detailed ? [outer, ...inner] : [outer]) {
        while (enclosing.length > 0 && enclosing[enclosing.length - 1].endOffset <= startOffset)
          enclosing.pop();
        let count = callCount ? blockCount : blockCount > 0 ? 1 : 0;
        if (enclosing.length > 0 && enclosing[enclosing.length - 1].count === count)
          continue;
        let range = { startOffset, endOffset, count };
        ranges.push(range), enclosing.push(range);
      }
      return ranges;
    };
    entries.push({
      functionName: "",
      ranges: toRanges([0, sourceLength, scriptExecuted], topLevelBlocks),
      isBlockCoverage: detailed
    });
    for (let i = 0;i < functions.length; i++) {
      let [startOffset, endOffset, executed] = functions[i];
      if (!executed) {
        entries.push({
          functionName: "",
          ranges: [{ startOffset, endOffset, count: 0 }],
          isBlockCoverage: !1
        });
        continue;
      }
      let ownBlocks = blocksPerFunction[i], count = 1;
      if (ownBlocks.length > 0) {
        let entryBlock = ownBlocks[0];
        for (let block of ownBlocks)
          if (block[0] < entryBlock[0])
            entryBlock = block;
        count = entryBlock[2];
      }
      entries.push({
        functionName: "",
        ranges: toRanges([startOffset, endOffset, count], ownBlocks),
        isBlockCoverage: detailed
      });
    }
    result.push({ scriptId: String(scriptId), url, functions: entries });
  }
  return result;
}
function collectCoverageScripts() {
  let raw = collectPreciseCoverage();
  if (raw === null)
    return [];
  try {
    return JSON.parse(raw);
  } catch (e) {
    return $ERR_INSPECTOR_COMMAND(`-32000: Failed to parse coverage JSON: ${e}`);
  }
}

class Session extends EventEmitter {
  #connected = !1;
  #profilerEnabled = !1;
  #preciseCoverageEnabled = !1;
  #preciseCoverageCallCount = !1;
  #preciseCoverageDetailed = !1;
  #forwardedDebugger = !1;
  #coverageBaseline = /* @__PURE__ */ new Map;
  #rebaseCoverage(scripts) {
    let baseline = this.#coverageBaseline;
    for (let script of scripts)
      for (let block of script.blocks) {
        let key = `${script.scriptId}:${block[0]}:${block[1]}`, raw = block[2];
        block[2] = Math.max(0, raw - (baseline.get(key) ?? 0)), baseline.set(key, raw);
      }
  }
  #snapshotCoverageBaseline() {
    let scripts = collectCoverageScripts();
    if (!(scripts instanceof Error))
      this.#rebaseCoverage(scripts);
  }
  connect() {
    if (this.#connected)
      throw $ERR_INSPECTOR_ALREADY_CONNECTED();
    this.#connected = !0;
  }
  connectToMainThread() {
    if (Bun.isMainThread)
      throw $ERR_INSPECTOR_NOT_WORKER();
    this.connect();
  }
  disconnect() {
    if (!this.#connected)
      return;
    if (isCPUProfilerRunning())
      stopCPUProfiler();
    if (this.#preciseCoverageEnabled)
      stopPreciseCoverage(), this.#preciseCoverageEnabled = !1;
    if (this.#profilerEnabled = !1, this.#connected = !1, this.#coverageBaseline.clear(), runtimeEnabledSessions.delete(this), runtimeEnabledSessions.size === 0)
      removeConsoleHooks();
    if (this.#forwardedDebugger && activeInspectorUrl !== void 0)
      postNodeInspectorControl(JSON.stringify({ type: "session-disconnect" }));
    this.#forwardedDebugger = !1;
  }
  post(method, params, callback) {
    if (validateString(method, "method"), callback === void 0 && typeof params === "function")
      callback = params, params = void 0;
    if (params !== void 0 && params !== null && typeof params !== "object")
      throw $ERR_INVALID_ARG_TYPE("params", "Object", params);
    if (callback !== void 0)
      validateFunction(callback, "callback");
    if (!this.#connected) {
      let error = $ERR_INSPECTOR_NOT_CONNECTED();
      if (callback) {
        queueMicrotask(() => callback(error));
        return;
      }
      throw error;
    }
    let result = this.#handleMethod(method, params);
    if (callback)
      queueMicrotask(() => {
        if (result instanceof Error)
          callback(result, void 0);
        else if (result !== null && typeof result === "object" && kProtocolError in result)
          callback(result[kProtocolError], void 0);
        else
          callback(null, result);
      });
    else {
      if (result instanceof Error)
        throw result;
      if (result !== null && typeof result === "object" && kProtocolError in result) {
        let protocolError = result[kProtocolError], error = Error(protocolError.message);
        throw error.code = protocolError.code, error;
      }
      return result;
    }
  }
  #handleMethod(method, params) {
    switch (method) {
      case "Runtime.enable":
        return runtimeEnabledSessions.add(this), installConsoleHooks(), {};
      case "Runtime.disable":
        if (runtimeEnabledSessions.delete(this), runtimeEnabledSessions.size === 0)
          removeConsoleHooks();
        return {};
      case "Profiler.enable":
        return this.#profilerEnabled = !0, {};
      case "Profiler.disable":
        if (isCPUProfilerRunning())
          stopCPUProfiler();
        if (this.#preciseCoverageEnabled)
          stopPreciseCoverage(), this.#preciseCoverageEnabled = !1;
        return this.#profilerEnabled = !1, {};
      case "Profiler.start":
        if (!this.#profilerEnabled)
          return $ERR_INSPECTOR_COMMAND("-32000: Profiler is not enabled");
        if (!isCPUProfilerRunning())
          startCPUProfiler();
        return {};
      case "Profiler.stop":
        if (!isCPUProfilerRunning())
          return $ERR_INSPECTOR_COMMAND("-32000: Profiler is not started");
        try {
          return { profile: JSON.parse(stopCPUProfiler()) };
        } catch (e) {
          return $ERR_INSPECTOR_COMMAND(`-32000: Failed to parse profile JSON: ${e}`);
        }
      case "Profiler.setSamplingInterval": {
        if (isCPUProfilerRunning())
          return $ERR_INSPECTOR_COMMAND("-32000: Cannot change sampling interval while profiler is running");
        let interval = params?.interval;
        if (typeof interval !== "number" || interval <= 0)
          return $ERR_INSPECTOR_COMMAND("-32602: interval must be a positive number");
        return setCPUSamplingInterval(interval), {};
      }
      case "Profiler.startPreciseCoverage": {
        if (!this.#profilerEnabled)
          return $ERR_INSPECTOR_COMMAND("-32000: Profiler is not enabled");
        if (!this.#preciseCoverageEnabled)
          startPreciseCoverage(), this.#preciseCoverageEnabled = !0;
        return this.#preciseCoverageCallCount = !!params?.callCount, this.#preciseCoverageDetailed = !!params?.detailed, this.#coverageBaseline.clear(), this.#snapshotCoverageBaseline(), { timestamp: performance.now() / 1000 };
      }
      case "Profiler.stopPreciseCoverage": {
        if (!this.#profilerEnabled)
          return $ERR_INSPECTOR_COMMAND("-32000: Profiler is not enabled");
        if (this.#preciseCoverageEnabled)
          stopPreciseCoverage(), this.#preciseCoverageEnabled = !1;
        return this.#coverageBaseline.clear(), {};
      }
      case "Profiler.takePreciseCoverage": {
        if (!this.#preciseCoverageEnabled)
          return $ERR_INSPECTOR_COMMAND("-32000: Precise coverage has not been started.");
        let scripts = collectCoverageScripts();
        if (scripts instanceof Error)
          return scripts;
        return this.#rebaseCoverage(scripts), {
          result: buildScriptCoverageList(scripts, this.#preciseCoverageCallCount, this.#preciseCoverageDetailed),
          timestamp: performance.now() / 1000
        };
      }
      case "Profiler.getBestEffortCoverage": {
        let scripts = collectCoverageScripts();
        if (scripts instanceof Error)
          return scripts;
        return { result: buildScriptCoverageList(scripts, !1, !1) };
      }
      case "Debugger.enable":
      case "Debugger.disable":
      case "Debugger.setBreakpointByUrl":
      case "Debugger.removeBreakpoint":
      case "Debugger.setBreakpointsActive":
      case "Debugger.setPauseOnExceptions":
      case "Debugger.setSkipAllPauses":
      case "Debugger.setAsyncCallStackDepth":
      case "Debugger.setBlackboxPatterns": {
        if (activeInspectorUrl === void 0)
          return $ERR_INSPECTOR_COMMAND(`-32000: Inspector method "${method}" requires an active inspector (call inspector.open() first)`);
        if (!this.#forwardedDebugger)
          this.#forwardedDebugger = !0, postNodeInspectorControl(JSON.stringify({ type: "session-connect" }));
        return postNodeInspectorControl(JSON.stringify({ type: "command", method, params })), {};
      }
      case "NodeWorker.enable": {
        let wt = require("worker_threads");
        if (wt.isMainThread)
          return new Error("Inspector method NodeWorker.enable is not supported on the main thread yet");
        let title = `[worker ${wt.threadId}] ${wt.threadName}`, workerInfo = { workerId: String(wt.threadId), type: "worker", title };
        return queueMicrotask(() => {
          this.emit("NodeWorker.attachedToWorker", {
            params: { sessionId: `worker:${wt.threadId}`, workerInfo }
          });
        }), {};
      }
      case "NodeWorker.disable":
      case "NodeWorker.detach":
        return {};
      case "NodeTracing.start": {
        if (!Bun.isMainThread)
          return {
            [kProtocolError]: {
              code: -32000,
              message: "Tracing properties can only be changed through main thread sessions"
            }
          };
        let includedCategories = params?.traceConfig?.includedCategories, categories = $isArray(includedCategories) ? includedCategories : [];
        if (!require("internal/bun/trace_events").inspectorStart(categories))
          return { [kProtocolError]: { code: -32000, message: "Tracing is already started" } };
        return {};
      }
      case "NodeTracing.stop": {
        if (!Bun.isMainThread)
          return {
            [kProtocolError]: {
              code: -32000,
              message: "Tracing properties can only be changed through main thread sessions"
            }
          };
        let { collected, metadata } = require("internal/bun/trace_events").inspectorStop();
        return this.emit("NodeTracing.dataCollected", {
          method: "NodeTracing.dataCollected",
          params: { value: collected }
        }), this.emit("NodeTracing.dataCollected", {
          method: "NodeTracing.dataCollected",
          params: { value: metadata }
        }), this.emit("NodeTracing.tracingComplete", { method: "NodeTracing.tracingComplete", params: {} }), {};
      }
      default:
        return $ERR_INSPECTOR_COMMAND(`-32601: '${method}' wasn't found`);
    }
  }
}
var console = {
  ...globalThis.console,
  context: {
    console: globalThis.console
  }
}, in_default = {
  console,
  open,
  close,
  url,
  waitForDebugger,
  Session
};
hideFromStack(open, close, url, waitForDebugger, Session.prototype.constructor);
module.exports = in_default;
