// The native sockets and listeners that node:net expects, over channels.js.

const [EBADF, EAGAIN, EINVAL, EPIPE, ENAMETOOLONG, ECONNABORTED, ECANCELED] = [-9, -11, -22, -32, -36, -103, -125];
const channels = () => require("./channels");
const bytesOf = (x, encoding) =>
  typeof x === "string" ? Buffer.from(x, encoding === "buffer" ? "utf8" : encoding) : require("./contexts").ownBytes(x);

class Handle {
  channel = undefined;
  handlers = undefined;
  data = undefined;
  bytesRead = 0;
  bytesWritten = 0;
  isHeld = true;
  isOpen = false;
  isWriting = false;
  /** The handle of TLS that has taken over the channel. */
  above = undefined;

  onOpen() {
    this.isOpen = true;
    this.handlers.open(this);
  }
  onData(bytes) {
    this.bytesRead += bytes.length;
    this.handlers.data(this, bytes);
  }
  onEnd() {
    this.handlers.end(this);
  }
  onDrain(errno) {
    if (this.isWriting) ((this.isWriting = false), this.handlers.writeComplete(this, errno));
  }
  onClose(errno) {
    const { isOpen } = this;
    [this.channel, this.isOpen] = [undefined, false];
    if (!isOpen) return errno && this.handlers.connectError(this, { errno });
    this.handlers.close(this, errno ? require("./errors").systemError(errno, "read") : undefined);
    // The end of the input may give the socket a better reason.
    if (this.data?.destroyed)
      this.isWriting && this.data.encrypted
        ? process.nextTick(() => process.nextTick(() => this.onDrain(ECANCELED)))
        : this.onDrain(ECANCELED);
    else if (this.isWriting) $prelude.soon(() => this.onDrain(ECANCELED));
  }

  writeBuffered(chunk, encoding) {
    const bytes = bytesOf(chunk, encoding);
    const status = this.channel?.write(bytes) ?? EBADF;
    if (status === false && typeof chunk !== "string" && this.channel) channels().copyLast(this.channel, bytes);
    if (status !== EBADF) this.bytesWritten += bytes.length;
    return this.above ? status || true : ((this.isWriting = !status), status);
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
  pause() {
    this.above || this.channel?.pause(true);
  }
  resume() {
    this.above || this.channel?.pause(false);
  }
  ref() {
    ((this.isHeld = true), this.above || this.channel?.hold(true));
  }
  unref() {
    ((this.isHeld = false), this.above || this.channel?.hold(false));
  }
  setNoDelay(isOn) {
    return $sys.socketOption(this.fd, 6, 1, +isOn) >= 0;
  }
  setKeepAlive(isOn, delay) {
    return $sys.socketKeepAlive(this.fd, isOn, delay / 1000);
  }
  getTypeOfService(value = -1) {
    const family = this.localFamily;
    if (!family) return this.fd < 0 ? EBADF : EINVAL;
    return family === "IPv6" ? $sys.socketOption(this.fd, 41, 67, value) : $sys.socketOption(this.fd, 0, 1, value);
  }
  setTypeOfService(value) {
    return Math.min(this.getTypeOfService(value), 0);
  }
  get fd() {
    return this.channel?.fd ?? -1;
  }
  get writeQueueSize() {
    return this.channel?.unsent ?? 0;
  }
}
for (const [ofPeer, side] of ["local", "remote"].entries())
  for (const [n, part] of ["Address", "Family", "Port"].entries())
    Object.defineProperty(Handle.prototype, side + part, {
      get() {
        return $sys.socketName(this.fd, ofPeer)?.[n];
      },
    });

/** A channel over any stream of Node. */
class StreamChannel {
  fd = -1;
  unsent = 0;
  constructor(stream) {
    this.stream = stream;
  }
  get #isWritable() {
    return !this.stream.destroyed && !this.stream.writableEnded;
  }
  write(bytes) {
    if (!this.#isWritable) return EPIPE;
    this.unsent += bytes.length;
    const finish = error => (this.unsent -= bytes.length) || this.owner.onDrain(error ? EPIPE : 0);
    try {
      this.stream.write(bytes, error => process.nextTick(finish, error));
    } catch (error) {
      this.owner.owner.onFailure(error);
    }
    return false;
  }
  end() {
    if (this.#isWritable) this.stream.end();
  }
  pause(isPaused) {
    isPaused ? this.stream.pause() : this.stream.resume();
  }
  hold(isHeld) {
    isHeld ? this.stream.ref?.() : this.stream.unref?.();
  }
  close() {
    this.stream.destroySoon && !this.stream.destroyed ? this.stream.destroySoon() : this.end();
  }
}
function secure(below, { data, socket, tls }) {
  const handle = new (require("./tls").SecureHandle)();
  [handle.data, handle.handlers, handle.isOpen] = [data, socket, true];
  handle.wrap(below, tls);
  return (process.nextTick(() => handle.channel && handle.onOpen()), handle);
}
$provide("socket_body.bind.ts:upgradeDuplexToTLS", (stream, options) => {
  const handle = secure(new StreamChannel(stream), options);
  return [
    handle,
    [bytes => handle.channel?.onData(bytesOf(bytes)), () => handle.channel?.onEnd(), () => handle.channel?.onClose(0)],
  ];
});
$provide("socket_body.bind.ts:upgradeTLSDeferred", (raw, options) => {
  if (!raw.channel || raw.above) return;
  raw.channel.hold(true);
  (raw.above = secure(raw.channel, options)).raw = raw;
  return [raw, raw.above];
});
// That makes node:net treat a socket of the engine as any other stream.
$provide("socket_body.bind.ts:isNamedPipeSocket", handle => !(handle instanceof Handle));
$provide("socket_body.bind.ts:getBytesRead", handle => handle.bytesRead ?? 0);
$provide("socket_body.bind.ts:hasPendingRead", handle => $sys.socketHasInput(handle?.fd ?? -1));
$provide("socket_body.bind.ts:checkServerIdentityInHandshake", (handle, checks) => (handle.checksName = checks));
const nothing = () => {};
$provide("socket_body.bind.ts:releaseHeldFlight", nothing);
$provide("socket_body.bind.ts:firstFlightBeforeFin", nothing);
$provide("node_http_binding.bind.ts:httpConnectionOf", handle =>
  handle?.channel?.isHttp ? handle.channel : undefined,
);
$provide(
  "node_net_binding.bind.ts:newDetachedSocket",
  isSecure => new (isSecure ? require("./tls").SecureHandle : Handle)(),
);
const STARTED = { catch: nothing };
$provide("node_net_binding.bind.ts:doConnect", (handle, given) => {
  if (handle.channel) return;
  const options = $optionsIn(given);
  [handle.data, handle.handlers] = [options.data, options.socket];
  const isNew = options.fd === undefined;
  const fd = isNew
    ? $sys.socketConnect(options.hostname, options.unix ? -1 : options.port, options.localAddress, options.localPort)
    : $sys.socketAdopt(options.fd);
  if (fd < 0) return (handle.onClose(fd === ENAMETOOLONG ? EINVAL : fd), STARTED);
  const channel = (handle.channel = new (channels().Channel)(fd, handle, isNew));
  channel.hold(handle.isHeld);
  if (options.tls) handle.wrap(channel, options.tls);
  else if (options.pauseOnConnect || options.fdIsWriteOnly) channel.pause(true);
  if (options.fdIsWriteOnly) handle.resume = nothing;
  return (isNew || handle.onOpen(), STARTED);
});

class Listener {
  #watch;
  constructor(fd, { unix, data, socket, pauseOnConnect }) {
    const { Watch, READABLE } = require("./loop");
    [this.fd, this.unix] = [fd, unix];
    this.#watch = new Watch(fd, () => {
      const accepted = $sys.socketAccept(fd);
      if (accepted === EAGAIN || accepted === ECONNABORTED) return;
      // Without a descriptor to spare, it would stay readable.
      if (accepted < 0) return (this.#watch.want(0), setTimeout(() => this.#watch?.want(READABLE), 100));
      const handle = Object.assign(new Handle(), { data, handlers: socket, listener: this });
      (handle.channel = new (channels().Channel)(accepted, handle, false)).pause(!!pauseOnConnect);
      handle.onOpen();
    });
    this.#watch.want(READABLE);
  }
  getsockname(out) {
    const name = $sys.socketName(this.fd, false);
    if (name) [out.family, out.address, out.port] = [name[1], name[0], name[2]];
  }
  ref() {
    this.#watch?.hold(true);
  }
  unref() {
    this.#watch?.hold(false);
  }
  stop() {
    if (!this.#watch) return;
    if (this.unix?.charCodeAt(0)) $sys.socketUnlink(this.unix);
    (this.#watch.want(0), $sys.closeDescriptor(this.fd));
    [this.#watch, this.fd] = [undefined, -1];
  }
}
function listen(given) {
  const options = $optionsIn(given);
  const { unix, port, hostname } = options;
  // As socket_flags of Handlers.rs.
  const flags = (options.exclusive ? 1 : options.reusePort ? 20 : 0) | (options.ipv6Only ? 8 : 0);
  const fd =
    options.fd !== undefined
      ? $sys.socketAdopt(options.fd, true)
      : !unix && (typeof hostname !== "string" || hostname.includes("\0"))
        ? EINVAL
        : $sys.socketListen(unix ?? hostname, unix ? -1 : port, flags);
  if (fd.length)
    throw new (require("internal/dns").DNSException)(require("./addresses").nameError(fd[0]), "getaddrinfo", hostname);
  if (fd < 0) throw require("./errors").systemError(fd, "listen");
  return new Listener(fd, options);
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

/** The engine's TLS reads one of these sockets as a stream. Those who have read it so far must not hear what follows. */
function endPlainText(socket, wrap) {
  const names = socket?._handle instanceof Handle ? ["data", "readable"] : [];
  const earlier = names.map(name => socket.rawListeners(name));
  const made = wrap();
  names.forEach((name, n) => earlier[n].forEach(listener => socket.removeListener(name, listener)));
  return made;
}

module.exports = { Handle, endPlainText, listen, sendServer, sendSocket };
