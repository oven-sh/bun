// Bun.udpSocket, which is also under node:dgram. It follows udp_socket.rs. A socket from a descriptor is the engine's.
// Spelled: udpSocket|dgram

const { READABLE, WRITABLE, FAILED, Watch, noteSent } = require("./loop");
const { codedError, errnoName, systemError } = require("./errors");

const [EBADF, EAGAIN, EINVAL] = [-9, -11, -22];
/** For udpOption. */
const [BROADCAST, LOOPBACK, TTL, MULTICAST_TTL] = [0, 1, 2, 3];
/** The small events of a share in loop.js then make one of Bun. */
const MAX_READS = 32;

const invalid = message => codedError(TypeError, "ERR_INVALID_ARG_TYPE", message);
const isPort = port => Number.isInteger(port) && port >= 0 && port <= 65535;
const isHost = name => typeof name === "string" && (name === "localhost" || $sys.dnsFamily(name) > 0);
function checked(result, syscall = "setsockopt") {
  if (result < 0) throw systemError(result, syscall);
  return result;
}
const EAI_NONAME = -2;
const HOSTNAME = /^(?=[^]{1,253}\.?$)([\w*/\x80-\uffff-]{1,63}(\.|$))+$/;
function portOf(given) {
  const port = +given;
  if (port && isPort(port)) return port;
  throw invalid(`Expected "port" to be an integer between 1 and 65535`);
}
function payloadOf(data, role) {
  if (typeof data === "string" || data instanceof String) return `${data}`;
  if (ArrayBuffer.isView(data) || require("node:util/types").isAnyArrayBuffer(data))
    return require("./contexts").ownBytes(data);
  throw invalid(`Expected ArrayBufferView or string as ${role}`);
}

/** Undefined for what is left to the engine. */
function configOf(given) {
  if (!$isObject(given)) return;
  const options = $optionsIn(given);
  const { socket, fd } = options;
  const [port, flags, hostname] = [options.port ?? 0, options.flags || 0, options.hostname || "0.0.0.0"];
  const binaryType = (socket && options.binaryType) || "buffer";
  if (!isPort(port) || !isPort(flags) || !isHost(hostname) || fd != null || (socket && !$isObject(socket))) return;
  if (!["buffer", "uint8array", "arraybuffer"].includes(binaryType)) return;
  const handlers = { __proto__: null };
  for (const name of socket ? ["data", "drain", "error"] : []) {
    const f = $optionsIn(socket)[name];
    if (f && typeof f !== "function") return;
    if (f) handlers[name] = { f, context: $sys.context() };
  }
  const connect = $optionsIn(options.connect);
  const peer = connect && { hostname: connect.hostname, port: connect.port };
  if (peer && !(isHost(peer.hostname) && isPort(peer.port) && peer.port)) return;
  return { port, flags, hostname, binaryType, handlers, peer };
}

let natives;

class UDPSocket {
  #fd;
  #watch;
  #config;
  #handlers;
  #peerPort;
  /** Bun keeps what it has once returned. */
  #known = { __proto__: null };

  constructor(fd, config) {
    if (!config?.handlers) throw $ERR_ILLEGAL_CONSTRUCTOR();
    [this.#fd, this.#config, this.#handlers, this.#peerPort] = [fd, config, config.handlers, config.peer?.port];
    this.#watch = new Watch(fd, events => this.#onEvents(events));
    this.#watch.context = undefined;
    this.#watch.want(READABLE | WRITABLE);
  }

  // Events

  #call(name, ...args) {
    const handler = this.#handlers[name];
    if (!handler) return name === "error" && $prelude.report(args[0]);
    try {
      ($sys.setContext(handler.context), Reflect.apply(handler.f, this, args));
    } catch (error) {
      name === "error" ? $prelude.report(error) : this.#call("error", error);
    }
  }
  #deliver([bytes, port, address, truncated]) {
    const type = this.#config.binaryType;
    const data =
      type === "buffer" ? bytes : type === "uint8array" ? new Uint8Array(bytes) : new Uint8Array(bytes).buffer;
    if (port) this.#call("data", this, data, port, address, { truncated, ipv6: address.includes(":") });
  }
  #onEvents(events) {
    for (let errno; events & FAILED && (errno = $sys.udpTakeError(this.#fd)); $prelude.runJobs())
      this.#call("error", Object.assign($withoutStack(systemError(errno, "recv")), { errqueue: true }));
    for (let n = 0; events !== WRITABLE && n < MAX_READS && this.#fd >= 0; n++, $prelude.runJobs()) {
      const packet = $sys.udpReceive(this.#fd);
      this.#watch.noteRead(typeof packet !== "number");
      if (packet === EAGAIN) break;
      if (typeof packet === "number") return this.#call("error", $withoutStack(systemError(packet, "recv")));
      this.#deliver(packet);
    }
    if (events & WRITABLE && this.#fd >= 0) (this.#watch.want(READABLE), this.#call("drain", this));
  }

  // Output

  #requireOpen() {
    if (this.#fd < 0) throw new Error("Socket is closed");
  }
  /** Returns whether it was taken, or an errno. */
  #send(payload, port, address) {
    (this.#requireOpen(), noteSent());
    const result = $sys.udpSend(this.#fd, payload, port, address);
    if (result === undefined) throw invalid("Invalid address");
    if (result === EAGAIN) this.#watch.want(READABLE | WRITABLE);
    return result >= 0 || (result !== EAGAIN && result);
  }
  send(data, port, address) {
    this.#requireOpen();
    if (this.#peerPort === undefined) [port, address] = [portOf(port), `${address}`];
    else if (port !== undefined || address !== undefined)
      throw invalid("Cannot specify destination on connected socket");
    return checked(this.#send(payloadOf(data, "first argument"), port, address), "send");
  }
  sendMany(list) {
    this.#requireOpen();
    if (!Array.isArray(list)) throw invalid("Expected first argument to be a array for 'sendMany'.");
    const [packets, { length }, step] = [[], list, this.#peerPort === undefined ? 3 : 1];
    if (length % step) throw invalid("Expected 3 arguments for each packet");
    for (let n = 0; n < length; n += step) {
      const packet = [payloadOf(list[n], "payload"), step > 1 && portOf(list[n + 1]), step > 1 && `${list[n + 2]}`];
      if (step > 1 && !$sys.udpFamily(packet[2])) throw invalid("Invalid address");
      packets.push(packet);
    }
    let [count, result] = [0, true];
    while (count < packets.length && (result = this.#send(...packets[count])) === true) count++;
    return count || (checked(result, "send"), 0);
  }

  // Options

  get #openDescriptor() {
    return checked(this.#fd < 0 ? EBADF : this.#fd);
  }
  /** A conversion may close it. */
  #converted(convert) {
    const value = (this.#openDescriptor, convert());
    return (this.#requireOpen(), value);
  }
  #set(option, value) {
    return (checked($sys.udpOption(this.#openDescriptor, option, value)), value);
  }
  setBroadcast(isOn) {
    return (this.#set(BROADCAST, +!!isOn), isOn);
  }
  setMulticastLoopback(isOn) {
    return (this.#set(LOOPBACK, +!!isOn), isOn);
  }
  setTTL(hops) {
    return this.#set(
      TTL,
      this.#converted(() => hops | 0),
    );
  }
  setMulticastTTL(hops) {
    return this.#set(
      MULTICAST_TTL,
      this.#converted(() => hops | 0),
    );
  }
  setMulticastInterface(given) {
    const [address, fd] = [this.#converted(() => `${given}`), this.#fd];
    return $sys.udpFamily(address) > 0 && !checked($sys.udpInterface(fd, address));
  }
  #setMembership(drops, group, source, given = "") {
    const [address, fd, family] = [this.#converted(() => `${given}`), this.#fd, $sys.udpFamily(group)];
    if (!family || !$sys.udpFamily(source ?? group)) checked(EINVAL);
    if (source && $sys.udpFamily(source) !== family)
      throw invalid("Family mismatch between source and group addresses");
    if (($sys.udpFamily(address) || family) !== family)
      throw invalid(
        `Family mismatch ${source ? "among source, group and interface addresses" : "between address and interface"}`,
      );
    return !checked($sys.udpMembership(fd, drops, group, source, address));
  }
  addMembership(group, address) {
    return this.#setMembership(false, `${group}`, undefined, address);
  }
  dropMembership(group, address) {
    return this.#setMembership(true, `${group}`, undefined, address);
  }
  addSourceSpecificMembership(source, group, address) {
    return this.#setMembership(false, `${group}`, `${source}`, address);
  }
  dropSourceSpecificMembership(source, group, address) {
    return this.#setMembership(true, `${group}`, `${source}`, address);
  }

  // State

  reload(options) {
    const config = configOf($isObject(options) && { socket: options.socket, binaryType: options.binaryType });
    if (config)
      return void ((this.#config.binaryType = config.binaryType), Object.assign(this.#handlers, config.handlers));
    // The engine throws, unless this is a rare type of data.
    $leaveToEngine("Bun.udpSocket", options).then(socket => socket.close());
    this.reload({ socket: options.socket });
  }
  ref() {
    this.#watch.hold(true);
  }
  unref() {
    this.#watch.hold(false);
  }
  close() {
    if (this.#fd >= 0) (this.#watch.want(0), $sys.udpClose(this.#fd));
    this.#fd = -1;
  }
  [Symbol.dispose]() {
    this.close();
  }
  #once(name, value) {
    return name in this.#known ? this.#known[name] : (this.#known[name] = value());
  }
  get address() {
    return this.#once("address", () => nameOf(this.#fd, false));
  }
  get remoteAddress() {
    return this.#once("remoteAddress", () => nameOf(this.#fd, true));
  }
  get port() {
    return this.#once("port", () => nameOf(this.#fd, false)?.port);
  }
  get binaryType() {
    return this.#once("binaryType", () => this.#config.binaryType);
  }
  get hostname() {
    return this.#config.hostname;
  }
  get closed() {
    return this.#fd < 0;
  }
  get fd() {
    return this.#fd;
  }

  static {
    natives = {
      connect(socket, host, port) {
        if (socket.#peerPort !== undefined) throw new Error("Socket is already connected");
        socket.#requireOpen();
        if (!$isCString((host = `${host}`)) || !($sys.udpFamily(host) || HOSTNAME.test(host)))
          throw require("./addresses").nameFailure(EAI_NONAME, host);
        if ($sys.udpConnect(socket.#fd, host, port) === -1) throw new Error("Failed to connect socket");
        socket.#peerPort = port;
        (delete socket.#known.address, delete socket.#known.remoteAddress);
      },
      disconnect(socket) {
        if (socket.#peerPort === undefined) throw new Error("Socket is not connected");
        socket.#requireOpen();
        if ($sys.udpDisconnect(socket.#fd) === -1) throw new Error("Failed to disconnect socket");
        socket.#peerPort = undefined;
      },
      bufferSize: (socket, size, isForInput) =>
        checked($sys.udpBufferSize(socket.#openDescriptor, size | 0, isForInput)),
    };
  }
}
Object.defineProperty(UDPSocket.prototype.sendMany, "length", { value: 3 });
$likeNativeClass(UDPSocket);
$prelude.addUnexported("UDPSocket", UDPSocket.prototype);

function nameOf(fd, ofPeer) {
  const name = $sys.socketName(fd, ofPeer);
  return name && { address: name[0], family: name[1], port: name[2] };
}

function udpSocket(options) {
  const config = $isInModuleGraph() ? undefined : configOf(options);
  let fd;
  do fd = config && $sys.udpOpen(config.hostname, config.port, config.flags);
  while ($prelude.mayOpenAgain(fd, true));
  if (fd < 0) {
    const [code, address] = [errnoName(fd), config.hostname];
    throw Object.assign(new Error(`bind ${code} ${address}`), { code, syscall: "bind", errno: -fd, address });
  }
  if (fd >= 0) {
    if (!config.peer || !$sys.udpConnect(fd, config.peer.hostname, config.peer.port))
      return Promise.resolve(new UDPSocket(fd, config));
    $sys.udpClose(fd);
  }
  return $leaveToEngine("Bun.udpSocket", options);
}
$provide("Bun.udpSocket", udpSocket);

// node:dgram

function forEitherSide(ours, key) {
  return (socket, ...args) => ($prelude.isHost(socket) ? $engineNative(key) : ours)(socket, ...args);
}
$provide("udp_socket.bind.ts:connect", forEitherSide(natives.connect, "udp_socket.bind.ts:connect"));
$provide("udp_socket.bind.ts:disconnect", forEitherSide(natives.disconnect, "udp_socket.bind.ts:disconnect"));
$provide("udp_socket.bind.ts:bufferSize", forEitherSide(natives.bufferSize, "udp_socket.bind.ts:bufferSize"));
$provide("udp_socket.bind.ts:getFd", socket => socket.fd);
$provide(
  "udp_socket.bind.ts:dgramGetSockNameFd",
  fd => nameOf(fd, false) ?? $engineNative("udp_socket.bind.ts:dgramGetSockNameFd")(fd),
);
$provideLazily("node:dgram", () => ($isClusterWorker() ? $inEngine("node:dgram") : require("node/dgram")));

/** As sendSocket of handles.js. */
function send(handle, dgramType) {
  const native = handle?.socket;
  return native ? { native, type: "dgram.Socket", details: { dgramType }, fd: native.fd, closes: false } : null;
}

module.exports = { udpSocket, send };
