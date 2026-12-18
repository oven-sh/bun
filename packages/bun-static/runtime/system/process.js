// The events of the process, and its end. Once the engine leads, it has a listener of its own for each event that has one here.

const hooks = $prelude.hooks;
const SIGNALS = Object.setPrototypeOf($data.signalNumbers, null);
/** Each list is replaced rather than changed. */
const events = new Map();
const listOf = name => events.get(typeof name === "symbol" ? name : `${name}`) ?? [];

/** Unlike that of node:events, it goes on after a listener that throws. */
function emit(name, ...args) {
  const list = listOf(name);
  if (name === "error" && !list.length) uncaught(args[0]);
  for (const entry of list) {
    if (entry.isOnce) removeEntry(name, entry);
    try {
      Reflect.apply(entry.listener, process, args);
    } catch (error) {
      name === "error" ? uncaught(error) : emit("error", error);
    }
  }
  return list.length > 0;
}
function replaceList(given, list) {
  const name = typeof given === "symbol" ? given : `${given}`;
  if (events.has(name) === list.length > 0) return void (list.length && events.set(name, list));
  list.length ? events.set(name, list) : events.delete(name);
  if (forwarders) forward(name);
  else if (SIGNALS[name]) watchSignal(SIGNALS[name]);
  else if (name === "memoryPressure") require("./facts").watchPressure(list.length > 0 && emit);
}
const removeEntry = (name, entry) =>
  replaceList(
    name,
    listOf(name).filter(other => other !== entry),
  );
const adder = (method, isOnce, isFirst) =>
  function (name, listener) {
    if (typeof listener !== "function") return $leaveToEngine(`process.${method}`, ...arguments);
    emit("newListener", name, listener);
    const entry = { listener, isOnce };
    return (replaceList(name, isFirst ? [entry, ...listOf(name)] : [...listOf(name), entry]), this ?? process);
  };
function removeListener(name, listener) {
  if (typeof listener !== "function") return $leaveToEngine("process.off", ...arguments);
  return (
    removeEntry(
      name,
      listOf(name).findLast(entry => entry.listener === listener),
    ),
    this ?? process
  );
}
const listeners = name => listOf(name).map(entry => entry.listener);
let listenerLimit = 10;
$provide("process.on", adder("on", false, false));
$provide("process.addListener", adder("addListener", false, false));
$provide("process.once", adder("once", true, false));
$provide("process.prependListener", adder("prependListener", false, true));
$provide("process.prependOnceListener", adder("prependOnceListener", true, true));
$provide("process.off", removeListener);
$provide("process.removeListener", removeListener);
$provide("process.removeAllListeners", function removeAllListeners(name) {
  for (const each of arguments.length ? [name] : [...events.keys()]) replaceList(each, []);
  return this ?? process;
});
$provide("process.emit", emit);
$provide("process.listeners", listeners);
$provide("process.rawListeners", listeners);
$provide("process.listenerCount", name => listOf(name).length);
$provide("process.eventNames", () => [...events.keys()]);
$provide("process.getMaxListeners", () => listenerLimit);
$provide("process.setMaxListeners", function setMaxListeners(n) {
  if (typeof n !== "number" || !(n >= 0)) return $leaveToEngine("process.setMaxListeners", ...arguments);
  listenerLimit = n >>> 0;
});

// The engine

let forwarders;
function forward(name) {
  if (name === "newListener") return;
  const known = forwarders.get(name);
  if (known) return (forwarders.delete(name), $leaveToEngine("process.off", name, known));
  const forwarder = (...args) => {
    if (name === "exit") emitExit(args[0]);
    else if (name === "uncaughtException" || name === "uncaughtExceptionMonitor") whileHandling(name, ...args);
    else emit(name, ...args);
  };
  (forwarders.set(name, forwarder), $leaveToEngine("process.on", name, forwarder));
}
hooks.handOver = () => {
  if (forwarders) return;
  forwarders = new Map();
  if (events.has("memoryPressure")) require("./facts").watchPressure(false);
  $leaveToEngine("process.removeAllListeners", "warning");
  for (const name of [...events.keys()]) forward(name);
};
/** The engine talks to a parent that has forked this process. Children must not take the channel for theirs. */
function openChannel() {
  $inEngine("process.connected");
  for (const name of ["NODE_CHANNEL_FD", "NODE_CHANNEL_SERIALIZATION_MODE"]) delete process.env[name];
}
const ofChannel = (key, otherwise) =>
  $sys.startupVariable("NODE_CHANNEL_FD") === undefined ? otherwise : $inEngine(key);
$provideLazily("process.send", () => ofChannel("process.send"));
$provideLazily("process.disconnect", () => ofChannel("process.disconnect"));
$provideLazily("process.channel", () => ofChannel("process.channel"));
$provideAccessor(
  "process.connected",
  () => ofChannel("process.connected", false),
  () => {},
);

// Signals

const namesOf = number => Object.keys(SIGNALS).filter(name => SIGNALS[name] === number && events.has(name));
let signalWatch;
function watchSignal(number) {
  if (!signalWatch) {
    const { Watch, READABLE } = require("./loop");
    const fd = $sys.signalPipe();
    if (fd < 0) throw require("./errors").systemError(fd, "pipe");
    const deliver = number =>
      namesOf(number).forEach(name => (name === "SIGWINCH" && $prelude.hurry(), emit(name, name, number)));
    signalWatch = new Watch(fd, () => $sys.readSome(fd).forEach?.(number => $prelude.soon(deliver, number)));
    signalWatch.context = undefined;
    hooks.takeSignals = signalWatch.callback;
    signalWatch.inBackground().want(READABLE);
  }
  $sys.listenToSignal(number, namesOf(number).length > 0);
}
$provide("process._kill", function _kill(pid, signal) {
  if (forwarders || arguments.length < 2) return $leaveToEngine("process._kill", ...arguments);
  return $sys.sendSignal(pid | 0, signal | 0);
});
$provide("process.kill", function kill(pid, signal) {
  const number =
    typeof signal === "number"
      ? signal | 0
      : typeof (signal ?? "") === "string"
        ? SIGNALS[signal ?? "SIGTERM"]
        : undefined;
  if (pid != (pid | 0) || number === undefined) return $leaveToEngine("process.kill", pid, signal);
  const errno = process._kill.call(globalThis, pid | 0, number) | 0;
  if (!errno) return true;
  const code = require("./errors").errnoName(-errno);
  const error = new Error(`kill() failed: ${code}: ${$sys.errnoDescription(errno)}`);
  throw unlisted(Object.assign(error, { syscall: "kill", errno, code }), "name", "SystemError");
});

// Exiting

let [isExiting, isHandling, isExitCalled, hasDrained] = [false, false, false, false];
function emitExit(code) {
  if (isExiting) return;
  isExiting = true;
  (emit("exit", code), hooks.uncork?.());
}
function reallyExit(given) {
  const code = Number.isInteger(given) ? given & 255 : 0;
  $prelude.engineLeads() ? $leaveToEngine("process.reallyExit", code) : $prelude.exit(code);
}
function exit(code) {
  hooks.uncork?.();
  if ($prelude.engineLeads() && !isExiting) return $leaveToEngine("process.exit", code);
  if (code != null) process.exitCode = Number.isSafeInteger(code) ? code & 255 : code;
  isExitCalled = !isExiting && !hasDrained;
  emitExit(process.exitCode ?? 0);
  isExitCalled = false;
  process.reallyExit(process.exitCode ?? 0);
}
$provide("process.exit", exit);
$provide("process.reallyExit", reallyExit);
$provideAccessor(
  "process._exiting",
  () => isExiting,
  () => {},
);
hooks.drained = () => void ((hasDrained = true), emit("beforeExit", process.exitCode ?? 0));
hooks.finish = () => {
  emitExit(process.exitCode ?? 0);
  // A listener has started it, and it would run what they have left behind.
  if ($prelude.engineLeads()) reallyExit(process.exitCode);
};

function whileHandling(...args) {
  isHandling = true;
  try {
    return emit(...args);
  } finally {
    isHandling = false;
  }
}
function textOf(error) {
  try {
    if (!(error instanceof Error)) return `error: ${$isObject(error) ? JSON.stringify(error) : String(error)}`;
    const frames = /\n    at [^]*/.exec(error.stack)?.[0].replaceAll(" (native:", " (") ?? "";
    return `${error.name === "Error" ? "error" : error.name}: ${error.message}${frames}`;
  } catch {
    return "error: uncaught exception";
  }
}
/** Until the loop has once drained, the listeners of exit cannot change the code of an error in a callback. */
function fail(error, code, goesOn, isOfCallback) {
  $prelude.printError(`${textOf(error)}\n`);
  if (isExitCalled && code === 1) return void (process.exitCode = code);
  const end = () => (emitExit((process.exitCode = code)), reallyExit(isOfCallback ? code : process.exitCode));
  goesOn && !isExiting ? $prelude.soon(end) : end();
}
function uncaught(error, origin = "uncaughtException", goesOn, isOfTopLevel) {
  if (isHandling) return fail(error, 7);
  if (forwarders && $leaveToEngine("process.hasUncaughtExceptionCaptureCallback")) return $prelude.report(error);
  whileHandling("uncaughtExceptionMonitor", error, origin);
  if (!whileHandling("uncaughtException", error, origin)) fail(error, 1, goesOn, !isOfTopLevel && !hasDrained);
}
hooks.hearsRejections = () => events.has("unhandledRejection");
hooks.handled = promise => void emit("rejectionHandled", promise);
hooks.rejected = (reason, promise) => {
  if (emit("unhandledRejection", reason, promise)) return;
  // Bun only sets this code after the listeners have run.
  ($prelude.printError(textOf(reason) + "\n"), emitExit(process.exitCode ?? 0), reallyExit(1));
};

// Warnings

const unlisted = (o, key, value) =>
  value === undefined
    ? o
    : Object.defineProperty(o, key, { value, writable: true, configurable: true, enumerable: false });
$provide("process.emitWarning", function emitWarning(warning, ...rest) {
  let [type = "Warning", code] = rest;
  let detail;
  if (type === "DeprecationWarning" && process.noDeprecation) return;
  if ($isObject(type) && !Array.isArray(type)) [code, detail, type] = [type.code, type.detail, type.type || "Warning"];
  if (typeof code === "function") code = undefined;
  if (typeof type !== "string") throw $ERR_INVALID_ARG_TYPE("type", "string", type);
  if (code !== undefined && typeof code !== "string") throw $ERR_INVALID_ARG_TYPE("code", "string", code);
  if (typeof warning === "string") warning = unlisted(new Error(warning || "Warning"), "name", type);
  else if (!(warning instanceof Error)) return $leaveToEngine("process.emitWarning", warning);
  unlisted(unlisted(warning, "code", code), "detail", typeof detail === "string" ? detail : undefined);
  const isDeprecation = warning.name === "DeprecationWarning";
  if (isDeprecation && process.noDeprecation) return;
  process.nextTick(isDeprecation && process.throwDeprecation ? uncaught : () => emit("warning", warning), warning);
});
let printWarning;
function onWarning(warning) {
  (printWarning ??= require("builtins/ProcessObjectInternals").createOnWarning(process))(warning);
}
if ($sys.startupVariable("NODE_NO_WARNINGS") !== "1") events.set("warning", [{ listener: onWarning, isOnce: false }]);

module.exports = { SIGNALS, uncaught, openChannel };
if ($prelude.engineLeads()) hooks.handOver();
