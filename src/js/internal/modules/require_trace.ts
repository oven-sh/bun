// What runs around each require(): a replaced Module._load, the `module.require` tracing channel, and the timer of NODE_DEBUG=module_timer and of the trace category.
type Require = (this: JSCommonJSModule, id: string, options: unknown, trace: unknown) => unknown;
type Channel = { traceSync(fn: Require, context: object, thisArg: unknown, ...args: unknown[]): unknown };

const originalRequire = $cpp("NodeDiagnosticsChannel.cpp", "createOriginalRequireFunction") as Require;
const kTraceCategory = "node,node.module_timer";

let load = originalRequire;
let channel: Channel | undefined;
let isTimerLogEnabled = false;
let trace: $BunModules["internal/trace_events"]["trace"] | undefined;
const startTimes = new Map<string, number>();

function requireThroughChannel(parent: JSCommonJSModule, id: string, options: unknown) {
  if (channel === undefined) return load.$call(parent, id, options, traceRequire);
  const context = { __proto__: null, parentFilename: parent?.filename, id };
  return channel.traceSync(load, context, parent, id, options, traceRequire);
}

function traceRequire(parent: JSCommonJSModule, id: string, options: unknown) {
  if (typeof id !== "string" || id === "") return originalRequire.$call(parent, id, options, traceRequire);
  if (!isTimerLogEnabled && trace === undefined) return requireThroughChannel(parent, id, options);

  const logLabel = `[${parent?.id || ""}] [${id}]`;
  const traceLabel = `require('${id}')`;
  if (startTimes.$has(logLabel)) {
    process.emitWarning(`Label '${logLabel}' already exists for debuglog.time`);
  } else {
    trace?.(98 /* b */, kTraceCategory, traceLabel, 0);
    startTimes.$set(logLabel, performance.now());
  }
  try {
    return requireThroughChannel(parent, id, options);
  } finally {
    if (isTimerLogEnabled) logTime(logLabel);
    trace?.(101 /* e */, kTraceCategory, traceLabel, 0);
    startTimes.$delete(logLabel);
  }
}

function logTime(label: string) {
  const start = startTimes.$get(label);
  if (start === undefined) return process.emitWarning(`No such label '${label}' for debuglog.timeEnd`);
  const time = require("internal/util/debuglog").formatTime(performance.now() - start);
  const colors = require("internal/util/colors").shouldColorize(process.stderr);
  const pid = require("internal/util/inspect").inspect(process.pid, { colors });
  process.stderr.write(`MODULE_TIMER ${pid} ${label}: ${time}\n`);
}

function updateRequireTracer() {
  const isNeeded = load !== originalRequire || channel !== undefined || isTimerLogEnabled || trace !== undefined;
  $putByIdDirectPrivate($requireMap, "traceRequire", isNeeded ? traceRequire : undefined);
}

export default {
  originalRequire,
  setLoad(value: Require) {
    load = value;
    updateRequireTracer();
  },
  setChannel(value: Channel | undefined) {
    channel = value;
    updateRequireTracer();
  },
  setTrace(value: typeof trace) {
    trace = value;
    updateRequireTracer();
  },
  enableLog() {
    isTimerLogEnabled = true;
    updateRequireTracer();
  },
};
