// Bun.listen and Bun.connect. They follow socket_body.rs and Listener.rs, and loop.c of uSockets for the order of events.
// TLS, and a socket from a descriptor, are the engine's.
// Spelled: \bBun\.(listen|connect)\b|\b(listen|connect)\b.{0,200}\} = globalThis\.Bun\b

const { Acceptor, flagsOf } = require("./acceptors");
const { Backlog, discard, isCrowded } = require("./backlogs");
const { codedError, systemError } = require("./errors");
const { READABLE, WRITABLE, FAILED, HUNG_UP, Watch, noteSent } = require("./loop");

const [ENOENT, EBADF, EAGAIN, EINVAL, ENAMETOOLONG] = [-2, -9, -11, -22, -36];
const [ECONNRESET, ETIMEDOUT, ECANCELED] = [-104, -110, -125];
const EPOLLONESHOT = 1 << 30;
const MAX_WRITE = 2 ** 18;
const [ACCEPTED_TIMEOUT, LAST_STEP, LINGER_TIME, MAX_LINGERED] = [120, 500, 10e3, 8 * 1024 * 1024];
// prettier-ignore
const HANDLERS = ["open", "close", "error", "data", "drain", "handshake", "end", "connectError", "timeout", "session", "keylog", "serverName", "alpnCallback", "pskCallback", "writeComplete"];
// prettier-ignore
const READ = new Set([...HANDLERS, "binaryType", "socket", "allowHalfOpen", "exclusive", "reusePort", "ipv6Only", "unix", "tls", "fd", "localAddress", "localPort", "pauseOnConnect", "host", "hostname", "port"]);

const invalid = message => codedError(TypeError, "ERR_INVALID_ARG_TYPE", message);
const isUpTo = (n, most) => Number.isInteger(n) && n >= 0 && n <= most;
const nothing = () => {};

// Options. These return undefined for what is left to the engine.

function handlersOf(given) {
  if (!$isObject(given) || Array.isArray(given)) return;
  const [options, handlers] = [$optionsIn(given), { __proto__: null, context: $sys.context() }];
  for (const name of HANDLERS) if (typeof ((handlers[name] = options[name]) ?? nothing) !== "function") return;
  const { binaryType = "buffer" } = options;
  if (!["buffer", "Buffer", "uint8array", "Uint8Array", "arraybuffer", "ArrayBuffer"].includes(binaryType)) return;
  handlers.binaryType = binaryType.toLowerCase();
  if (handlers.data || handlers.drain) return handlers;
}
/** Whether reading it runs nothing of the program, so that the engine may read it again. */
function isInert(o) {
  if (!$isObject(o) || Array.isArray(o)) return false;
  for (; o && o !== Object.prototype && o !== Function.prototype; o = Object.getPrototypeOf(o)) {
    if ($prelude.isHost(o) ? require("node:util/types").isProxy(o) : $prelude.partsOfProxy(o)) return false;
    for (const key of Object.getOwnPropertyNames(o))
      if (READ.has(key) && !Object.hasOwn(Object.getOwnPropertyDescriptor(o, key), "value")) return false;
  }
  return true;
}
const asksForTLS = (tls, listens) => (tls ?? false) !== false && !(listens && require("./tlsOptions").isBlank(tls));
/** The sockets of a listener share it. */
function configOf(given, listens) {
  if (!isInert(given) || $isInModuleGraph()) return;
  const options = $optionsIn(given);
  if (!isInert(options.socket)) return;
  const { data, allowHalfOpen, exclusive, reusePort, ipv6Only, unix, tls, fd } = options;
  const handlers = handlersOf(options.socket);
  if (!handlers || asksForTLS(tls, listens) || fd !== undefined || options.localAddress || options.localPort) return;
  if (![allowHalfOpen, exclusive, reusePort, ipv6Only].every(x => x === undefined || typeof x === "boolean")) return;
  const [flags, pauses] = [flagsOf({ exclusive, reusePort, ipv6Only }), !!options.pauseOnConnect];
  const config = { __proto__: null, handlers, data, allowHalfOpen, flags, pauses };
  if (typeof unix === "string" && unix.indexOf("\0") > 0) return;
  if (unix)
    return typeof unix === "string" && (config.unix = unix.replace(/^(file|unix|sock):\/\//, "")) ? config : undefined;
  const { hostname = options.host, port } = options;
  [config.hostname, config.port] = [hostname, typeof port === "string" && /^\d+$/.test(port) ? +port : port];
  const isHost =
    typeof hostname === "string" &&
    ($sys.dnsFamily(hostname) || /^(?=[a-z].{0,252}$)([\w-]{1,63}(\.|$))+$/i.test(hostname));
  if (isHost && isUpTo(config.port, 65535)) return config;
}

// What is rare goes through a socket of the engine.

function socketOfEngine(fd, handlers, data, allowHalfOpen) {
  let real;
  const socket = { ...handlers, open: opened => void (real = opened) };
  return ($leaveToEngine("Bun.connect", { fd, data, socket, allowHalfOpen }), real);
}
/** That does not know the host, and would check the certificate against "localhost". */
const withServerName = (tls, name) =>
  new Proxy(
    {},
    { __proto__: null, has: () => true, get: (_, key) => (key === "serverName" ? name : $optionOf(tls, key)) },
  );
/** Calls back with a socket of the engine, and the descriptor of its peer. */
function withScratchSocket(f) {
  const [near, far] = $sys.socketPair() ?? [];
  if (far === undefined) throw new Error("Failed to open a socket");
  const socket = socketOfEngine(near, { data: nothing });
  try {
    return f(socket, far);
  } finally {
    (socket.terminate(), $sys.closeDescriptor(far));
  }
}
function bytesByEngine(method, ...args) {
  return withScratchSocket((socket, peer) => {
    const parts = [];
    let left;
    try {
      left = socket.end(...args);
    } catch {
      // The error names the method.
      socket[method](...args);
    }
    for (; left > 0; socket.flush()) left -= parts[parts.push($sys.readSome(peer)) - 1].length;
    return Buffer.concat(parts);
  });
}
function bytesToSend(method, data, offset, length, encoding) {
  const isText = typeof data === "string";
  if (isText && length === undefined && typeof offset === "string" && Buffer.isEncoding(offset))
    return Buffer.from(data, offset);
  if (encoding === undefined && (isText || ArrayBuffer.isView(data) || data instanceof ArrayBuffer)) {
    const bytes = isText ? Buffer.from(data) : require("./contexts").ownBytes(data);
    if (offset === undefined && length === undefined) return bytes;
    const from = offset === undefined ? 0 : offset;
    if (isUpTo(from, bytes.length) && (length === undefined || isUpTo(length, bytes.length - from)))
      return bytes.subarray(from, length === undefined ? bytes.length : from + length);
  }
  return bytesByEngine(method, data, offset, length, encoding);
}

/** Closes it when the peer has, because unread input would make the kernel drop the output. */
function linger(fd, isHeld, callback) {
  let count = 0;
  const onClose = (errno, resets) => (timer.close(), channel.close(resets), callback?.(errno));
  const onData = bytes => channel.pause((count += bytes.length) >= MAX_LINGERED);
  const channel = new (require("./channels").Channel)(fd, { onData, onClose });
  const timer = $prelude.setTimeout(onClose, LINGER_TIME);
  channel.watchesInPause = true;
  (channel.hold(false), channel.end(), isHeld || timer.unref());
  return { timer, reset: () => channel.fd < 0 || onClose(0, true) };
}

let open, failToConnect, closeForListener;

class TCPSocket {
  #fd = -1;
  #watch;
  #config;
  #data;
  #names;
  #timer;
  #timeout = 0;
  #bytesWritten = 0;
  /** What end() has not sent yet, and whether there has been any. */
  #tail;
  #hadTail = false;
  #sendError = 0;
  #lingering;
  #isHeld = true;
  #isPaused = false;
  #isShutDown = false;
  #hasEnded = false;
  #wantsDrain = false;

  constructor(config) {
    [this.#config, this.#data] = [config, config.data];
  }

  // Events

  #invoke(f, args) {
    const [{ context }, outer] = [this.#config.handlers, $sys.context()];
    try {
      return ($sys.setContext(context ?? outer), Reflect.apply(f, this, args));
    } finally {
      $sys.setContext(outer);
    }
  }
  /** Returns whether it has failed. */
  #call(name, ...args) {
    const f = this.#config.handlers[name];
    if (!f) return void (name === "error" && $prelude.report(args[1]));
    try {
      const result = this.#invoke(f, args);
      if (name === "open" && Error.isError(result)) throw result;
    } catch (error) {
      return (name === "error" ? $prelude.report(error) : this.#call("error", this, error), true);
    }
  }
  #update() {
    const input = this.#isPaused || this.#hasEnded ? FAILED : READABLE;
    this.#watch?.want(this.#wantsDrain && !this.#isShutDown ? input | WRITABLE : input);
  }
  #onEvents(events) {
    const [hasFailed, hasHungUp] = [events & FAILED, events & HUNG_UP];
    if (events & WRITABLE && !hasFailed) {
      this.#wantsDrain = false;
      this.#tail ? this.#sendTail() : this.#call("drain", this);
      ($prelude.runJobs(), this.#update());
    }
    let isAtEnd = false;
    const reads = () => hasFailed || (events !== WRITABLE && !this.#isPaused);
    for (let count = 0; this.#fd >= 0 && !this.#hasEnded && reads(); count++) {
      const bytes = this.#watch.read(false);
      if (bytes === EAGAIN) break;
      if (typeof bytes === "number") return this.#finish(bytes);
      if ((isAtEnd = bytes.length === 0)) break;
      const [type, readsAgain] = [this.#config.handlers.binaryType, this.#watch.readsAgain(bytes.length, count)];
      this.#call(
        "data",
        this,
        type === "buffer" ? bytes : type === "uint8array" ? new Uint8Array(bytes) : new Uint8Array(bytes).buffer,
      );
      if (!hasFailed && !hasHungUp && !readsAgain) return;
      $prelude.runJobs();
    }
    if (this.#fd < 0) return;
    // The rest of the input waits for resume().
    if (this.#isPaused && !this.#hasEnded && !hasFailed) return hasHungUp && this.#watch.want(FAILED | EPOLLONESHOT);
    if (isAtEnd || (hasHungUp && !hasFailed)) {
      if (this.#isShutDown) return this.#finish(0);
      if (!this.#hasEnded) this.#onEnd();
      if (hasHungUp) return this.#finish(0);
    }
    if (hasFailed) this.#finish(-Math.max($sys.socketOption(this.#fd, 1, 4, -1), 0) || ECONNRESET);
  }
  #onEnd() {
    const staysOpen = this.#config.handlers.end && this.#config.allowHalfOpen;
    this.#hasEnded = this.#wantsDrain = true;
    (this.#call("end", this), $prelude.runJobs());
    staysOpen || this.#tail ? this.#update() : this.#close();
  }
  #onTimeout() {
    const wasSending = this.#tail;
    this.#call("timeout", this);
    if (wasSending && this.#tail) this.#reset(ETIMEDOUT, "write");
  }
  #startTimer() {
    const outer = $sys.context();
    (this.#timer?.close(), $sys.setContext(undefined));
    const delay = Math.min(this.#timeout * 1000, 2 ** 31 - 1);
    // In two steps, so that a process that has been stopped first reads what has arrived meanwhile.
    const finish = () => (this.#timer = $prelude.setTimeout(() => this.#onTimeout(), LAST_STEP).unref());
    this.#timer = delay ? $prelude.setTimeout(finish, delay - LAST_STEP).unref() : undefined;
    $sys.setContext(outer);
  }

  static {
    open = (socket, fd, timeout) => {
      [socket.#fd, socket.#timeout, socket.#isPaused] = [fd, timeout, socket.#config.pauses];
      (socket.#watch = new Watch(fd, events => socket.#onEvents(events))).context = undefined;
      (socket.#update(), socket.#startTimer());
      if (socket.#call("open", socket)) socket.#close();
    };
    failToConnect = (socket, { promise, reject }, error) => {
      const { connectError } = socket.#config.handlers;
      // As in Bun, the socket holds the loop for one more turn.
      $prelude.soon(nothing);
      const stack = connectError && Object.getOwnPropertyDescriptor(error, "stack");
      try {
        const result = connectError ? socket.#invoke(connectError, [socket, $withoutStack(error)]) : error;
        if (Error.isError(result)) throw result;
        // Whoever awaits it does find one.
        if (stack && !Object.hasOwn(error, "stack"))
          Reflect.defineProperty(error, "stack", { __proto__: null, ...stack });
        (promise.catch(nothing), reject(error));
      } catch (error) {
        reject(error);
      }
    };
    closeForListener = socket => (socket.#tail ? socket.#reset(0) : socket.#finish(0));
  }

  // Closing

  #detach() {
    const fd = this.#fd;
    (this.#watch.want(0), this.#timer?.close(), noteSent(), discard(this.#tail));
    this.#watch = this.#timer = this.#tail = undefined;
    return ((this.#fd = -1), fd);
  }
  #reportClose(errno, syscall = "read") {
    this.#call("close", this, errno ? $withoutStack(systemError(errno, syscall)) : undefined);
    this.#config.acceptor?.forget(this);
  }
  #finish(errno, syscall) {
    if (this.#fd < 0) return;
    if (this.#sendError || (this.#tail && !errno)) [errno, syscall] = [this.#sendError || ECANCELED, "write"];
    $sys.closeDescriptor(this.#detach());
    this.#reportClose(errno, syscall);
  }
  #reset(errno, syscall) {
    ($sys.socketResetOnClose(this.#fd), this.#finish(errno, syscall));
  }
  #close() {
    if (this.#fd < 0) return;
    if (this.#tail) this.#reset(0);
    else if (this.#hadTail && !this.#hasEnded)
      this.#lingering = linger(this.#detach(), this.#isHeld, errno => this.#reportClose(errno));
    else if ($sys.socketWouldDropOutput(this.#fd))
      ((this.#lingering = linger(this.#detach(), false)), this.#reportClose(0));
    else this.#finish(0);
  }
  close() {
    (this.#lingering?.timer.unref(), this.#close());
  }
  terminate() {
    (this.#lingering?.reset(), this.#reset(0));
  }
  shutdown(ofInput) {
    if (this.#fd < 0) return;
    if (ofInput) $sys.socketShutDownInput(this.#fd);
    else if (!this.#tail) ($sys.socketShutDown(this.#fd), noteSent(), (this.#isShutDown = true), this.#update());
  }

  // Output

  /** Returns how much was taken, or an errno. */
  #send(bytes) {
    const { length } = bytes;
    const result =
      length && (noteSent(), bytes instanceof Backlog ? bytes.write(this.#fd) : $sys.writeSome(this.#fd, bytes, 0));
    const count = result === EAGAIN ? 0 : result;
    if (count >= 0 && count < length) ((this.#wantsDrain = true), this.#update());
    return count;
  }
  #sendTail() {
    const count = this.#send(this.#tail);
    if (count < 0) {
      this.#sendError ||= count;
      // What the peer has sent is delivered first, and its end closes the socket.
      $prelude.soon(() => (this.#isPaused || !$sys.socketHasInput(this.#fd)) && this.#finish(0));
      return false;
    }
    if (this.#tail instanceof Backlog) this.#tail = this.#tail.length ? this.#tail : undefined;
    else this.#tail = count < this.#tail.length ? this.#tail.subarray(count) : undefined;
    return (this.#tail ? this.#startTimer() : this.#close(), true);
  }
  write(data, offset, length, encoding = undefined) {
    if (this.#fd < 0 || data === undefined) return this.#fd < 0 ? -1 : 0;
    if (this.#tail) return -1;
    // Static code cannot read a buffer that is too large for it, and the kernel would not take all of that.
    const isCut =
      $prelude.isHost(data) &&
      offset === undefined &&
      length === undefined &&
      data instanceof Uint8Array &&
      data.length > MAX_WRITE;
    if (!isCut) return this.#write(bytesToSend("write", data, offset, length, encoding));
    for (let sent = 0; ;) {
      const count = this.#write(bytesToSend("write", data.subarray(sent, sent + MAX_WRITE)));
      if (count < 0) return sent || -1;
      if (((sent += count), count < MAX_WRITE)) return sent;
    }
  }
  #write(bytes) {
    const count = this.#isShutDown ? -1 : this.#send(bytes);
    return count < 0 ? -1 : ((this.#bytesWritten += count), count);
  }
  end(data, offset, length, encoding = undefined) {
    if (this.#fd < 0) return -1;
    if (data === undefined) return (this.#tail ? this.#sendTail() : this.#close(), 0);
    if (this.#tail) return -1;
    const bytes = bytesToSend("end", data, offset, length, encoding);
    if (this.#isShutDown || this.#fd < 0) return -1;
    this.#bytesWritten += (this.#tail = bytes).length;
    if (!this.#sendTail()) return -1;
    const tail = this.#tail;
    if (tail) [this.#tail, this.#hadTail] = [isCrowded(tail) ? new Backlog().add(tail, 0) : Buffer.from(tail), true];
    if (tail) this.#sendTail();
    return bytes.length;
  }
  flush() {
    if (this.#tail) this.#sendTail();
  }
  [Symbol.dispose]() {
    return this.end();
  }

  // State

  #requireEstablished() {
    if (this.#fd < 0) throw invalid("upgradeTLS requires an established socket");
  }
  upgradeTLS(options) {
    this.#requireEstablished();
    const { acceptor, hostname, allowHalfOpen } = this.#config;
    let name;
    if ($isObject(options)) {
      const { isServer = !!acceptor, initialData: given } = $optionsIn(options);
      const initialData = ArrayBuffer.isView(given) ? Buffer.from(require("./contexts").ownBytes(given)) : given;
      const { socket, tls, secureContext, data } = $optionsIn(options);
      options = { isServer, initialData, socket, tls, secureContext, data };
      const isValid = $isObject(tls) ? !Array.isArray(tls) : typeof tls === "boolean" || (!tls && secureContext);
      if (isValid && hostname && !acceptor && !isServer) {
        const settings = $isObject(tls) ? tls : {};
        if ((name = $optionOf(settings, "serverName")) === undefined) name = $optionOf(settings, "servername");
        options.tls = withServerName(settings, name ?? hostname);
      }
      // A getter may have closed or upgraded it.
      this.#requireEstablished();
    }
    if (this.#tail) throw invalid("upgradeTLS requires a socket that has not ended");
    const real = socketOfEngine($sys.socketDuplicate(this.#fd), this.#config.handlers, this.#data, allowHalfOpen);
    let pair;
    try {
      (real.timeout(this.#timeout), this.#isHeld || real.unref());
      pair = real.upgradeTLS(options);
      // The hello has been sent without a name, so this is only for the check.
      if (name === "") pair[1].setServername(hostname);
      if (this.#fd < 0) (pair[1].terminate(), this.#requireEstablished());
    } finally {
      if (!pair) real.close();
    }
    return ($sys.closeDescriptor(this.#detach()), acceptor?.forget(this), pair);
  }
  reload(options) {
    if (this.#fd >= 0) reload(this.#config, options);
  }
  pause() {
    ((this.#isPaused = true), this.#update());
  }
  resume() {
    ((this.#isPaused = false), this.#update());
  }
  ref() {
    (this.#watch?.hold(true), this.#lingering?.timer.ref(), (this.#isHeld = true));
  }
  unref() {
    (this.#watch?.hold(false), this.#lingering?.timer.unref(), (this.#isHeld = false));
  }
  timeout(seconds) {
    if (this.#fd < 0) return;
    const whole = Math.trunc(seconds) || 0;
    if (whole < 0) throw new Error("Timeout must be a positive integer");
    ((this.#timeout = whole), this.#startTimer());
  }
  setKeepAlive(isOn, delay) {
    if (delay !== undefined && !isUpTo(delay, 2 ** 31 - 1)) withScratchSocket(real => real.setKeepAlive(isOn, delay));
    return $sys.socketKeepAlive(this.#fd, !!isOn, Math.floor((delay || 0) / 1000));
  }
  setNoDelay(isOn) {
    return $sys.socketOption(this.#fd, 6, 1, +(!arguments.length || !!isOn)) >= 0;
  }
  #typeOfService(value) {
    const family = $sys.socketName(this.#fd, false)?.[1];
    if (!family) return this.#fd < 0 ? EBADF : EINVAL;
    return family === "IPv6" ? $sys.socketOption(this.#fd, 41, 67, value) : $sys.socketOption(this.#fd, 0, 1, value);
  }
  getTypeOfService() {
    return this.#typeOfService(-1);
  }
  setTypeOfService(value) {
    if (!isUpTo(value, 255)) withScratchSocket(real => real.setTypeOfService(value));
    return Math.min(this.#typeOfService(value ?? 0), 0);
  }
  /** Bun keeps what it has once returned. */
  #partOfName(ofPeer, n) {
    const [names, key] = [(this.#names ??= new Map()), ofPeer ? ~n : n];
    if (!names.has(key)) names.set(key, $sys.socketName(this.#fd, ofPeer)?.[n]);
    return names.get(key);
  }
  get localAddress() {
    return this.#partOfName(false, 0);
  }
  get localFamily() {
    return this.#partOfName(false, 1);
  }
  get localPort() {
    return this.#partOfName(false, 2);
  }
  get remoteAddress() {
    return this.#partOfName(true, 0);
  }
  get remoteFamily() {
    return this.#partOfName(true, 1);
  }
  get remotePort() {
    return $sys.socketName(this.#fd, true)?.[2];
  }
  get data() {
    return this.#data;
  }
  set data(value) {
    this.#data = value;
  }
  get listener() {
    return this.#fd < 0 ? undefined : this.#config.acceptor?.listener;
  }
  get fd() {
    return this.#fd;
  }
  get readyState() {
    return this.#fd < 0 ? -1 : 1;
  }
  get bytesWritten() {
    return this.#bytesWritten;
  }
  get writeQueueSize() {
    return this.#tail?.length ?? 0;
  }
  get alpnProtocol() {
    return false;
  }
  get authorized() {
    return false;
  }
}
// What the methods of TLS return here, and their lengths.
// prettier-ignore
for (const [result, lengths] of [
  [undefined, {
    disableRenegotiation: 0, exportKeyingMaterial: 3, getCertificate: 0, getCipher: 0, getPeerX509Certificate: 0, getServername: 0, getSession: 0,
    getTLSFinishedMessage: 0, getTLSPeerFinishedMessage: 0, getTLSTicket: 0, getX509Certificate: 0, renegotiate: 0, resumeSNI: 2, setKeyCert: 1,
    setServername: 1, setSession: 1, setVerifyMode: 2,
  }],
  [null, { getAuthorizationError: 0, getEphemeralKeyInfo: 0, getPeerCertificate: 1, getSharedSigalgs: 0, getTLSVersion: 0 }],
  [false, { isSessionReused: 0, setMaxSendFragment: 1 }],
])
  for (const [name, length] of Object.entries(lengths))
    TCPSocket.prototype[name] = Object.defineProperties(() => result, { length: { value: length }, name: { value: name } });
$likeNativeClass(TCPSocket, "writeQueueSize");
$prelude.addUnexported("TCPSocket", TCPSocket.prototype);

function reload(config, options) {
  const handlers = handlersOf($isObject(options) && options.socket);
  handlers ? (config.handlers = handlers) : withScratchSocket(real => real.reload(options));
}
/** For an error of getaddrinfo. */
const nameFailure = (status, hostname) => require("./addresses").nameFailure(status, hostname);
const failure = (message, errno, syscall, path) => Object.assign(new Error(message), systemError(errno, syscall, path));

// Servers

class AcceptorOfSockets extends Acceptor {
  sockets = new Set();
  constructor(fd, config, listener) {
    super(fd, config.unix);
    [this.config, this.listener] = [config, listener];
  }
  get isFinished() {
    return this.fd < 0 && !this.sockets.size;
  }
  onAccept(fd) {
    const socket = new TCPSocket(this.config);
    (this.sockets.add(socket), open(socket, fd, ACCEPTED_TIMEOUT));
  }
  forget(socket) {
    this.sockets.delete(socket);
    if (this.isFinished) this.config.data = undefined;
  }
}

class Listener {
  #config;
  #acceptor;
  constructor(fd, config) {
    this.#config = config;
    this.#acceptor = config.acceptor = new AcceptorOfSockets(fd, config, this);
    config.port = $sys.socketName(fd, false)?.[2];
  }
  stop(closesConnections) {
    (this.#acceptor.stop(), this.#acceptor.forget());
    if (closesConnections === true) [...this.#acceptor.sockets].reverse().forEach(closeForListener);
  }
  [Symbol.dispose]() {
    this.stop(true);
  }
  reload(options) {
    if (this.#acceptor.isFinished) throw new Error("Listener is closed");
    if (!$isObject(options)) throw invalid("listener.reload() expects an options object");
    if (options.socket === undefined) throw new Error(`Expected "socket" object`);
    reload(this.#config, options);
  }
  getsockname(out) {
    if (this.#acceptor.fd >= 0 && !$isObject(out)) throw invalid("getsockname() expects an object to fill in");
    const name = { __proto__: null };
    this.#acceptor.getsockname(name);
    for (const key in name) Reflect.set(out, key, name[key]);
  }
  ref() {
    this.#acceptor.ref();
  }
  unref() {
    this.#acceptor.unref();
  }
  get data() {
    return this.#config.data;
  }
  set data(value) {
    this.#config.data = value;
  }
  get fd() {
    return this.#acceptor.fd;
  }
  get hostname() {
    return this.#config.hostname;
  }
  get port() {
    return this.#config.port;
  }
  get unix() {
    return this.#config.unix;
  }
}
$likeNativeClass(Listener);
$prelude.addUnexported("Listener", Listener.prototype);

$provide("Bun.listen", function listen(options) {
  const config = configOf(options, true);
  if (!config) return $leaveToEngine("Bun.listen", options);
  const { unix, hostname: address = unix, port } = config;
  let fd;
  do fd = $sys.socketListen(address, port ?? -1, config.flags);
  while ($prelude.mayOpenAgain(fd, true));
  if (typeof fd !== "number") throw nameFailure(fd[0], address);
  if (fd < 0)
    throw Object.assign(failure(`Failed to listen at ${address}`, fd, "listen", unix), { address }, !unix && { port });
  return new Listener(fd, config);
});

// Clients

$provide("Bun.connect", function connect(options) {
  const config = configOf(options);
  if (!config || (!config.unix && $optional("./name-statistics")?.counts(config.hostname)))
    return $leaveToEngine("Bun.connect", options);
  const { unix, hostname, port } = config;
  const [socket, settlers] = [new TCPSocket(config), Promise.withResolvers()];
  const fail = errno => failToConnect(socket, settlers, failure("Failed to connect", errno, "connect"));
  const succeed = ({ watch, fd }) => (watch.want(0), settlers.resolve(socket), open(socket, fd, 0));
  if (unix || $sys.dnsFamily(hostname)) {
    let fd;
    do fd = $sys.socketConnect(unix ?? hostname, port ?? -1);
    while ($prelude.mayOpenAgain(fd));
    const channel =
      fd >= 0 && new (require("./channels").Channel)(fd, { onOpen: () => succeed(channel), onClose: fail }, true);
    if (!channel) fail(unix && !require("node:fs").existsSync(unix) ? ENOENT : fd === ENAMETOOLONG ? EINVAL : fd);
  } else {
    const connection = require("./sockets").connect(
      { host: hostname, port },
      {
        open: () => ($sys.socketKeepAlive(connection.channel.fd, false, 0), succeed(connection.channel)),
        close: ({ stage, errno }) =>
          stage === "lookup" ? failToConnect(socket, settlers, nameFailure(errno, hostname)) : fail(errno),
      },
    );
  }
  return settlers.promise;
});
