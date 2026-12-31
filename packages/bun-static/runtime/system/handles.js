// The native sockets and listeners that node:net expects, over channels.js.

const { Acceptor, flagsOf } = require("./acceptors");

const [EBADF, EINVAL, EPIPE, ENAMETOOLONG, ECANCELED] = [-9, -22, -32, -36, -125];
const channels = () => require("./channels");
const bytesOf = (x, encoding) =>
  typeof x === "string" ? Buffer.from(x, encoding === "buffer" ? "utf8" : encoding) : require("./contexts").ownBytes(x);
const fdOf = handle => handle.channel?.fd ?? -1;
/** Gives a handle a descriptor. A connection that is under way keeps the process alive in any case. */
function attach(handle, fd, isConnecting) {
  const channel = (handle.channel = new (channels().Channel)(fd, handle, isConnecting));
  return ((channel.watchesInPause = channel.drainsOnReset = true), channel);
}

class Handle {
  channel = undefined;
  handlers = undefined;
  data = undefined;
  bytesRead = 0;
  bytesWritten = 0;
  isHeld = true;
  isOpen = false;
  isWriting = false;
  isWriteOnly = false;
  hasLeftHttp = false;
  /** The handle of TLS that has taken over the channel. A RawHandle of adoption.js has itself. */
  above = undefined;
  /** The session of HTTP/2 that takes the input in the place of the handlers. */
  reader = undefined;

  onOpen() {
    this.isOpen = true;
    this.#updateHold();
    this.handlers.open(this);
  }
  onData(bytes) {
    this.bytesRead += bytes.length;
    this.reader ? this.reader.onData(bytes) : this.handlers.data(this, bytes);
  }
  /** What the handler throws is an error of the socket. */
  tell(handler, value) {
    try {
      handler(this, value);
    } catch (error) {
      this.handlers.error(this, error);
    }
  }
  onEnd() {
    this.tell(this.handlers.end);
  }
  /** A session of node:http2, or TLS above this, decides itself how much it still reads. */
  get closesAtFailure() {
    return !this.reader && !this.above;
  }
  onDrain(errno) {
    if (this.isWriting) ((this.isWriting = false), this.handlers.writeComplete(this, errno));
    this.reader?.onDrain(errno);
  }
  onClose(errno) {
    const { isOpen, channel } = this;
    [this.channel, this.isOpen] = [undefined, false];
    // A session of node:http2 reports a read that fails, but not the reset that a write has found.
    if (this.reader?.isPeerGone()) errno = 0;
    this.reader?.onClose();
    if (!isOpen) return (errno || channel) && this.handlers.connectError(this, { errno: errno || ECANCELED });
    this.#cancelWrite();
    this.tell(this.handlers.close, errno ? require("./errors").systemError(errno, "read") : undefined);
  }
  #cancelWrite() {
    const { handlers } = this;
    if (this.isWriting) ((this.isWriting = false), $prelude.post(() => handlers.writeComplete(this, ECANCELED)));
  }
  /** Closes its connection without an event, so that it can make another. Returns false if the connection is not its own. */
  abandon() {
    const { channel } = this;
    if (channel.isHttp || channel.isBorrowed || channel.fd < 0 || this.above || this.isWriteOnly) return false;
    (channel.close(true), this.reader?.onClose(), this.#cancelWrite());
    [this.channel, this.isOpen, this.bytesRead] = [undefined, false, 0];
    return true;
  }

  writeBuffered(chunk, encoding) {
    const bytes = bytesOf(chunk, encoding);
    // A stream below may destroy the socket, which then takes the count.
    this.bytesWritten += bytes.length;
    const status = this.channel?.write(bytes) ?? EBADF;
    if (status === false && typeof chunk !== "string" && this.channel)
      channels().copyLast(this.channel, require("./copies").withOrigin(bytes, chunk));
    if (status === EBADF) this.bytesWritten -= bytes.length;
    if (this.above) return status || true;
    this.isWriting = !status;
    // If that has closed the channel, no event is left to complete the write.
    if (!this.channel) this.#cancelWrite();
    return status;
  }
  shutdown() {
    this.channel?.end();
  }
  close(_, resets) {
    this.above?.close(_, resets);
    if (this.channel?.isHttp) this.channel.closeForHandle(resets);
    else if (this.channel) (this.channel.close(resets), this.onClose(0));
  }
  end() {
    this.close();
  }
  terminate() {
    this.close(undefined, true);
  }
  /** For a server. */
  upgradeTLS(options) {
    if (this.channel && !this.isOpen)
      throw require("./errors").codedError(
        TypeError,
        "ERR_INVALID_ARG_TYPE",
        "upgradeTLS requires an established socket",
      );
    const pair = takeOver(this, options);
    if (pair) (pair[1].onOpen(), options.initialData && pair[1].channel?.onData(bytesOf(options.initialData)));
    return pair;
  }
  pause() {
    this.above || this.channel?.pause(true);
  }
  resume() {
    this.above || this.isWriteOnly || this.channel?.pause(false);
  }
  #updateHold() {
    if (this.isOpen && !this.above) this.channel?.hold(this.isHeld);
  }
  ref() {
    ((this.isHeld = true), this.#updateHold());
  }
  unref() {
    ((this.isHeld = false), this.#updateHold());
  }
  setNoDelay(isOn) {
    return $sys.socketOption(fdOf(this), 6, 1, +isOn) >= 0;
  }
  setKeepAlive(isOn, delay) {
    return $sys.socketKeepAlive(fdOf(this), isOn, delay / 1000);
  }
  getTypeOfService(value = -1) {
    const family = this.localFamily;
    if (!family) return fdOf(this) < 0 ? EBADF : EINVAL;
    return family === "IPv6"
      ? $sys.socketOption(fdOf(this), 41, 67, value)
      : $sys.socketOption(fdOf(this), 0, 1, value);
  }
  setTypeOfService(value) {
    return Math.min(this.getTypeOfService(value), 0);
  }
  get fd() {
    return fdOf(this);
  }
  get readyState() {
    return !this.channel ? -1 : this.isOpen ? 1 : 2;
  }
  get writeQueueSize() {
    return this.channel?.unsent ?? 0;
  }
}
$hidesFields(Handle, "TCPSocket");
for (const [ofPeer, side] of ["local", "remote"].entries())
  for (const [n, part] of ["Address", "Family", "Port"].entries())
    Object.defineProperty(Handle.prototype, side + part, {
      get() {
        return $sys.socketName(fdOf(this), ofPeer)?.[n];
      },
    });

/** A channel over any stream of Node. */
class StreamChannel {
  fd = -1;
  unsent = 0;
  #waits = true;
  constructor(stream) {
    this.stream = stream;
  }
  get #isWritable() {
    return !this.stream.destroyed && !this.stream.writableEnded;
  }
  write(bytes) {
    if (!this.#isWritable) return EPIPE;
    if (this.#waits) this.unsent += bytes.length;
    const finish = error => !this.#waits || (this.unsent -= bytes.length) || this.owner.onDrain(error ? EPIPE : 0);
    try {
      this.stream.write(bytes, error => process.nextTick(finish, error));
    } catch (error) {
      this.owner.owner.onFailure(error);
    }
    return !this.#waits;
  }
  /** A stream whose input has ended may end its output in a tick, so it has to get what is still queued above. */
  stopWaiting() {
    [this.#waits, this.unsent] = [false, 0];
    this.owner.onDrain(0);
  }
  end() {
    if (this.#isWritable) this.stream.end();
  }
  pause(isPaused) {
    isPaused ? this.stream.pause() : this.stream.resume();
  }
  hold(isHeld) {
    const method = isHeld ? this.stream.ref : this.stream.unref;
    if (typeof method === "function") method.call(this.stream);
  }
  close() {
    try {
      this.stream.destroySoon && channels().has(this.stream, "destroySoon") && !this.stream.destroyed
        ? this.stream.destroySoon()
        : this.end();
    } catch (error) {
      $prelude.report(error);
    }
  }
}
function secure(below, { data, socket, tls, isServer }) {
  const handle = new (require("./tls").SecureHandle)();
  [handle.data, handle.handlers, handle.isOpen] = [data, socket, true];
  handle.wrap(below, tls);
  if (isServer) (handle.accept(), handle.setVerifyMode(!!tls.requestCert, !!tls.rejectUnauthorized));
  return handle;
}
function takeOver(raw, options) {
  if (raw.channel?.isHttp && options.isServer) raw.channel.leaveHttp();
  if (!raw.channel || raw.above) return;
  raw.channel.hold(true);
  (raw.above = secure(raw.channel, options)).raw = raw;
  raw.above.channel.acceptor = $optionsIn(raw).listener;
  return [raw, raw.above];
}
/** Whether the engine's TLS cannot do the like, and takes the socket as a stream. See adoption.js. */
function isBusy(handle) {
  if (!(handle instanceof Handle) || handle.isWriteOnly || handle.reader) return true;
  if (!handle.channel || handle.above) return false;
  if (handle.channel.isHttp && !handle.channel.isLeaving && !handle.writeQueueSize) handle.channel.leaveHttp();
  return !(handle.channel instanceof channels().Channel) || handle.writeQueueSize > 0;
}
function openSoon(handle) {
  const { channel } = handle;
  const open = () => channel && handle.channel === channel && handle.onOpen();
  // A tick would then come in the middle of that other handshake.
  require("./tls").SecureHandle.answers ? $prelude.soon(open) : process.nextTick(open);
}
let socketsOverStreams;
/** Whether a socket has TLS over a stream, or had it. Its writes wait for the stream, as in Node, so they can fail where those of Bun cannot. */
const isOverStream = socket => !!socketsOverStreams?.has(socket);
$provide("socket_body.bind.ts:upgradeDuplexToTLS", (stream, options, staysHalfOpen) => {
  (socketsOverStreams ??= new WeakSet()).add(options.data);
  const handle = secure(new StreamChannel(stream), options);
  const { channel } = handle;
  channel.staysHalfOpen = staysHalfOpen;
  openSoon(handle);
  const onData = bytes => handle.channel?.onData(bytesOf(bytes));
  const onEnd = () =>
    handle.channel && (channel.feeds > 1 ? queueMicrotask(onEnd) : (channel.below.stopWaiting(), handle.onEnd()));
  return [handle, [onData, onEnd, () => handle.channel?.onClose(0)]];
});
$provide("socket_body.bind.ts:upgradeTLSDeferred", (raw, options) => {
  const pair = takeOver(raw, options);
  return (pair && openSoon(pair[1]), pair);
});
// That makes node:net treat a socket of the engine as any other stream.
$provide("socket_body.bind.ts:isNamedPipeSocket", handle => !(handle instanceof Handle));
$provide(
  "socket_body.bind.ts:getBytesRead",
  handle => (handle.bytesRead ?? 0) + (handle.above === handle ? handle.bytesReadByEngine : 0),
);
$provide("socket_body.bind.ts:hasPendingRead", handle => $sys.socketHasInput(handle?.fd ?? -1));
$provide("socket_body.bind.ts:checkServerIdentityInHandshake", (handle, checks) => (handle.checksName = checks));
const nothing = () => {};
$provide("socket_body.bind.ts:releaseHeldFlight", handle => {
  const top = handle instanceof Handle && (handle.above ?? handle);
  if (top && channels().has(top, "onDestroy")) top.onDestroy();
});
$provide("socket_body.bind.ts:firstFlightBeforeFin", nothing);
$provide("socket_body.bind.ts:hangupClosesUnsent", nothing);
$provide("node_http_binding.bind.ts:httpConnectionOf", handle =>
  handle?.channel?.isHttp ? handle.channel : undefined,
);
$provide(
  "node_net_binding.bind.ts:newDetachedSocket",
  isSecure => new (isSecure ? require("./tls").SecureHandle : Handle)(),
);
/** Returns an errno for what the loop cannot watch: a file, or what it watches already. */
function adopt(fd) {
  const { READABLE, Watch } = require("./loop");
  const watch = new Watch($sys.socketAdopt(fd), nothing);
  return watch.fd < 0 ? watch.fd : watch.want(READABLE) || (watch.want(0), watch.fd);
}
const STARTED = { catch: nothing };
$provide("node_net_binding.bind.ts:doConnect", (handle, given) => {
  if (!(handle instanceof Handle) || (handle.channel && !handle.abandon())) return;
  const options = $optionsIn(given);
  [handle.data, handle.handlers] = [options.data, options.socket];
  const isNew = options.fd === undefined;
  // What is only written to keeps its mode. If it blocks, nothing is left to lose at an exit.
  let fd;
  do
    fd = isNew
      ? $sys.socketConnect(options.hostname, options.unix ? -1 : options.port, options.localAddress, options.localPort)
      : options.fdIsWriteOnly
        ? options.fd
        : adopt(options.fd);
  while (isNew && $prelude.mayOpenAgain(fd));
  if (fd < 0) return (handle.onClose(fd === ENAMETOOLONG ? EINVAL : fd), STARTED);
  const channel = attach(handle, fd, isNew);
  if (options.fdIsWriteOnly) ((handle.isWriteOnly = true), (channel.watchesInPause = channel.drainsOnReset = false));
  // A pipe then fails with ENOTSOCK.
  else channel.isSocket = true;
  if (options.tls) handle.wrap(channel, options.tls, options.pauseOnConnect);
  else if (options.pauseOnConnect || options.fdIsWriteOnly) channel.pause(true);
  return (isNew || handle.onOpen(), STARTED);
});

class Listener extends Acceptor {
  #handlers;
  #pauses;
  constructor(fd, { unix, data, socket, pauseOnConnect }, tls) {
    super(fd, unix);
    [this.data, this.tls, this.#handlers, this.#pauses] = [data, tls, socket, !!pauseOnConnect];
  }
  onAccept(fd) {
    const { tls } = this;
    const handle = tls ? new (require("./tls").SecureHandle)() : new Handle();
    [handle.data, handle.handlers, handle.listener] = [this.data, this.#handlers, this];
    const channel = attach(handle, fd, false);
    tls ? handle.wrap(channel, tls) : channel.pause(this.#pauses);
    this.prepare(handle);
    if (tls) handle.accept();
    handle.onOpen();
  }
  /** A server of node:http replaces this. */
  prepare() {}
}
$hidesFields(Listener, "Listener");
/** As is_valid_hostname, for what is not an address. */
const HOSTNAME = /^(?=.{1,253}\.?$)(?:[-\w/*\x80-\uffff]{1,63}(?:\.|$))+$/;
const EAI_NONAME = -2;
function listen(given) {
  const options = $optionsIn(given);
  const { unix, port } = options;
  const hostname = `${options.hostname}`;
  const tls = options.tls && require("./tls").optionsOfListener(options.tls, !options.socket);
  let fd;
  do
    fd =
      options.fd !== undefined
        ? $sys.socketAdopt(options.fd, true)
        : !unix && !$sys.addressBytes(hostname.replace(/%[^\0]*$/, "")) && !HOSTNAME.test(hostname)
          ? [EAI_NONAME]
          : $sys.socketListen(unix ?? hostname, unix ? -1 : port, flagsOf(options));
  while ($prelude.mayOpenAgain(fd, true));
  if (typeof fd !== "number")
    throw new (require("internal/dns").DNSException)(require("./addresses").nameError(fd[0]), "getaddrinfo", hostname);
  if (fd < 0) throw require("./errors").systemError(fd, "listen");
  return new Listener(fd, options, tls);
}

// As `serialize` of Ipc.ts, which calls these. Undefined refuses the handle, and null sends the message without it.

function sendServer(server) {
  if (server[require("internal/net/symbols").kRealListen]) return;
  const native = server._handle;
  return native ? { native, type: "net.Server", fd: native.fd, closes: false } : null;
}
function sendSocket(socket, keepsOpen) {
  if (typeof socket[Symbol.for("::buntls::")] === "function") return;
  const { _handle: native, _server: server } = socket;
  if (!native) return null;
  if (!keepsOpen) {
    if (server) (server._connections--, server._emitCloseIfDrained?.(), (socket._server = undefined));
    socket.setTimeout(0);
    [native.data, socket._handle] = [undefined, null];
  }
  return { native, type: "net.Socket", fd: native.fd, closes: !keepsOpen };
}

/** The engine's TLS may read one of these sockets as a stream. Those who have read it so far must not hear what follows. */
function endPlainText(socket, wrap) {
  const names = socket?._handle instanceof Handle ? ["data", "readable"] : [];
  const earlier = names.map(name => socket.rawListeners(name));
  const made = wrap();
  names.forEach((name, n) => earlier[n].forEach(listener => socket.removeListener(name, listener)));
  return made;
}

let initInEngine;
/** Calls the engine's initAcceptedTLSSocket, after which its socket reports the handshake to this server. */
function acceptInEngine(server, socket) {
  if (!initInEngine) {
    const { prototype } = $inEngine("node:net.Server");
    const key = Object.getOwnPropertySymbols(prototype).find(key => key.description === "kArmHandshakeTimeout");
    initInEngine = prototype[key];
  }
  Reflect.apply(initInEngine, server, [socket]);
}

module.exports = {
  Handle,
  acceptInEngine,
  bytesOf,
  endPlainText,
  isBusy,
  isOverStream,
  listen,
  sendServer,
  sendSocket,
};
