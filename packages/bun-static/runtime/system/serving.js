// The link to src/runtime/server/static_tier, where the servers of Bun.serve run on a loop of uWebSockets.

const { READABLE, Watch } = require("./loop");
const { tag } = require("./interfaces");

/** "Event" of mod.rs. */
// prettier-ignore
const [REQUEST, DRAINED, DATE, DATA, WRITABLE, ENDED, ABORTED, TIMEOUT, WATCH, OPEN, MESSAGE, PING, PONG, CLOSE, CORKED] =
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

/** The listeners, exchanges and peers that can get an event, by their native numbers. Routes have negative ones. */
const receivers = new Map();
/** The pipes that responses wait for, by descriptor. */
const pipes = new Map();
/** The streams that have collected some output. */
const unflushed = new Set();
/** Whether nothing of the program is below the native code on the stack, so that an event is a turn of its own. */
let isAtTop = false;
/** At the start of the tick, which goes on accepting before it would notice a reset. */
let sheddings = 0;
let isFlushDue = false;
let hasWarned = false;
let corked;

/** For a native that can cause events. */
function call(native, args, isTick = false) {
  const wasAtTop = isAtTop;
  isAtTop = isTick;
  try {
    return $sys.callingBack(onEvent, native, args);
  } finally {
    isAtTop = wasAtTop;
  }
}
const parseDate = Date.parse;
function onEvent(event, id, a, b, c, d, e, f, g, h) {
  if (event === WATCH) return watchPipe(id, a);
  if (event === CORKED) return corked();
  if (event === DATE) return parseDate(a);
  const outer = $sys.context();
  const isOverloaded = isAtTop && $prelude.shedLoad() !== sheddings;
  try {
    if (event === REQUEST) receivers.get(a).receive(id, b, c, d, e, f, g, h, isAtTop, isOverloaded);
    else deliver(event, receivers.get(id), a, b);
  } catch (error) {
    $prelude.report(error);
  }
  if (isAtTop) ($prelude.runJobs(), unflushed.size && flushStreams());
  $sys.setContext(outer);
}
function deliver(event, receiver, a, b) {
  if (!receiver) return;
  switch (event) {
    case DATA:
      return receiver.onData(a || undefined, b !== 0);
    case MESSAGE:
      return receiver.onMessage("message", a);
    case WRITABLE:
      return receiver.onWritable(a);
    case DRAINED:
    case ENDED:
      return receiver.onEnd();
    case ABORTED:
      return receiver.onAbort(a !== 0);
    case OPEN:
      return receiver.onOpen();
    case PING:
      return receiver.onMessage("ping", a);
    case PONG:
      return receiver.onMessage("pong", a);
    case CLOSE:
      return receiver.onClose(a, b);
    case TIMEOUT:
      if (!hasWarned) warn("Bun.serve() timed out a request after 10 seconds. Pass `idleTimeout` to configure.");
      hasWarned = true;
  }
}
function watchPipe(id, fd) {
  if (!id) return void (pipes.get(fd)?.want(0), pipes.delete(fd));
  // The exchange of a route that is a file has no receiver.
  const onReadable = () => (receivers.has(id) ? receivers.get(id).onReadable() : call($sys.exchangeSendFile, [id]));
  const watch = new Watch(fd, onReadable).hold(false);
  ((watch.context = undefined), pipes.set(fd, watch), watch.want(READABLE));
}

function flushStreams() {
  $sys.setContext(undefined);
  for (const stream of unflushed) (unflushed.delete(stream), stream.flush(false));
}
/** After the jobs of this turn, which may write more. */
function flushSoon(stream) {
  unflushed.add(stream);
  if (!isFlushDue) ((isFlushDue = true), $prelude.soon(() => ((isFlushDue = false), flushStreams())));
}
/** Gives the result of the function, whose messages leave together. */
function whileCorked(id, f) {
  let result;
  corked = () => void ((corked = undefined), (result = f()));
  call($sys.peerCork, [id]);
  return (corked?.(), result);
}

/** Returns whether servers can run. */
function start() {
  if ($prelude.hooks.isServing) return true;
  const timer = $sys.serverLoop();
  if (!(timer >= 0)) return false;
  // A tick serves every socket that is ready, so timers and immediates come before the next.
  const tick = isDue => {
    sheddings = $prelude.shedLoad();
    (call($sys.serverTick, [isDue], true), (watch.turns = Infinity));
  };
  const watch = new Watch(timer, tick).inBackground();
  ((watch.context = undefined), watch.want(READABLE));
  const { uncork } = $prelude.hooks;
  $prelude.hooks.uncork = () => (uncork?.(), call($sys.serverFlush, []));
  $prelude.hooks.mayCork?.();
  // Unless process.js takes care of that.
  $prelude.hooks.finish ??= () => $prelude.hooks.uncork();
  $prelude.hooks.uncaught ??= (...args) => require("./process").uncaught(...args);
  return ($prelude.hooks.isServing = true);
}

const addressOf = found =>
  Array.isArray(found) ? { address: found[0], family: found[0].includes(":") ? "IPv6" : "IPv4", port: found[1] } : null;
const warn = text => $prelude.printError(`warn: ${text}\n`);

/** Gives a class the looks of one of Bun's. */
function asNativeClass(C) {
  for (const key of Object.getOwnPropertyNames(C.prototype))
    if (key !== "constructor") Object.defineProperty(C.prototype, key, { enumerable: true });
  return (tag(C.prototype, C.name), C);
}

module.exports = { asNativeClass, receivers, call, flushSoon, whileCorked, start, addressOf, warn };
