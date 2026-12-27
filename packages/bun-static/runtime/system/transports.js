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

/** For each transport, its TLS socket and what `waitForRoom` keeps. */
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
/** A close over unread input is a reset, which drops what the kernel has yet to send. A server leaves a body unread until it has answered. */
function discardInputAtClose(transport) {
  const { _destroy } = transport;
  let isOver = false;
  const restore = replace(transport, "_destroy", (error, ...args) => {
    const fd = transport._handle?.fd ?? -1;
    if (!isOver && !error && !transport.resetAndClosing && $sys.socketHasInput(fd))
      try {
        const buffer = Buffer.allocUnsafe(64 << 10);
        let left = MAX_DISCARDED / buffer.length;
        while (require("node:fs").readSync(fd, buffer) && --left && $sys.socketHasInput(fd));
      } catch {
        // The connection is gone already.
      }
    isOver = true;
    restore();
    return _destroy.call(transport, error, ...args);
  });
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
    // After destroySoon(), a descriptor would be closed by now, which is no uncaught error.
    if (transport.listenerCount("finish", transport.destroy)) secure.once("error", () => {});
    const error = Object.assign(new Error("write EPIPE"), { errno: -32, code: "EPIPE", syscall: "write" });
    // A response of HTTP would emit "finish" if its last write failed before the close.
    secure.once("close", () => callback(error)).destroy(error);
  });
}

/** It has ended the socket whose descriptor the carrier has. What was written so far is sent before `shutDown` is called. */
function endCarried(carrier, shutDown) {
  const { secure } = links.get(carrier);
  if (!secure.writable || carriesHttp2(secure)) return void secure.end();
  const { bytesWritten } = secure;
  failLateWrites(carrier, () => secure._handle?.bytesWritten >= bytesWritten);
  if (!secure.writableLength) return shutDown();
  secure.write("", error => error || setImmediate(() => secure.writable && shutDown()));
  while (secure.writableCorked) secure.uncork();
}

/** For each call of a socket's `end`. TLS passes null for its own, and a socket that is not half-open ends itself behind its peer. */
function noteEnd(socket, data) {
  const link = links.get(socket);
  if (!link || data === null || (socket.readableEnded && !socket.allowHalfOpen)) return;
  if (link.secure.writable || link.secure.writableLength) failLateWrites(socket, () => true);
}

/**
 * What is held back may have to follow the peer's end, so only TLS hears of that, and the program's own end comes after it.
 * Returns what to call when there is room again.
 */
function outlastEnd(link, socket, onEnd) {
  const { secure } = link;
  const { allowHalfOpen, end, _destroy } = socket;
  const listeners = socket.rawListeners("end");
  const passEnd = () => void (socket.destroyed || onEnd());
  socket.allowHalfOpen = true;
  socket.removeAllListeners("end").on("end", passEnd);
  socket.prependOnceListener("close", () => void (secure.writableLength && secure.destroy()));

  const deferredEnds = [];
  let writtenBeforeEnd;
  let isOver = false;
  function endUnlessHeld() {
    const handle = !isOver && link.isWaiting && secure.writableLength && secure._handle;
    // If TLS has been ended too, its close_notify follows its last write.
    if (handle && (secure.writableEnded || handle.bytesWritten - handle.writeQueueSize < writtenBeforeEnd)) return;
    for (const args of deferredEnds.splice(0)) end.apply(socket, args);
  }
  function endLast(...args) {
    writtenBeforeEnd ??= secure.bytesWritten;
    deferredEnds.push(args);
    endUnlessHeld();
    return socket;
  }
  // The socket may be connected again.
  function restoreAndDestroy(...args) {
    if (!isOver) {
      isOver = true;
      socket.allowHalfOpen = allowHalfOpen;
      socket.off("end", passEnd);
      for (const listener of listeners.reverse()) socket.prependListener("end", listener);
      for (const restore of replaced) restore();
      endUnlessHeld();
    }
    return _destroy.apply(socket, args);
  }
  const replaced = [replace(socket, "end", endLast), replace(socket, "_destroy", restoreAndDestroy)];
  return () => void (deferredEnds.length && setImmediate(endUnlessHeld));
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
    discardInputAtClose(this);
    // A carrier, which has a parent, outlasts the end anyway.
    if (!this._parent) link.afterRoom = outlastEnd(link, this, onEnd);
  }
  link.isWaiting = true;
  Duplex.prototype.write.call(this, "", error => {
    link.isWaiting = false;
    if (error || !(this.writable || secure.writableLength)) return;
    link.afterRoom?.();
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
    $noteEndOfSocket = noteEnd;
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
    afterRoom: undefined,
  });
}

module.exports = { endCarried, link };
