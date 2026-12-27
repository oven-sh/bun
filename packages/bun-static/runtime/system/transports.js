// The engine's TLS takes a socket of the program for a mere stream. This supplies what adopting its descriptor would have given it.
const Duplex = require("internal/streams/duplex");

const method = value => ({ __proto__: null, value, writable: true, configurable: true });

/** Gives an object a method of its own. Returns what takes it back, unless the program has replaced it in turn. */
function replace(object, name, value) {
  const former = Reflect.getOwnPropertyDescriptor(object, name);
  Reflect.defineProperty(object, name, method(value));
  return () => {
    if (object[name] !== value) return;
    if (former) Reflect.defineProperty(object, name, former);
    else Reflect.deleteProperty(object, name);
  };
}

/** For each transport, its TLS socket and its state. */
const links = new WeakMap();

/** It is not idle while the peer takes what it has written. */
function countSendingAsActivity(secure, transport) {
  const { _onTimeout } = secure;
  let sentBefore = 0;
  function onTimeout() {
    const handle = transport._handle;
    if (!handle?.writeQueueSize) return _onTimeout.call(secure);
    const sent = handle.bytesWritten - handle.writeQueueSize;
    if (sent <= sentBefore) return void secure.emit("timeout");
    sentBefore = sent;
    secure._unrefTimer();
  }
  replace(secure, "_onTimeout", onTimeout);
}

/** As in onReadEnd, a reset is no uncaught error if only a pipe listens for it, or if it comes behind close_notify. */
function ignoreUnheardReset(secure, transport) {
  function onError(error) {
    const isHeard = secure.listenerCount("error") > 0;
    if (isHeard && error?.syscall === "read") secure.once("error", () => {});
    if (!isHeard && error?.syscall && secure._readableState.ended) secure._hadError = true;
  }
  transport.prependListener("error", onError).once("close", () => transport.off("error", onError));
}

const MAX_DISCARDED = 16 << 20;
/**
 * A close over unread input is a reset, which drops what the kernel has yet to send.
 * A server leaves a body unread until it has answered, and a client may be done before it has read the tickets of its session.
 */
function discardInput(secure, fd) {
  if (!$sys.socketHasData(fd) || !secure._bytesDispatched) return;
  try {
    const buffer = Buffer.allocUnsafe(64 << 10);
    let left = MAX_DISCARDED / buffer.length;
    while (require("node:fs").readSync(fd, buffer) && --left && $sys.socketHasData(fd));
  } catch {
    // The connection is gone already.
  }
}

/** The program has ended the socket below. From when `isBehindEnd` holds, writes fail as they would on its descriptor. */
function failLateWrites(transport, isBehindEnd) {
  const link = links.get(transport);
  if (link.failsLateWrites) return;
  link.failsLateWrites = true;
  const { secure } = link;
  const { _writeGeneric } = secure;
  replace(secure, "_writeGeneric", (writev, chunk, encoding, callback) => {
    const fails = secure.writableLength && !secure.destroyed && isBehindEnd();
    if (!fails) return _writeGeneric.call(secure, writev, chunk, encoding, callback);
    const error = Object.assign(new Error("write EPIPE"), { errno: -32, code: "EPIPE", syscall: "write" });
    // A response of HTTP would emit "finish" if its last write failed before the close.
    secure.once("close", () => callback(error)).destroy(error);
  });
}

/** It has ended the socket whose descriptor the carrier has. What was written so far is sent before `shutDown` is called. */
function endCarried(carrier, shutDown) {
  const { secure } = links.get(carrier);
  if (!secure.writable || carriesHttp2(secure)) return void secure.end();
  if (!secure.writableLength) {
    // The next write may be an answer to the peer, so its error must not be uncaught. A pipe would throw what only it listens for.
    if (!secure.listenerCount("error")) return void secure.end();
    secure.once("error", () => {});
  }
  const bytesWritten = bytesWrittenTo(secure);
  failLateWrites(carrier, () => secure._handle?.bytesWritten >= bytesWritten);
  if (!secure.writableLength) return shutDown();
  secure.write("", error => error || setImmediate(() => secure.writable && shutDown()));
  while (secure.writableCorked) secure.uncork();
}

/** The getter throws in the middle of a write of several chunks. */
function bytesWrittenTo(secure) {
  try {
    return secure.bytesWritten;
  } catch {
    return secure._bytesDispatched + secure.writableLength;
  }
}

/**
 * For each call of a socket's `end`. Returns true if it takes the call over.
 * The end comes behind what TLS was given before it or in the same turn, which a descriptor would still send.
 */
function defersEnd(socket, ...args) {
  const link = links.get(socket);
  // A carrier has a parent. A socket that is not half-open ends itself behind its peer.
  if (!link || link.isClosed || socket._parent || (socket.readableEnded && !socket.allowHalfOpen)) return false;
  const { secure } = link;
  // TLS passes null for its own end.
  const cutsWrites = args[0] !== null && (secure.writable || secure.writableLength) && !carriesHttp2(secure);
  if (!cutsWrites && !link.hasWaited && !link.deferredEnds) return false;
  if (!link.deferredEnds) {
    link.deferredEnds = [];
    link.writtenBeforeEnd = bytesWrittenTo(secure);
    process.nextTick(ignoreErrorsAfterDestroySoon, secure, socket);
  }
  link.deferredEnds.push(args);
  if (cutsWrites) failLateWrites(socket, () => socket.writableEnded);
  if (cutsWrites && secure._secureEstablished) setImmediate(endUnlessHeld, link, socket);
  else endUnlessHeld(link, socket);
  return true;
}
/** A descriptor would be closed at once, so nothing that follows could be an uncaught error. */
function ignoreErrorsAfterDestroySoon(secure, socket) {
  if (socket.listenerCount("finish", socket.destroy)) secure.on("error", () => {});
}
function endUnlessHeld({ secure, isClosed, isWaiting, writtenBeforeEnd, deferredEnds }, socket) {
  const handle = !isClosed && isWaiting && secure.writableLength && secure._handle;
  // If TLS has been ended too, its close_notify follows its last write.
  if (handle && (secure.writableEnded || handle.bytesWritten - handle.writeQueueSize < writtenBeforeEnd)) return;
  for (const args of deferredEnds.splice(0)) Duplex.prototype.end.apply(socket, args);
}

/** For each call of a socket's `_destroy`. The socket may be connected again. */
function beforeClose(socket, error) {
  const link = links.get(socket);
  if (!link || link.isClosed) return;
  link.isClosed = true;
  link.restore?.();
  if (link.deferredEnds) endUnlessHeld(link, socket);
  if (!error && !socket.resetAndClosing) discardInput(link.secure, socket._handle?.fd ?? -1);
}

/** What is held back may have to follow the peer's end, so only TLS hears of that. Returns what takes this back. */
function outlastEnd(link, socket, onEnd) {
  const { secure } = link;
  const { allowHalfOpen, emit } = socket;
  socket.allowHalfOpen = true;
  socket.prependOnceListener("close", () => void (secure.writableLength && secure.destroy()));
  const restoreEmit = replace(socket, "emit", (name, ...args) => {
    if (name !== "end" || link.isClosed) return emit.call(socket, name, ...args);
    onEnd();
    return true;
  });
  return () => {
    socket.allowHalfOpen = allowHalfOpen;
    restoreEmit();
  };
}

/** A session that closes would drop the frames that are held back. Each tier has such a symbol of its own. */
const carriesHttp2 = secure =>
  Object.getOwnPropertySymbols(secure).some(key => key.description === "kCarriesHttp2" && secure[key]);

/** UpgradedDuplex.rs calls this on a transport, and then `waitForRoom` unless the kernel has taken all. */
function writeRecords(bytes) {
  this.write(bytes);
  return !this.writableLength || (links.get(this)?.isHttp2 ?? true);
}

/** Whether TLS has to keep its write pending, and hold further ones back, until `onRoom` is called. */
function waitForRoom(onRoom, onEnd) {
  const link = links.get(this);
  if (!link || link.isHttp2 || !this.writableLength || !this.writable || this.writableCorked) return false;
  const { secure } = link;
  if ((this.readableEnded && !this.allowHalfOpen) || secure.destroyed) return false;
  if ((link.isHttp2 = carriesHttp2(secure))) return false;
  if (!link.hasWaited) {
    link.hasWaited = true;
    countSendingAsActivity(secure, this);
    ignoreUnheardReset(secure, this);
    // A carrier, which has a parent, outlasts the end anyway.
    if (!this._parent) link.restore = outlastEnd(link, this, onEnd);
  }
  link.isWaiting = true;
  Duplex.prototype.write.call(this, "", error => {
    link.isWaiting = false;
    if (error || !(this.writable || secure.writableLength)) return;
    if (link.deferredEnds?.length) setImmediate(endUnlessHeld, link, this);
    onRoom(null);
  });
  return true;
}

/** See kStaticTellAddress in net.ts. */
function tellAddress(secure, isOfPeer) {
  if (!links.has(this)) return;
  const { family, address, port } = isOfPeer ? this._getpeername() : this._getsockname();
  if (family) return (secure[isOfPeer ? "_peername" : "_sockname"] = { family, address, port });
}

let hasLinked = false;
function link(secure, transport, Socket) {
  if (!hasLinked) {
    hasLinked = true;
    $defersEndOfSocket = defersEnd;
    $beforeCloseOfSocket = beforeClose;
    Reflect.defineProperty(Socket.prototype, "::bunStaticWrite::", method(writeRecords));
    Reflect.defineProperty(Socket.prototype, "::bunStaticWaitForRoom::", method(waitForRoom));
    $prelude.showToEngine(Socket.prototype, Symbol.for("::bunStaticTellAddress::"), tellAddress);
  }
  links.set(transport, {
    secure,
    isHttp2: false,
    hasWaited: false,
    isWaiting: false,
    failsLateWrites: false,
    isClosed: false,
    writtenBeforeEnd: undefined,
    deferredEnds: undefined,
    restore: undefined,
  });
}

module.exports = { endCarried, link };
