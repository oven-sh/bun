// What the clients of Postgres, MySQL and Redis have in common: callbacks, timers and the options of TLS.
const { codedError } = require("./errors");
const { noteSent } = require("./loop");
const { contextFor } = require("./sockets");

const MAX_REPEATS = 10;
const DISCONNECTED = "Client network socket disconnected before secure TLS connection was established";

const define = (o, key, value, enumerable = true) =>
  Object.defineProperty(o, key, { __proto__: null, value, writable: true, enumerable, configurable: true });
const invalidArgument = message => codedError(TypeError, "ERR_INVALID_ARG_TYPE", message);
const outOfMemory = () => new RangeError("Out of memory");

/** Of a view or a buffer. */
function bytesOf(x) {
  const isDetached = $prelude.isHost(x) && (ArrayBuffer.isView(x) ? x.buffer : x)?.detached;
  const bytes = isDetached ? "" : $readableBytes(x);
  if (bytes === undefined) throw outOfMemory();
  return bytes;
}

/** A connection outlives the request that made it, and its events belong to none. */
function withoutContext(f, a, b) {
  const context = $sys.context();
  $sys.setContext(undefined);
  try {
    return f(a, b);
  } finally {
    $sys.setContext(context);
  }
}
const startTimer = (f, delay) => withoutContext($prelude.setTimeout, f, Math.min(delay, 2 ** 31 - 1)).unref();

/** Whether the event is one after each of whose callbacks the jobs run. */
let runsJobs = false;
function withJobs(f) {
  runsJobs = true;
  try {
    f();
  } finally {
    runsJobs = false;
  }
}
/** As enter_event_loop_scope. */
function inScope(f, self, args) {
  const isOutermost = runsJobs;
  runsJobs = false;
  try {
    return Reflect.apply(f, self, args);
  } finally {
    if (isOutermost) ($sys.setContext(undefined), $prelude.runJobs());
    runsJobs = isOutermost;
  }
}
function callReporting(f, args) {
  try {
    return Reflect.apply(f, this, args);
  } catch (error) {
    $prelude.report(error);
  }
}
const callBack = (f, self, ...args) =>
  runsJobs ? inScope(callReporting, self, [f, args]) : callReporting.call(self, f, args);

/** The descriptor that a native may send to, or else -1. */
const socketOf = channel => (channel.isReady ? channel.fd : -1);
/** Takes what such a native gives if it had any output. Returns whether the channel has room for more. */
const passOn = (channel, rest) => (typeof rest === "number" ? (noteSent(), true) : channel.write(rest[0]) === true);

/** A listener of "exit" may yet send something. */
function noteDial() {
  const hooks = $prelude.hooks;
  if (!hooks.hasDatabase) ((hooks.hasDatabase = true), hooks.mayCork?.());
}

const verifiesByDefault = () =>
  $firstEnv.NODE_TLS_REJECT_UNAUTHORIZED !== "0" || !Object.hasOwn($firstEnv, "NODE_TLS_REJECT_UNAUTHORIZED");
const isAbsentOr = (x, type) => x == null || typeof x === type;
/** It has no context if an option is wrong, and may then be undefined. */
function tlsOf(given, mayVerify) {
  if (!$isObject(given)) return;
  const options = $optionsIn(given);
  const { serverName = options.servername, rejectUnauthorized, checkServerIdentity, ALPNProtocols } = options;
  if (!isAbsentOr(serverName, "string") || serverName?.includes("\0")) return;
  if (!isAbsentOr(rejectUnauthorized, "boolean") || !isAbsentOr(checkServerIdentity, "function")) return;
  if (!isAbsentOr(ALPNProtocols, "string") && !$readableBytes(ALPNProtocols)) return;
  if (options.requestCert !== undefined && typeof options.requestCert !== "boolean") return;
  const verifies = mayVerify && (rejectUnauthorized ?? verifiesByDefault());
  return {
    context: contextFor(given),
    given: undefined,
    name: serverName ?? "",
    verifies,
    check: verifies ? checkServerIdentity : undefined,
  };
}

/** Throws what a connection fails with if "checkServerIdentity" does not approve. */
function askAboutIdentity(check, name, secure) {
  try {
    const certificate = require("./certificates").peerCertificate(secure.id, false);
    if (!certificate?.raw)
      throw codedError(
        Error,
        "ERR_TLS_CERT_ALTNAME_INVALID",
        "tls.checkServerIdentity could not be asked about the server's certificate",
      );
    const result = check(name, certificate);
    if ($isObject(result) && !$isPromise(result)) throw result;
    if (result) throw $ERR_INVALID_RETURN_VALUE("undefined or an Error", "tls.checkServerIdentity", result);
  } catch (reason) {
    secure.dropLastMessage();
    throw reason;
  }
}

module.exports = {
  DISCONNECTED,
  MAX_REPEATS,
  askAboutIdentity,
  bytesOf,
  callBack,
  define,
  inScope,
  invalidArgument,
  noteDial,
  outOfMemory,
  passOn,
  socketOf,
  startTimer,
  tlsOf,
  withJobs,
  withoutContext,
};
