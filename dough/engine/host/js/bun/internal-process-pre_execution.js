// From Bun's src/js/internal/process/pre_execution by tools/port-node.ts
"use strict";
var writeSync, envTracePrintMessage = !1, envTracePrintJsStack = !1, inEnvTrace = !1, sourceLineCache;
function writeStderr(out) {
  try {
    writeSync(2, out);
  } catch {}
}
function rewriteFrame(frame) {
  return frame.replace("(internal:", "(node:internal/");
}
function getSourceLine(file, line) {
  sourceLineCache ??= /* @__PURE__ */ new Map;
  let lines = sourceLineCache.get(file);
  if (lines === void 0) {
    try {
      lines = require("internal/bun/trace_events").rawReadFileSync(file, "utf8").split(`
`);
    } catch {
      lines = null;
    }
    sourceLineCache.set(file, lines);
  }
  return lines === null ? null : lines[line - 1] ?? null;
}
var RE_SAFE_KEY = new RegExp("^[A-Za-z0-9_]+$"), RE_IN_OP = new RegExp("\\bin\\b"), RE_SPREAD_MEMBER = new RegExp("\\.\\.\\.\\s*[\\w$]+(?:\\s*\\.\\s*[\\w$]+)+"), RE_FRAME_LOC = new RegExp("([^()\\s]+):(\\d+):(\\d+)\\)?$");
function v8Column(kind, file, line, key) {
  if (kind === "descriptor" || kind === "define")
    return -1;
  let text = getSourceLine(file, line);
  if (text === null)
    return -1;
  switch (kind) {
    case "get": {
      if (key === null || !RE_SAFE_KEY.test(key))
        return -1;
      let m = text.match(new RegExp("\\.\\s*" + key + "\\b"));
      if (!m)
        return -1;
      return m.index + (m[0].length - key.length) + 1;
    }
    case "set": {
      if (key === null || !RE_SAFE_KEY.test(key))
        return -1;
      let m = text.match(new RegExp("\\.\\s*" + key + "\\s*=(?![=>])"));
      if (!m)
        return -1;
      return m.index + m[0].length;
    }
    case "query": {
      let m = text.match(RE_IN_OP);
      if (!m)
        return -1;
      return m.index + 1;
    }
    case "delete": {
      if (key === null || !RE_SAFE_KEY.test(key))
        return -1;
      let m = text.match(new RegExp("\\.\\s*" + key + "\\b"));
      if (!m)
        return -1;
      let prevDot = text.lastIndexOf(".", m.index - 1);
      if (prevDot < 0)
        return -1;
      let i = prevDot + 1;
      while (i < text.length && (text[i] === " " || text[i] === "\t"))
        i++;
      return i + 1;
    }
    case "enumerate": {
      let m = text.match(RE_SPREAD_MEMBER);
      if (!m)
        return -1;
      let i = text.lastIndexOf(".", m.index + m[0].length - 1) + 1;
      while (i < text.length && (text[i] === " " || text[i] === "\t"))
        i++;
      return i + 1;
    }
  }
  return -1;
}
function printEnvTrace(kind, key) {
  if (inEnvTrace)
    return;
  inEnvTrace = !0;
  try {
    let out = "";
    if (envTracePrintMessage)
      out = key === null ? `[--trace-env] enumerate environment variables
` : `[--trace-env] ${kind === "define" ? "set" : kind === "descriptor" ? "query" : kind} "${key}"
`;
    if (envTracePrintJsStack) {
      let limit = Error.stackTraceLimit;
      Error.stackTraceLimit = limit + 3;
      let stack = Error().stack.split(`
`);
      Error.stackTraceLimit = limit;
      let corrected = !1;
      for (let i = 3;i < stack.length; i++) {
        let frame = stack[i];
        if (!corrected) {
          let m = frame.match(RE_FRAME_LOC);
          if (m && !m[1].startsWith("internal:") && !m[1].startsWith("native") && m[1] !== "unknown") {
            corrected = !0;
            let col = v8Column(kind, m[1], Number(m[2]), key);
            if (col > 0) {
              let closeParen = frame.endsWith(")") ? ")" : "";
              frame = frame.slice(0, m.index) + m[1] + ":" + m[2] + ":" + col + closeParen;
            }
          }
        }
        out += rewriteFrame(frame) + `
`;
      }
    }
    if (out !== "")
      writeStderr(out);
  } finally {
    inEnvTrace = !1;
  }
}
var { get: ReflectGet, set: ReflectSet, has: ReflectHas, deleteProperty: ReflectDeleteProperty, defineProperty: ReflectDefineProperty, getOwnPropertyDescriptor: ReflectGetOwnPropertyDescriptor, ownKeys: ReflectOwnKeys } = Reflect;
function installEnvTracing() {
  let real = process.env, proxy = new Proxy(real, {
    get(target, prop) {
      if (typeof prop === "string")
        printEnvTrace("get", prop);
      return ReflectGet(target, prop);
    },
    set(target, prop, value) {
      if (typeof prop === "string")
        printEnvTrace("set", prop);
      return ReflectSet(target, prop, value);
    },
    has(target, prop) {
      if (typeof prop === "string")
        printEnvTrace("query", prop);
      return ReflectHas(target, prop);
    },
    deleteProperty(target, prop) {
      if (typeof prop === "string")
        printEnvTrace("delete", prop);
      return ReflectDeleteProperty(target, prop);
    },
    defineProperty(target, prop, desc) {
      if (typeof prop === "string")
        printEnvTrace("define", prop);
      return ReflectDefineProperty(target, prop, desc);
    },
    getOwnPropertyDescriptor(target, prop) {
      if (typeof prop === "string")
        printEnvTrace("descriptor", prop);
      return ReflectGetOwnPropertyDescriptor(target, prop);
    },
    ownKeys(target) {
      return printEnvTrace("enumerate", null), ReflectOwnKeys(target);
    }
  });
  Object.defineProperty(process, "env", {
    value: proxy,
    writable: !0,
    enumerable: !0,
    configurable: !0
  }), readStartupEnvVars();
}
function readStartupEnvVars() {
  let env = process.env, names = [
    "NODE_ICU_DATA",
    "NODE_EXTRA_CA_CERTS",
    "OPENSSL_CONF",
    "NODE_DEBUG_NATIVE",
    "NODE_COMPILE_CACHE",
    "NODE_NO_WARNINGS",
    "NODE_V8_COVERAGE",
    "NODE_DEBUG",
    "NODE_CHANNEL_FD",
    "NODE_UNIQUE_ID",
    "HOME",
    "NODE_PATH",
    "WATCH_REPORT_DEPENDENCIES"
  ];
  for (let i = 0;i < names.length; i++)
    env[names[i]];
}
function installExitTracing() {
  let realExit = process.exit;
  function exit(code) {
    let resolved = code ?? process.exitCode ?? 0, prefix;
    if (Bun.isMainThread)
      prefix = `(node:${process.pid}) `;
    else {
      let tid = require("worker_threads").threadId;
      prefix = `(node:${process.pid}, thread:${tid}) `;
    }
    let out = `${prefix}WARNING: Exited the environment with code ${resolved}
`, stack = Error().stack.split(`
`);
    for (let i = 1;i < stack.length; i++)
      out += rewriteFrame(stack[i]) + `
`;
    return writeStderr(out), realExit.call(process, code);
  }
  process.exit = exit;
}
{
  let execArgv = process.execArgv, catString = null, filePattern = null, stackTraceLimit = null, traceEnv = !1, traceEnvJsStack = !1, traceExit = !1;
  for (let i = 0;i < execArgv.length; i++) {
    let arg = execArgv[i];
    if (arg === "--trace-events-enabled")
      catString = "v8,node,node.async_hooks";
    else if (arg === "--trace-event-categories") {
      if (i + 1 < execArgv.length)
        catString = execArgv[++i];
    } else if (arg.startsWith("--trace-event-categories="))
      catString = arg.slice(25);
    else if (arg === "--trace-event-file-pattern") {
      if (i + 1 < execArgv.length)
        filePattern = execArgv[++i];
    } else if (arg.startsWith("--trace-event-file-pattern="))
      filePattern = arg.slice(27);
    else if (arg === "--stack-trace-limit") {
      if (i + 1 < execArgv.length)
        stackTraceLimit = execArgv[++i];
    } else if (arg.startsWith("--stack-trace-limit="))
      stackTraceLimit = arg.slice(20);
    else if (arg === "--trace-env")
      traceEnv = !0;
    else if (arg === "--trace-env-js-stack")
      traceEnvJsStack = !0;
    else if (arg === "--trace-env-native-stack")
      ;
    else if (arg === "--trace-exit")
      traceExit = !0;
  }
  if (stackTraceLimit !== null) {
    let limit = Number(stackTraceLimit);
    if (Number.isFinite(limit))
      Error.stackTraceLimit = limit;
  }
  if (catString !== null)
    require("internal/bun/trace_events").initFromCli(catString, filePattern);
  else if (filePattern !== null)
    require("internal/bun/trace_events").setFilePattern(filePattern);
  if (traceExit || traceEnv || traceEnvJsStack)
    writeSync = require("internal/bun/trace_events").rawWriteSync;
  if (traceExit)
    installExitTracing();
  if (traceEnv || traceEnvJsStack)
    envTracePrintMessage = traceEnv, envTracePrintJsStack = traceEnvJsStack, installEnvTracing();
}
var in_default = {};
module.exports = in_default;
