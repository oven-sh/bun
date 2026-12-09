// From Bun's src/js/internal/inspector/cdp by tools/port-node.ts
"use strict";
var { pathToFileURL, fileURLToPath } = require("url"), { isAbsolute } = require("path");
function toCdpUrl(url) {
  if (url && isAbsolute(url))
    try {
      return pathToFileURL(url).href;
    } catch {
      return url;
    }
  return url;
}
var REGEX_SPECIAL_CHARACTERS = "\\^$.*+?()[]{}|";
function escapeRegex(text) {
  let escaped = "";
  for (let character of text)
    escaped += REGEX_SPECIAL_CHARACTERS.includes(character) ? "\\" + character : character;
  return escaped;
}
function breakpointUrlRegex(url) {
  let candidates = /* @__PURE__ */ new Set([url]);
  if (url.startsWith("file://"))
    try {
      candidates.add(fileURLToPath(url));
    } catch {}
  else if (isAbsolute(url))
    try {
      candidates.add(pathToFileURL(url).href);
    } catch {}
  return Array.from(candidates, (candidate) => `^${escapeRegex(candidate)}$`).join("|");
}
var SCOPE_TYPE_MAP = {
  global: "global",
  with: "with",
  closure: "closure",
  catch: "catch",
  functionName: "local",
  globalLexicalEnvironment: "script",
  nestedLexical: "block"
}, CONSOLE_TYPE_MAP = {
  dir: "dir",
  dirxml: "dirxml",
  table: "table",
  trace: "trace",
  clear: "clear",
  startGroup: "startGroup",
  startGroupCollapsed: "startGroupCollapsed",
  endGroup: "endGroup",
  assert: "assert",
  timing: "timeEnd",
  profile: "profile",
  profileEnd: "profileEnd"
}, CONSOLE_LEVEL_MAP = {
  log: "log",
  info: "info",
  warning: "warning",
  error: "error",
  debug: "debug"
};

class InspectorCDPAdapter {
  #writeToBackend;
  #writeToClient;
  #nextBackendId = 1;
  #nextExceptionId = 1;
  #pending = /* @__PURE__ */ new Map;
  #scripts = /* @__PURE__ */ new Map;
  constructor(writeToBackend, writeToClient) {
    this.#writeToBackend = writeToBackend, this.#writeToClient = writeToClient;
  }
  handleClientMessage(message) {
    let parsed;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    if (parsed === null || typeof parsed !== "object")
      return;
    let { id, method, params } = parsed;
    if (typeof method !== "string")
      return;
    try {
      this.#dispatchClientCommand(id, method, params || {});
    } catch (error) {
      this.#replyErrorToClient(id, -32000, `${error}`);
    }
  }
  handleBackendMessage(message) {
    let parsed;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    let { id, error, method } = parsed;
    if (id !== void 0) {
      let pending = this.#pending.get(id);
      if (!pending)
        return;
      this.#pending.delete(id);
      let { clientId, onResult } = pending;
      if (onResult) {
        onResult(parsed.result || {}, error);
        return;
      }
      if (clientId === null || clientId === void 0)
        return;
      if (error) {
        this.#replyErrorToClient(clientId, error.code ?? -32000, error.message ?? "Unknown error");
        return;
      }
      this.#replyToClient(clientId, this.#translateResult(pending.method, parsed.result || {}));
      return;
    }
    if (typeof method === "string")
      this.#translateBackendEvent(method, parsed.params || {});
  }
  #replyToClient(id, result) {
    this.#writeToClient(JSON.stringify({ id, result }));
  }
  #replyErrorToClient(id, code, message) {
    this.#writeToClient(JSON.stringify({ id, error: { code, message } }));
  }
  #emitToClient(method, params) {
    this.#writeToClient(JSON.stringify({ method, params }));
  }
  #sendToBackend(method, params, clientId = null, clientMethod = method, onResult) {
    let id = this.#nextBackendId++;
    this.#pending.set(id, { clientId, method: clientMethod, onResult }), this.#writeToBackend(JSON.stringify(params === void 0 ? { id, method } : { id, method, params }));
  }
  #dispatchClientCommand(id, method, params) {
    switch (method) {
      case "Runtime.enable":
        this.#emitToClient("Runtime.executionContextCreated", {
          context: {
            id: 1,
            origin: "",
            name: "Bun",
            uniqueId: String(1)
          }
        }), this.#sendToBackend("Runtime.enable"), this.#sendToBackend("Console.enable", void 0, id, method);
        return;
      case "Runtime.disable":
        this.#sendToBackend("Runtime.disable"), this.#sendToBackend("Console.disable", void 0, id, method);
        return;
      case "Runtime.runIfWaitingForDebugger":
        this.#sendToBackend("Inspector.initialized"), this.#replyToClient(id, {});
        return;
      case "Runtime.evaluate": {
        let jscParams = {
          expression: params.expression,
          objectGroup: params.objectGroup,
          includeCommandLineAPI: params.includeCommandLineAPI,
          doNotPauseOnExceptionsAndMuteConsole: params.silent,
          returnByValue: params.returnByValue,
          generatePreview: params.generatePreview,
          emulateUserGesture: params.userGesture
        };
        if (params.awaitPromise === !0) {
          let firstStep = { ...jscParams, returnByValue: !1 };
          this.#sendToBackend("Runtime.evaluate", firstStep, null, method, (result, error) => {
            if (error) {
              this.#replyErrorToClient(id, error.code ?? -32000, error.message ?? "Unknown error");
              return;
            }
            let remote = result.result, objectId = remote?.objectId;
            if (!result.wasThrown && remote?.type === "object" && objectId) {
              this.#sendToBackend("Runtime.awaitPromise", {
                promiseObjectId: objectId,
                returnByValue: params.returnByValue,
                generatePreview: params.generatePreview,
                saveResult: params.saveResult
              }, id, method);
              return;
            }
            this.#replyToClient(id, this.#translateResult(method, result));
          });
          return;
        }
        this.#sendToBackend("Runtime.evaluate", jscParams, id, method);
        return;
      }
      case "Runtime.getProperties":
        if (params.accessorPropertiesOnly) {
          this.#replyToClient(id, { result: [] });
          return;
        }
        this.#sendToBackend("Runtime.getProperties", {
          objectId: params.objectId,
          ownProperties: params.ownProperties,
          generatePreview: params.generatePreview
        }, id, method);
        return;
      case "Runtime.callFunctionOn": {
        let { objectId, executionContextId } = params, forward = (targetObjectId) => this.#sendToBackend("Runtime.callFunctionOn", {
          objectId: targetObjectId,
          functionDeclaration: params.functionDeclaration,
          arguments: params.arguments,
          doNotPauseOnExceptionsAndMuteConsole: params.silent,
          returnByValue: params.returnByValue,
          generatePreview: params.generatePreview,
          emulateUserGesture: params.userGesture,
          awaitPromise: params.awaitPromise
        }, id, method);
        if (objectId) {
          forward(objectId);
          return;
        }
        if (executionContextId === void 0) {
          this.#replyErrorToClient(id, -32602, "Either objectId or executionContextId must be specified");
          return;
        }
        this.#sendToBackend("Runtime.evaluate", { expression: "globalThis", objectGroup: params.objectGroup }, null, method, (result, error) => {
          let globalObjectId = result.result?.objectId;
          if (error || !globalObjectId) {
            this.#replyErrorToClient(id, error?.code ?? -32000, error?.message ?? "Failed to resolve global object");
            return;
          }
          forward(globalObjectId);
        });
        return;
      }
      case "Runtime.releaseObject":
      case "Runtime.releaseObjectGroup":
        this.#sendToBackend(method, params, id, method);
        return;
      case "Runtime.getIsolateId":
        this.#replyToClient(id, { id: "bun" });
        return;
      case "Runtime.getHeapUsage":
        this.#replyToClient(id, { usedSize: 0, totalSize: 0 });
        return;
      case "Runtime.compileScript":
        this.#replyToClient(id, {});
        return;
      case "Runtime.globalLexicalScopeNames":
        this.#replyToClient(id, { names: [] });
        return;
      case "Debugger.enable":
        this.#sendToBackend("Debugger.enable"), this.#sendToBackend("Debugger.setBreakpointsActive", { active: !0 }), this.#sendToBackend("Debugger.setPauseOnDebuggerStatements", { enabled: !0 }, id, method);
        return;
      case "Debugger.disable":
      case "Debugger.pause":
      case "Debugger.resume":
      case "Debugger.stepInto":
      case "Debugger.stepOut":
      case "Debugger.stepOver":
      case "Debugger.setBreakpointsActive":
      case "Debugger.removeBreakpoint":
      case "Debugger.continueToLocation":
      case "Debugger.getScriptSource":
        this.#sendToBackend(method, params, id, method);
        return;
      case "Debugger.setPauseOnExceptions":
        this.#sendToBackend("Debugger.setPauseOnExceptions", { state: params.state === "caught" ? "all" : params.state }, id, method);
        return;
      case "Debugger.setAsyncCallStackDepth":
        this.#sendToBackend("Debugger.setAsyncStackTraceDepth", { depth: params.maxDepth ?? 0 }, id, method);
        return;
      case "Debugger.setBreakpointByUrl": {
        let { condition, urlRegex, url } = params, options = {};
        if (condition)
          options.condition = condition;
        let jscParams = {
          lineNumber: params.lineNumber,
          columnNumber: params.columnNumber,
          options
        };
        if (urlRegex)
          jscParams.urlRegex = urlRegex;
        else if (url)
          jscParams.urlRegex = breakpointUrlRegex(url);
        else if (params.scriptHash) {
          this.#replyErrorToClient(id, -32000, "scriptHash breakpoints are not supported");
          return;
        } else {
          this.#replyErrorToClient(id, -32602, "Either url or urlRegex must be specified.");
          return;
        }
        this.#sendToBackend("Debugger.setBreakpointByUrl", jscParams, id, method);
        return;
      }
      case "Debugger.setBreakpoint": {
        let { condition } = params;
        this.#sendToBackend("Debugger.setBreakpoint", {
          location: params.location,
          options: condition ? { condition } : void 0
        }, id, method);
        return;
      }
      case "Debugger.getPossibleBreakpoints": {
        let { start, end } = params;
        if (!end) {
          let script = this.#scripts.get(start?.scriptId);
          end = {
            scriptId: start?.scriptId,
            lineNumber: script ? script.endLine : (start?.lineNumber ?? 0) + 1,
            columnNumber: script ? script.endColumn : 0
          };
        }
        this.#sendToBackend("Debugger.getBreakpointLocations", { start, end }, id, method);
        return;
      }
      case "Debugger.evaluateOnCallFrame":
        this.#sendToBackend("Debugger.evaluateOnCallFrame", {
          callFrameId: params.callFrameId,
          expression: params.expression,
          objectGroup: params.objectGroup,
          includeCommandLineAPI: params.includeCommandLineAPI,
          doNotPauseOnExceptionsAndMuteConsole: params.silent,
          returnByValue: params.returnByValue,
          generatePreview: params.generatePreview
        }, id, method);
        return;
      case "HeapProfiler.collectGarbage":
        this.#sendToBackend("Heap.gc", void 0, id, method);
        return;
      case "Console.enable":
      case "Console.disable":
      case "Console.clearMessages":
      case "Inspector.enable":
        this.#sendToBackend(method, void 0, id, method);
        return;
      case "Debugger.setSkipAllPauses":
      case "Debugger.setBlackboxPatterns":
      case "Debugger.setBlackboxExecutionContexts":
      case "Debugger.setInstrumentationBreakpoint":
      case "Debugger.removeInstrumentationBreakpoint":
      case "Runtime.addBinding":
      case "Runtime.removeBinding":
      case "Runtime.setMaxCallStackSizeToCapture":
      case "Runtime.discardConsoleEntries":
      case "Runtime.setCustomObjectFormatterEnabled":
      case "Runtime.setAsyncCallStackDepth":
      case "Profiler.enable":
      case "Profiler.disable":
      case "HeapProfiler.enable":
      case "HeapProfiler.disable":
      case "Network.enable":
      case "Network.disable":
      case "Log.enable":
      case "Log.disable":
      case "Log.clear":
      case "Page.enable":
      case "Target.setAutoAttach":
      case "Target.setDiscoverTargets":
      case "Target.setRemoteLocations":
      case "NodeWorker.enable":
      case "NodeWorker.disable":
      case "NodeRuntime.enable":
      case "NodeRuntime.disable":
      case "NodeRuntime.notifyWhenWaitingForDisconnect":
        this.#replyToClient(id, {});
        return;
      default:
        this.#replyErrorToClient(id, -32601, `'${method}' wasn't found`);
    }
  }
  #translateResult(method, result) {
    switch (method) {
      case "Debugger.enable":
        return { debuggerId: "(bun)", ...result };
      case "Runtime.evaluate":
      case "Runtime.callFunctionOn":
      case "Debugger.evaluateOnCallFrame": {
        let out = { result: result.result ?? { type: "undefined" } };
        if (result.wasThrown)
          out.exceptionDetails = {
            exceptionId: this.#nextExceptionId++,
            text: result.result?.description ?? "Uncaught",
            lineNumber: 0,
            columnNumber: 0,
            exception: result.result
          };
        return out;
      }
      case "Runtime.getProperties": {
        let out = { result: (result.properties ?? []).map((property) => ({
          configurable: !1,
          enumerable: !1,
          ...property
        })) }, { internalProperties } = result;
        if (internalProperties)
          out.internalProperties = internalProperties;
        return out;
      }
      case "Debugger.getPossibleBreakpoints":
        return { locations: result.locations ?? [] };
      default:
        return result;
    }
  }
  #translateBackendEvent(method, params) {
    switch (method) {
      case "Debugger.scriptParsed": {
        let url = params.sourceURL || params.url || "", cdpUrl = toCdpUrl(url);
        this.#scripts.set(params.scriptId, {
          cdpUrl,
          endLine: params.endLine ?? 0,
          endColumn: params.endColumn ?? 0
        });
        let { scriptType } = params;
        this.#emitToClient("Debugger.scriptParsed", {
          scriptId: params.scriptId,
          url: cdpUrl,
          startLine: params.startLine ?? 0,
          startColumn: params.startColumn ?? 0,
          endLine: params.endLine ?? 0,
          endColumn: params.endColumn ?? 0,
          executionContextId: 1,
          hash: "",
          isModule: scriptType === "module",
          sourceMapURL: params.sourceMapURL,
          embedderName: cdpUrl,
          scriptLanguage: scriptType === "webassembly" ? "WebAssembly" : "JavaScript"
        });
        return;
      }
      case "Debugger.paused": {
        let callFrames = (params.callFrames ?? []).map((frame) => ({
          callFrameId: frame.callFrameId,
          functionName: frame.functionName ?? "",
          location: frame.location,
          url: this.#scripts.get(frame.location?.scriptId)?.cdpUrl ?? "",
          scopeChain: (frame.scopeChain ?? []).map((scope) => ({
            type: SCOPE_TYPE_MAP[scope.type] ?? "closure",
            object: scope.object,
            name: scope.name
          })),
          this: frame.this,
          canBeRestarted: !1
        })), { data, asyncStackTrace } = params, cdpParams = { callFrames, reason: "other", data };
        switch (params.reason) {
          case "exception":
            cdpParams.reason = "exception";
            break;
          case "assert":
            cdpParams.reason = "assert";
            break;
          case "Breakpoint":
            if (data?.breakpointId)
              cdpParams.hitBreakpoints = [data.breakpointId];
            break;
        }
        if (asyncStackTrace)
          cdpParams.asyncStackTrace = this.#translateStackTrace(asyncStackTrace);
        this.#emitToClient("Debugger.paused", cdpParams);
        return;
      }
      case "Debugger.resumed":
        this.#emitToClient("Debugger.resumed", {});
        return;
      case "Debugger.breakpointResolved":
        this.#emitToClient("Debugger.breakpointResolved", {
          breakpointId: params.breakpointId,
          location: params.location
        });
        return;
      case "Debugger.globalObjectCleared":
        this.#emitToClient("Runtime.executionContextsCleared", {});
        return;
      case "Console.messageAdded":
        this.#translateConsoleMessage(params.message || {});
        return;
      default:
        return;
    }
  }
  #translateStackTrace(stackTrace) {
    if (!stackTrace)
      return;
    let translated = {
      callFrames: (stackTrace.callFrames ?? []).map((frame) => ({
        functionName: frame.functionName ?? "",
        scriptId: frame.scriptId ?? "",
        url: toCdpUrl(frame.url ?? ""),
        lineNumber: frame.lineNumber ?? 0,
        columnNumber: frame.columnNumber ?? 0
      }))
    }, { parentStackTrace } = stackTrace;
    if (parentStackTrace)
      translated.parent = this.#translateStackTrace(parentStackTrace);
    return translated;
  }
  #translateConsoleMessage(message) {
    let level = message.level ?? "log", args = message.parameters?.length ? message.parameters : [{ type: "string", value: message.text ?? "" }];
    if (message.source !== "console-api" && level === "error") {
      this.#emitToClient("Runtime.exceptionThrown", {
        timestamp: message.timestamp ?? Date.now(),
        exceptionDetails: {
          exceptionId: this.#nextExceptionId++,
          text: message.text ?? "Uncaught",
          lineNumber: Math.max((message.line ?? 1) - 1, 0),
          columnNumber: Math.max((message.column ?? 1) - 1, 0),
          url: toCdpUrl(message.url ?? ""),
          stackTrace: this.#translateStackTrace(message.stackTrace)
        }
      });
      return;
    }
    let type = message.type && CONSOLE_TYPE_MAP[message.type] ? CONSOLE_TYPE_MAP[message.type] : CONSOLE_LEVEL_MAP[level] ?? "log";
    this.#emitToClient("Runtime.consoleAPICalled", {
      type,
      args,
      executionContextId: 1,
      timestamp: message.timestamp ?? Date.now(),
      stackTrace: this.#translateStackTrace(message.stackTrace)
    });
  }
}
var in_default = {
  InspectorCDPAdapter
};
module.exports = in_default;
