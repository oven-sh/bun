// The engine's TLS adopts the descriptor of a socket of the library, as it does that of its own. See adoptStaticHandle in net.ts.

const { Handle, bytesOf } = require("./handles");

const EBADF = -9;
const [TCP, TCP_NODELAY] = [6, 1];

/** forStaticTier of the engine's node:net. */
let engine;

/** What a RawHandle has for a channel. */
class Twin {
  isHttp = false;
  isBorrowed = true;
  /** The raw half of the engine's pair. Until there is one, the handle that is being upgraded. */
  handle;
  constructor(handle) {
    this.handle = handle;
  }
  get fd() {
    return this.handle.fd;
  }
  get unsent() {
    return this.handle.writeQueueSize;
  }
  write(bytes) {
    return engine.writeRaw(this.handle, bytes);
  }
  end() {
    this.handle.shutdown();
  }
}

/** The handle of the socket from then on. */
class RawHandle extends Handle {
  /** The raw half and that of TLS. */
  #pair;
  constructor(plain, own) {
    super();
    [this.channel, this.above, this.isOpen] = [new Twin(own), this, true];
    [this.data, this.handlers] = [plain.data, plain.handlers];
    [this.bytesRead, this.bytesWritten] = [plain.bytesRead, plain.bytesWritten];
  }
  /** Returns whether the socket has a timeout. */
  onUpgraded(twin, secure) {
    this.#pair = [twin, secure];
    if (this.channel) this.channel.handle = twin;
    return !!this.data?.[require("internal/timers").kTimeout];
  }
  noteTimeout() {
    for (const half of this.#pair) half[engine.kStaticIsUntimed] = false;
  }
  get bytesReadByEngine() {
    return engine.getBytesRead(this.#pair[0]);
  }
  onRecords() {
    this.data?._unrefTimer();
  }
  onWritten(status) {
    this.handlers.writeComplete(this, status);
  }
  onDestroy() {
    if (this.channel) engine.releaseHeldFlight(this.channel.handle);
  }
  writeBuffered(chunk, encoding) {
    const bytes = bytesOf(chunk, encoding);
    const status = this.channel?.write(bytes) ?? EBADF;
    if (status !== EBADF) this.bytesWritten += bytes.length;
    return status;
  }
  close(_, resets) {
    resets ? this.channel?.handle.terminate() : this.channel?.handle.close();
  }
}

/**
 * Gives the descriptor of a plain handle to `own`, a new handle of the engine. Returns what takes the place of the plain one.
 * If it has none left, `own` stays unconnected, which the upgrade reports.
 */
function give(plain, own, forStaticTier) {
  engine = forStaticTier;
  if (plain.above) return;
  const { channel } = plain;
  const raw = new RawHandle(plain, own);
  if (!channel || channel.isHttp || channel.unsent) return raw;
  const { fd } = channel;
  const isDelayed = $sys.socketOption(fd, TCP, TCP_NODELAY, -1) === 0;
  const open = () => engine.openDescriptor(own, fd, raw);
  const graphs = $optional("./module-graphs");
  if (!(graphs ? graphs.inGraphOf(graphs.contextOfOwner(channel), open) : open())) return raw;
  channel.forget();
  $sys.leaveDescriptorToEngine(fd);
  [plain.channel, plain.isOpen] = [undefined, false];
  if (plain.hasLeftHttp) engine.hangupClosesUnsent(own);
  if (isDelayed) own.setNoDelay(false);
  if (channel.wantsEnd) own.shutdown();
  if (!plain.isHeld) own.unref();
  return raw;
}

/**
 * If plain writes or the last messages of HTTP are pending, calls `adopt` behind them and returns true.
 * The socket reads nothing until then.
 */
function awaitsIdle(socket, adopt) {
  const handle = socket._handle;
  if (!(handle instanceof Handle) || handle.isWriteOnly || !socket.writable) return false;
  const http = handle.channel?.isHttp && handle.channel.onLeave ? handle.channel : undefined;
  if (!http && !socket.writableLength && !handle.writeQueueSize) return false;
  const early = socket.read(socket.readableLength);
  if (http?.leavesAfterBody) socket.pause();
  else (handle.pause(), (handle.isWriteOnly = true));
  function proceed() {
    ((handle.isWriteOnly = false), handle.resume());
    if (early && !socket.readableEnded) socket.pause().unshift(early);
    adopt();
  }
  if (http) http.onLeave = () => process.nextTick(proceed);
  else socket.write("", error => error || process.nextTick(proceed));
  return true;
}

const closeWithTLSSocket = (socket, raw) => engine.closeWithTLSSocket(socket, raw);

module.exports = { awaitsIdle, closeWithTLSSocket, give };
