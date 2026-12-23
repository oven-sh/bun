// The events of the process, and its end. Once the engine leads, it has the listeners, and the lists here only save trips.

// The program may have replaced the global variable.
const process = $prelude.process();
const hooks = $prelude.hooks;
const SIGNALS = Object.setPrototypeOf($data.signalNumbers, null);
/** Each list is replaced rather than changed. */
const events = new Map();
const listOf = name => events.get(typeof name === "symbol" ? name : `${name}`) ?? [];

/** Unlike that of node:events, it goes on after a listener that throws. */
function emit(name, ...args) {
  if (isHeardInEngine(name)) return $leaveToEngine("process.emit", name, ...args);
  const list = listOf(name);
  if (name === "error" && !list.length) uncaught(args[0]);
  for (const entry of list) {
    // An earlier listener may have started the engine.
    if (entry.isOnce) entry.keptAt < 0 ? removeEntry(name, entry) : $sys.removeKeptListener(entry.keptAt);
    try {
      Reflect.apply(entry.listener, process, args);
    } catch (error) {
      // Bun ends the turn that a signal has come in.
      if (name !== "error" && listenerCount("error")) emit("error", error);
      else uncaught(error, undefined, isInSignal);
    }
  }
  return list.length > 0;
}
function replaceList(given, list) {
  const name = typeof given === "symbol" ? given : `${given}`;
  if (events.has(name) === list.length > 0) return void (list.length && events.set(name, list));
  list.length ? events.set(name, list) : events.delete(name);
  if (isShared) return;
  if (SIGNALS[name]) signalContexts.set(name, list.length ? $sys.context() : undefined);
  if (SIGNALS[name]) watchSignal(SIGNALS[name]);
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
    if (isShared) $leaveToEngine(`process.${method}`, name, listener);
    else {
      emit("newListener", name, listener);
      // One of those listeners may have started the engine.
      if (isShared) addQuietly(method, name, listener);
    }
    if (isShared && name === "exit") uncorkLast();
    // Such a one is not kept here, so the engine emits that event.
    if (isShared && (isOnce || $isObject(name))) return process;
    const entry = { listener, isOnce, keptAt: -1 };
    return (replaceList(name, isFirst ? [entry, ...listOf(name)] : [...listOf(name), entry]), process);
  };
function removeListener(name, listener) {
  if (typeof listener !== "function") return $leaveToEngine("process.off", ...arguments);
  if (isShared) $leaveToEngine("process.off", name, listener);
  return (
    removeEntry(
      name,
      listOf(name).findLast(entry => entry.listener === listener),
    ),
    process
  );
}
const listeners = name => (isHeardInEngine(name) ? listenersInEngine(name) : listOf(name).map(entry => entry.listener));
let listenerLimit = 10;
function removeAllListeners(...names) {
  for (const name of names.length ? [names[0]] : [...events.keys()]) replaceList(name, []);
  if (isShared) $leaveToEngine("process.removeAllListeners", ...names);
  return process;
}
function setMaxListeners(n) {
  if (typeof n !== "number" || !(n >= 0)) return $leaveToEngine("process.setMaxListeners", ...arguments);
  listenerLimit = n >>> 0;
}
const listenerCount = name => (isHeardInEngine(name) ? listenersInEngine(name) : listOf(name)).length;
const eventNames = () =>
  [...new Set([...(isShared ? $leaveToEngine("process.eventNames") : []), ...events.keys()])].filter(listenerCount);
const getMaxListeners = () => listenerLimit;

/** For any other receiver, the engine makes an emitter and keeps it in `_events`. */
const onOther = (name, receiver, args) => $prelude.engine("call", $inEngine(`process.${name}`), receiver, ...args);
function asMethod(name, f, length = f.length) {
  const { [name]: method } = {
    [name](...args) {
      return this === process ? f(...args) : onOther(name, this, args);
    },
  };
  return Object.defineProperty(method, "length", { value: length });
}
// A stack trace only shows a name that is written out.
const { emit: emitAsMethod } = {
  emit(name, ...args) {
    if (this !== process) return onOther("emit", this, [name, ...args]);
    return emit(name, ...args);
  },
};
$provide("process.on", asMethod("on", adder("on", false, false)));
$provide("process.addListener", asMethod("addListener", adder("addListener", false, false)));
$provide("process.once", asMethod("once", adder("once", true, false)));
$provide("process.prependListener", asMethod("prependListener", adder("prependListener", false, true)));
$provide("process.prependOnceListener", asMethod("prependOnceListener", adder("prependOnceListener", true, true)));
$provide("process.off", asMethod("off", removeListener));
$provide("process.removeListener", asMethod("removeListener", removeListener));
$provide("process.removeAllListeners", asMethod("removeAllListeners", removeAllListeners, 1));
$provide("process.emit", emitAsMethod);
$provide("process.listeners", asMethod("listeners", listeners));
$provide("process.rawListeners", asMethod("rawListeners", listeners));
$provide("process.listenerCount", asMethod("listenerCount", listenerCount));
$provide("process.eventNames", asMethod("eventNames", eventNames));
$provide("process.getMaxListeners", asMethod("getMaxListeners", getMaxListeners));
$provide("process.setMaxListeners", asMethod("setMaxListeners", setMaxListeners));

// The engine

let isShared = false;
/** By event, whether the engine's list was the same as the one here, when its lists had been changed so many times. */
let [sameLists, comparedAt] = [undefined, -1];
/** Whether only the engine knows the listeners. */
function isHeardInEngine(given) {
  if (!isShared || (isExiting && given === "exit" && !sharesExit)) return false;
  if (typeof given !== "string" && typeof given !== "symbol") return true;
  const changes = $sys.listenerChanges();
  if (changes !== comparedAt || sameLists.size > 256) [sameLists, comparedAt] = [new Map(), changes];
  return !sameLists.getOrInsertComputed(given, hasSameList);
}
function hasSameList(name) {
  const [ours, theirs] = [listOf(name), listenersInEngine(name)];
  return ours.length === theirs.length && ours.every((entry, n) => entry.listener === theirs[n]);
}
const listenersInEngine = name => [...$leaveToEngine("process.listeners", name)].filter(f => f !== uncork);
const uncork = () => hooks.uncork?.();
/** A listener of "exit" may write to a connection. */
function uncorkLast() {
  $leaveToEngine("process.off", "exit", uncork);
  addQuietly("on", "exit", uncork);
}
/** Without emitting "newListener". */
function addQuietly(method, name, listener) {
  const key = typeof name === "symbol" ? name : `${name}`;
  $sys.addQuietly(true);
  try {
    $leaveToEngine(`process.${method}`, key, listener);
  } finally {
    $sys.addQuietly(false);
  }
}
let sharesExit = false;
hooks.handOver = () => {
  if (isShared) return;
  [isShared, sharesExit] = [true, !isExiting];
  if (events.has("memoryPressure")) require("./facts").watchPressure(false);
  if (hasWarningOptions()) printerOfEngine = $leaveToEngine("process.listeners", "warning")[0];
  $leaveToEngine("process.removeAllListeners", "warning");
  // The engine may have some of its own.
  $sys.keepLastListeners();
  const outer = $sys.context();
  for (const [name, list] of [...events]) {
    if (name === "exit" && !sharesExit) continue;
    $sys.setContext(signalContexts.get(name));
    for (const entry of list) {
      addQuietly(entry.isOnce ? "once" : "on", name, entry.listener);
      if (entry.isOnce) (removeEntry(name, entry), (entry.keptAt = $sys.keepLastListeners() - 1));
    }
    if (name === "exit") uncorkLast();
  }
  $sys.setContext(outer);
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

const namesOf = number => Object.keys(SIGNALS).filter(name => SIGNALS[name] === number && listenerCount(name));
/** The listeners of a signal run in the asynchronous context that the first was added in. */
const signalContexts = new Map();
let isInSignal = false;
function emitSignal(name, ...args) {
  const outer = $sys.context();
  isInSignal = true;
  ($sys.setContext(signalContexts.get(name)), emit(name, ...args), $sys.setContext(outer));
  isInSignal = false;
}
let signalWatch;
function watchSignal(number) {
  if (!signalWatch) {
    const { Watch, READABLE } = require("./loop");
    const fd = $sys.signalPipe();
    if (fd < 0) throw require("./errors").systemError(fd, "pipe");
    const deliver = number =>
      namesOf(number).forEach(name => (name === "SIGWINCH" && $prelude.hurry(), emitSignal(name, name, number)));
    signalWatch = new Watch(fd, () =>
      $sys.readSome(fd).forEach?.(number => require("./mail").post(() => deliver(number))),
    );
    signalWatch.context = undefined;
    hooks.takeSignals = signalWatch.callback;
    signalWatch.inBackground().want(READABLE);
  }
  $sys.listenToSignal(number, namesOf(number).length > 0);
}
$provide("process._kill", function _kill(pid, signal) {
  if (isShared || arguments.length < 2) return $leaveToEngine("process._kill", ...arguments);
  const errno = $sys.sendSignal(pid | 0, signal | 0);
  // One that the process sends itself is a task at once. That does not start the loop again.
  if (!isDrained) hooks.takeSignals?.();
  return errno;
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
let hasOutlasted = false;
function exit(code) {
  hooks.uncork?.();
  if (hasOutlasted) process.exitCode ??= 1;
  if ($prelude.engineLeads() && !isExiting) return $leaveToEngine("process.exit", code);
  if (code != null) process.exitCode = Number.isSafeInteger(code) ? code & 255 : code;
  isExitCalled = !isExiting && !hasDrained;
  emitExit(process.exitCode ?? 0);
  isExitCalled = false;
  const { reallyExit } = process;
  if (typeof reallyExit !== "function") throw new TypeError("process.reallyExit is not a function");
  reallyExit.call(process, process.exitCode ?? 0);
}
$provide("process.exit", exit);
$provide("process.reallyExit", reallyExit);
$provideAccessor(
  "process._exiting",
  () => isExiting || (isShared && $inEngine("process._exiting")),
  () => {},
);
let isDrained = false;
hooks.drained = () => {
  hasDrained = isDrained = true;
  emit("beforeExit", process.exitCode ?? 0);
  isDrained = false;
};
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
const printReport = error => $prelude.printError(require("./printedErrors").reportOf(error));
const endAsFailed = () => (emitExit((process.exitCode = 1)), reallyExit(process.exitCode));
function outlasts(error) {
  if (isExiting || !$prelude.outlastsError(endAsFailed)) return false;
  printReport(error);
  // Only a program that has set the code sees it change.
  if (process.exitCode !== undefined) process.exitCode = 1;
  // An engine that starts later has not heard of the error.
  if (!hasOutlasted) process.prependListener("beforeExit", endAsFailed);
  return (hasOutlasted = true);
}
function fail(error, code, goesOn) {
  printReport(error);
  if (isExitCalled && code === 1) return void (process.exitCode = code);
  const end = () => (emitExit((process.exitCode = code)), reallyExit(process.exitCode));
  goesOn && !isExiting ? $prelude.soon(end) : end();
}
function uncaught(error, origin = "uncaughtException", goesOn) {
  if (isHandling) return fail(error, 7);
  if (typeof process._fatalException !== "function") reallyExit(6);
  if (isShared && $leaveToEngine("process.hasUncaughtExceptionCaptureCallback")) return $prelude.report(error);
  // The engine has to know that it is handling an error, in case a listener throws.
  if (isShared && !isExiting) return $prelude.report(error);
  whileHandling("uncaughtExceptionMonitor", error, origin);
  if (whileHandling("uncaughtException", error, origin)) return;
  if (origin !== "uncaughtException" || !outlasts(error)) fail(error, 1, goesOn);
}
hooks.hearsRejections = () => listenerCount("unhandledRejection") > 0;
hooks.handled = promise => void emit("rejectionHandled", promise);
hooks.rejected = (reason, promise) => {
  if (emit("unhandledRejection", reason, promise) || outlasts(reason)) return;
  ($sys.setContext(undefined), printReport(reason), endAsFailed());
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
  else if (!(warning instanceof Error)) {
    if ($isObject(warning)) return $leaveToEngine("process.emitWarning", warning);
    throw $ERR_INVALID_ARG_TYPE("warning", "string or Error", warning);
  }
  unlisted(unlisted(warning, "code", code), "detail", typeof detail === "string" ? detail : undefined);
  const isDeprecation = warning.name === "DeprecationWarning";
  if (isDeprecation && process.noDeprecation) return;
  process.nextTick(isDeprecation && process.throwDeprecation ? uncaught : () => emit("warning", warning), warning);
});
/** Only the engine's listener follows these. */
const hasWarningOptions = () =>
  $sys.startupVariable("NODE_REDIRECT_WARNINGS") ||
  $sys.startupOptions().some(word => /^--(disable-warning|redirect-warnings|trace-(warnings|deprecation))/.test(word));
let printWarning, printerOfEngine;
function onWarning(warning) {
  if (hasWarningOptions()) return void ($inEngine("process.pid"), printerOfEngine?.call(process, warning));
  (printWarning ??= require("builtins/ProcessObjectInternals").createOnWarning(process))(warning);
}
if ($sys.startupVariable("NODE_NO_WARNINGS") !== "1" && !hooks.isQuiet())
  events.set("warning", [{ listener: onWarning, isOnce: false, keptAt: -1 }]);

module.exports = { SIGNALS, uncaught, openChannel };
if ($prelude.engineLeads()) hooks.handOver();
