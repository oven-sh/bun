// What the compiler reads in place of src/js/node/net.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 9283f0e157c66030b05e9c567aa1e730b31760304d284fcf619067aa3ee82ba6.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

// Hardcoded module "node:net"
// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE

// USE OR OTHER DEALINGS IN THE SOFTWARE.
const Duplex = require("internal/streams/duplex");
const { isUint8Array } = require("node:util/types");
const { getDefaultHighWaterMark } = require("internal/streams/state");
const EventEmitter = require("node:events");
const { emit } = EventEmitter.prototype;
// Fake timers replace the global, and 'close' must still fire.
const setImmediate = $newCppFunction("node/NodeTimers.cpp", "functionSetImmediate", 1);
const setNativeImmediate = $newCppFunction("node/NodeTimers.cpp", "functionSetNativeImmediate", 1);

const normalizedArgsSymbol = Symbol("normalizedArgs");
const {
  ExceptionWithHostPort,
  ConnResetException,
  NodeAggregateError,
  ErrnoException,
  hasObserver,
  startPerf,
  stopPerf,
  reportUncaughtException,
  isStoppedModuleGraphRunning,
  kEmptyObject,
  builtinChannel,
  readOption,
} = require("internal/shared");
const timers = require("internal/timers");
const kTimeout: typeof timers.kTimeout = timers.kTimeout;
const getTimerDuration = timers.getTimerDuration;
const { validateFunction, validateNumber, validateObject, validatePort, validateBoolean, validateInt32, validateString, validateStringWithoutNullBytes } = require("internal/validators"); // prettier-ignore
const { isIPv4, isIPv6, isIP } = require("internal/net/isIP");
const netSymbols = require("internal/net/symbols");
const kAcceptedTLS: typeof netSymbols.kAcceptedTLS = netSymbols.kAcceptedTLS;
const kOwnListener: typeof netSymbols.kOwnListener = netSymbols.kOwnListener;
const kAcceptedTLSSocket: typeof netSymbols.kAcceptedTLSSocket = netSymbols.kAcceptedTLSSocket;
const kListenVerifyMode: typeof netSymbols.kListenVerifyMode = netSymbols.kListenVerifyMode;
const kResumeHandshake: typeof netSymbols.kResumeHandshake = netSymbols.kResumeHandshake;
const kArmHandshakeTimeout: typeof netSymbols.kArmHandshakeTimeout = netSymbols.kArmHandshakeTimeout;
const kDestroyOnRead: typeof netSymbols.kDestroyOnRead = netSymbols.kDestroyOnRead;
const kBoundSocketConsume: typeof netSymbols.kBoundSocketConsume = netSymbols.kBoundSocketConsume;
const kForeignListener: typeof netSymbols.kForeignListener = netSymbols.kForeignListener;
const kHandleClosed: typeof netSymbols.kHandleClosed = netSymbols.kHandleClosed;
const kSharesWrites: typeof netSymbols.kSharesWrites = netSymbols.kSharesWrites;
const kCarriesHttp2: typeof netSymbols.kCarriesHttp2 = netSymbols.kCarriesHttp2;
const kPreHandshakeWrite: typeof netSymbols.kPreHandshakeWrite = netSymbols.kPreHandshakeWrite;
const kEnableTrace: typeof netSymbols.kEnableTrace = netSymbols.kEnableTrace;
const kPsk: typeof netSymbols.kPsk = netSymbols.kPsk;
const kInnerTLSServer: typeof netSymbols.kInnerTLSServer = netSymbols.kInnerTLSServer;
const readInProgress = netSymbols.readInProgress;
const kReadStop: typeof netSymbols.kReadStop = netSymbols.kReadStop;
const kSecureConnectDone: typeof netSymbols.kSecureConnectDone = netSymbols.kSecureConnectDone;
const kSNIError: typeof netSymbols.kSNIError = netSymbols.kSNIError;
const kStandaloneWrap: typeof netSymbols.kStandaloneWrap = netSymbols.kStandaloneWrap;
const kUpgradeClientTLS: typeof netSymbols.kUpgradeClientTLS = netSymbols.kUpgradeClientTLS;
const kVerifyError: typeof netSymbols.kVerifyError = netSymbols.kVerifyError;
const { addServerAbortSignalOption } = require("internal/net/server_abort_signal");
const AsyncContextFrame = require("internal/async_context_frame");

type SocketHandle = $Node.SocketHandle<$Node.Socket>;
type ListenerHandle = $Node.ListenerHandle;
// @mswjs/interceptors puts these on a handle.
type ReplacedConnect = (this: SocketHandle, req: ConnectReq, address: string, port?: number) => number;
type DialingHandle = SocketHandle & { connect?: ReplacedConnect; connect6?: ReplacedConnect };
type NativeSocketError = Error & { errno?: number; syscall?: string };
type NativeConnectError = Error & { errno: number };
type ConnectException = InstanceType<typeof ExceptionWithHostPort> & { localAddress?: string; localPort?: number };
type SystemError = Error & { errno?: number; syscall?: string };
type WriteCallback = (error?: Error | null) => void;
type Chunk = string | Uint8Array;
type SNICallback = (servername: string, callback: (err: unknown, context?: unknown) => void) => void;
type ALPNCallback = (arg: { servername: string | false; protocols: string[] }) => string | undefined;
type CheckServerIdentity = (hostname: string, cert: $Node.PeerCertificate) => Error | undefined;
type Timer = NodeJS.Timeout;
type BoundHandle = InstanceType<typeof import("internal/net/bound_handle").default.BoundHandle>;

type ConnectionListener = (socket: $Node.Socket) => void;

// The handles of a `node:cluster` worker (internal/cluster/child.ts).
interface ClusterFauxHandle {
  stop?: undefined;
  sharedFd?: undefined;
  fd?: undefined;
  close(): void;
  listen(backlog: number): number;
  ref(): void;
  unref(): void;
  /** TCP only. */
  getsockname?(out: $Node.SocketName): number;
  unix?: string;
  onconnection?: (err: number, clientHandle: ClusterClientHandle) => void;
}
// The shared one only carries the fd to listen on.
interface ClusterSharedHandle {
  getsockname?: undefined;
  sharedFd: number;
  adopted: boolean;
  close(callback?: () => void): void;
}
interface ClusterClientHandle {
  fd: number;
  close(): void;
}

interface OnReadOptions {
  buffer: Uint8Array | (() => Uint8Array);
  callback: (bytesRead: number, buffer: Uint8Array | true) => boolean | void;
}

interface LookupAddress {
  address: string;
  family: 4 | 6;
}
interface LookupOptions {
  family: number | string | undefined;
  hints: number;
  all?: boolean;
}
// `dns.lookup`, or the `lookup` option. With `all` it answers a list.
interface LookupFunction {
  (hostname: string, options: LookupOptions, callback: (err: Error | null, addresses: LookupAddress[]) => void): void;
  (
    hostname: string,
    options: LookupOptions,
    callback: (err: Error | null, address: string, family: number) => void,
  ): void;
}

// The options of `socket.connect()`, `net.connect()` and `tls.connect()` that this module reads.
interface ConnectOptions {
  port?: number | string;
  host?: string;
  path?: string;
  localAddress?: string;
  localPort?: number;
  family?: number | string;
  hints?: number;
  lookup?: LookupFunction;
  autoSelectFamily?: boolean;
  autoSelectFamilyAttemptTimeout?: number;
  timeout?: number;
  socket?: $Node.Socket;
  handle?: $Node.SocketOptions["handle"];
  fd?: number;
  fdIsRawSocket?: boolean;
  [kFdIsWriteOnly]?: boolean;
  pauseOnConnect?: boolean;
  servername?: string;
  rejectUnauthorized?: boolean;
  checkServerIdentity?: CheckServerIdentity;
  session?: string | Uint8Array;
}

interface ConnectMultipleContext {
  socket: $Node.Socket;
  addresses: LookupAddress[];
  current: number;
  port: number;
  localPort: number | undefined;
  timeout: number;
  [kTimeout]: Timer | null;
  errors: Error[];
  options: ConnectOptions;
  _flags?: undefined;
  [kPerfHooksNetConnectContext]?: unknown;
}

// What `doConnect` takes: src/runtime/socket/SocketConfig.bind.ts.
interface NativeConnectOptions {
  hostname?: string;
  port?: number;
  unix?: string;
  fd?: number;
  fdIsRawSocket?: boolean;
  localAddress?: string;
  localPort?: number;
  ipv6Only?: boolean;
  allowHalfOpen: boolean;
  tls?: TLSConnectOptions;
  pauseOnConnect?: boolean;
  // kConnectDispatch() fills these two in.
  data?: $Node.Socket;
  socket?: InternalSocketHandler<$Node.Socket>;
}

declare global {
  namespace $Node {
    interface SocketOptions extends DuplexOptions {
      fd?: number;
      handle?: SocketHandle<Socket>;
      socket?: Socket;
      onread?: OnReadOptions | null;
      noDelay?: boolean;
      keepAlive?: boolean;
      keepAliveInitialDelay?: number;
      typeOfService?: number;
      blockList?: BlockList;
      secureContext?: SecureContext;
      pskCallback?: undefined;
    }

    interface SocketConstructor {
      new (options?: SocketOptions): Socket;
      (this: Socket, options?: SocketOptions): void;
      prototype: any;
    }

    interface Socket extends Duplex, HttpSocket {
      bytesRead: number;
      _bytesDispatched: number;
      connecting: boolean;
      timeout: number;
      isServer: boolean;
      server: NetServer | HttpServer | null | undefined;
      _server: NetServer | HttpServer | undefined;
      // `new net.Socket({ handle })` keeps any object, which is why some members are tested for before they are called.
      _handle: SocketHandle<Socket> | null;
      _parent: Socket | null;
      _parentWrap: null;
      _host: string | undefined;
      _port: number | undefined;
      _hadError: boolean;
      _closeAfterHandlingError: boolean;
      _pendingData: string | Uint8Array | null | undefined;
      _writeGeneric(writev: boolean, data: any, encoding: any, callback: WriteCallback): any;
      _pendingEncoding: BufferEncoding | "" | undefined;
      _peername: SocketName | null;
      _sockname: SocketName | null;
      readonly writableBuffer: { chunk: string | Uint8Array; encoding: BufferEncoding }[];
      data?: null;
      blockList?: BlockList;
      resetAndClosing?: boolean;
      autoSelectFamilyAttemptedAddresses?: string[];
      _aborted?: boolean;

      readonly localAddress: string | undefined;
      readonly localFamily: string | undefined;
      readonly localPort: number | undefined;
      readonly remoteAddress: string | undefined;
      readonly remoteFamily: string | undefined;
      readonly remotePort: number | undefined;
      readonly bytesWritten: number | undefined;
      readonly bufferSize: number | undefined;
      readonly pending: boolean;
      readonly readyState: "opening" | "open" | "readOnly" | "writeOnly" | "closed";

      address(): SocketName;
      connect(...args: unknown[]): this;
      ref(): this;
      unref(): this;
      setTimeout(msecs: number, callback?: () => void): this;
      setNoDelay(enable?: boolean): this;
      setKeepAlive(enable?: unknown, initialDelayMsecs?: number, intervalMsecs?: number, count?: number): this;
      setTypeOfService(tos: number): this;
      getTypeOfService(): number;
      resetAndDestroy(): this;
      destroySoon(): void;
      _onTimeout(): void;
      _unrefTimer(): void;
      _reset(): this;
      _getpeername(): SocketName;
      _getsockname(): SocketName;
      /** Never in object mode: a `Buffer`, or a string after `setEncoding()`. */
      read(size?: number): Uint8Array | string | null;
      _final(callback: ErrorCallback): void;

      // A `tls.TLSSocket` has these from its constructor. `connect()` and the handlers below read them on any socket.
      encrypted?: boolean;
      servername?: string | false;
      authorized?: boolean;
      secureConnecting?: boolean;
      _securePending?: boolean;
      _secureEstablished?: boolean;
      _controlReleased?: boolean;
      _requestCert?: boolean;
      _rejectUnauthorized?: boolean;
      [bunTlsSymbol]?: (host: string | null | undefined) => TLSConnectOptions;
      [bunTLSConnectOptions]: TLSConnectOptions | null;
      [kConnectOptions]?: ConnectOptions;
      [kVerifyError]?: Error | null;
      [kPreHandshakeWrite]?: boolean;
      [kEnableTrace]?: boolean;
      [kPsk]?: PskOptions;
      _tlsOptions?: Record<string, any>;
      _newSessionPending?: boolean;
      [kListenVerifyMode]?: unknown;
      [kResumeHandshake]?: () => void;
      [kStandaloneWrap]: boolean;
      [kUpgradeClientTLS](connection: Socket, servername: string | undefined): void;
      [kSessionAccepted]?: boolean;
      [kpendingSession]?: Uint8Array | null;
      [kSNIError]?: unknown;
      [kALPNError]?: unknown;
      [kQueuedByCallbacks]?: number;
      [khandshakeTimer]?: Timer;
      [kerrorEmitted]?: boolean;
      [kTLSServer]?: NetServer;

      [kTimeout]: Timer | null;
      [kDestroyOnRead]: boolean;
      [kTLSEngineInput]?: (chunk: Uint8Array) => void;
      [kSharesWrites]?: boolean;
      [kCarriesHttp2]?: boolean;
      [kupgraded]: Socket | null;
      [kOnUpgradedClose]: (() => void) | undefined;
      [kOwesRawClose]: boolean;
      [kSetNoDelay]: boolean;
      [kSetKeepAlive]: boolean;
      [kSetKeepAliveInitialDelay]: number;
      [kSetKeepAliveInterval]?: number;
      [kSetKeepAliveCount]?: number;
      [kBound]?: BoundHandle;
      [kSetTOS]?: number;
      [khandlers]: InternalSocketHandler<$Node.Socket>;
      [kBytesWritten]: number | undefined;
      [kclosed]: boolean;
      [kended]: boolean;
      [ksocket]: Socket | undefined;
      [kUserUnrefed]?: boolean;
      [kPausedUnref]?: boolean;
      [kOnreadTail]?: Uint8Array;
      [kOnreadDraining]?: boolean;
      [kOnreadBuffer]?: Uint8Array | true;
      [kOnreadPendingEnd]?: boolean;
      [kOnreadReadRequested]?: boolean;
      [kOnreadDeliver]?: (buffer: Uint8Array) => void;
      [kPerfHooksNetConnectContext]?: unknown;
      [kAttach](socket: SocketHandle<Socket>): void;
      [kCloseRawConnection](): void;
      [kReinitializeHandle](handle?: SocketHandle<Socket>): void;
    }

    // What this module reads and calls of a `tls.TLSSocket` (node/tls.ts).
    interface TLSSocket extends Socket {
      encrypted: boolean;
      servername: string | false | undefined;
      alpnProtocol: string | false | null;
      authorized: boolean;
      authorizationError: string | null;
      secureConnecting: boolean;
      _securePending: boolean;
      _secureEstablished: boolean;
      _controlReleased: boolean;
      _requestCert: boolean | undefined;
      _rejectUnauthorized: boolean;
      _SNICallback: SNICallback | undefined;
      _ALPNCallback?: ALPNCallback;
      _releaseControl(): boolean;
      _emitTLSError(err: Error): void;
      setSession(session: string | Uint8Array): void;
      getPeerCertificate(detailed?: boolean): PeerCertificate | null;
      [bunTlsSymbol]: (host: string | null | undefined) => TLSConnectOptions;
      [kNativeSecureContextCtor]: NativeSecureContextConstructor;
      [kUpgradeServerTLS](connection: Socket, tls: TLSConnectOptions): void;
    }

    interface NetServerOptions {
      allowHalfOpen?: boolean;
      pauseOnConnect?: boolean;
      noDelay?: boolean;
      keepAlive?: boolean;
      keepAliveInitialDelay?: number;
      highWaterMark?: number;
      blockList?: BlockList;
    }

    interface NetServerConstructor {
      new (options?: NetServerOptions | ConnectionListener | null, connectionListener?: ConnectionListener): NetServer;
      (
        this: NetServer,
        options?: NetServerOptions | ConnectionListener | null,
        connectionListener?: ConnectionListener,
      ): void;
      prototype: any;
    }

    interface NetServer extends EventEmitter {
      _handle: ListenerHandle | ClusterFauxHandle | null;
      _connections: number;
      _usingWorkers: boolean;
      _workers: any[];
      _setupWorker(socketList: any): void;
      _unref: boolean;
      _connectionKey?: string;
      allowHalfOpen: boolean;
      pauseOnConnect: boolean;
      noDelay: boolean;
      keepAlive: boolean;
      keepAliveInitialDelay: number;
      highWaterMark: number;
      maxConnections?: number;
      blockList?: BlockList;
      readonly listening: boolean;

      ref(): this;
      unref(): this;
      close(callback?: (err?: Error) => void): this;
      address(): SocketName | string | null;
      getConnections(callback: (err: null, count: number) => void): this;
      listen(...args: unknown[]): this;
      getsockname(out: SocketName): SocketName;
      _emitCloseIfDrained(): void;

      // A `tls.Server` has these.
      _requestCert?: boolean;
      _rejectUnauthorized?: boolean;
      _handshakeTimeout?: number;
      [kEnableTrace]?: boolean;
      [kInnerTLSServer]?: () => NetServer | null;
      [kOwnListener]?: (socket: any) => void;
      _SNICallback?: SNICallback;
      _ALPNCallback?: ALPNCallback;
      [bunTlsSymbol]?: (host: string | null | undefined) => [tls: ServerTLSOptions, TLSSocketClass: SocketConstructor];
      [kNativeSecureContextCtor]?: NativeSecureContextConstructor;
      [kSNIError]?: unknown;

      // A copy of the options that the constructor was given.
      [bunSocketServerOptions]: Record<PropertyKey, any> | undefined;
      [kClusterListeningId]?: number;
      [kClusterHandle]?: ClusterFauxHandle | ClusterSharedHandle | null;
      [kClusterUnixPath]?: string;
      [kBound]?: BoundHandle;
      [kClusterFauxListen](handle: ClusterFauxHandle, backlog: number | undefined, path: string | undefined): void;
      [kArmHandshakeTimeout](socket: TLSSocket): void;
      [kRealListen](
        path: string | undefined,
        port: number | null | undefined,
        hostname: string | undefined,
        exclusive: boolean,
        ipv6Only: boolean,
        reusePort: boolean,
        readableAll: boolean,
        writableAll: boolean,
        tls: ServerTLSOptions | undefined,
        contexts: Map<string, $Node.SecureContext> | null,
        fd: number | undefined,
      ): void;
    }
  }
}

interface ServerTLSOptions {
  serverName?: string;
  contexts: Map<string, $Node.SecureContext> | null;
  [kPsk]?: $Node.PskOptions;
}

interface ConnectReq {
  oncomplete?: (
    status: number,
    handle: SocketHandle | null,
    req: ConnectReq,
    readable: boolean,
    writable: boolean,
  ) => void;
  address?: string;
  port?: number;
  localAddress?: string;
  localPort?: number;
  addressType?: 4 | 6;
  tls?: TLSConnectOptions;
  pauseOnConnect?: boolean;
  dispatching?: boolean;
  errno?: number;
  [kTraceConnectActive]?: boolean;
}

interface SNIState {
  server: $Node.NetServer | $Node.TLSSocket;
  socketHandle: $Node.SocketHandle<$Node.Socket> | undefined;
  socket: $Node.Socket | undefined;
  selected: unknown;
  failed: Error | undefined;
  settled: boolean;
  suspended: boolean;
}

// What `TLSSocket.prototype[bunTlsSymbol]` (node/tls.ts) answers.
interface TLSConnectOptions {
  ALPNProtocols: unknown;
  checkServerIdentity: CheckServerIdentity | undefined;
  builtinCheckServerIdentity: CheckServerIdentity;
  session: string | Uint8Array | null | undefined;
  rejectUnauthorized: boolean;
  requestCert: boolean | undefined;
  ciphers: unknown;
  secureContext: unknown;
  _secureContext: unknown;
  servername: string;
  serverName: string | undefined;
}

// The handlers that the native socket calls (src/runtime/socket/Handlers.rs).
interface InternalSocketHandler<Data> {
  binaryType?: "buffer";
  open?(socket: $Node.SocketHandle<Data>): void;
  close?(socket: $Node.SocketHandle<Data>, error?: NativeSocketError): void;
  error?(socket: $Node.SocketHandle<Data>, error: Error): void;
  data?(socket: $Node.SocketHandle<Data>, data: Uint8Array): void;
  drain?(socket: $Node.SocketHandle<Data>, rejected?: number): void;
  handshake?(socket: $Node.SocketHandle<Data>, success: boolean, verifyError: Error | null): void;
  end?(socket: $Node.SocketHandle<Data>): void;
  connectError?(socket: $Node.SocketHandle<Data>, error: NativeConnectError): void;
  timeout?(socket: $Node.SocketHandle<Data>): void;
  writeComplete?(socket: $Node.SocketHandle<Data>, status: number): void;
  session?(socket: $Node.SocketHandle<Data>, session: Uint8Array): void;
  keylog?(socket: $Node.SocketHandle<Data>, line: Uint8Array): null | undefined;
  tlsCallback?(
    socket: $Node.SocketHandle<Data>,
    kind: number,
    a: Uint8Array | undefined,
    b: Uint8Array | undefined,
  ): boolean;
  alpnCallback?(
    socket: $Node.SocketHandle<Data>,
    servername: string | undefined,
    protocolsWire: Uint8Array,
  ): string | false | undefined;
  pskCallback?(socket: $Node.SocketHandle<Data>, peerName: string | null): object | undefined;
  serverName?(
    server: $Node.NetServer | $Node.TLSSocket,
    servername: string,
    socketHandle: $Node.SocketHandle<Data> | undefined,
    socket?: Data,
  ): unknown;
}

const ArrayPrototypeIncludes = Array.prototype.includes;
const ArrayPrototypeJoin = Array.prototype.join;
const ArrayPrototypePush = Array.prototype.push;
const MathMax = Math.max;
const MathMin = Math.min;
const ObjectHasOwn = Object.hasOwn;

interface UVErrnos {
  UV_EBADF: number;
  UV_ECANCELED: number;
  UV_EINVAL: number;
  UV_EISCONN: number;
  UV_ENOBUFS: number;
  UV_ENOMEM: number;
  UV_EPIPE: number;
  UV_ETIMEDOUT: number;
}
let uvBinding: UVErrnos | undefined;
function uv(): UVErrnos {
  return (uvBinding ??= process.binding("uv"));
}
const isWindows = process.platform === "win32";

// Module state, like Node's lib/net.js, so each Worker has its own copy.
let autoSelectFamilyDefault = true;
// Node's docs say 250, but its CLI default in node_options.h is 500.
let autoSelectFamilyAttemptTimeoutDefault = 500;

function getDefaultAutoSelectFamily() {
  return autoSelectFamilyDefault;
}

function setDefaultAutoSelectFamily(value) {
  validateBoolean(value, "value");
  autoSelectFamilyDefault = value;
}

function getDefaultAutoSelectFamilyAttemptTimeout() {
  return autoSelectFamilyAttemptTimeoutDefault;
}

function setDefaultAutoSelectFamilyAttemptTimeout(value) {
  validateInt32(value, "value", 1);
  if (value < 10) {
    value = 10;
  }
  autoSelectFamilyAttemptTimeoutDefault = value;
}

/**
 * `--tls-keylog=<file>`: every TLS socket appends its NSS key-log lines here,
 * the way Node's CLI option store seeds an implicit 'keylog' listener.
 */
let tlsKeylogPath: string | undefined;
let tlsKeylogWarned = false;
function appendTlsKeylog(path: string, line: Uint8Array) {
  if (!tlsKeylogWarned) {
    tlsKeylogWarned = true;
    process.emitWarning(
      "Using --tls-keylog makes TLS connections insecure by writing secret key material to file " + path,
    );
  }
  try {
    // The keylog contains TLS master secrets; create it owner-readable only.
    // The mode is only applied when the file is created.
    require("internal/fs/binding").appendFileSync(path, line, { mode: 0o600 });
  } catch {
    // Node ignores keylog write failures.
  }
}

// Node seeds the family-autoselection defaults from its CLI option store.
// The equivalent flags reach us through process.execArgv; apply them once at
// module load so getDefaultAutoSelectFamily*() reflect the command line.
{
  // Node reads the leading digits. What the setter would throw for is ignored, so that the module loads.
  const setAttemptTimeoutFromFlag = (flag: string) => {
    const value = Number.parseInt(flag, 10);
    if (value >= 1 && value <= 2 ** 31 - 1) setDefaultAutoSelectFamilyAttemptTimeout(value);
  };
  const execArgv: string[] = require("internal/options").getOptionArgs();
  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i];
    const name: string = require("internal/options").optionName(arg);
    if (name === "--no-network-family-autoselection" || name === "--no-enable-network-family-autoselection") {
      setDefaultAutoSelectFamily(false);
    } else if (name === "--network-family-autoselection" || name === "--enable-network-family-autoselection") {
      setDefaultAutoSelectFamily(true);
    } else if (arg.startsWith("--network-family-autoselection-attempt-timeout=")) {
      setAttemptTimeoutFromFlag(arg.slice(arg.indexOf("=") + 1));
    } else if (arg === "--network-family-autoselection-attempt-timeout" && i + 1 < execArgv.length) {
      setAttemptTimeoutFromFlag(execArgv[i + 1]);
    } else if (arg.startsWith("--tls-keylog=")) {
      tlsKeylogPath = arg.slice("--tls-keylog=".length);
    } else if (arg === "--tls-keylog" && i + 1 < execArgv.length) {
      tlsKeylogPath = execArgv[i + 1];
    }
  }
}
let BlockList: $Node.BlockListConstructor | undefined, SocketAddress: $Node.SocketAddressConstructor | undefined;
function lazyBlockList(): $Node.BlockListConstructor {
  if (BlockList !== undefined) return BlockList;
  BlockList = $bindgen("BlockList.bind.ts", "BlockList") as unknown as $Node.BlockListConstructor;
  BlockList.PRIVATE_RANGES = Object.freeze([
    "10.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "127.0.0.0/8",
    "::1/128",
    "169.254.0.0/16",
    "fe80::/10",
    "fc00::/7",
  ]);
  return BlockList;
}
const newDetachedSocket: (isSSL: boolean) => SocketHandle = $bindgen("node_net_binding.bind.ts", "newDetachedSocket");
const doConnect: (handle: SocketHandle | null, options: NativeConnectOptions) => Promise<unknown> | undefined =
  $bindgen("node_net_binding.bind.ts", "doConnect");

const addServerName = $bindgen("Listener.bind.ts", "addServerName") as (
  listener: ListenerHandle,
  hostname: string,
  tls: unknown,
) => void;
// The second part: what the duplex's 'data', 'end', 'drain' and 'close' events are to call.
const upgradeDuplexToTLS: (
  duplex: $Node.Duplex,
  options: $Node.TLSUpgradeOptions<$Node.Socket>,
  halfOpen: boolean,
) => [handle: SocketHandle, events: [(chunk: Uint8Array) => void, () => void, () => void, () => void]] = $bindgen(
  "socket_body.bind.ts",
  "upgradeDuplexToTLS",
);
const isOwnedByHTTP = $bindgen("socket_body.bind.ts", "isOwnedByHTTP") as (socket: unknown) => boolean;
const removeTLS = $bindgen("socket_body.bind.ts", "removeTLS") as (socket: unknown) => any;
const httpConnectionOf = $bindgen("node_http_binding.bind.ts", "httpConnectionOf") as (
  socket: unknown,
) => $Node.NodeHTTPServerSocket | undefined;
// tls.connect({ socket }) upgrade: hostname policy stays with this JS layer.
const upgradeTLSDeferred = $bindgen("socket_body.bind.ts", "upgradeTLSDeferred") as unknown as (
  socket: SocketHandle,
  options: $Node.TLSUpgradeOptions<$Node.Socket>,
) => [raw: SocketHandle, tls: SocketHandle] | undefined;
const checkServerIdentityInHandshake: (socket: SocketHandle, inHandshake: boolean) => void = $bindgen(
  "socket_body.bind.ts",
  "checkServerIdentityInHandshake",
);
const discardInput: (socket: SocketHandle) => void = $bindgen("socket_body.bind.ts", "discardInput");
// destroy() in the handshake callback: drops the handshake flight that the native layer holds.
const releaseHeldFlight: (socket: SocketHandle) => void = $bindgen("socket_body.bind.ts", "releaseHeldFlight");
const usePsk: (socket: SocketHandle, identityHint: string) => boolean = $bindgen("socket_body.bind.ts", "usePsk");
const isNamedPipeSocket: (socket: SocketHandle | null) => boolean = $bindgen(
  "socket_body.bind.ts",
  "isNamedPipeSocket",
);
const getBytesRead = $bindgen("socket_body.bind.ts", "getBytesRead");
const recycleReadBuffer = $bindgen("socket_body.bind.ts", "recycleReadBuffer");

const bunTlsSymbol: typeof netSymbols.bunTlsSymbol = CAN_REPLACE_BUILT_IN_FUNCTIONS
  ? (Symbol.for("::buntls::") as typeof netSymbols.bunTlsSymbol)
  : netSymbols.bunTlsSymbol;
const bunSocketServerOptions: typeof netSymbols.bunSocketServerOptions = CAN_REPLACE_BUILT_IN_FUNCTIONS
  ? (Symbol.for("::bunnetserveroptions::") as typeof netSymbols.bunSocketServerOptions)
  : netSymbols.bunSocketServerOptions;
const { owner_symbol } = require("internal/async_hooks_tick").symbols;
const { asyncWrap } = require("internal/shared");

// Write-only by design: the onconnection write is a GC edge keeping the
// native Listener reachable via accepted socket handles (see a93d2fa48e).
const kBytesRead = Symbol("kBytesRead");
const kBytesWritten = Symbol("kBytesWritten");
const bunTLSConnectOptions = Symbol.for("::buntlsconnectoptions::");
// tls.Server exposes its native SecureContext constructor through this key so
// the SNI dispatch (below) can recognize a raw native context the way Node's
// `context.context || context` unwrap does - without net.ts needing its own
// binding to the constructor.
const kNativeSecureContextCtor: typeof netSymbols.kNativeSecureContextCtor = CAN_REPLACE_BUILT_IN_FUNCTIONS
  ? (Symbol.for("::buntlsnativesecurecontextctor::") as typeof netSymbols.kNativeSecureContextCtor)
  : netSymbols.kNativeSecureContextCtor;
const kUpgradeServerTLS: typeof netSymbols.kUpgradeServerTLS = netSymbols.kUpgradeServerTLS;
const kReinitializeHandle = Symbol("kReinitializeHandle");

const kRealListen = Symbol("kRealListen");

const clientSocketChannel = builtinChannel("net.client.socket");
const serverSocketChannel = builtinChannel("net.server.socket");
const listenStartChannel = builtinChannel("tracing:net.server.listen:asyncStart");
const listenEndChannel = builtinChannel("tracing:net.server.listen:asyncEnd");
const listenErrorChannel = builtinChannel("tracing:net.server.listen:error");

const kSetNoDelay = Symbol("kSetNoDelay");
const kSetTOS = Symbol("kSetTOS");
const kSetKeepAlive = Symbol("kSetKeepAlive");
const kSetKeepAliveInitialDelay = Symbol("kSetKeepAliveInitialDelay");
const kSetKeepAliveInterval = Symbol("kSetKeepAliveInterval");
const kSetKeepAliveCount = Symbol("kSetKeepAliveCount");
// The bound socket that a Socket connects from, or that a Server listens on.
const kBound = Symbol("kBound");
const kConnectOptions = Symbol("connect-options");
const kAttach = Symbol("kAttach");
const kCloseRawConnection = Symbol("kCloseRawConnection");
const kOnUpgradedClose = Symbol("kOnUpgradedClose");
const kupgraded = Symbol("kupgraded");
// On the raw handle of an adopted fd: the TLS socket that adopted it.
const kAdoptedTLSRaw = Symbol("kAdoptedTLSRaw");
const kTLSEngineInput = Symbol("kTLSEngineInput");
// On that TLS socket: the fd closed, and the socket it wraps waits to be closed with it.
const kOwesRawClose = Symbol("kOwesRawClose");
// Emitted on a socket under the stream-level TLS engine in place of reporting a read error itself.
const kReadError = Symbol("kReadError");
// The verdict on the peer let the session through, so the application can have written over it.
const kSessionAccepted = Symbol("kSessionAccepted");
const ksocket = Symbol("ksocket");
const khandlers = Symbol("khandlers");
const kConnectReq = Symbol("kConnectReq");
const kFdIsWriteOnly = Symbol("kFdIsWriteOnly");
const kclosed = Symbol("closed");
const kended = Symbol("ended");
// The handle closed behind the peer's EOF: the peer hung up, and the loop closed the descriptor.
const kHungUp = Symbol("kHungUp");
const kpendingSession = Symbol("pendingSession");
const kALPNError = Symbol("kALPNError");
// How much of writableLength came from SNICallback and ALPNCallback.
const kQueuedByCallbacks = Symbol("kQueuedByCallbacks");
const kPerfHooksNetConnectContext = Symbol("kPerfHooksNetConnectContext");
const khandshakeTimer = Symbol("khandshakeTimer");
const kerrorEmitted = Symbol("kerrorEmitted");
// Node's _tlsOptions.server. `server` doesn't tell: node:http sets it on every socket it's given.
const kTLSServer = Symbol("kTLSServer");
const kUserUnrefed = Symbol("kUserUnrefed");
// Set when readStop() dropped the handle's hold on the loop, so the read paths
// only restore a hold they actually removed - re-refing a handle that never
// held the loop (a wrapped duplex with no fd) would pin the process.
const kPausedUnref = Symbol("kPausedUnref");
const kOnreadDeliver = Symbol("kOnreadDeliver");
function noop() {}
function onUpgradeAttachedWrite(
  this: $Node.Socket,
  writeGeneric: $Node.Socket["_writeGeneric"],
  chunk: Chunk,
  encoding: BufferEncoding,
  callback: WriteCallback,
  onClose: () => void,
) {
  this.off("close", onClose);
  writeGeneric.$call(this, false, chunk, encoding, callback);
}

function onUpgradeWriteClose(this: $Node.Socket, callback: WriteCallback) {
  callback($ERR_SOCKET_CLOSED());
}
const kUpgradeAttached = Symbol("kUpgradeAttached");
const kOnreadTail = Symbol("kOnreadTail");
const kOnreadDraining = Symbol("kOnreadDraining");
const kOnreadBuffer = Symbol("kOnreadBuffer");
const kOnreadPendingEnd = Symbol("kOnreadPendingEnd");
const kOnreadReadRequested = Symbol("kOnreadReadRequested");
const kOnreadEmptyTail = Buffer.alloc(0);
// The write the handle queued, like Node's WriteWrap. A member named `handle` here would be one more callee of every untyped `x.handle()` in a compiled program.
const kWriteReq = Symbol("kWriteReq");
// How many bytes the kernel had taken when the timer last found a write queue that moved.
const kLastBytesSent = Symbol("kLastBytesSent");
const kSocketClass = Symbol("kSocketClass");
const kOnAccepted = Symbol("kOnAccepted");
const kOnSecure = Symbol("kOnSecure");
const kOnQueuedWrites = Symbol("kOnQueuedWrites");
const kOnWithheld = Symbol("kOnWithheld");
const kServerSocket = Symbol("kServerSocket");

// https://github.com/nodejs/node/blob/v26.5.0/lib/internal/stream_base_commons.js#L81-L107
function onWriteComplete(self: $Node.Socket, handle: SocketHandle, status) {
  const req = self[kWriteReq];
  // connect() settled the write of the handle it replaced.
  if (req?.writeHandle !== handle) return;
  self[kWriteReq] = undefined;
  let err: Error | null = null;
  if (status < 0) {
    // Only a write that still waits for the handshake: https://github.com/nodejs/node/blob/v26.5.0/src/crypto/crypto_tls.cc#L1318
    const waitsForHandshake = self.encrypted && !self._secureEstablished;
    const reason =
      waitsForHandshake && status === uv().UV_ECANCELED ? "Canceled because of SSL destruction" : undefined;
    err = new ErrnoException(status, "write", reason);
  } else if (!self.destroyed) {
    self._unrefTimer();
    self[kLastBytesSent] = 0;
    unrefAfterDrain(self, handle);
  }
  // Node's WriteWrap is an AsyncResource that write() creates.
  if (err && endsWithoutError(self))
    process.nextTick(AsyncContextFrame.run, req.writeFrame, req.writeCallback, undefined, err);
  else AsyncContextFrame.run(req.writeFrame, req.writeCallback, undefined, err);
}
function endNT(self: $Node.Socket, socket: SocketHandle | null, callback: WriteCallback) {
  // Node's _final half-closes the writable side (sends FIN) and leaves the
  // readable side open; the Duplex's allowHalfOpen drives the eventual destroy.
  // https://github.com/nodejs/node/blob/614050b657e9757c1097aa85f92f2cb51149dc0d/lib/net.js#L500
  // A TLS wrap made since _final attached this socket's handle, or left the fd to the raw half of `socket`.
  const current = self._handle;
  // A destroy() at 'finish' drops what a stream under TLS still holds. Read before the close_notify joins it, which a peer that left never takes.
  const transport = unadoptedTransport(self);
  const holdsData = transport !== undefined && !(transport instanceof Socket) && transport.writableLength > 0;
  (!socket || current?.[kAdoptedTLSRaw] ? current : socket)?.shutdown();
  if (holdsData && transport.writableEnded && !transport.writableFinished) transport.once("finish", callback);
  else callback();
}
function emitCloseNT(self: $Node.Socket, hasError: boolean) {
  self.emit("close", hasError);
}
// Shared-fd TLS pair teardown: mirrors node's close ordering, where the
// close-callbacks phase runs after the check phase (lib/net.js close path in
// node v26.3.0), so destroy()-time setImmediates still see the pair alive.
function closeAdoptedTLSRawNT(self: $Node.Socket, handle: SocketHandle, isException: boolean) {
  setImmediate(closeSocketHandle, self, handle, isException);
}
// Bytes an onread callback declined don't count until it gets them.
function handleBytesRead(self, handle) {
  return getBytesRead(handle) - (self[kOnreadTail]?.length ?? 0);
}
// `bytesRead` and `bytesWritten` stay readable after the socket let go of its handle.
function detachSocket(self: $Node.Socket) {
  const handle = self._handle;
  if (!handle) return;
  self[kBytesRead] = handleBytesRead(self, handle);
  self[kBytesWritten] = handle.bytesWritten;
  handle.onread = noop;
  self._handle = null;
  self._sockname = null;
}
// The socket let go of `handle` and connected again. A close that waits (TLS records, a pipe) leaves the handle time to report more.
function isOfEarlierConnection(self, handle) {
  const current = self._handle;
  return current !== handle && current != null && handle.onread === noop;
}
function destroyNT(self: $Node.Socket, err?: Error) {
  self.destroy(err);
}
// Node's wrap 'close' -> destroy(): https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L739-L741
function onUpgradedClose(self: $Node.Socket, connection: $Node.Socket) {
  if (self[kupgraded] !== connection) return;
  // The stream-level engine reads its transport with no backpressure, so the
  // transport can close after the peer's EOF with plaintext still unread.
  if ((self[kended] || self[kOnreadPendingEnd]) && !self.readableEnded) self.once("end", self[kOnUpgradedClose]!);
  else self.destroy();
}
// Armed ahead of the stream-level engine's own 'close' thunk: that thunk aborts
// a pending handshake, which a socket destroyed first does not report.
function destroyWhenUpgradedCloses(self: $Node.Socket, connection: $Node.Socket) {
  connection.once("close", (self[kOnUpgradedClose] = onUpgradedClose.bind(null, self, connection)));
}
// Node's wrap 'error' -> _emitTLSError.
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/js_stream_socket.js#L65
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L977
function onUpgradedError(self: $Node.TLSSocket, err: Error) {
  if (self.destroyed || self._hadError) return;
  // The close that follows is no second error.
  self._hadError = true;
  self._emitTLSError(err);
}
// TLSWrap owns the reads of the handle it wraps: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L723-L727
function onUpgradedReadError(self: $Node.Socket, err: NativeSocketError) {
  self._closeAfterHandlingError = true;
  onReadEnd(self, err);
  self.destroy();
}
// Node wraps any stream in a JSStreamSocket, so a Duplex from another implementation (readable-stream) works too.
function isWrappableStream(stream) {
  return stream instanceof Duplex || netSymbols.tlsHelpers!.hasStreamMethods(stream);
}
// Like Node's `connecting || !_handle`, except that an http 'connect' or 'upgrade' socket is connected without a handle.
function isNotConnected(socket) {
  return socket.pending || socket.destroyed;
}
// Whatever state the wrapped stream is in: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L739-L741
function linkUpgraded(self: $Node.TLSSocket, connection: $Node.Socket) {
  const isSocket = connection instanceof Socket;
  self[kupgraded] = connection;
  self._parent = isSocket ? connection : null;
  destroyWhenUpgradedCloses(self, connection);
  connection.on("error", onUpgradedError.bind(null, self));
  self.connecting = isSocket && isNotConnected(connection);
}
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L964-L973
function onUpgradedConnect(self: $Node.Socket, connection: $Node.Socket) {
  if (self.destroyed || !self.connecting || self[kupgraded] !== connection) return;
  self.connecting = false;
  self.emit("connect");
}
// A net.Socket emits 'end' after its owner's destroy(), which is no EOF from the peer.
function onUpgradedEnd(connection: $Node.Socket, eof: () => void) {
  if (!connection.destroyed) eof();
}
function attachTLSEngine(self: $Node.Socket, connection: $Node.Socket, options: $Node.TLSUpgradeOptions<$Node.Socket>) {
  // Unlike Node, not over a Duplex with allowHalfOpen, which is its default: programs count on the close there.
  const halfOpen = connection instanceof Socket || !self.allowHalfOpen;
  const [handle, events] = upgradeDuplexToTLS(connection, options, halfOpen);
  connection.on("data", events[0]);
  if (connection instanceof Socket) connection[kTLSEngineInput] = events[0];
  connection.on("end", onUpgradedEnd.bind(null, connection, events[1]));
  connection.on("close", events[2]);
  connection.once(kReadError, onUpgradedReadError.bind(null, self));
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/js_stream_socket.js#L117-L120
  connection.resume();
  self._handle = handle;
}
function adoptTLSPair(
  self: $Node.Socket,
  connection: $Node.Socket,
  pair: [raw: SocketHandle, tls: SocketHandle] | undefined,
) {
  if (!pair) throw new Error("Invalid socket");
  const raw = (connection._handle = pair[0]);
  raw[kAdoptedTLSRaw] = self;
  self.once("end", self[kCloseRawConnection]);
  raw.connecting = false;
  self._handle = pair[1];
}
function attachClientTLS(
  self: $Node.Socket,
  connection: $Node.Socket,
  tls: TLSConnectOptions | undefined,
  upgradeDuplex: boolean,
) {
  const handle = connection._handle;
  if (self.destroyed || (!upgradeDuplex && !handle)) return;
  const options = { data: self, tls, socket: self[khandlers], isServer: false };
  try {
    if (upgradeDuplex || hasUnflushedWrites(connection) || isNamedPipeSocket(handle)) {
      attachTLSEngine(self, connection, options);
    } else {
      adoptTLSPair(self, connection, upgradeTLSDeferred(handle!, options));
    }
  } catch (error) {
    self.destroy(error as Error);
  }
}
// The socket whose upgradeTLS() is feeding `initialData`.
let adoptedByUpgrade: $Node.Socket | undefined;
function adoptServerTLS(self: $Node.Socket, connection: $Node.Socket, options: $Node.TLSUpgradeOptions<$Node.Socket>) {
  if (self.destroyed) return;
  const handle = connection._handle;
  if (connection.destroyed || connection[kclosed] || !handle) {
    self.destroy();
    return;
  }
  const adopter = handle[kAdoptedTLSRaw];
  try {
    // A user 'connection' listener that ran after the wrap may have queued plain writes, which must flush first.
    if (hasUnflushedWrites(connection)) {
      attachTLSEngine(self, connection, options);
    } else {
      // What was read off the fd before the wrap sits in the connection's readable buffer.
      options.initialData = connection.read(connection.readableLength) || undefined;
      // The FIN of end() is a tick away, and the answer to a ClientHello would leave ahead of it.
      if (connection.writableEnded) options.initialData = undefined;
      // Stands in for the raw half until upgradeTLS() returns: the handshake callbacks can run under it.
      handle[kAdoptedTLSRaw] = self;
      const outer = adoptedByUpgrade;
      adoptedByUpgrade = self;
      let pair;
      try {
        pair = handle.upgradeTLS(options);
      } finally {
        adoptedByUpgrade = outer;
      }
      if (self.destroyed) return;
      adoptTLSPair(self, connection, pair);
    }
  } catch (error) {
    handle[kAdoptedTLSRaw] = adopter;
    self.destroy(error as Error);
    return;
  }
  self.emit(kUpgradeAttached);
}
// What TLSWrap.prototype.close destroys. The raw twin of an adopted fd closes with that fd instead (closeWithTLSSocket).
function unadoptedTransport(self: $Node.Socket): $Node.Socket | undefined {
  const upgraded = self[kupgraded];
  if (upgraded && !upgraded.destroyed && upgraded._handle?.[kAdoptedTLSRaw] !== self) return upgraded;
}
// Node destroys the transport at every close: all writes have completed by then. Here a write completes once the transport has
// taken the ciphertext, so one that can hold some of the application's is released instead (releaseTransport).
function transportToDestroy(self: $Node.Socket): $Node.Socket | undefined {
  if (self[kSessionAccepted] !== true) return unadoptedTransport(self);
}
// Sessions below one that was never accepted, or is reset, carried nothing else of the application's: they go with it.
function abortTransport(transport: $Node.Socket) {
  if (transport instanceof Socket) transport[kSessionAccepted] = false;
  transport.destroy();
}
function releaseTransport(transport: $Node.Socket) {
  if (!(transport instanceof Socket)) return void transport.destroy();
  // What leaves a socket at 'finish' is still the kernel's to send, and a close over unread input drops that. So it only gets the
  // end() of the engine, closes at the FIN of its peer and reports its own errors until then.
  transport.removeAllListeners(kReadError);
}
// Runs before the TLS engine gets the bytes. The pause of _destroy() does not always hold them back: _read() lifts it,
// and the loop reads a paused socket to its end at an error.
function onCiphertext(wrapped: $Node.Socket, tlsSocket: $Node.Socket) {
  if (wrapped.destroyed) tlsSocket.destroy();
}
// The wrapped socket reports nothing and closes with the TLS socket: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L676-L688
function closeWithTLSSocket(self: $Node.Socket, raw: SocketHandle) {
  const tlsSocket: $Node.Socket | undefined = raw[kAdoptedTLSRaw] ?? self._handle?.[kAdoptedTLSRaw];
  if (!tlsSocket || tlsSocket[kupgraded] !== self) return false;
  if (self.destroyed) return true;
  tlsSocket[kOwesRawClose] = true;
  // A _destroy that deferred the close of its handle has returned by now.
  if (tlsSocket.destroyed) process.nextTick(closeOwedRaw, tlsSocket, self);
  return true;
}
// _destroy calls this after it queued 'error': node's order is 'error', wrapped socket 'close', 'close'.
function closeOwedRaw(self: $Node.Socket, upgraded: $Node.Socket | null) {
  if (!self[kOwesRawClose]) return;
  self[kOwesRawClose] = false;
  if (!upgraded!.destroyed) self[kCloseRawConnection]();
}
let addAbortListener: typeof import("internal/abort_listener").default.addAbortListener | undefined;
function destroyWhenAborted(this: $Node.Socket, err?: object) {
  if (!this.destroyed) {
    // node's stream layer (addAbortSignal) destroys the socket with an AbortError (code
    // ABORT_ERR) carrying the signal's reason as `cause`, not with the raw reason itself.
    // It also calls eos(stream), which listens to 'error'.
    this.once("error", noop);
    this.destroy(
      $makeAbortError(undefined, { cause: (err as { target?: AbortSignal | null } | undefined)?.target?.reason }),
    );
  }
}
// in node's code this callback is called 'onReadableStreamEnd' but that seemed confusing when `ReadableStream`s now exist
function onSocketEnd(this: $Node.Socket) {
  if (!this.allowHalfOpen) {
    this.write = writeAfterFIN;
  }
}
// Provide a better error message when we call end() as a result
// of the other side sending a FIN.  The standard 'write after end'
// is overly vague, and makes it seem like the user's code is to blame.
function writeAfterFIN(
  this: $Node.Socket,
  chunk: string | Uint8Array,
  encoding?: string | null | WriteCallback,
  cb?: WriteCallback,
) {
  if (!this.writableEnded) {
    return Duplex.prototype.write.$call(this, chunk, encoding as string | null | undefined, cb);
  }

  if (typeof encoding === "function") {
    cb = encoding;
    encoding = null;
  }

  const err = new Error("This socket has been ended by the other party");
  err.code = "EPIPE";
  if (typeof cb === "function") {
    process.nextTick(cb, err);
  }
  this.destroy(err);

  return false;
}
// False if it has failed the connection.
function startPsk(self: $Node.Socket, socket: SocketHandle) {
  const identityHint = self[kPsk]?.identityHint;
  if (identityHint === undefined) return true;
  if (netSymbols.tlsHelpers!.isValidPskIdentityHint(identityHint) && usePsk(socket, identityHint)) return true;
  const tlsHandle = socket as $Node.SocketHandle<$Node.TLSSocket>;
  SocketHandlers.error.$call(tlsHandle, tlsHandle, $ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED());
  // destroy() closes `_handle` once the error is emitted. An fd upgrade would feed `initialData` before that.
  if (self._handle !== socket || adoptedByUpgrade === self) socket.close();
  return false;
}
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/tls/wrap.js#L984-L1058
function startTLSCallbacks(self: $Node.Socket, handle: SocketHandle) {
  let sessions = false;
  let ocsp = false;
  if (!self.isServer) {
    ocsp = !!self._tlsOptions!.requestOCSP;
  } else {
    const server = self.server;
    if (server) {
      sessions = server.listenerCount("resumeSession") > 0 || server.listenerCount("newSession") > 0;
      ocsp = server.listenerCount("OCSPRequest") > 0;
    }
  }
  if (self[kEnableTrace]) netSymbols.tlsHelpers!.callbacks().enableTrace(handle);
  if (sessions || ocsp) netSymbols.tlsHelpers!.callbacks().enable(handle, sessions, ocsp);
}
// An end() from inside the handshake waits for the handshake, like one behind a write.
function leaveHandshakeCallback(self: $Node.Socket, hadWrite: boolean | undefined) {
  self[kPreHandshakeWrite] = hadWrite || self.writableLength > 0;
}
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1647-L1707
function onClientHandshake(
  self: $Node.TLSSocket,
  socket: SocketHandle,
  success: boolean,
  verifyError: Error | null | undefined,
) {
  if (!success && verifyError?.code === "ECONNRESET") {
    // will be handled in onConnectEnd
    return;
  }
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1081-L1090
  if (self.destroyed) return;
  if (!success) {
    const code = verifyError?.code;
    if (code === "EPROTO" || /^ERR_(SSL|OSSL)_/.test(code!)) {
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L480-L488
      self._hadError = true;
      self._closeAfterHandlingError = true;
      self.destroy(netSymbols.tlsHelpers!.tlsHandshakeError(verifyError));
      return;
    }
    // Only a chain that this client refuses goes on: it gets its X509 error below.
    if (code == null || !self._rejectUnauthorized) {
      // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1203-L1213
      if (self.writableFinished) self.secureConnecting = false;
      else onConnectEnd.$call(self);
      return;
    }
  }

  // The chain verified. The JS check below gives node's error for the name that the native check refused.
  const refusedName = verifyError?.code === "ERR_TLS_CERT_ALTNAME_INVALID" ? verifyError : undefined;
  if (refusedName) verifyError = null;
  self._securePending = false;
  self._secureEstablished = true;
  self[kVerifyError] = verifyError ?? null;
  // https://github.com/nodejs/node/blob/v26.5.0/lib/internal/tls/wrap.js#L1190
  self.servername ||= false;
  self.alpnProtocol = socket.alpnProtocol;
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1107
  try {
    if (self[kStandaloneWrap]) {
      finishStandaloneWrap(self, verifyError);
      return;
    }
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1662-L1673
    // Unlike Node, don't gate on !isSessionReused(): BoringSSL keeps the peer
    // chain on a resumed SSL_SESSION, so re-check it against this servername.
    // The gate alone is the cross-servername resume of CVE-2026-48934.
    const { checkServerIdentity, builtinCheckServerIdentity } = self[bunTLSConnectOptions]!;
    if (!verifyError && typeof checkServerIdentity === "function") {
      const options = self[kConnectOptions];
      const hostname = self.servername || options?.host || options?.socket?._host || self._host || "localhost";
      // The builtin check reads the leaf alone. Only its error carries the chain.
      const leaf = checkServerIdentity === builtinCheckServerIdentity && self.getPeerCertificate(false);
      const cert = (!leaf || checkServerIdentity(hostname, leaf)) && self.getPeerCertificate(true);
      if (cert) {
        // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1671. After TLSSocket#connect() the callback can be the constructor's, and then `options` is not its owner.
        const receiver =
          options !== undefined && $getByIdDirect(options, "checkServerIdentity") === checkServerIdentity
            ? options
            : undefined;
        verifyError = checkServerIdentity.$call(receiver, hostname, cert);
      }
    }
    verifyError ||= refusedName;
    let rejectUnauthorized;
    if (self._requestCert || (rejectUnauthorized = self._rejectUnauthorized)) {
      if (verifyError) {
        self.authorized = false;
        self.authorizationError = verifyError.code || verifyError.message;
        if (rejectUnauthorized ?? self._rejectUnauthorized) {
          self.destroy(verifyError);
          // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1686-L1688
          self.emit("secure", self);
          return;
        }
      } else {
        self.authorized = true;
      }
    } else {
      self.authorized = true;
    }
    self[kSessionAccepted] = true;
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1697-L1698
    self.secureConnecting = false;
    // pauseOnConnect stopped the handle as the handshake completed, whatever resume() did before that.
    if (self.isPaused()) self._readableState.reading = false;
    else readStart(self, socket);
    self.emit(kSecureConnectDone);
    self.emit("secureConnect", verifyError);
    const pendingSession = self[kpendingSession];
    if (pendingSession) {
      self[kpendingSession] = null;
      self.emit("session", pendingSession);
    }
    self.removeListener("end", onConnectEnd);
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1810
    self.emit("secure", self);
  } catch (err) {
    reportUncaughtException(err);
  }
}
// Unlike node, a wrap rejects a bad certificate: node leaves that check to the app, and a forgotten check accepts anything.
function finishStandaloneWrap(self: $Node.TLSSocket, verifyError: Error | null | undefined) {
  if (verifyError && self._rejectUnauthorized) {
    // The error reaches '_tlsError', so 'secure' must not report it again.
    self.destroy(verifyError);
    return;
  }
  self[kSessionAccepted] = true;
  // The rest is node's _finishInit: no hostname check, no 'secureConnect', and `authorized` stays false.
  self.secureConnecting = false;
  self.emit(kSecureConnectDone);
  const pendingSession = self[kpendingSession];
  if (pendingSession) {
    self[kpendingSession] = null;
    self.emit("session", pendingSession);
  }
  self.emit("secure", self);
}
function onConnectEnd(this: $Node.Socket) {
  // Under another TLS socket the EOF is that one's to report.
  if (!this._hadError && this.secureConnecting && this.listenerCount(kReadError) === 0) {
    const options = this[kConnectOptions]!;
    this._hadError = true;
    const error: InstanceType<typeof ConnResetException> & {
      path?: string;
      host?: string;
      port?: number | string;
      localAddress?: string;
    } = new ConnResetException("Client network socket disconnected before secure TLS connection was established");
    error.path = options.path;
    error.host = options.host;
    error.port = options.port;
    error.localAddress = options.localAddress;
    this.destroy(error);
  }
}

// The native layer hands a fatal TLS error on an established session to `error`, then closes. A failed write has a syscall.
function establishedTLSError(self: $Node.Socket, error: SystemError | undefined) {
  if (self._secureEstablished && error?.code === "EPROTO" && error.syscall === undefined) {
    return netSymbols.tlsHelpers!.tlsHandshakeError(error);
  }
}

function readStop(self: $Node.Socket, handle: SocketHandle | null) {
  handle?.pause?.();
  // Without onread only _read() starts the handle again, and a read in progress keeps read() from calling it.
  if (self[kOnreadBuffer] === undefined) self._readableState.reading = false;
  // A socket over a generic duplex has no fd and never held the loop.
  if (self[kupgraded] && !(self[kupgraded] instanceof Socket)) return;
  self[kPausedUnref] = true;
  if (!self[kWriteReq]) releaseLoop(handle);
}

// What libuv does by itself as a handle becomes active or inactive, so without the ref() and unref() that a program sees.
function holdLoop(handle) {
  if (handle?.$holdLoop) handle.$holdLoop();
  else handle?.ref?.();
}
function releaseLoop(handle) {
  if (handle?.$releaseLoop) handle.$releaseLoop();
  else handle?.unref?.();
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L494-L498
function pauseOnCreate(self: $Node.Socket, handle: SocketHandle | null) {
  readStop(self, handle);
  self.readableFlowing = false;
}

// Gives back the hold readStop dropped. Cleared even when the user unref'd, so a later ref() is not undone by unrefAfterDrain.
function readStart(self: $Node.Socket, handle: SocketHandle | null) {
  handle?.resume?.();
  if (!self[kPausedUnref]) return;
  self[kPausedUnref] = false;
  if (!self[kUserUnrefed]) holdLoop(handle);
}

// libuv has a uv_write_t for such a write, which holds the loop whatever unref() says. It has none for one that waits for the handshake or for a stream.
function waitsForKernel(self: $Node.Socket) {
  return self[kWriteReq] !== undefined && !self.secureConnecting && unadoptedTransport(self) === undefined;
}

// The write that was holding the loop (_write) just drained; a socket whose
// reads are over (peer FIN) or stopped is back at rest and lets go again.
function unrefAfterDrain(self: $Node.Socket, handle: SocketHandle) {
  if ((self[kended] || self[kPausedUnref] || self[kUserUnrefed]) && handle === self._handle) releaseLoop(handle);
}

function finishSocketEnd(self: $Node.Socket) {
  // destroy() isn't an EOF from the peer, so it emits 'close' without 'end'.
  if (self[kended] || self.destroyed) return;
  self[kended] = true;
  if (!self.allowHalfOpen) self.write = writeAfterFIN;
  self.push(null);
  Duplex.prototype.read.$call(self, 0);
  // The peer's FIN means kernel reads are over for good. In libuv a stream handle only holds
  // the loop while reading or with a write in flight, so node lets the process exit even if
  // the (half-open) writable side stays open and the readable side was never consumed. Mirror
  // that: drop this handle's hold on the loop unless a write is still waiting on drain, and
  // forget any readStop-time unref so a later read()/resume() does not pin the loop again.
  // A subsequent buffered write re-refs (see _write) so its callback can still fire.
  const socket = self._handle;
  // No _read() follows the end, and a TLS handle that backpressure stopped still has the peer's FIN to read.
  socket?.resume?.();
  if (socket && !self[kWriteReq]) {
    releaseLoop(socket);
    self[kPausedUnref] = false;
  }
}

// A socket that node:http handed to 'upgrade' or 'connect' ends and closes when its connection fails, and emits no 'error' for it. The failed write's callback follows 'end'.
function endsWithoutError(self) {
  if (self[kHandleClosed] === undefined) return false;
  finishSocketEnd(self);
  self.destroy();
  return true;
}

function deferEndForOnreadTail(self: $Node.Socket) {
  if (self[kOnreadTail] === undefined || self.destroyed) return false;
  self[kOnreadPendingEnd] = true;
  return true;
}

// EOF, or the read error the handle closed with: https://github.com/nodejs/node/blob/v26.5.0/lib/internal/stream_base_commons.js#L207-L234
function onReadEnd(self: $Node.Socket, err?: NativeSocketError) {
  if (self.destroyed || (err && endsWithoutError(self))) return;
  // A reset after both directions finished. Node stops reading at EOF, so it never sees one.
  const teardownNoise = self[kended] && self.writableFinished;
  const hasErrorListener = self.listenerCount("error") > 0;
  // Without a listener a peer's reset would be an uncaught exception, so the socket closes quietly. A write in flight fails it anyway.
  const reportsReadError = hasErrorListener || (self[kWriteReq] !== undefined && !self[kended]);
  if (err && !teardownNoise && reportsReadError) {
    // Its TLS socket reports the error. The handle is gone, so this socket closes with nothing to report.
    if (self.emit(kReadError, err)) return void self.destroy();
    // The listener can be gone by the tick that emits 'error' (a request that finished as the reset arrived).
    if (hasErrorListener) self.once("error", noop);
    return void self.destroy(new ErrnoException(err.errno!, err.syscall!));
  }
  if (!self[kended]) {
    if (!deferEndForOnreadTail(self)) finishSocketEnd(self);
  } else if (err && !(teardownNoise && !self.readableEnded)) {
    // What a finished exchange left unread is still the reader's: its 'end' closes the socket.
    self.destroy();
  }
}

// Node stops reading at the peer's end, so it hears of a reset behind that only from a write: the one in flight, or the next.
// Without a listener that error would be an uncaught exception, so the socket closes quietly. No write of the stream's would tell a
// socket whose handle node:http2 writes to, or node:http, which puts a _final of its own on the socket for as long.
function isResetBehindEnd(self) {
  return (
    self[kended] &&
    !self.destroyed &&
    !self.writableFinished &&
    self[kHandleClosed] === undefined &&
    !self[kCarriesHttp2] &&
    !ObjectHasOwn(self, "_final") &&
    self.listenerCount("error") > 0 &&
    self.listenerCount(kReadError) === 0
  );
}

function onHandleClose(self, handle, err) {
  if (self[kclosed] || isOfEarlierConnection(self, handle)) return;
  self[kclosed] = true;
  self[kHungUp] = self[kended];
  if (closeWithTLSSocket(self, handle)) return;
  // A connection attempt that lost the race and a handle that a TLS upgrade replaced end quietly.
  if (handle !== self._handle) err = undefined;
  if (err && isResetBehindEnd(self)) return void onWriteComplete(self, handle, err.errno);
  onReadEnd(self, err);
  self[kHandleClosed]?.();
  // Node destroys the socket with this error. Where it isn't reported, a half-open socket ends its writable side at 'end' like any other.
  if (!err || !self.allowHalfOpen || self.destroyed) return;
  if (self.readableEnded) self.end();
  else self.once("end", self.end);
}

// --- SNICallback dispatch helpers (hoisted: no per-handshake closures) ---

// Normalizes non-Error rejections (cb(true), cb("reason"), throw true): the
// native dispatch recognizes Error returns as the abort signal, and a literal
// `true` would collide with the handshake-suspension sentinel.
function toSNIError(err: unknown): Error {
  return err instanceof Error ? err : Object.assign(new Error("SNI callback error"), { reason: err });
}

// Applies one SNICallback resolution to the dispatch state. Node assigns
// `sni_context = context.context || context`: both the SecureContext wrapper
// and a raw native context are accepted, a falsy or primitive value keeps the
// default context, and anything else is an invalid SNI context that drops the
// connection before the handshake completes.
function consumeSNIResult(state: SNIState, err: unknown, context?: unknown) {
  if (err) {
    state.failed = toSNIError(err);
    return;
  }
  if (!context) return;
  const selected = (context as { context?: unknown }).context || context;
  const NativeSecureContext = state.server?.[kNativeSecureContextCtor];
  if (NativeSecureContext && selected instanceof NativeSecureContext) {
    state.selected = selected;
  } else if (typeof selected === "object" || typeof selected === "function") {
    state.failed = new TypeError("Invalid SNI context");
  }
}

// Stash per-connection (state.socket is this connection's TLSSocket):
// with concurrent handshakes a per-server stash could hand one connection's
// error to another's failure handler. The server is the legacy fallback when
// no handle was available at dispatch time.
function stashSNIError(state: SNIState) {
  const target = state.socket ?? state.server;
  if (target) target[kSNIError] = state.failed;
}

// The user SNICallback's completion callback (bound to the per-handshake
// state). Synchronous resolutions are carried by serverName's return value;
// asynchronous ones complete the parked handshake via resumeSNI.
function onSNIResolution(state: SNIState, err: unknown, context?: unknown) {
  if (state.settled) return; // an SNICallback must resolve exactly once
  state.settled = true;
  consumeSNIResult(state, err, context);
  if (!state.suspended) return; // synchronous resolution - serverName's return carries it
  if (state.failed !== undefined) {
    stashSNIError(state);
    state.socketHandle?.resumeSNI(undefined, true);
  } else {
    state.socketHandle?.resumeSNI(state.selected, false);
  }
}

// `socket.data` is the net.Socket that owns the handle. Until 'open' hands an accepted handle to one, it's the net.Server.
// It's undefined once send(message, socket) has taken the handle, which stays open here until the receiver has it.
const SocketHandlers = {
  data(socket, buffer) {
    const self = socket.data;
    if (!self || isOfEarlierConnection(self, socket)) return;
    self._unrefTimer();
    // TLS took over the fd; the wrapped socket reads nothing: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L723-L727
    if (socket[kAdoptedTLSRaw]) return onCiphertext(self, socket[kAdoptedTLSRaw]);
    if (self[kDestroyOnRead]) {
      $debug("DATA on a socket that must receive nothing - destroying it");
      self.destroy();
      return;
    }
    // So does a TLS session on top of this one, once what was buffered has reached it.
    const engineInput = self[kTLSEngineInput];
    if (engineInput !== undefined && self.readableFlowing && self.readableLength === 0) {
      engineInput(buffer);
      return;
    }
    let full = false;
    readInProgress.socket = self;
    readInProgress.chunk = buffer;
    try {
      full = self.push(buffer) === false;
    } catch (e) {
      // Node reports a throwing 'data' listener as uncaughtException and keeps reading.
      reportUncaughtException(e);
    }
    readInProgress.socket = readInProgress.chunk = undefined;
    if (full) readStop(self, socket);
  },
  writeComplete(socket, status: number) {
    onWriteComplete(socket.data ?? socket[owner_symbol], socket, status);
  },
  end(socket) {
    const self = socket.data;
    if (!self || isOfEarlierConnection(self, socket)) return;
    if (self[kDestroyOnRead]) self.destroy();
    else onReadEnd(self);
  },
  close(socket, err?: NativeSocketError) {
    const self = socket.data;
    if (self) onHandleClose(self, socket, err);
  },
  // Node's onnewsessionclient: emit once the handshake is verified. Until then, the handshake handler emits it.
  session(socket: $Node.SocketHandle<$Node.TLSSocket>, session) {
    const self = socket.data;
    if (isOfEarlierConnection(self, socket) || self.isServer) return;
    session = netSymbols.tlsHelpers!.wrapSessionState(session, self._tlsOptions);
    if (self._secureEstablished) {
      self.emit("session", session);
    } else {
      self[kpendingSession] = session;
    }
  },
  // null: nothing listens, so the lines that came with this one are dropped.
  keylog(socket, line) {
    const self = socket.data;
    const isHeard = self.emit("keylog", line) !== false || tlsKeylogPath !== undefined;
    if (tlsKeylogPath !== undefined) appendTlsKeylog(tlsKeylogPath, line);
    const server = self[kTLSServer];
    return (server && server.emit("keylog", line, self) !== false) || isHeard ? undefined : null;
  },
  tlsCallback(socket, kind, a, b) {
    const self = socket.data;
    if (!self || isOfEarlierConnection(self, socket)) return false;
    const hadWrite = self[kPreHandshakeWrite];
    self[kPreHandshakeWrite] = true;
    try {
      return netSymbols.tlsHelpers!.callbacks().dispatch(self, socket, kind, a, b);
    } finally {
      leaveHandshakeCallback(self, hadWrite);
    }
  },
  alpnCallback(socket: $Node.SocketHandle<$Node.TLSSocket>, servername, protocolsWire) {
    // Returns false when this server has no ALPNCallback (the native side
    // falls through to the static ALPNProtocols list), the selected protocol
    // string, or undefined to refuse the connection - Node's contract.
    const self = socket.data;
    const cb = self?._ALPNCallback ?? self?.server?._ALPNCallback;
    if (typeof cb !== "function") return false;
    const wire: Buffer = Buffer.isBuffer(protocolsWire) ? protocolsWire : Buffer.from(protocolsWire);
    const protocols: string[] = [];
    for (let i = 0; i + 1 <= wire.length;) {
      const n = wire[i];
      protocols.push(wire.toString("latin1", i + 1, i + 1 + n));
      i += 1 + n;
    }
    let result;
    const hadWrite = self[kPreHandshakeWrite];
    self[kPreHandshakeWrite] = true;
    const queued = self.writableLength;
    try {
      result = cb.$call(self, { servername: servername ?? false, protocols });
      self[kQueuedByCallbacks] = (self[kQueuedByCallbacks] ?? 0) + self.writableLength - queued;
    } catch (err) {
      // Node: a throwing ALPNCallback refuses the connection (fatal
      // no_application_protocol alert) and surfaces the thrown error as
      // 'tlsClientError'.
      if (self) self[kALPNError] = err;
      return undefined;
    } finally {
      leaveHandshakeCallback(self, hadWrite);
    }
    if (result !== undefined && !ArrayPrototypeIncludes.$call(protocols, result)) {
      // Node: the callback selected a protocol the client did not offer -
      // refuse the connection and report ERR_TLS_ALPN_CALLBACK_INVALID_RESULT
      // through 'tlsClientError'.
      const err = $ERR_TLS_ALPN_CALLBACK_INVALID_RESULT(
        `ALPN callback returned a value (${result}) that did not match any of the client's offered protocols (${ArrayPrototypeJoin.$call(protocols, ", ")})`,
      );
      if (self) self[kALPNError] = err;
      return undefined;
    }
    return result;
  },
  // What it throws goes to `error`.
  pskCallback(socket: $Node.SocketHandle<$Node.TLSSocket>, peerName) {
    const self = socket.data;
    const psk = self?.[kPsk];
    // While upgradeTLS() is feeding `initialData`, the peer answered a flight it hasn't seen, and the socket can't tell its addresses yet.
    if (!psk || self.destroyed || !self._handle || adoptedByUpgrade === self || isOfEarlierConnection(self, socket))
      return;
    if (self.isServer) self.servername = socket.getServername();
    const hadWrite = self[kPreHandshakeWrite];
    self[kPreHandshakeWrite] = true;
    try {
      const answer = netSymbols.tlsHelpers!.askPskCallback(self, psk.callback, peerName);
      // The close of a transport comes later. A client's can be that of an earlier connection.
      return self.destroyed || (self.isServer && self[kupgraded]?.destroyed) ? undefined : answer;
    } finally {
      leaveHandshakeCallback(self, hadWrite);
    }
  },
  serverName(server, servername, socketHandle, socket = socketHandle?.data) {
    // Returns what the SNICallback selects for this handshake:
    //   - the native SecureContext (synchronous selection)
    //   - undefined to fall through to the default context
    //   - an Error to abort the handshake (stashed for tlsClientError)
    //   - `true` to SUSPEND the handshake: the callback is asynchronous, and
    //     `socketHandle.resumeSNI(ctx, isError)` completes it when the
    //     callback finally resolves. The native side parks the connection
    //     (BoringSSL select-certificate retry) until then.
    // Nothing is cached - the callback runs per-connection the way Node's
    // does. The native dispatch passes the listener's `data` (the owning
    // tls.Server) and the accepted connection's handle, whose `data` is its TLSSocket.
    const cb = server?._SNICallback;
    if (typeof cb !== "function" || !servername) return undefined;
    const state: SNIState = {
      server,
      socketHandle,
      socket,
      selected: undefined,
      failed: undefined,
      settled: false,
      suspended: false,
    };
    const queued = socket?.writableLength ?? 0;
    try {
      // https://github.com/nodejs/node/blob/v26.5.0/lib/internal/tls/wrap.js#L298
      cb.$call(socket, servername, onSNIResolution.bind(null, state));
      if (socket) socket[kQueuedByCallbacks] = (socket[kQueuedByCallbacks] ?? 0) + socket.writableLength - queued;
    } catch (err) {
      state.settled = true;
      state.failed = toSNIError(err);
    }
    if (!state.settled) {
      // The SNICallback did not resolve synchronously. Without a connection
      // handle the suspension could never be resumed - keep the legacy
      // fall-through-to-default behavior in that (unexpected) case.
      if (!socketHandle) return undefined;
      state.suspended = true;
      return true;
    }
    const failed = state.failed;
    if (failed !== undefined) {
      // Stash the error so the handshake-failure handler emits
      // 'tlsClientError' with it, and return it - the native dispatch
      // detects an Error return and aborts the handshake, dropping the
      // connection without a TLS alert the way Node does.
      stashSNIError(state);
      return failed;
    }
    return state.selected;
  },
  open(socket: SocketHandle) {
    const self = socket.data;
    // Dispatch through the listener handle's onconnection hook so user code
    // (and node:cluster RoundRobinHandle) can intercept accepted sockets the
    // same way Node.js exposes TCP/Pipe wrap onconnection.
    const listener = (self as any as $Node.NetServer)._handle || socket.listener;
    if (listener && typeof readOption(listener, "onconnection") === "function") {
      const { hooks } = asyncWrap;
      if (hooks === undefined) listener.onconnection!(0, socket);
      else
        hooks.acceptSocket(
          listener,
          socket,
          listener[owner_symbol]?.[bunSocketServerOptions]?.[kSocketClass] !== Socket,
        );
      return;
    }
    if (isOfEarlierConnection(self, socket)) return void socket.close();
    socket[owner_symbol] = self;
    if (self[kupgraded]?._handle?.[kAdoptedTLSRaw] === self) self._handle = socket;
    // Ahead of `oncomplete`: a 'connect' listener that writes sends the ClientHello, which has to offer the session.
    let session = self[bunTLSConnectOptions]?.session;
    if (session) session = netSymbols.tlsHelpers!.getSessionForReuse(session, self._tlsOptions);
    // On the native socket: a client's fd upgrade assigns `_handle` after `open`.
    if (session) socket.setSession(session);
    if (!startPsk(self, socket)) return;
    // The built-in name check also runs natively inside the handshake: a refusal there keeps the client certificate off the wire.
    const tlsOptions = self[bunTLSConnectOptions];
    if (tlsOptions) {
      checkServerIdentityInHandshake(
        socket,
        self._rejectUnauthorized === true &&
          !self[kStandaloneWrap] &&
          tlsOptions.checkServerIdentity === tlsOptions.builtinCheckServerIdentity &&
          // The native check reads the SNI name. Any other host stays with the check after the handshake.
          !!tlsOptions.serverName &&
          tlsOptions.serverName === self.servername,
      );
    }
    if (typeof self[bunTlsSymbol] === "function") {
      socket._secureContext = self[bunTLSConnectOptions]?._secureContext;
      startTLSCallbacks(self, socket);
    }
    const req = socket[kConnectReq];
    socket[kConnectReq] = undefined;
    // A TLS session over a transport the caller handed in has no request. An attempt that timed out has no `oncomplete`.
    req?.oncomplete?.(0, self._handle, req, true, true);
  },
  connectError(socket: SocketHandle, error: NativeConnectError) {
    const self = socket.data;
    if (isOfEarlierConnection(self, socket)) return;
    const req = socket[kConnectReq];
    socket[owner_symbol] = self;
    // connect() or bind() failed inside doConnect(): kConnectDispatch returns the errno, as Node's handle.connect() does.
    if (req?.dispatching) {
      req.errno = error.errno || uv().UV_ECANCELED;
      return;
    }
    socket[kConnectReq] = undefined;
    // A TLS engine that failed before it opened has no connect pending: afterConnect would drop the failure.
    if (self[kupgraded]) {
      if (!self.destroyed) self.destroy(new ErrnoException(error.errno, "connect"));
      return;
    }
    // Not deferred like libuv's ECANCELED of a closed handle: it would fail a connect() made right after destroy().
    req?.oncomplete?.(error.errno, self._handle, req, true, true);
  },
  handshake(socket: $Node.SocketHandle<$Node.TLSSocket>, success, verifyError): void {
    const self = socket.data;
    if (isOfEarlierConnection(self, socket)) return;
    if (!self.isServer) return onClientHandshake(self, socket, success, verifyError);
    // There is none for a standalone `new tls.TLSSocket(socket, { isServer: true })`.
    const server = self[kTLSServer];
    if (self[khandshakeTimer]) {
      clearTimeout(self[khandshakeTimer]);
      self[khandshakeTimer] = undefined;
    }
    if (success && self._newSessionPending) {
      netSymbols.tlsHelpers!.callbacks().emitNewSession(self);
      if (self.destroyed || self[kupgraded]?.destroyed) return void self.destroy();
    }
    // On the server side the second argument is the raw handshake result
    // (client-certificate verification is reported separately through
    // `verifyError` and handled below), so !success always means the TLS
    // session was never established.
    if (!success) {
      // The handshake never completed: there is no TLS session, so there is
      // no secureConnection. Report the failure through tlsClientError the
      // way Node does and tear the connection down. A connection that was
      // already reported (handshake timeout, explicit destroy) is not
      // reported a second time when its teardown unwinds the handshake.
      let alreadyDestroyed;
      if (self._hadError || self[kerrorEmitted] || (alreadyDestroyed = self.destroyed)) {
        if (!(alreadyDestroyed ?? self.destroyed)) self.destroy();
        return;
      }
      // An SNICallback that reported an error (or returned an invalid
      // context) aborted this handshake: surface that error through
      // 'tlsClientError' instead of the generic disconnect message.
      let err;
      if (self[kSNIError]) {
        err = self[kSNIError];
        self[kSNIError] = undefined;
      } else if (server?.[kSNIError]) {
        // Legacy/fallback stash location (no connection handle was available
        // at SNI-dispatch time).
        err = server[kSNIError];
        server[kSNIError] = undefined;
      } else if (self[kALPNError]) {
        // The ALPNCallback refused the connection (threw, or selected a
        // protocol the client did not offer).
        err = self[kALPNError];
        self[kALPNError] = undefined;
      } else {
        err = netSymbols.tlsHelpers!.tlsHandshakeError(verifyError);
      }
      self.servername = socket.getServername();
      self._hadError = true;
      // Node's onerror destroys *with* the error when the handshake never
      // finished, so 'close' reports hadError === true; the socket stays
      // reachable for the 'tlsClientError' listener because the destroy is
      // deferred through _closeAfterHandlingError.
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L480-L488
      self._closeAfterHandlingError = true;
      self.destroy(err);
      return;
    }
    // Not under attachTLSEngine, which listens for kReadError: a destroyed stream still delivers what it had buffered.
    const upgraded = self[kupgraded];
    if (upgraded?.destroyed && upgraded.listenerCount(kReadError) === 0) return void self.destroy();
    self._securePending = false;
    self.secureConnecting = false;
    self._secureEstablished = !!success;
    self.servername = socket.getServername() ?? false;
    self.alpnProtocol = socket.alpnProtocol;
    self[kVerifyError] = verifyError ?? null;
    // The native verifier reports a non-OK code when there is no peer certificate,
    // which is the normal case for plain TLS servers.
    if (self._requestCert) {
      if (verifyError) {
        self.authorized = false;
        self.authorizationError = verifyError.code || verifyError.message;
        if (self._rejectUnauthorized) {
          // 'close' reports it to 'tlsClientError' as a reset: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/tls/wrap.js#L1331-L1349
          self.destroy(server ? undefined : verifyError);
          return;
        }
      } else {
        self.authorized = true;
      }
    }
    self[kSessionAccepted] = true;
    // A net.Socket with its own transport never emits 'connect', but a finished handshake proves it's connected.
    if (self.connecting) {
      try {
        onUpgradedConnect(self, self[kupgraded]!);
      } catch (err) {
        reportUncaughtException(err);
      }
    }
    const pauseOnConnect = server?.pauseOnConnect;
    if (pauseOnConnect) {
      pauseOnCreate(self, socket);
    }
    if (!pauseOnConnect && !self.destroyed) {
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L502-L524
      self.read(0);
    }
    // Node: a listener throw here reaches InternalCallbackScope as
    // uncaughtException; Bun's dispatch would route it to this table's error
    // handler instead. https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1107
    try {
      if (server && hasEarlyWrites(self)) {
        const onQueuedWrites = server[bunSocketServerOptions]?.[kOnQueuedWrites];
        if (onQueuedWrites || server.listenerCount("secureConnection") > 0) {
          onQueuedWrites?.(server, self);
          if (self._parent?.writableFinished) return void self.destroy();
          self.once("finish", self.destroy);
          self.resume();
          // Nothing else may ever end it.
          armHandshakeDeadline(server, self);
          self.emit(kSecureConnectDone);
          return;
        }
      }
      if (server) {
        // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1214-L1232
        if (!self.destroyed && self._releaseControl()) {
          server[bunSocketServerOptions]?.[kOnSecure]?.(server, self);
          server.emit("secureConnection", self);
        }
      }
      if (self.destroyed) return;
      self.emit(kSecureConnectDone);
      // Accepted sockets expose no post-handshake events: node's socket-level
      // 'secure' fires before a tls.Server user can hold the socket (the
      // 'connection' event hands out the raw socket), and 'secureConnect' is
      // attached by the client path only. A standalone
      // `new TLSSocket(s, { isServer: true })` is user-held from construction,
      // so its 'secure' stays observable.
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1107
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1810
      if (!server) self.emit("secure", self);
    } catch (err) {
      reportUncaughtException(err);
    }
  },
  error(this: $Node.SocketHandle<$Node.TLSSocket>, socket: $Node.SocketHandle<$Node.TLSSocket>, error) {
    const self = socket.data;
    if (!self || self._hadError || isOfEarlierConnection(self, socket)) return;
    self._hadError = true;
    if (typeof self[bunTlsSymbol] !== "function") {
      // A named pipe reports a refused write from inside write(). Writable fails the stream for one a tick later.
      if ((error as NodeJS.ErrnoException)?.syscall === "write") process.nextTick(destroyNT, self, error);
      else self.destroy(error);
      return;
    }
    const tlsError = establishedTLSError(self, error);
    // What a listener threw comes here too, and has neither.
    if ((tlsError || (error as NodeJS.ErrnoException)?.syscall !== undefined) && endsWithoutError(self)) return;
    if (tlsError) error = tlsError;
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L467-L498
    if (!self._secureEstablished) {
      // The socket stays reachable while 'tlsClientError' is emitted through the '_tlsError' hop.
      self._closeAfterHandlingError = true;
      self.destroy(error);
    } else if (self.isServer && self._rejectUnauthorized && /peer did not return a certificate/.test(error?.message)) {
      // Ignore server's authorization errors
      self.destroy();
    } else if (tlsError && !self[kWriteReq]) {
      // The handle outlives destroy() while records wait for the kernel, and goes on reading.
      if (!self.destroyed) self._emitTLSError(error);
    } else if (self.isServer) {
      // Node leaves the socket alive. Destroy it, and pass the error on only if something listens for 'error'.
      self.emit("_tlsError", error);
      self.destroy(self.listenerCount("error") > 0 ? error : undefined);
    } else {
      self.destroy(error);
    }
  },
  binaryType: "buffer",
} as const satisfies InternalSocketHandler<$Node.Socket>;

function applyRejectUnauthorized(self: $Node.Socket, tls: TLSConnectOptions, rejectUnauthorized: boolean | undefined) {
  if (typeof rejectUnauthorized !== "undefined") {
    self._rejectUnauthorized = rejectUnauthorized !== false;
    tls.rejectUnauthorized = self._rejectUnauthorized;
  } else {
    self._rejectUnauthorized = tls.rejectUnauthorized;
  }
}

// tlsConnectionListener registers this on every accepted socket so an error
// raised while the server still owns the connection reaches 'tlsClientError'
// exactly once.
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1234-L1240
function onSocketTLSError(this: $Node.TLSSocket, err: Error) {
  if (!this._controlReleased && !this[kerrorEmitted]) {
    this[kerrorEmitted] = true;
    this[kTLSServer]!.emit("tlsClientError", err, this);
  }
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1246-L1257
function onSocketTLSClose(this: $Node.TLSSocket, hadError: boolean) {
  if (this[khandshakeTimer]) {
    clearTimeout(this[khandshakeTimer]);
    this[khandshakeTimer] = undefined;
  }
  if (hadError) return;
  if (!this._controlReleased && !this[kerrorEmitted]) {
    this[kerrorEmitted] = true;
    this[kTLSServer]!.emit("tlsClientError", new ConnResetException("socket hang up"), this);
  }
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1056-L1058
function onHandshakeDeadline(socket: $Node.TLSSocket) {
  socket[khandshakeTimer] = undefined;
  if (socket.destroyed) return;
  socket._emitTLSError($ERR_TLS_HANDSHAKE_TIMEOUT());
  socket.emit("timeout");
  if (socket._secureEstablished && !socket._controlReleased) return void socket.destroy();
  // One that withholdHandshake() paused would not see its peer leave.
  const transport = socket._parent;
  if (transport?.[kResumeHandshake] && transport[kAcceptedTLS]) socket.destroy();
}

// What a Writable holds as the callback of a write() that has none.
let noWriteCallback: unknown;
// A tls.Server announces no session that starts behind end(data), or behind write(data, callback) from outside its handshake callbacks.
function hasEarlyWrites(self: $Node.TLSSocket) {
  if (self._controlReleased) return false;
  const transport = self._parent;
  if (
    transport?.writableEnded &&
    !transport.readableEnded &&
    !self.writableEnded &&
    ((transport._handle as { hasWritten?: boolean } | null)?.hasWritten ?? transport.bytesWritten! > 0)
  )
    return true;
  if (!self[kPreHandshakeWrite]) return false;
  if (self.writableEnded) return true;
  const { writecb, allNoop } = self._writableState;
  return self.writableLength > (self[kQueuedByCallbacks] ?? 0) && (writecb !== noWriteCallback || !allNoop);
}

// 'close' listener: `this` is the socket.
function initAcceptedTLSSocket(server: $Node.NetServer, socket: $Node.TLSSocket) {
  socket[kTLSServer] = server;
  socket[kerrorEmitted] = false;
  socket.on("_tlsError", onSocketTLSError);
  socket.on("error", onSocketTLSError);
  socket.on("close", onSocketTLSClose);
  noWriteCallback ??= socket._writableState.writecb;
  armHandshakeDeadline(server, socket);
}

function armHandshakeDeadline(server: $Node.NetServer, socket: $Node.TLSSocket) {
  const handshakeTimeout = server._handshakeTimeout;
  if (!(handshakeTimeout! > 0)) return;
  // Node arms socket.setTimeout() on its TLSSocket. Here the program's own setTimeout() is on the same socket, and bytes that arrive mid-handshake must not put the deadline off.
  const timer: Timer = setTimeout(onHandshakeDeadline, handshakeTimeout, socket);
  // Node's handshake timer is unref'd: a fully-unref'd server (the
  // graceful-shutdown pattern) must not be held open by a client that
  // stalls mid-handshake.
  timer.unref?.();
  socket[khandshakeTimer] = timer;
}
// Node.js-compatible onconnection: assigned to server._handle.onconnection in
// kRealListen and invoked from SocketHandlers.open with `this` bound to the
// listener handle. Kept as a standalone function so tests/cluster can wrap it.
function onconnection(this: ListenerHandle, err: number, clientHandle: $Node.SocketHandle<$Node.Socket>) {
  const handle = this;
  const self = handle[owner_symbol] as $Node.NetServer;
  if (err) {
    self.emit("error", err);
    return;
  }
  // Nothing reads this: it keeps the listener reachable for the garbage collector while a connection of its is open.
  clientHandle[kServerSocket] = handle;
  const options = self[bunSocketServerOptions]!;
  const { [kSocketClass]: SClass }: { [kSocketClass]?: $Node.SocketConstructor } = options;
  // Read per connection like node; the listener itself was created with the value listen() saw.
  const pauseOnConnect = self.pauseOnConnect;
  // Propagate the server's half-open/highWaterMark settings to the accepted
  // socket so the Duplex's allowHalfOpen matches what the native layer was
  // configured with in kRealListen; without this, net.createServer({
  // allowHalfOpen: true }) would be ignored on accepted connections.
  // Matches Node's onconnection:
  // https://github.com/nodejs/node/blob/843dc5f0d5ad/lib/net.js#L2349
  const _socket = new SClass!({
    allowHalfOpen: self.allowHalfOpen,
    highWaterMark: self.highWaterMark,
    secureContext: SClass === Socket ? undefined : (self as $Node.TLSServer)._sharedCreds,
    // Own, so that the constructor finds none on Object.prototype. The listener's is set below.
    pskCallback: undefined,
  });
  _socket.isServer = true;
  // Use the server's normalized fields so the per-socket flag agrees with the
  // native listener: node's tlsConnectionListener passes `this.requestCert`
  // (`=== true`-normalized), not the raw option.
  if (typeof _socket[bunTlsSymbol] === "function") {
    _socket._requestCert = self._requestCert;
    _socket._rejectUnauthorized = self._rejectUnauthorized;
  }

  _socket[kAttach](clientHandle);

  try {
    const blockList = self.blockList;
    if (blockList) {
      const addressType = isIP(clientHandle.remoteAddress);
      // No 'drop': https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L2512-L2520
      if (addressType && blockList.check(clientHandle.remoteAddress!, `ipv${addressType}`)) {
        clientHandle.end();
        return;
      }
    }
    if (self.maxConnections != null && self._connections >= self.maxConnections) {
      const data = {
        localAddress: _socket.localAddress,
        localPort: _socket.localPort || clientHandle.localPort,
        localFamily: _socket.localFamily,
        remoteAddress: _socket.remoteAddress,
        remotePort: _socket.remotePort,
        remoteFamily: _socket.remoteFamily || "IPv4",
      };

      clientHandle.end();
      self.emit("drop", data);
      return;
    }
  } catch (e) {
    // Thrown on, it would end at a TLSSocket's own 'error' listener.
    clientHandle.end();
    reportUncaughtException(e);
    return;
  }

  const bunTLS = _socket[bunTlsSymbol];
  const isTLS = typeof bunTLS === "function";

  if (self.noDelay && clientHandle.setNoDelay) {
    _socket[kSetNoDelay] = true;
    clientHandle.setNoDelay(true);
  }
  if (self.keepAlive && clientHandle.setKeepAlive) {
    _socket[kSetKeepAlive] = true;
    _socket[kSetKeepAliveInitialDelay] = self.keepAliveInitialDelay;
    clientHandle.setKeepAlive(true, _socket[kSetKeepAliveInitialDelay]);
  }

  self._connections++;
  _socket.server = self;
  _socket._server = self;

  // Before 'connection', so it can't undo a listener's readStop: https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L623-L632
  if (isTLS) {
    initAcceptedTLSSocket(self, _socket as $Node.TLSSocket);
    _socket[kAcceptedTLS] = self;
    const listenVerifyMode = handle[kListenVerifyMode];
    if (listenVerifyMode) {
      _socket[kListenVerifyMode] = listenVerifyMode;
      // setSecureContext() may have replaced the context that had this mode.
      if (listenVerifyMode.requestCert)
        netSymbols.tlsHelpers!.requestClientCertificate(clientHandle, listenVerifyMode.rejectUnauthorized);
    }
    _socket[kPsk] = options[kPsk];
    const tlsServer = self[kInnerTLSServer]?.() ?? self;
    _socket[kEnableTrace] = tlsServer[kEnableTrace] ?? _socket[kEnableTrace];
    startTLSCallbacks(_socket, clientHandle);
  } else if (pauseOnConnect) pauseOnCreate(_socket, clientHandle);
  else _socket.read(0);

  // The server's own listener needs no socket.
  const connection =
    isTLS &&
    (self.listenerCount("connection") > 1 ||
      self.listenerCount("connection", self[kOwnListener]) === 0 ||
      self.emit !== emit ||
      serverSocketChannel.hasSubscribers)
      ? createTransportSocket(self, _socket as $Node.TLSSocket)
      : _socket;

  // Node reports a throwing 'connection' listener as uncaughtException and keeps the socket.
  const isObservedByUser = connection !== _socket && (self.listenerCount("connection") > 0 || self.emit !== emit);
  try {
    options[kOnAccepted]?.(self, _socket);
    self.emit("connection", connection);
    // With no 'connection' listener left, the handshake goes on all the same.
    if (!isObservedByUser && connection[kAcceptedTLS] === self)
      netSymbols.tlsHelpers!.applyAssignedVerifyMode(self, connection);
  } catch (e) {
    reportUncaughtException(e);
  }
  // If no code of the program's has seen the socket, none has turned it away.
  if (isObservedByUser && connection[kAcceptedTLS] === self) withholdHandshake(self, connection, _socket);
  if (serverSocketChannel.hasSubscribers) serverSocketChannel.publish({ socket: connection });
  startPsk(_socket, clientHandle);
}

// In Node it is the server's own 'connection' listener that starts TLS.
function withholdHandshake(server: $Node.NetServer, transport: $Node.Socket, tlsSocket: $Node.Socket) {
  const tlsHandle = tlsSocket._handle;
  if (!tlsHandle) return;
  const accepted: any = transport._handle;
  if (accepted?.hasPendingWrite) {
    // That write goes out through the TLS handle, which takes a byte from the peer for a handshake and closes.
    tlsHandle.pause();
    transport[kResumeHandshake] = noop;
    accepted.afterPendingWrite = () => {
      tlsSocket._handle?.resume();
      withholdHandshake(server, transport, tlsSocket);
    };
    return;
  }
  server[bunSocketServerOptions]![kOnWithheld]?.(tlsSocket);
  const handle = removeTLS(tlsHandle);
  if (!handle) {
    // A Windows named pipe, listen({ tls }), or behind end(), where the handshake can only fail and so closes the socket.
    tlsHandle.pause();
    const resume = () => void ((transport._handle as any)?.hasPendingWrite || tlsSocket._handle?.resume());
    transport.once("finish", (transport[kResumeHandshake] = resume));
    return;
  }

  // The program has not seen this TLSSocket.
  tlsSocket._handle = tlsSocket[kupgraded] = null;
  tlsSocket._server = undefined;
  tlsSocket[kOwesRawClose] = false;
  tlsSocket[kerrorEmitted] = true;
  tlsSocket.destroy();

  require("internal/net/stream_base_socket").removeStreamBaseMethods(transport);
  handle[kServerSocket] = tlsHandle[kServerSocket];
  transport[kAttach](handle);
  transport[kAcceptedTLS] = null;
  transport._server = server;
  if (tlsSocket[kUserUnrefed]) transport.unref();
  if (server.pauseOnConnect && !transport.readableFlowing) pauseOnCreate(transport, handle);
}

// The net.Socket under a TLSSocket that native code accepted as one.
function createTransportSocket(server: $Node.NetServer, tlsSocket: $Node.TLSSocket) {
  const handle: any = new (netSymbols.tlsHelpers!.acceptedTransport().TCP)(tlsSocket);
  handle[kAdoptedTLSRaw] = tlsSocket;
  handle[kAcceptedTLSSocket] = tlsSocket;
  const transport: any = new Socket({
    handle,
    allowHalfOpen: server.allowHalfOpen,
    highWaterMark: server.highWaterMark,
  });
  transport.server = server;
  transport[kAcceptedTLS] = server;
  tlsSocket[kAcceptedTLS] = null;
  linkUpgraded(tlsSocket, transport);
  tlsSocket[kOwesRawClose] = true;
  return transport;
}

// Native code asks JS from inside every handshake for each of these members a table has, so a listener gets only what its server uses.
const {
  session: _session,
  connectError: _connectError,
  serverName,
  alpnCallback,
  ...AcceptedHandlers
} = SocketHandlers;
const AcceptedHandlersSNI = { ...AcceptedHandlers, serverName };
const AcceptedHandlersALPN = { ...AcceptedHandlers, alpnCallback };
const AcceptedHandlersSNIAndALPN = { ...AcceptedHandlers, serverName, alpnCallback };

function serverHandlersFor(server) {
  if (server._SNICallback) return server._ALPNCallback ? AcceptedHandlersSNIAndALPN : AcceptedHandlersSNI;
  return server._ALPNCallback ? AcceptedHandlersALPN : AcceptedHandlers;
}

// The `onread` option: https://github.com/nodejs/node/blob/v26.5.0/lib/internal/stream_base_commons.js#L177-L185
const OnreadHandlers = {
  ...SocketHandlers,
  data(socket, buffer) {
    const self = socket.data;
    if (!self || isOfEarlierConnection(self, socket)) return;
    self._unrefTimer();
    if (socket[kAdoptedTLSRaw]) return onCiphertext(self, socket[kAdoptedTLSRaw]);
    const tail = self[kOnreadTail];
    if (tail !== undefined) {
      self[kOnreadTail] = Buffer.concat([tail, buffer]);
      return;
    }
    self[kOnreadDeliver](buffer);
    if (buffer.length >= 4096 && self[kOnreadTail] === undefined) recycleReadBuffer(socket, buffer);
  },
};

// node.net.native trace events: one 'b'/'e' pair per connect *attempt*, including
// failed ones. 'b' fires where the attempt is issued; the per-req flag dedupes the
// 'e' across the afterConnect(Multiple) / rejected-promise / attempt-timeout paths.
const kNetTraceCat = "node,node.net,node.net.native";
const kTraceConnectActive = Symbol("kTraceConnectActive");
let traceEvents: typeof import("internal/trace_event_recorder").default;
function traceConnectStart(req: ConnectReq, pipePath?: string) {
  traceEvents ??= require("internal/trace_event_recorder");
  if (!traceEvents.isCategoryGroupEnabled(kNetTraceCat)) return;
  if (pipePath !== undefined) {
    // Node (pipe_wrap.cc) emits path_type/pipe_path at the top level of the
    // event's `args` for pipe connects; an abstract socket path starts with
    // '\0', which is stripped from the reported path.
    const isAbstract = pipePath.charCodeAt(0) === 0;
    traceEvents.emitEventWithArgs("b", kNetTraceCat, "connect", undefined, {
      path_type: isAbstract ? "abstract socket" : "file",
      pipe_path: isAbstract ? pipePath.slice(1) : pipePath,
    });
  } else {
    traceEvents.emitEvent("b", kNetTraceCat, "connect");
  }
  req[kTraceConnectActive] = true;
}
function traceConnectEnd(req: ConnectReq | undefined) {
  if (req && req[kTraceConnectActive]) {
    req[kTraceConnectActive] = false;
    traceEvents.emitEvent("e", kNetTraceCat, "connect");
  }
}

function kConnectTcp(self: $Node.Socket, addressType: 4 | 6, req: ConnectReq, address: string, port: number) {
  $debug("SocketHandle.kConnectTcp", addressType, address, port);
  // Node dials through the handle, and @mswjs/interceptors replaces these methods to take over the connection.
  const handle = self._handle as DialingHandle;
  const replaced = addressType === 6 ? handle.connect6 : handle.connect;
  if (typeof replaced === "function") return replaced.$call(handle, req, address, port);
  traceConnectStart(req);
  return kConnectDispatch(self, req, {
    hostname: address,
    port,
    localAddress: req.localAddress || undefined,
    localPort: req.localPort || undefined,
    ipv6Only: addressType === 6,
    // The native socket is always half-open: closing it on the peer's FIN
    // would discard whatever is still buffered on the writable side. The
    // stream layer implements allowHalfOpen=false (onSocketEnd ends the
    // writable side, which flushes, sends FIN and destroys), matching Node
    // where libuv sockets are half-open and the stream layer decides.
    allowHalfOpen: true,
    tls: req.tls,
    pauseOnConnect: req.pauseOnConnect,
  });
}

function kConnectPipe(self: $Node.Socket, req: ConnectReq, address: string) {
  $debug("SocketHandle.kConnectPipe");
  const handle = self._handle as DialingHandle;
  const replaced = handle.connect;
  if (typeof replaced === "function") return replaced.$call(handle, req, address);
  traceConnectStart(req, address);
  const errno = kConnectDispatch(self, req, {
    hostname: address,
    unix: address,
    // Always half-open natively; see kConnect.
    allowHalfOpen: true,
    tls: req.tls,
    pauseOnConnect: req.pauseOnConnect,
  });
  // libuv returns EINVAL for a name it can't use and reports a failed connect(2) from the loop.
  if (errno === 0 || typeof errno === "object" || errno === uv().UV_EINVAL || errno === uv().UV_EISCONN) return errno;
  setImmediate(afterPipeConnectFailed, self, handle, req, errno);
  return 0;
}

function afterPipeConnectFailed(self, handle, req, errno) {
  // destroy() or another connect() already ended this request.
  if (self._handle === handle && handle[kConnectReq] === req) req.oncomplete(errno, handle, req, true, true);
}

const hasPermissionModel: boolean = !IS_COMPILED_AHEAD_OF_TIME && $bindgen("permission.bind.ts", "isEnabled")();

function kConnectDispatch(self: $Node.Socket, req: ConnectReq, opts: NativeConnectOptions) {
  if (!IS_COMPILED_AHEAD_OF_TIME && hasPermissionModel && opts.fd === undefined) {
    const denied = require("internal/process/permission").accessError("net", opts.hostname);
    if (denied) return denied;
  }
  // Node's TCPWrap returns errno for sync uv_*_connect failure and defers
  // oncomplete; doConnect instead fires connectError inside this call. Bracket
  // it so connectError hands the errno back here instead of re-entering.
  const handle = self._handle!;
  handle[kConnectReq] = req;
  opts.data = self;
  opts.socket = self[khandlers];
  asyncWrap.hooks?.trackSocketConnect(handle, req, opts);
  const bound = self[kBound];
  const boundFd = bound === undefined ? -1 : bound.fd;
  if (boundFd !== -1) $putByIdDirectPrivate(opts as any, "boundFd", boundFd);
  req.dispatching = true;
  const promise = doConnect(handle, opts);
  req.dispatching = false;
  if (bound !== undefined && promise !== undefined) bound.fd = -1;
  // The handle has a connection that isn't its own to drop, like that of an http server.
  if (promise === undefined) {
    traceConnectEnd(req);
    return uv().UV_EISCONN;
  }
  promise.catch(_reason => {
    // eat this so there's no unhandledRejection
    // we already catch this in connectError and error
    traceConnectEnd(req);
  });
  const errno = req.errno;
  if (errno !== undefined) {
    req.errno = undefined;
    return errno;
  }
  return 0;
}

// Structured clone calls no [kTransfer]() in a compiled program, so no prototype is marked as transferable.
const transferable = require("internal/worker/js_transferable");
const kDeserialize: typeof transferable.kDeserialize = transferable.kDeserialize;
const kOwnedSocket: typeof transferable.kOwnedSocket = transferable.kOwnedSocket;
const kTransfer: typeof transferable.kTransfer = transferable.kTransfer;
const kTransferList: typeof transferable.kTransferList = transferable.kTransferList;
const kBoundSocketDeserialize = Symbol("kBoundSocketDeserialize");

class BoundSocket {
  #handle: BoundHandle | null = null;
  #address = {};
  #path: string | undefined;

  constructor(options: any = kEmptyObject) {
    if (options === kBoundSocketDeserialize) return;
    validateObject(options, "options");
    const { TCP, Pipe } = require("internal/net/bound_handle");

    const { path } = options;
    if (path !== undefined) {
      const { host, port, ipv6Only, reusePort } = options;
      if (host !== undefined || port !== undefined || ipv6Only !== undefined || reusePort !== undefined) {
        throw $ERR_INVALID_ARG_VALUE(
          "options",
          options,
          "path is mutually exclusive with host, port, ipv6Only, and reusePort",
        );
      }
      validateString(path, "options.path");
      if (path[0] === "\0" && process.platform !== "linux" && process.platform !== "android") {
        throw $ERR_INVALID_ARG_VALUE("options.path", path, "abstract socket paths are only supported on Linux");
      }
      const handle = new Pipe();
      const err = handle.bind(path);
      if (err) throw new ErrnoException(err, "bind");
      this.#handle = handle;
      this.#path = path;
      return;
    }

    const port = validatePort(options.port ?? 0, "options.port");
    const ipv6Only = options.ipv6Only ?? false;
    validateBoolean(ipv6Only, "options.ipv6Only");
    const reusePort = options.reusePort ?? false;
    validateBoolean(reusePort, "options.reusePort");

    let { host } = options;
    if (host === undefined || host === null) host = ipv6Only ? "::" : "0.0.0.0";
    else validateString(host, "options.host");
    const addressType = isIP(host);
    if (addressType === 0) {
      throw $ERR_INVALID_ARG_VALUE(
        "options.host",
        host,
        "must be a numeric IP address; net.BoundSocket does not perform DNS resolution",
      );
    }

    const flags = (ipv6Only ? 1 : 0) | (reusePort ? 2 : 0);
    const handle = new TCP();
    const err = addressType === 6 ? handle.bind6(host, port, flags) : handle.bind(host, port, flags);
    if (err) throw new ExceptionWithHostPort(err, "bind", host, port);
    handle.getsockname(this.#address);
    this.#handle = handle;
  }

  #getUnadoptedHandle() {
    if (this.#handle === null) throw $ERR_SOCKET_HANDLE_ADOPTED();
    return this.#handle;
  }

  address() {
    this.#getUnadoptedHandle();
    return this.#path ?? this.#address;
  }

  fd() {
    const { fd } = this.#getUnadoptedHandle();
    return process.platform === "win32" ? -1 : fd;
  }

  close() {
    this[kBoundSocketConsume]().close();
  }

  [Symbol.dispose]() {
    if (this.#handle !== null) this.close();
  }

  [kBoundSocketConsume]() {
    const handle = this.#getUnadoptedHandle();
    this.#handle = null;
    return handle;
  }

  get isPipe() {
    return this.#path !== undefined;
  }

  [kTransferList]() {
    if (this.#handle === null || this.#path !== undefined) throw $ERR_WORKER_HANDLE_NOT_TRANSFERABLE("net.BoundSocket");
    return [];
  }

  [kTransfer](): object {
    this[kTransferList]();
    const { fd } = this[kBoundSocketConsume]();
    return { data: { fd, ...this.#address }, deserializeInfo: "net:_TransferredBoundSocket", [kOwnedSocket]: fd };
  }

  [kDeserialize](data: object) {
    const handle = Object.assign(new (require("internal/net/bound_handle").TCP)(), data);
    handle.getsockname(this.#address);
    this.#handle = handle;
  }
}

function _TransferredBoundSocket() {
  return new BoundSocket(kBoundSocketDeserialize);
}
_TransferredBoundSocket.prototype = BoundSocket.prototype;

// A handle of the program's.
function isStreamBase(handle: any) {
  return typeof handle?.readStart === "function";
}

function closeBoundHandle(owner: $Node.Socket | $Node.NetServer): void {
  const bound = owner[kBound];
  if (bound === undefined) return;
  owner[kBound] = undefined;
  bound.close();
}

function Socket(this: $Node.Socket, options?: $Node.SocketOptions | number): void {
  if (!(this instanceof Socket)) return new Socket(options) as any;
  if (typeof options === "number") options = { fd: options };

  let {
    socket,
    signal,
    allowHalfOpen = false,
    onread = null,
    noDelay = false,
    keepAlive = false,
    keepAliveInitialDelay,
    ...opts
  } = options || {};

  if (options?.objectMode) throw $ERR_INVALID_ARG_VALUE("options.objectMode", options.objectMode, "is not supported");
  if (options?.readableObjectMode)
    throw $ERR_INVALID_ARG_VALUE("options.readableObjectMode", options.readableObjectMode, "is not supported");
  if (options?.writableObjectMode)
    throw $ERR_INVALID_ARG_VALUE("options.writableObjectMode", options.writableObjectMode, "is not supported");

  if (keepAliveInitialDelay !== undefined) {
    validateNumber(keepAliveInitialDelay, "options.keepAliveInitialDelay");
    if (keepAliveInitialDelay < 0) keepAliveInitialDelay = 0;
  }

  // Own properties only, as after node's `options = { ...options }`: https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L410-L419
  const fd = opts.fd;
  if (fd !== undefined) {
    validateInt32(fd, "fd", 0);
  }

  // `opts` carries the caller's readable / writable like node: a `readable: false` side starts ended and never emits 'end'.
  Duplex.$call(this, {
    ...opts,
    allowHalfOpen,
    //For node.js compat do not emit close on destroy.
    emitClose: false,
    autoDestroy: true,
    // Handle strings directly.
    decodeStrings: false,
  });
  this._parent = null;
  this._parentWrap = null;
  this[kupgraded] = null;
  this[kStandaloneWrap] = false;
  this[kOnUpgradedClose] = undefined;
  this[kOwesRawClose] = false;

  this[kSetNoDelay] = Boolean(noDelay);
  this[kSetKeepAlive] = Boolean(keepAlive);
  this[kSetKeepAliveInitialDelay] = keepAliveInitialDelay === undefined ? 0 : ~~(keepAliveInitialDelay / 1000);

  this[khandlers] = SocketHandlers;
  this[kDestroyOnRead] = false;
  this[kBytesRead] = 0;
  this[kBytesWritten] = undefined;
  this[kLastBytesSent] = 0;
  this[kclosed] = false;
  this[kended] = false;
  this[kHungUp] = false;
  this.connecting = false;
  this._host = undefined;
  this._port = undefined;
  this[bunTLSConnectOptions] = null;
  this.timeout = 0;
  // node initializes the timer slot to null so it is observable before setTimeout() is called.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L401
  this[kTimeout] = null;
  this[kWriteReq] = undefined;
  this._pendingData = undefined;
  this._pendingEncoding = undefined; // for compatibility
  this._hadError = false;
  this.isServer = false;
  const handle = options?.handle;
  this._handle = $isObject(handle) ? handle : null;
  this[ksocket] = undefined;
  this.server = undefined;
  this._server = undefined;
  this._peername = null;
  this._sockname = null;
  this._closeAfterHandlingError = false;
  // node:http's. A member that the constructor gives lies in the object itself.
  this.$isPrepared = false;
  this.$ownReadableState = undefined;
  this.$resumeUnlessFlowing = undefined;
  // It never is. node:http stores these later, and they too lie in the object itself if the constructor names them.
  if (this._events === undefined) {
    this.parser = undefined;
    this._httpMessage = undefined;
    this._paused = undefined;
  }

  // Shut down the socket when we're finished with it.
  if (handle && handle instanceof BoundSocket) {
    this[kBound] = handle[kBoundSocketConsume]();
    this._handle = null;
  }

  this.on("end", onSocketEnd);

  let stats;
  let fdIsWriteOnly = false;
  if (fd !== undefined) {
    // Adopt pipe/character-device fds with synchronous writes. Matches
    // node's effective semantics for stdio-style sockets: writes to a pipe
    // complete inline, so data survives an immediate process.exit().
    // Gated on an explicit `writable: true` (how node's own stdio wraps fds,
    // e.g. new Socket({ fd: 2, readable: false, writable: true })).
    if (opts.writable === true) {
      try {
        stats = require("node:fs").fstatSync(fd);
      } catch {
        // Node: createHandle -> uv_guess_handle returns UV_UNKNOWN_HANDLE
        // for an fd it cannot fstat, then throws ERR_INVALID_FD_TYPE.
        throw $ERR_INVALID_FD_TYPE("UNKNOWN");
      }
      // Node's createHandle() wraps PIPE and TCP fds only: https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L183-L199
      if (stats.isFile()) {
        throw $ERR_INVALID_FD_TYPE("FILE");
      }
    }
  }

  // After the fd type check like Node, but before adopting the fd: a socket discarded by the throw would close it.
  const typeOfService = opts.typeOfService;
  if (typeOfService !== undefined) {
    validateInt32(typeOfService, "options.typeOfService", 0, 255);
    this[kSetTOS] = typeOfService;
  }

  if (stats !== undefined) {
    // isSocket() covers stdio handed to a child as a socketpair, which is how spawn implements pipes on unix.
    const optionsReadable = opts.readable;
    // On Windows it is a named pipe, which goes both ways too.
    const isDuplex = process.platform === "win32" ? stats.isFIFO() && fd! > 2 : stats.isSocket();
    if (isDuplex ? optionsReadable !== true : stats.isFIFO() || stats.isCharacterDevice()) {
      fdIsWriteOnly = true;
      // No native reads on this path: an unspecified `readable` gets EOF here (`false` already ended it in the Duplex).
      if (optionsReadable !== true && optionsReadable !== false) {
        this.push(null);
        this.read(0);
      }
    }
  }

  if (socket instanceof Socket) {
    this[ksocket] = socket;
  }
  if (onread) {
    if (typeof onread !== "object") {
      throw new TypeError("onread must be an object");
    }
    if (typeof onread.callback !== "function") {
      throw new TypeError("onread.callback must be a function");
    }
    if (!isUint8Array(onread.buffer) && typeof onread.buffer !== "function") onread = null;
  }
  if (onread) {
    const onreadBuffer = onread.buffer;
    const onreadCallback = onread.callback;
    const onreadBufferIsFn = typeof onreadBuffer === "function";
    const self = this;
    this[kOnreadTail] = undefined;
    this[kOnreadDraining] = false;
    // Node calls the factory once at initSocketHandle time, then once after
    // every callback (stream_base_commons onStreamRead): the first delivery
    // already has a real buffer, and a non-Uint8Array result leaves the prior
    // value (or the `true` sentinel) in place.
    if (onreadBufferIsFn) {
      const first = onreadBuffer();
      this[kOnreadBuffer] = isUint8Array(first) ? first : true;
    } else {
      this[kOnreadBuffer] = onreadBuffer;
    }
    // onStreamRead calls the user callback bare - a throw is an uncaught
    // exception, not a socket 'error'. Node bounds each kernel read to the
    // onread buffer's size, so each slice is a separate onStreamRead call and
    // a swallowed uncaughtException loses no bytes; bun slices one larger
    // native read in this loop, so the catch is per-slice.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/stream_base_commons.js#L179
    this[kOnreadDeliver] = function deliver(buffer) {
      let offset = 0;
      const total = buffer.length;
      while (offset < total) {
        const dest = self[kOnreadBuffer]!;
        if (dest === true) {
          let ret;
          try {
            ret = onreadCallback.$call(self, total - offset, true);
            if (onreadBufferIsFn) {
              const next = onreadBuffer();
              if (isUint8Array(next)) self[kOnreadBuffer] = next;
            }
          } catch (e) {
            // The native data dispatch would otherwise route a throw to the
            // socket error handler; hand it to the uncaught-exception path
            // synchronously the way node's bare call does.
            reportUncaughtException(e);
          }
          if (self.destroyed) return;
          if (ret === false || self.isPaused()) {
            self[kOnreadTail] = kOnreadEmptyTail;
            readStop(self, self._handle);
          }
          return;
        }
        if (dest.length === 0) {
          const err = new Error("read ENOBUFS") as Error & { code?: string; errno?: number; syscall?: string };
          err.code = "ENOBUFS";
          err.errno = uv().UV_ENOBUFS;
          err.syscall = "read";
          self.destroy(err);
          return;
        }
        const n = MathMin(dest.length, total - offset);
        dest.set(buffer.subarray(offset, offset + n));
        offset += n;
        let ret;
        try {
          ret = onreadCallback.$call(self, n, dest);
          if (onreadBufferIsFn) {
            const next = onreadBuffer();
            if (isUint8Array(next)) self[kOnreadBuffer] = next;
          }
        } catch (e) {
          // Same as above: report then fall through so the next slice is
          // delivered, matching node's per-onStreamRead behavior.
          reportUncaughtException(e);
        }
        if (self.destroyed) return;
        if (ret === false || self.isPaused()) {
          const rest = buffer.subarray(offset);
          self[kOnreadTail] = rest.length !== 0 ? rest : kOnreadEmptyTail;
          readStop(self, self._handle);
          return;
        }
      }
    };
    this[khandlers] = OnreadHandlers;
  }
  if (signal) {
    if (signal.aborted) {
      process.nextTick(destroyNT, this, $makeAbortError(undefined, { cause: signal.reason }));
    } else {
      // addAbortListener registers a once listener; the close hook detaches it when the socket
      // goes away first (mirrors node's addAbortSignal + eos cleanup).
      addAbortListener ??= require("internal/abort_listener").addAbortListener;
      const disposable = addAbortListener(signal, destroyWhenAborted.bind(this));
      this.once("close", disposable[Symbol.dispose]);
    }
  }
  const optsBlockList = opts.blockList;
  if (optsBlockList) {
    if (!lazyBlockList().isBlockList(optsBlockList)) {
      throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", optsBlockList);
    }
    this.blockList = optsBlockList;
  }

  if (handle && isStreamBase(handle)) require("internal/net/stream_base_socket").adoptStreamBase(this, handle, opts);

  // usockets can't read a FIFO (recv() fails with ENOTSOCK), and it would close fds 0-2 on destroy, which Node never does.
  if (fdIsWriteOnly) {
    Socket.prototype.connect.$call(this, { fd, [kFdIsWriteOnly]: true });
    // Nothing is read from this handle. Like a socket whose peer sent FIN, it holds the loop only while a write is pending.
    this[kended] = true;
    this._handle!.unref();
  } else if (fd !== undefined && fd > 2 && opts.readable !== false && !this[bunTlsSymbol]) {
    try {
      stats ??= require("node:fs").fstatSync(fd);
    } catch {}
    if (process.platform === "win32") {
      if (stats?.isFIFO()) Socket.prototype.connect.$call(this, { fd });
      return;
    }
    if (!stats?.isSocket()) return;
    const { BoundHandle, isUnconnected } = require("internal/net/bound_handle");
    const canConnect =
      IS_COMPILED_AHEAD_OF_TIME || !hasPermissionModel || require("internal/process/permission").has("net");
    if (canConnect && isUnconnected(fd)) (this[kBound] = new BoundHandle()).fd = fd;
    else Socket.prototype.connect.$call(this, { fd });
  }
}
$toClass(Socket, "Socket", Duplex);
$putByIdDirectPrivate(Socket.prototype, "ownsNetHandle", true);
netSymbols.constructors.Socket = Socket as unknown as $Node.SocketConstructor;

Socket.prototype.address = function address(this: $Node.Socket) {
  return {
    address: this.localAddress,
    family: this.localFamily,
    port: this.localPort,
  };
};

Socket.prototype._onTimeout = function (this: $Node.Socket) {
  const handle = this._handle;
  if (handle) {
    // A write queue that the kernel took bytes of since the last look is still draining, so wait another period. Its size doesn't tell: a node:http response can add to it.
    const { writeQueueSize } = handle;
    const sent = handle.bytesWritten - writeQueueSize;
    if (writeQueueSize !== 0 && sent > this[kLastBytesSent]) {
      this[kLastBytesSent] = sent;
      this._unrefTimer();
      return;
    }
  }
  this.emit("timeout");
};

Object.defineProperty(Socket.prototype, "bufferSize", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    // Node returns undefined once the handle is gone (after close).
    if (this._handle) {
      return this.writableLength;
    }
  },
});

// https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L939-L950
Object.defineProperty(Socket.prototype, "bytesRead", {
  __proto__: null,
  configurable: false,
  enumerable: true,
  get: function () {
    const handle = this._handle;
    return handle ? handleBytesRead(this, handle) : this[kBytesRead];
  },
});

// https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L1043-L1045
Object.defineProperty(Socket.prototype, "_bytesDispatched", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    const handle = this._handle;
    return (handle ? handle.bytesWritten : this[kBytesWritten]) || 0;
  },
});

Object.defineProperty(Socket.prototype, "bytesWritten", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    let bytes = this._bytesDispatched;
    const data = this._pendingData;
    const writableBuffer = this.writableBuffer;
    if (!writableBuffer) return undefined;
    for (const el of writableBuffer) {
      bytes += el.chunk instanceof Buffer ? el.chunk.length : Buffer.byteLength(el.chunk, el.encoding);
    }
    if (data) {
      // Writes are either a string or a Buffer.
      if (typeof data !== "string") bytes += data.length;
      else bytes += Buffer.byteLength(data, this._pendingEncoding || "utf8");
    }
    return bytes;
  },
});

Socket.prototype[kAttach] = function (socket: $Node.SocketHandle<$Node.Socket>) {
  socket.data = this;
  socket[owner_symbol] = this;
  asyncWrap.hooks?.attachSocket(this, socket);
  const timeout = this.timeout;
  if (timeout) {
    this.setTimeout(timeout);
  }
  this._handle = socket;
  this.connecting = false;
};

Socket.prototype[kCloseRawConnection] = function (this: $Node.Socket) {
  const connection = this[kupgraded]!;
  // Only a destroy the connection's owner started counts as it closing under this socket.
  if (!connection.destroyed) connection.removeListener("close", this[kOnUpgradedClose]!);
  connection.connecting = false;
  detachSocket(connection);
  connection.unref();
  connection.destroy();
};

// A handle that is open already (fd, wrapped stream) starts reading unless the user paused. afterConnect does this for a dial.
function startReadingNT(self) {
  if (!self.connecting && !self.isPaused()) self.read(0);
}

Socket.prototype.connect = function connect(this: $Node.Socket, ...args) {
  $debug("Socket.prototype.connect");
  // The closed handle cancels its queued write from the event loop. By then that would fail this connection.
  if (this.destroyed && this[kWriteReq]) onWriteComplete(this, this[kWriteReq].writeHandle, uv().UV_ECANCELED);
  const [options, cb] = $isArray(args[0]) && args[0][normalizedArgsSymbol] ? args[0] : normalizeArgs(args);
  const isTLS = typeof this[bunTlsSymbol] === "function";
  {
    let connection = this[ksocket];
    let upgradeDuplex = false;
    const { port, host, path, socket, rejectUnauthorized, checkServerIdentity, session, fd, pauseOnConnect } = options;
    // Node takes over a descriptor or another socket without connect().
    if (clientSocketChannel.hasSubscribers && fd == null && !socket && !connection) {
      clientSocketChannel.publish({ socket: this });
    }
    // A session over a transport the caller handed in has no connection of its own to dial again.
    if (!socket && this[kupgraded] && !this.destroyed) {
      const ex = new ExceptionWithHostPort(uv().UV_EISCONN, "connect", path || host || "localhost", port);
      process.nextTick(destroyNT, this, ex);
      return this;
    }
    if (isTLS) this.servername = options.servername;
    if (socket) {
      connection = socket;
    }
    if (fd != null && this[kBound]?.fd !== fd) {
      // createConnection({ fd }) gets here after the constructor already adopted the fd. A named pipe shows none.
      if (this._handle?.fd !== fd && (process.platform !== "win32" || this._handle?.readyState !== 1)) {
        this._handle ??= newDetachedSocket(false);
        const fdOptions: any = {
          fd,
          fdIsRawSocket: options.fdIsRawSocket === true,
          // Always half-open natively; see kConnect.
          allowHalfOpen: true,
          pauseOnConnect,
        };
        if (options[kFdIsWriteOnly]) $putByIdDirectPrivate(fdOptions, "fdIsWriteOnly", true);
        const errno = kConnectDispatch(this, { oncomplete: afterOpenFd }, fdOptions);
        // https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L568-L569
        if (errno !== 0) throw new ErrnoException(errno, "open");
      }
      if (pauseOnConnect) pauseOnCreate(this, this._handle);
      else process.nextTick(startReadingNT, this);
      return this;
    }
    if (pauseOnConnect) {
      // A dial is paused when it opens, and afterConnect releases its hold.
      this.readableFlowing = false;
    } else {
      this.connecting = true;
      process.nextTick(startReadingNT, this);
    }
    if (
      // TLSSocket already created a socket and is forwarding it here. This is a private API.
      !(socket && $isObject(socket) && (isTLS ? isWrappableStream(socket) : socket instanceof Duplex)) &&
      // public api for net.Socket.connect
      port === undefined &&
      path == null
    ) {
      throw $ERR_MISSING_ARGS(["options", "port", "path"]);
    }
    var tls: TLSConnectOptions | undefined = undefined;
    if (isTLS) {
      if (checkServerIdentity !== undefined) validateFunction(checkServerIdentity, "options.checkServerIdentity");
      if (this.isServer) this[kPsk] = undefined;
      this.isServer = false;
      // Client always request Cert
      this._requestCert = true;
      tls = clientTLSOptions(this, { rejectUnauthorized, checkServerIdentity, session }, host);
      if (connection) {
        // An http 'connect' or 'upgrade' socket is connected but has no fd to adopt.
        const connectedWithoutHandle = !connection._handle && !isNotConnected(connection);
        if (
          !(connection instanceof Socket) ||
          typeof connection[bunTlsSymbol] === "function" ||
          connectedWithoutHandle
        ) {
          if (isWrappableStream(connection)) {
            upgradeDuplex = true;
          } else {
            throw new TypeError("socket must be an instance of net.Socket or Duplex");
          }
        }
      }
      this.authorized = false;
      this.secureConnecting = true;
      this[kPreHandshakeWrite] = false;
      this._secureEstablished = false;
      this[kSessionAccepted] = false;
      this._securePending = true;
      this[kConnectOptions] = options;
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1811
      this.removeListener("end", onConnectEnd);
      if (!this[kStandaloneWrap]) this.prependListener("end", onConnectEnd);
    }
    // start using existing connection
    if (connection) {
      if (cb != null) this.once("secureConnect", cb);
      // reset the underlying writable object when establishing a new connection
      // this is a function on `Duplex`, originally defined on `Writable`
      // https://github.com/nodejs/node/blob/c5cfdd48497fe9bd8dbd55fd1fca84b321f48ec1/lib/net.js#L311
      // https://github.com/nodejs/node/blob/c5cfdd48497fe9bd8dbd55fd1fca84b321f48ec1/lib/net.js#L1126
      this._undestroy();
      linkUpgraded(this as $Node.TLSSocket, connection);
      // upgradeTLS() takes an established socket.
      if (upgradeDuplex || !this.connecting) attachClientTLS(this, connection, tls, upgradeDuplex);
      else connection.once("connect", attachClientTLS.bind(null, this, connection, tls, false));
      if (this.connecting) connection.once("connect", onUpgradedConnect.bind(null, this, connection));
      return this;
    }
  }

  if (cb !== null) this.once(isTLS ? "secureConnect" : "connect", cb);
  if (this._parent?.connecting) {
    return this;
  }
  const socketWrite = Socket.prototype.write;
  if (this.write !== socketWrite) {
    this.write = socketWrite;
  }
  if (this.destroyed) {
    detachSocket(this);
    this._peername = null;
    this._sockname = null;
  }

  this.connecting = true;

  const { path } = options;
  const bound = this[kBound];
  const pipe = bound?.path !== undefined || (!!path && bound?.family === undefined);
  $debug("pipe", pipe, path);

  if (!this._handle) {
    this._handle = newDetachedSocket(isTLS);
    asyncWrap.hooks?.initSocket(this, this._handle, pipe, isTLS);
    initSocketHandle(this);
  }

  if (!pipe) {
    lookupAndConnect(this, options);
  } else {
    validateString(path, "options.path");
    internalConnect(this, options, path);
  }
  return this;
};

Socket.prototype[kReinitializeHandle] = function reinitializeHandle(
  this: $Node.Socket,
  handle: SocketHandle = newDetachedSocket(typeof this[bunTlsSymbol] === "function"),
) {
  this._handle?.close();
  asyncWrap.hooks?.destroySocket(this._handle);
  detachSocket(this);

  this._handle = handle;
  this._handle[owner_symbol] = this;
  asyncWrap.hooks?.initSocket(this, handle, false, typeof this[bunTlsSymbol] === "function");

  initSocketHandle(this);
};

// The arguments go on to Duplex.prototype.end as they are.
Socket.prototype.end = function end(this: $Node.Socket, data?, encoding?, callback?) {
  $debug("Socket.prototype.end");
  const result = Duplex.prototype.end.$call(this, data, encoding, callback);
  // _final waits for that write, and node:http's responses bypass this stream.
  if (this[kWriteReq]) httpConnectionOf(this._handle)?.refuseRequests();
  return result;
};

// `scheduleClose` is node:http's, for a connection of its server.
Socket.prototype._destroy = function _destroy(
  this: $Node.Socket,
  err: Error | null,
  callback: WriteCallback,
  scheduleClose: CloseScheduler = setImmediate,
) {
  $debug("Socket.prototype._destroy");

  this.connecting = false;
  const upgraded = this[kupgraded];

  // What closes with this socket clears its own.
  clearTimeout(this[kTimeout]!);
  closeBoundHandle(this);
  const released = unadoptedTransport(this);
  if (released !== undefined && !this.resetAndClosing && this[kSessionAccepted] === true) releaseTransport(released);

  $debug("close");
  const currentHandle = this._handle;
  if (currentHandle) {
    $debug("close handle");
    const isException = err ? true : false;
    // Ahead of every branch: two of them close the handle a loop turn later, when the flight has left.
    if (typeof this[bunTlsSymbol] === "function" || currentHandle[kAdoptedTLSRaw]) {
      releaseHeldFlight(currentHandle);
    }
    if (this.resetAndClosing) {
      this.resetAndClosing = false;
      // resetAndDestroy() must send an RST (not a graceful FIN) so the peer sees
      // ECONNRESET. `close()` does a fast shutdown (clean close) which only
      // happens to surface as RST on some platforms; `terminate()` arms
      // SO_LINGER{1,0} for a real reset on all platforms.
      const transport = unadoptedTransport(this);
      if (transport !== undefined) abortTransport(transport);
      const err = this._handle!.terminate();
      setImmediate(() => {
        $debug("emit close");
        this.emit("close", isException);
      });
      if (err) this.emit("error", new ErrnoException(err, "reset"));
    } else if (this._closeAfterHandlingError) {
      // Enqueue closing the socket as a microtask, so that the socket can be
      // accessible when an `error` event is handled in the `next tick queue`.
      // The native close that follows a failure reported under a JS call detaches _handle before this runs.
      queueMicrotask(() => closeSocketHandle(this, currentHandle, isException, true));
    } else if (currentHandle[kAdoptedTLSRaw]) {
      // Shared-fd TLS pair: defer the close two check-phase turns
      // (test-tls-socket-close); see closeAdoptedTLSRawNT.
      currentHandle.pause?.();
      currentHandle[kAdoptedTLSRaw]._handle?.pause();
      setImmediate(closeAdoptedTLSRawNT, this, currentHandle, isException);
    } else {
      closeSocketHandle(this, currentHandle, isException, false, scheduleClose);
    }

    if (!this._closeAfterHandlingError) detachSocket(this);
    callback(err);
    closeOwedRaw(this, upgraded);
  } else {
    callback(err);
    closeOwedRaw(this, upgraded);
    const transport = transportToDestroy(this);
    if (transport !== undefined) abortTransport(transport);
    if (transport instanceof Socket) transport.once("close", emitCloseNT.bind(null, this, err ? true : false));
    else process.nextTick(emitCloseNT, this, err ? true : false);
  }

  const server = this._server;
  if (server) {
    $debug("has server");
    server._connections--;
    if (server._emitCloseIfDrained) {
      server._emitCloseIfDrained();
    }
  }
};

Socket.prototype._final = function _final(this: $Node.Socket, callback: WriteCallback) {
  $debug("Socket.prototype._final");
  if (this.connecting) {
    return this.once("connect", this._final.bind(this, callback));
  }
  const socket = this._handle;

  // already closed call destroy. A server-side wrap attaches its handle on the tick its constructor queued, ahead of endNT.
  if (!socket && !this[kupgraded]) return callback();

  // emit FIN allowHalfOpen only allow the readable side to close first
  process.nextTick(endNT, this, socket, asyncWrap.hooks?.wrapSocketShutdown(this, callback) ?? callback);
};

Object.defineProperty(Socket.prototype, "localAddress", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this._getsockname().address;
  },
});

Object.defineProperty(Socket.prototype, "localFamily", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this._getsockname().family;
  },
});

Object.defineProperty(Socket.prototype, "localPort", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this._getsockname().port;
  },
});

Object.defineProperty(Socket.prototype, "_connecting", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this.connecting;
  },
});

Object.defineProperty(Socket.prototype, "pending", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return !this._handle || this.connecting;
  },
});

// Queued/in-flight plain writes would be stranded on the retired TCP wrapper
// if the fd were adopted; such sockets use the stream-level TLS engine, whose
// ciphertext queues behind the pending writes (order + callbacks preserved).
// So does a connection on which node:http still has responses to send.
function hasUnflushedWrites(connection: $Node.Socket) {
  return (
    connection.writableLength > 0 ||
    connection[kWriteReq] !== undefined ||
    isStreamBase(connection._handle) ||
    isOwnedByHTTP(connection._handle)
  );
}

function drainOnreadTail(self: $Node.Socket, fromRead?: boolean) {
  if (self[kOnreadTail] === undefined) return false;
  if (fromRead) self[kOnreadReadRequested] = true;
  if (!self[kOnreadDraining]) {
    self[kOnreadDraining] = true;
    process.nextTick(drainOnreadTailNT, self);
  }
  return true;
}

function drainOnreadTailNT(socket: $Node.Socket) {
  socket[kOnreadDraining] = false;
  const fromRead = socket[kOnreadReadRequested];
  socket[kOnreadReadRequested] = false;
  const tail = socket[kOnreadTail];
  if (tail === undefined || socket.destroyed) return;
  if (!fromRead && socket.isPaused()) return;
  socket[kOnreadTail] = undefined;
  socket[kOnreadDeliver]!(tail);
  if (socket[kOnreadTail] !== undefined || socket.destroyed) return;
  if (socket[kOnreadPendingEnd]) {
    socket[kOnreadPendingEnd] = false;
    finishSocketEnd(socket);
  } else if (fromRead || !socket.isPaused()) {
    readStart(socket, socket._handle);
  }
}

const resumeOfSocket = function resume(this: $Node.Socket) {
  // Node's Readable.resume() ignores a destroyed stream. Ours also waits for 'end', which destroy() doesn't emit.
  if (this.destroyed) return this;

  // Schedule the Readable flow tick first so its read() runs while
  // kOnreadDraining is still set and does not queue a second drain: Node's
  // override sets handle.reading synchronously for the same reason.
  const ret = Duplex.prototype.resume.$call(this);
  // Reads start from _read(), which a full buffer doesn't reach. Only an onread socket starts them here: https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L976-L982
  if (this[kOnreadBuffer] !== undefined && !this.connecting && !drainOnreadTail(this)) readStart(this, this._handle);
  return ret;
};
Socket.prototype.resume = resumeOfSocket;
if (IS_COMPILED_AHEAD_OF_TIME) netSymbols.resumeOfSocket = resumeOfSocket;

// Only a connected onread socket stops reading here: https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L817-L827
Socket.prototype.pause = function pause(this: $Node.Socket) {
  const handle = this._handle;
  if (handle && this[kOnreadBuffer] !== undefined && !this.connecting && !this.secureConnecting && !this.destroyed) {
    readStop(this, handle);
  }
  return Duplex.prototype.pause.$call(this);
};

Socket.prototype[kReadStop] = function () {
  const handle = this._handle;
  if (handle) readStop(this, handle);
};

// Server-side TLS upgrade over an accepted socket, for
// `new tls.TLSSocket(socket, { isServer: true })`. Adopts the connection's fd
// into an accept-state TLS socket (us_socket_adopt_tls with is_client=0) so the
// native read path drives the handshake. Lives here, not tls.ts, to reach
// serverHandlersFor() — the shared accepted-socket handler table, with per-socket
// state carried via `data` (mirrors tls.createServer's one-handler-for-all model).
Socket.prototype[
  CAN_REPLACE_BUILT_IN_FUNCTIONS
    ? (Symbol.for("::bunUpgradeServerTLS::") as typeof kUpgradeServerTLS)
    : kUpgradeServerTLS
] = function (this: $Node.TLSSocket, connection: $Node.Socket, tls: TLSConnectOptions) {
  linkUpgraded(this, connection);
  const options = { data: this, tls, socket: serverHandlersFor(this), isServer: true };
  const socket = connection._handle;
  if (
    !socket ||
    (connection[kclosed] && connection.allowHalfOpen) ||
    !(connection instanceof Socket) ||
    connection.encrypted ||
    isNamedPipeSocket(socket) ||
    hasUnflushedWrites(connection)
  ) {
    // No adoptable fd (generic Duplex, named pipe, never dialed, closed under a half-open socket), TLS over TLS (the fd belongs to the
    // outer SSL layer), or pending plain writes that must flush first.
    attachTLSEngine(this, connection, options);
  } else if (connection.connecting) {
    connection.once("connect", process.nextTick.bind(null, adoptServerTLS, this, connection, options));
  } else {
    process.nextTick(adoptServerTLS, this, connection, options);
  }
  if (this.connecting) connection.once("connect", onUpgradedConnect.bind(null, this, connection));
};

// Client-side `new tls.TLSSocket(socket)`: the tls.connect({ socket }) upgrade, without onConnectSecure and onConnectEnd.
Socket.prototype[kUpgradeClientTLS] = function (
  this: $Node.Socket,
  connection: $Node.Socket,
  servername: string | undefined,
) {
  // Own, as in tls.connect(): connect() takes an inherited `rejectUnauthorized` for the caller's choice.
  (Socket.prototype as $Node.Socket).connect.$call(this, {
    socket: connection,
    servername,
    rejectUnauthorized: this._rejectUnauthorized,
  });
};

// https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L985-L991
Socket.prototype.read = function read(this: $Node.Socket, size?: number) {
  if (this[kOnreadBuffer] !== undefined && !this.connecting && !drainOnreadTail(this, true))
    readStart(this, this._handle);
  return Duplex.prototype.read.$call(this, size);
};

Socket.prototype._read = function _read(this: $Node.Socket, size: number) {
  const socket = this._handle;
  if (this.connecting || !socket) {
    this.once("connect", () => this._read(size));
  } else if (!drainOnreadTail(this, true)) {
    readStart(this, socket);
  }
};

Socket.prototype._reset = function _reset(this: $Node.Socket) {
  $debug("Socket.prototype._reset");
  this.resetAndClosing = true;
  return this.destroy();
};

Socket.prototype._getpeername = function (this: $Node.Socket) {
  if (!this._handle || this.connecting) {
    return this._peername || {};
  } else if (!this._peername) {
    const family = this._handle.remoteFamily;
    if (!family) return {};
    this._peername = {
      family,
      address: this._handle.remoteAddress,
      port: this._handle.remotePort,
    };
  }
  return this._peername;
};

Socket.prototype._getsockname = function (this: $Node.Socket) {
  const bound = this[kBound];
  if (bound?.path !== undefined) return { address: bound.path };
  if (bound?.family !== undefined && bound.fd !== -1) {
    const { address, family, port } = bound;
    return { address, family, port };
  }
  if (!this._handle || (this.connecting && bound === undefined)) {
    return this._sockname || {};
  } else if (!this._sockname) {
    const family = this._handle.localFamily;
    if (!family) return {};
    this._sockname = {
      family,
      address: this._handle.localAddress,
      port: this._handle.localPort,
    };
  }
  return this._sockname;
};

Object.defineProperty(Socket.prototype, "readyState", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    if (this.connecting) return "opening";
    if (this.readable && this.writable) return "open";
    if (this.readable && !this.writable) return "readOnly";
    if (!this.readable && this.writable) return "writeOnly";
    return "closed";
  },
});

Socket.prototype.ref = function ref(this: $Node.Socket) {
  this[kUserUnrefed] = false;
  // An explicit ref() supersedes the hold a pause dropped on the user's behalf;
  // unrefAfterDrain must not give it up again.
  this[kPausedUnref] = false;
  const socket = this._handle;
  if (!socket) {
    this.once("connect", this.ref);
    return this;
  }
  // Node has one handle under both sockets. Here the TLS socket that adopted the fd holds the loop.
  const tlsSocket = socket[kAdoptedTLSRaw] as $Node.Socket | undefined;
  if (tlsSocket) tlsSocket.ref();
  // Once the reads are over, only a pending write holds the loop.
  else if (!this[kended] || this[kWriteReq]) socket.ref();
  // Over a socket that kept its handle, that one holds the loop.
  const connection = this[kupgraded];
  if (connection?.[kTLSEngineInput]) connection.ref();
  return this;
};

Object.defineProperty(Socket.prototype, "remotePort", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this._getpeername().port;
  },
});

Object.defineProperty(Socket.prototype, "remoteAddress", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this._getpeername().address;
  },
});

Object.defineProperty(Socket.prototype, "remoteFamily", {
  __proto__: null,
  get: function (this: $Node.Socket) {
    return this._getpeername().family;
  },
});

Socket.prototype.resetAndDestroy = function resetAndDestroy(this: $Node.Socket) {
  if (this._handle) {
    if (this.connecting) {
      this.once("connect", () => this._reset());
    } else {
      this._reset();
    }
  } else {
    this.destroy($ERR_SOCKET_CLOSED());
  }
  return this;
};

Socket.prototype.setKeepAlive = function setKeepAlive(
  this: $Node.Socket,
  enable?: any,
  initialDelayMsecs?: any,
  intervalMsecs?: any,
  count?: any,
) {
  if (enable !== null && typeof enable === "object") {
    ({ enable, initialDelay: initialDelayMsecs, interval: intervalMsecs, count } = enable);
  }
  enable = Boolean(enable);
  const initialDelay = ~~(initialDelayMsecs / 1000);
  const interval = intervalMsecs === undefined ? undefined : ~~(intervalMsecs / 1000);

  const handle = this._handle;
  if (handle && !handle.setKeepAlive) return this;

  if (
    !handle ||
    enable !== this[kSetKeepAlive] ||
    (enable &&
      (this[kSetKeepAliveInitialDelay] !== initialDelay ||
        this[kSetKeepAliveInterval] !== interval ||
        this[kSetKeepAliveCount] !== count))
  ) {
    this[kSetKeepAlive] = enable;
    this[kSetKeepAliveInitialDelay] = initialDelay;
    if (this[kSetKeepAliveInterval] !== interval) this[kSetKeepAliveInterval] = interval;
    if (this[kSetKeepAliveCount] !== count) this[kSetKeepAliveCount] = count;
    handle?.setKeepAlive!(enable, initialDelay, interval, count);
  }
  return this;
};

Socket.prototype.setNoDelay = function setNoDelay(this: $Node.Socket, enable = true) {
  // Backwards compatibility: assume true when `enable` is omitted
  enable = Boolean(enable === undefined ? true : enable);

  if (!this._handle) {
    this[kSetNoDelay] = enable;
    return this;
  }
  if (this._handle.setNoDelay && enable !== this[kSetNoDelay]) {
    this[kSetNoDelay] = enable;
    this._handle.setNoDelay(enable);
  }
  return this;
};

// EINVAL is a unix socket, EBADF is TLS over a stream. Node's Pipe and TLSWrap lack these methods, so it only caches the value.
function handleHasNoTypeOfService(socket, err) {
  return err === uv().UV_EINVAL || (err === uv().UV_EBADF && !socket.connecting);
}

// Matches Node's setTypeOfService/getTypeOfService (lib/net.js + TCPWrap).
// The native handle does the setsockopt (IP_TOS / IPV6_TCLASS); a socket
// without a handle yet caches the value and applies it on connect.
// https://github.com/nodejs/node/blob/614050b657e9757c1097aa85f92f2cb51149dc0d/lib/net.js#L661
Socket.prototype.setTypeOfService = function setTypeOfService(this: $Node.Socket, tos: number) {
  if (Number.isNaN(tos)) {
    throw $ERR_INVALID_ARG_TYPE("tos", "number", tos);
  }
  validateInt32(tos, "tos", 0, 255);

  if (!this._handle || !this._handle.setTypeOfService) {
    this[kSetTOS] = tos;
    return this;
  }

  if (tos !== this[kSetTOS]) {
    this[kSetTOS] = tos;
    const err = this._handle.setTypeOfService(tos);
    // Windows often restricts TOS or reports errors even when partially
    // applied - best-effort there, the way Node treats it.
    if (err && process.platform !== "win32" && !handleHasNoTypeOfService(this, err)) {
      throw new ErrnoException(err, "setTypeOfService");
    }
  }
  return this;
};

Socket.prototype.getTypeOfService = function getTypeOfService(this: $Node.Socket) {
  if (!this._handle || !this._handle.getTypeOfService) {
    return this[kSetTOS] !== undefined ? this[kSetTOS] : 0;
  }
  const res = this._handle.getTypeOfService();
  if (typeof res === "number" && res < 0) {
    // getsockopt(IP_TOS) commonly fails on Windows: fall back to the cached
    // value the way Node does.
    if (process.platform === "win32" || handleHasNoTypeOfService(this, res)) {
      return this[kSetTOS] !== undefined ? this[kSetTOS] : 0;
    }
    throw new ErrnoException(res, "getTypeOfService");
  }
  return res;
};

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/stream_base_commons.js
function onStreamTimeout(stream) {
  stream._onTimeout();
}

Socket.prototype.setTimeout = {
  setTimeout(this: $Node.Socket, msecs: number, callback?: () => void) {
    if (this.destroyed) return this;

    this.timeout = msecs;

    msecs = getTimerDuration(msecs, "msecs");

    clearTimeout(this[kTimeout]!);

    if (msecs === 0) {
      if (callback !== undefined) {
        validateFunction(callback, "callback");
        this.removeListener("timeout", callback);
      }
    } else {
      this[kTimeout] = (setTimeout(onStreamTimeout, msecs, this) as Timer).unref();

      if (callback !== undefined) {
        validateFunction(callback, "callback");
        this.once("timeout", callback);
      }
    }
    return this;
  },
}.setTimeout;

Socket.prototype._unrefTimer = function _unrefTimer(this: $Node.Socket) {
  for (let s: $Node.Socket | null = this; s != null; s = s._parent) {
    if (s[kTimeout]) s[kTimeout].refresh();
  }
};

Socket.prototype.unref = function unref(this: $Node.Socket) {
  this[kUserUnrefed] = true;
  const socket = this._handle;
  if (!socket) {
    this.once("connect", this.unref);
    return this;
  }
  const tlsSocket = socket[kAdoptedTLSRaw] as $Node.Socket | undefined;
  if (tlsSocket) tlsSocket.unref();
  else if (!waitsForKernel(this)) socket.unref();
  const connection = this[kupgraded];
  if (connection?.[kTLSEngineInput]) connection.unref();
  return this;
};

// https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/net.js#L785
Socket.prototype.destroySoon = function destroySoon(this: $Node.Socket) {
  if (this.writable) this.end();
  if (this.writableFinished) this.destroy();
  else this.once("finish", this.destroy);
};

//TODO: migrate to native
// Writable calls this with two chunks or more.
Socket.prototype._writev = function _writev(this: $Node.Socket, data, callback: WriteCallback) {
  return this._writeGeneric(true, data, "", callback);
};

Socket.prototype._write = function _write(
  this: $Node.Socket,
  chunk: Chunk,
  encoding: BufferEncoding,
  callback: WriteCallback,
) {
  return this._writeGeneric(false, chunk, encoding, callback);
};

function joinChunks(data, goesToHandle: boolean): { chunk: Chunk | Uint8Array[]; encoding: any } {
  // An HTTP message ends with an empty write, whose callback is its 'finish'. A lone string needs no copy, and nobody can change it while part of it waits.
  let only;
  let count = 0;
  let total = 0;
  for (let i = 0; i < data.length; i++) {
    const length = data[i].chunk.length;
    total += length;
    if (length !== 0 && ++count === 1) only = data[i];
  }
  if (count === 1 && typeof only.chunk === "string") return only;
  // As in Node, whoever wraps _writeGeneric() can still read a batch that has a string or has to wait.
  const buffers = goesToHandle && data.allBuffers ? data : $newArrayWithSize(data.length);
  // The handle's join costs more for each chunk than Buffer.concat(), and less for each byte.
  let joinsNatively = goesToHandle && total >= 4096 + 256 * data.length && $isJSArray(buffers);
  for (let i = 0; i < data.length; i++) {
    const { chunk, encoding } = data[i];
    buffers[i] = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
    // Buffer.concat() has the errors for anything else, and for a buffer that was detached.
    joinsNatively &&= typeof chunk === "string" || (isUint8Array(chunk) && chunk.length !== 0);
  }
  if (joinsNatively) return { chunk: buffers, encoding: "buffers" };
  return { chunk: Buffer.concat(buffers), encoding: "buffer" };
}

// Node writes through this, and @mswjs/interceptors replaces it to read what a connection that it takes over is sent.
Socket.prototype._writeGeneric = function _writeGeneric(
  this: $Node.Socket,
  writev: boolean,
  data,
  encoding: any,
  callback: WriteCallback,
) {
  $debug("Socket.prototype._writeGeneric");
  let chunk: Chunk | Uint8Array[] = data;
  if (writev) ({ chunk, encoding } = joinChunks(data, !this.connecting && !!this._handle));
  // If we are still connecting, then buffer this for later.
  // The Writable logic will buffer up any more writes while
  // waiting for this one to be done.
  if (this.connecting) {
    this._pendingData = chunk as Chunk;
    this._pendingEncoding = encoding;
    function onClose() {
      callback($ERR_SOCKET_CLOSED_BEFORE_CONNECTION());
    }
    this.once("connect", function connect(this: $Node.Socket) {
      this.off("close", onClose);
      this._writeGeneric(false, chunk, encoding, callback);
    });
    this.once("close", onClose);
    return;
  }
  const socket = this._handle;
  if (!socket && this[kupgraded] && !this.destroyed) {
    // Node wraps the handle synchronously in the TLSSocket constructor
    // (_wrapHandle), so a banner written in the same tick as the wrap is
    // buffered by TLSWrap and flushed once the handshake completes. Bun
    // adopts the fd a tick later, so hold the write until it lands rather
    // than failing it as a closed socket.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L590-L608
    this._pendingData = chunk as Chunk;
    this._pendingEncoding = encoding;
    const onClose = onUpgradeWriteClose.bind(this, callback);
    this.once(
      kUpgradeAttached,
      onUpgradeAttachedWrite.bind(this, _writeGeneric, chunk as Chunk, encoding, callback, onClose),
    );
    this.once("close", onClose);
    return;
  }
  this._pendingData = null;
  this._pendingEncoding = "";
  if (!socket) {
    callback($ERR_SOCKET_CLOSED());
    return false;
  }
  this._unrefTimer();
  if (this.secureConnecting) this[kPreHandshakeWrite] = true;
  const status = socket.$write(chunk, encoding);
  if (status === false) {
    callback = asyncWrap.hooks?.wrapSocketWrite(this, callback) ?? callback;
    this[kWriteReq] = { writeHandle: socket, writeCallback: callback, writeFrame: AsyncContextFrame.current() };
    // Like in Node, a write that waits for the handshake puts the timeout off once.
    if (this.secureConnecting) this[kLastBytesSent] = -1;
    // A pending write holds the loop even on a handle whose FIN/pause/unref() dropped
    // its hold (libuv: the uv_write_t is active); unrefAfterDrain lets go again.
    if (this[kUserUnrefed] ? waitsForKernel(this) : this[kended] || this[kPausedUnref]) holdLoop(socket);
  } else if (status !== true) {
    // https://github.com/nodejs/node/blob/v26.5.0/lib/internal/stream_base_commons.js#L158-L159
    // Node still holds the descriptor of a peer that hung up, so its write fails with EPIPE.
    const err = new ErrnoException(this[kHungUp] && status === uv().UV_EBADF ? uv().UV_EPIPE : status, "write");
    // The connection has not failed where memory ran out.
    if (status !== uv().UV_ENOMEM && endsWithoutError(this)) process.nextTick(callback, err);
    else callback(err);
  } else if (this.encrypted && !this[kSharesWrites]) {
    // What is written until the callback leaves as one record. https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_tls.cc#L776-L785
    setNativeImmediate(asyncWrap.hooks?.wrapSocketWrite(this, callback) ?? callback);
  } else {
    // Done in the same call, so a tight write() loop stops at the kernel's backpressure, not at highWaterMark (test-net-throttle.js).
    callback();
  }
};

function createConnection(...args: unknown[]) {
  const normalized = normalizeArgs(args);
  const options = normalized[0];
  const socket: $Node.Socket = new Socket(options);

  const optionsTimeout = options.timeout;
  if (optionsTimeout) {
    socket.setTimeout(optionsTimeout);
  }

  try {
    return socket.connect(normalized);
  } catch (error) {
    // The caller gets no socket to destroy. A handle that it passed is still its own.
    if (!options.handle) socket.destroy();
    throw error;
  }
}

function lookupAndConnect(self: $Node.Socket, options: ConnectOptions) {
  const { localAddress, localPort } = options;
  const host = options.host || "localhost";
  let { port, autoSelectFamilyAttemptTimeout, autoSelectFamily } = options;

  validateStringWithoutNullBytes(host, "options.host");

  const isBound = self[kBound] !== undefined;
  if (isBound) {
    if (localAddress !== undefined || localPort !== undefined) {
      throw $ERR_INVALID_ARG_VALUE(
        "options",
        options,
        "localAddress and localPort cannot be used with an adopted bound socket",
      );
    }
    autoSelectFamily = false;
  }

  if (localAddress && !isIP(localAddress)) {
    throw $ERR_INVALID_IP_ADDRESS(localAddress);
  }
  if (localPort) {
    validateNumber(localPort, "options.localPort");
  }
  if (typeof port !== "undefined") {
    if (typeof port !== "number" && typeof port !== "string") {
      throw $ERR_INVALID_ARG_TYPE("options.port", ["number", "string"], port);
    }
    validatePort(port);
  }
  port = +(port ?? 0) | 0;

  if (autoSelectFamily != null) {
    validateBoolean(autoSelectFamily, "options.autoSelectFamily");
  } else {
    autoSelectFamily = getDefaultAutoSelectFamily();
  }

  if (autoSelectFamilyAttemptTimeout != null) {
    validateInt32(autoSelectFamilyAttemptTimeout, "options.autoSelectFamilyAttemptTimeout", 1);

    if (autoSelectFamilyAttemptTimeout < 10) {
      autoSelectFamilyAttemptTimeout = 10;
    }
  } else {
    autoSelectFamilyAttemptTimeout = getDefaultAutoSelectFamilyAttemptTimeout();
  }

  self._host = host;
  self._port = port;

  // If host is an IP, skip performing a lookup
  const addressType = isIP(host);
  if (addressType) {
    if (isBound) return internalConnect(self, options, host, port, addressType, localAddress, localPort);
    process.nextTick(() => {
      if (self.connecting) {
        internalConnect(self, options, host, port, addressType, localAddress, localPort);
      }
    });
    return;
  }

  const optionsLookup = options.lookup;
  if (optionsLookup != null) validateFunction(optionsLookup, "options.lookup");

  const dnsopts: LookupOptions = {
    family: socketToDnsFamily(options.family),
    hints: options.hints || 0,
  };
  if (!isWindows && dnsopts.family !== 4 && dnsopts.family !== 6 && dnsopts.hints === 0) {
    dnsopts.hints = require("node:dns").ADDRCONFIG;
  }

  $debug("connect: find host", host, addressType);
  $debug("connect: dns options", dnsopts);
  let lookup = optionsLookup || (require("node:dns").lookup as LookupFunction);
  lookup = asyncWrap.hooks?.bindTriggerResource(self, lookup) ?? lookup;

  if (dnsopts.family !== 4 && dnsopts.family !== 6 && !localAddress && autoSelectFamily) {
    $debug("connect: autodetecting", host, port);

    dnsopts.all = true;
    lookupAndConnectMultiple(
      self,
      lookup,
      host,
      options,
      dnsopts,
      port,
      localAddress,
      localPort,
      autoSelectFamilyAttemptTimeout,
    );
    return;
  }

  lookup(host, dnsopts, function emitLookup(err: Error | null, ip: string, addressType: number) {
    self.emit("lookup", err, ip, addressType, host);
    if (!self.connecting) return;
    if (err) {
      process.nextTick(destroyNT, self, err);
    } else if (typeof ip !== "string" || !isIP(ip)) {
      err = $ERR_INVALID_IP_ADDRESS(ip);
      process.nextTick(destroyNT, self, err);
    } else if (addressType !== 4 && addressType !== 6) {
      err = $ERR_INVALID_ADDRESS_FAMILY(addressType, options.host, options.port);
      process.nextTick(destroyNT, self, err);
    } else {
      self._unrefTimer();
      internalConnect(self, options, ip, port, addressType, localAddress, localPort);
    }
  });
}

function socketToDnsFamily(family: number | string | undefined) {
  switch (family) {
    case "IPv4": return 4; // prettier-ignore
    case "IPv6": return 6; // prettier-ignore
  }
  return family;
}

function lookupAndConnectMultiple(
  self: $Node.Socket,
  lookup: LookupFunction,
  host: string,
  options: ConnectOptions,
  dnsopts: LookupOptions,
  port: number,
  localAddress: string | undefined,
  localPort: number | undefined,
  timeout: number,
) {
  lookup(host, dnsopts, function emitLookup(err, addresses) {
    if (!self.connecting) {
      return;
    } else if (err) {
      self.emit("lookup", err, undefined, undefined, host);
      process.nextTick(destroyNT, self, err);
      return;
    }

    const validAddresses = [[], []];
    const validIps = [[], []];
    let destinations;
    for (let i = 0, l = addresses.length; i < l; i++) {
      const address = addresses[i];
      const { address: ip, family: addressType } = address;
      self.emit("lookup", err, ip, addressType, host);
      if (!self.connecting) {
        return;
      }
      if (isIP(ip) && (addressType === 4 || addressType === 6)) {
        destinations ||= addressType === 6 ? { 6: 0, 4: 1 } : { 4: 0, 6: 1 };

        const destination = destinations[addressType];

        // Only try an address once
        if (!ArrayPrototypeIncludes.$call(validIps[destination], ip)) {
          ArrayPrototypePush.$call(validAddresses[destination], address);
          ArrayPrototypePush.$call(validIps[destination], ip);
        }
      }
    }

    // When no AAAA or A records are available, fail on the first one
    if (!validAddresses[0].length && !validAddresses[1].length) {
      const { address: firstIp, family: firstAddressType } = addresses[0];

      if (!isIP(firstIp)) {
        err = $ERR_INVALID_IP_ADDRESS(firstIp);
        process.nextTick(destroyNT, self, err);
      } else if (firstAddressType !== 4 && firstAddressType !== 6) {
        err = $ERR_INVALID_ADDRESS_FAMILY(firstAddressType, options.host, options.port);
        process.nextTick(destroyNT, self, err);
      }

      return;
    }

    // Sort addresses alternating families
    const toAttempt = [];
    for (let i = 0, l = MathMax(validAddresses[0].length, validAddresses[1].length); i < l; i++) {
      if (i in validAddresses[0]) {
        ArrayPrototypePush.$call(toAttempt, validAddresses[0][i]);
      }
      if (i in validAddresses[1]) {
        ArrayPrototypePush.$call(toAttempt, validAddresses[1][i]);
      }
    }

    if (toAttempt.length === 1) {
      $debug("connect/multiple: only one address found, switching back to single connection");
      const { address: ip, family: addressType } = toAttempt[0];

      self._unrefTimer();
      internalConnect(self, options, ip, port, addressType, localAddress, localPort);

      return;
    }

    self.autoSelectFamilyAttemptedAddresses = [];
    $debug("connect/multiple: will try the following addresses", toAttempt);

    const context = {
      socket: self,
      addresses: toAttempt,
      current: 0,
      port,
      localPort,
      timeout,
      [kTimeout]: null,
      errors: [],
      options,
    };

    self._unrefTimer();
    internalConnectMultiple(context);
  });
}

// connect() asks for a transport it was handed. A dial asks per attempt: a setSession() or setServername() made since connect() counts.
function clientTLSOptions(
  self: $Node.Socket,
  options: ConnectOptions,
  host: string | undefined,
): TLSConnectOptions | undefined {
  const bunTLS = self[bunTlsSymbol];
  if (typeof bunTLS !== "function") return undefined;
  const tls = bunTLS.$call(self, host);
  if (tls) {
    const { rejectUnauthorized, session, checkServerIdentity } = options;
    applyRejectUnauthorized(self, tls, rejectUnauthorized);
    tls.requestCert = true;
    tls.session = session || tls.session;
    self.servername = tls.servername;
    tls.checkServerIdentity = checkServerIdentity || tls.checkServerIdentity;
    self[bunTLSConnectOptions] = tls;
  }
  return tls;
}

function internalConnect(
  self: $Node.Socket,
  options: ConnectOptions,
  // The path of a pipe where the rest is left out.
  address: string,
  port?: number,
  addressType?: number,
  localAddress?: string,
  localPort?: number,
) {
  $assert(self.connecting);

  let err;

  // The native connect binds, and reports a failed bind() as its own error.
  if (localPort) localAddress ||= addressType === 4 ? "0.0.0.0" : "::";

  const tls = clientTLSOptions(self, options, self._host);

  $debug("connect: attempting to connect to %s:%d (addressType: %d)", address, port, addressType);
  self.emit("connectionAttempt", address, port, addressType);
  // A listener may destroy() the socket. Connecting now would open a handle with no owner.
  if (self.destroyed) return;

  if (addressType === 6 || addressType === 4) {
    if (self.blockList?.check(address, `ipv${addressType}`)) {
      self.destroy($ERR_IP_BLOCKED(address));
      return;
    }
    const req: ConnectReq = {};
    req.oncomplete = afterConnect;
    req.address = address;
    req.port = port;
    req.localAddress = localAddress;
    req.localPort = localPort;
    req.addressType = addressType;
    req.tls = tls;
    req.pauseOnConnect = options.pauseOnConnect;

    err = kConnectTcp(self, addressType, req, address, port!);
    // kConnectTcp returns 0 (not undefined) on the async-connect path, so the
    // perf context must be established whenever the attempt was dispatched
    // without a synchronous error — matching the `if (err)` failure check
    // below. Guarding on `err === undefined` never fired, so the 'net' entry
    // was never produced for the TCP path.
    if (!err && hasObserver("net")) {
      startPerf(self, kPerfHooksNetConnectContext, {
        type: "net",
        name: "connect",
        detail: { host: address, port },
      });
    }
  } else {
    const req: ConnectReq = {};
    req.address = address;
    req.oncomplete = afterConnect;
    req.tls = tls;
    req.pauseOnConnect = options.pauseOnConnect;

    err = kConnectPipe(self, req, address);
  }

  if (err) {
    const ex = new ExceptionWithHostPort(err, "connect", address, port);
    self.destroy(ex);
  }
}

function internalConnectMultiple(context: ConnectMultipleContext, canceled?: boolean) {
  clearTimeout(context[kTimeout]!);
  const self = context.socket;

  // We were requested to abort. Stop all operations
  if (self._aborted) {
    return;
  }

  // All connections have been tried without success, destroy with error
  if (canceled || context.current === context.addresses.length) {
    if (context.errors.length === 0) {
      self.destroy($ERR_SOCKET_CONNECTION_TIMEOUT());
      return;
    }

    self.destroy(new NodeAggregateError(context.errors));
    return;
  }

  $assert(self.connecting);

  const current = context.current++;

  if (current > 0) {
    self[kReinitializeHandle]();
  }

  const { localPort, port } = context;
  const { address, family: addressType } = context.addresses[current];
  const localAddress = localPort ? (addressType === 4 ? "0.0.0.0" : "::") : undefined;

  if (self.blockList?.check(address, `ipv${addressType}`)) {
    const ex = $ERR_IP_BLOCKED(address);
    ArrayPrototypePush.$call(context.errors, ex);
    self.emit("connectionAttemptFailed", address, port, addressType, ex);
    internalConnectMultiple(context);
    return;
  }

  const tls = clientTLSOptions(self, context.options, self._host);

  $debug("connect/multiple: attempting to connect to %s:%d (addressType: %d)", address, port, addressType);
  self.emit("connectionAttempt", address, port, addressType);
  if (self.destroyed) return;

  // const req = new TCPConnectWrap();
  const req: ConnectReq = {};
  req.oncomplete = afterConnectMultiple.bind(undefined, context, current);
  req.address = address;
  req.port = port;
  req.localAddress = localAddress;
  req.localPort = localPort;
  req.addressType = addressType;
  req.tls = tls;
  req.pauseOnConnect = context.options.pauseOnConnect;

  ArrayPrototypePush.$call(self.autoSelectFamilyAttemptedAddresses, `${address}:${port}`);

  const err = kConnectTcp(self, addressType, req, address, port);

  if (err) {
    const ex = new ExceptionWithHostPort(err, "connect", address, port);
    ArrayPrototypePush.$call(context.errors, ex);

    self.emit("connectionAttemptFailed", address, port, addressType, ex);
    // A listener may destroy() on that event; same guard as afterConnectMultiple.
    if (self.connecting) internalConnectMultiple(context);
    return;
  }

  // After a sync open, arming the timer would capture a stale handle and overwrite the next attempt's kTimeout.
  if (!self.connecting || context.current !== current + 1) {
    return;
  }

  // Match the single-address path (and Node): the 'net' perf entry starts when
  // the attempt is dispatched, not when it completes; the winning attempt's
  // context is transferred to the socket in afterConnectMultiple.
  if (hasObserver("net")) {
    startPerf(context, kPerfHooksNetConnectContext, {
      type: "net",
      name: "connect",
      detail: { host: address, port },
    });
  }

  if (current < context.addresses.length - 1) {
    $debug("connect/multiple: setting the attempt timeout to %d ms", context.timeout);

    // If the attempt has not returned an error, start the connection timer
    context[kTimeout] = (
      setTimeout(internalConnectMultipleTimeout, context.timeout, context, req, self._handle) as Timer
    ).unref();
  }
}

function internalConnectMultipleTimeout(context: ConnectMultipleContext, req: ConnectReq, handle: SocketHandle) {
  // Socket._destroy can't reach the per-context timer, so destroy() mid-attempt
  // leaves this armed; don't emit a spurious timeout or re-close the handle.
  if (!context.socket.connecting) return;

  $debug("connect/multiple: connection to %s:%s timed out", req.address, req.port);
  context.socket.emit("connectionAttemptTimeout", req.address, req.port, req.addressType);

  req.oncomplete = undefined;
  // `oncomplete` is what would have ended the span.
  traceConnectEnd(req);
  ArrayPrototypePush.$call(context.errors, createConnectionError(req, uv().UV_ETIMEDOUT));
  handle.close();

  // Try the next address, unless we were aborted
  if (context.socket.connecting) {
    internalConnectMultiple(context);
  }
}

// Options set before the socket had a connection.
function applySocketOptions(self, handle) {
  if (self[kSetTOS] !== undefined && handle.setTypeOfService) {
    handle.setTypeOfService(self[kSetTOS]);
  }
  if (self[kSetNoDelay] && handle.setNoDelay) {
    handle.setNoDelay(true);
  }
  if (self[kSetKeepAlive] && handle.setKeepAlive) {
    handle.setKeepAlive(true, self[kSetKeepAliveInitialDelay], self[kSetKeepAliveInterval], self[kSetKeepAliveCount]);
  }
}

// An adopted descriptor is open already, so this runs inside connect({ fd }).
function afterOpenFd(_status, handle) {
  const self = handle[owner_symbol];
  self._unrefTimer();
  applySocketOptions(self, handle);
  try {
    self.emit("connect", self);
    self.emit("ready");
  } catch (e) {
    reportUncaughtException(e);
  }
}

function afterConnect(
  status: number,
  handle: SocketHandle | null,
  req: ConnectReq,
  readable: boolean,
  writable: boolean,
) {
  traceConnectEnd(req);
  if (!handle) return;
  const self: $Node.Socket | undefined = handle[owner_symbol];
  if (!self) return;

  // Callback may come after call to destroy
  if (self.destroyed) {
    return;
  }

  $debug("afterConnect", status, readable, writable);

  // A pre-open error on a user-supplied duplex (tls.connect({ socket })) can
  // clear `connecting` before the queued StartTLS task fires this callback.
  // The socket is already being torn down, so bail out instead of asserting:
  // this both avoids the debug $assert abort and stops the late callback from
  // proceeding to touch a handle that the error path already freed.
  if (!self.connecting) return;
  self.connecting = false;
  self._sockname = null;

  if (status === 0) {
    if (self.readable && !readable) {
      self.push(null);
      self.read();
    }
    if (self.writable && !writable) {
      self.end();
    }
    self._unrefTimer();
    applySocketOptions(self, self._handle);

    // Ours already reads, Node's starts at read(): stop a paused plain socket now, and after the listeners unless one asked for a read.
    // A socket built with `readable: false` never reads: read() cannot reach _read once the readable side has ended.
    const pausedBeforeConnect = self.isPaused() || (self.readableEnded && self[kOnreadBuffer] === undefined);
    if (pausedBeforeConnect && !self.encrypted) readStop(self, self._handle);

    // Node reports a throwing 'connect' or 'ready' listener as uncaughtException and keeps the socket.
    try {
      self.emit("connect");
      self.emit("ready");
    } catch (e) {
      reportUncaughtException(e);
    }

    if (self[kPerfHooksNetConnectContext] && hasObserver("net")) {
      stopPerf(self, kPerfHooksNetConnectContext);
    }

    // Start the first read, or get an immediate EOF.
    // this doesn't actually consume any bytes, because len=0.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L1695-L1696
    if (readable && !self.isPaused()) self.read(0);
    else if (!pausedBeforeConnect && !self.encrypted && !self._readableState.reading) readStop(self, self._handle);
  } else {
    let details;
    const localAddress = req.localAddress;
    let localPort;
    if (localAddress && (localPort = req.localPort)) {
      details = localAddress + ":" + localPort;
    }
    const ex: ConnectException = new ExceptionWithHostPort(status, "connect", req.address!, req.port, details);
    if (details) {
      ex.localAddress = req.localAddress;
      ex.localPort = req.localPort;
    }

    self.emit("connectionAttemptFailed", req.address, req.port, req.addressType, ex);
    self.destroy(ex);
  }
}

function afterConnectMultiple(
  context: ConnectMultipleContext,
  current: number,
  status: number,
  handle: SocketHandle | null,
  req: ConnectReq,
  readable: boolean,
  writable: boolean,
) {
  traceConnectEnd(req);
  $debug("connect/multiple: connection attempt to %s:%s completed with status %s", req.address, req.port, status);

  // Make sure another connection is not spawned
  $debug("clearTimeout", context[kTimeout]);
  clearTimeout(context[kTimeout]!);

  // One of the connection has completed and correctly dispatched but after timeout, ignore this one
  if (status === 0 && current !== context.current - 1) {
    $debug("connect/multiple: ignoring successful but timedout connection to %s:%s", req.address, req.port);
    handle!.close();
    return;
  }

  const self = context.socket;

  // Some error occurred, add to the list of exceptions
  if (status !== 0) {
    const ex = createConnectionError(req, status);
    ArrayPrototypePush.$call(context.errors, ex);

    self.emit("connectionAttemptFailed", req.address, req.port, req.addressType, ex);

    // Try the next address, unless we were aborted
    if (context.socket.connecting) {
      internalConnectMultiple(context, status === uv().UV_ECANCELED);
    }

    return;
  }

  // The attempt's perf entry was started in internalConnectMultiple on the
  // shared context; hand it to the socket so afterConnect's stopPerf records
  // the real connect duration.
  if (hasObserver("net") && context[kPerfHooksNetConnectContext]) {
    self[kPerfHooksNetConnectContext] = context[kPerfHooksNetConnectContext];
  }

  afterConnect(status, self._handle, req, readable, writable);
}

function createConnectionError(req: ConnectReq, status: number) {
  let details;

  const localAddress = req.localAddress;
  let localPort;
  if (localAddress && (localPort = req.localPort)) {
    details = localAddress + ":" + localPort;
  }

  const ex: ConnectException = new ExceptionWithHostPort(status, "connect", req.address!, req.port, details);
  if (details) {
    ex.localAddress = req.localAddress;
    ex.localPort = req.localPort;
  }

  return ex;
}

type MaybeListener = ListenerHandle | null;

function Server(
  this: $Node.NetServer,
  options?: $Node.NetServerOptions | ConnectionListener | null,
  connectionListener?: ConnectionListener,
): void {
  if (!(this instanceof Server)) {
    return new Server(options, connectionListener) as any;
  }

  EventEmitter.$apply(this, []);

  if (typeof options === "function") {
    connectionListener = options;
    options = {};
  } else if (options == null || typeof options === "object") {
    options = { ...options };
  } else {
    throw $ERR_INVALID_ARG_TYPE("options", "object", options);
  }

  // https://nodejs.org/api/net.html#netcreateserveroptions-connectionlistener
  let {
    allowHalfOpen = false,
    keepAlive = false,
    keepAliveInitialDelay,
    highWaterMark = getDefaultHighWaterMark(),
    pauseOnConnect = false,
    noDelay = false,
  } = options;

  if (keepAliveInitialDelay !== undefined) {
    validateNumber(keepAliveInitialDelay, "options.keepAliveInitialDelay");
    if (keepAliveInitialDelay < 0) keepAliveInitialDelay = 0;
  } else {
    keepAliveInitialDelay = 0;
  }

  this._connections = 0;

  this._handle = null as MaybeListener;
  this._usingWorkers = false;
  this._workers = [];
  this._unref = false;

  this[bunSocketServerOptions] = undefined;
  // Server option coercion matches Node's Server constructor:
  // https://github.com/nodejs/node/blob/843dc5f0d5ad/lib/net.js#L1880
  this.allowHalfOpen = allowHalfOpen;
  this.keepAlive = Boolean(keepAlive);
  // In seconds: https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L2041
  this.keepAliveInitialDelay = ~~(keepAliveInitialDelay / 1000);
  this.highWaterMark = highWaterMark;
  this.pauseOnConnect = Boolean(pauseOnConnect);
  this.noDelay = Boolean(noDelay);

  // Node registers the createServer callback as a plain "connection"
  // listener in the constructor, so a manual emit("connection", socket)
  // reaches it and listenerCount("connection") counts it.
  // https://github.com/nodejs/node/blob/843dc5f0d5ad/lib/net.js#L1837-L1846
  if (typeof connectionListener === "function") {
    this.on("connection", connectionListener);
  }
  this[bunSocketServerOptions] = options;

  const optionsBlockList = options.blockList;
  if (optionsBlockList) {
    if (!lazyBlockList().isBlockList(optionsBlockList)) {
      throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", optionsBlockList);
    }
    this.blockList = optionsBlockList;
  }
}
$toClass(Server, "Server", EventEmitter);

Object.defineProperty(Server.prototype, "listening", {
  __proto__: null,
  get(this: $Node.NetServer) {
    return !!this._handle;
  },
});

// node:http's listener is uWS's. Returns the handler table for the handles it accepts and their first `data`, where open() looks for the listener.
// The first two functions get (server, socket) ahead of 'connection' and of 'secureConnection'.
// onQueuedWrites gets them in place of onSecure, for a session that starts behind queued writes. onWithheld takes a socket away from uWS.
Server.prototype[kForeignListener] = function (SocketClass, onAccepted, onSecure, psk, onQueuedWrites, onWithheld) {
  this[bunSocketServerOptions] = {
    [kSocketClass]: SocketClass,
    [kOnAccepted]: onAccepted,
    [kOnSecure]: onSecure,
    [kPsk]: psk,
    [kOnQueuedWrites]: onQueuedWrites,
    [kOnWithheld]: onWithheld,
  };
  const handlers = asyncWrap.hooks?.trackSocketHandlers(serverHandlersFor(this)) ?? serverHandlersFor(this);
  return [handlers, { _handle: { [owner_symbol]: this, onconnection } }];
};

Server.prototype.ref = function ref(this: $Node.NetServer) {
  this._unref = false;
  this._handle?.ref();
  return this;
};

Server.prototype.unref = function unref(this: $Node.NetServer) {
  this._unref = true;
  this._handle?.unref();
  return this;
};

Server.prototype.close = function close(this: $Node.NetServer, callback?: (err?: Error) => void) {
  this[kClusterListeningId] = (this[kClusterListeningId] || 0) + 1;
  if (typeof callback === "function") {
    if (!this._handle) {
      this.once("close", function close() {
        callback($ERR_SERVER_NOT_RUNNING());
      });
    } else {
      this.once("close", callback);
    }
  }

  if (this._handle) {
    if (typeof this._handle.stop === "function") {
      this._handle.stop(false);
      // Listener::do_stop unrefs the loop at once; hold it one turn like node's uv_close() (test-process-beforeexit).
      setImmediate(noop);
      // Released here, not on 'close': https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L2434-L2437
      const clusterHandle = this[kClusterHandle];
      if (clusterHandle) {
        this[kClusterHandle] = null;
        this[kClusterUnixPath] = undefined;
        clusterHandle.close();
      }
    } else {
      this._handle.close();
    }
    asyncWrap.hooks?.destroyResource(this._handle);
    this._handle = null;
    closeBoundHandle(this);
  }

  const workers = this._workers;
  let left = workers.length;
  // Unlike in Node, it still closes once every worker has exited.
  if (left !== 0) {
    const onWorkerClose = () => {
      if (--left !== 0) return;
      this._connections = 0;
      this._emitCloseIfDrained();
    };

    // 'close' waits for the workers even if all the sockets here close in the meantime.
    this._connections++;
    for (let n = 0; n < workers.length; n++) workers[n].close(onWorkerClose);
  } else {
    this._emitCloseIfDrained();
  }

  return this;
};

Server.prototype._setupWorker = function (this: $Node.NetServer, socketList) {
  this._usingWorkers = true;
  this._workers.push(socketList);
  socketList.once("exit", socketList => {
    this._workers.splice(this._workers.indexOf(socketList), 1);
  });
};

Server.prototype[Symbol.asyncDispose] = function (this: $Node.NetServer) {
  // Node resolves immediately when the server is not listening (lib/net.js
  // SymbolAsyncDispose); without the guard a second dispose rejects with
  // ERR_SERVER_NOT_RUNNING and re-emits 'close'.
  if (!this._handle) return Promise.$resolve();
  const { resolve, reject, promise } = Promise.withResolvers<void>();
  this.close(function (err, ...args: []) {
    if (err) reject(err);
    else resolve(...args);
  });
  return promise;
};

Server.prototype._emitCloseIfDrained = function _emitCloseIfDrained(this: $Node.NetServer) {
  if (this._handle || this._connections > 0) {
    return;
  }
  process.nextTick(() => {
    this.emit("close");
  });
};

Server.prototype.address = function address(this: $Node.NetServer) {
  const server = this._handle;
  if (server) {
    const unix = server.unix || this[kClusterUnixPath] || this[kBound]?.path;
    if (unix) {
      return unix;
    }

    const out: $Node.SocketName = {};
    const err = this._handle!.getsockname!(out);
    if (err) throw new ErrnoException(err, "address");
    return out;
  }
  return null;
};

Server.prototype.getConnections = function getConnections(
  this: $Node.NetServer,
  callback: (err: Error | null, count?: number) => void,
) {
  const workers = this._workers;
  if (workers.length === 0) {
    process.nextTick(callback, null, this._connections);
    return this;
  }

  let left = workers.length;
  let total = this._connections;
  function oncount(err, count) {
    if (err) {
      left = -1;
      return process.nextTick(callback, err);
    }
    total += count;
    if (--left === 0) process.nextTick(callback, null, total);
  }
  for (let n = 0; n < workers.length; n++) workers[n].getConnections(oncount);
  return this;
};

Server.prototype.listen = function listen(this: $Node.NetServer, port, hostname, backlogArg) {
  if (this._handle) {
    throw $ERR_SERVER_ALREADY_LISTEN();
  }

  const argsLength = arguments.length;
  // The callback is always the last argument: https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L315-L319
  const lastArg = argsLength > 0 ? arguments[argsLength - 1] : undefined;
  const onListen = typeof lastArg === "function" ? lastArg : undefined;
  // (path, backlog), (port, backlog) or (port, host, backlog)
  const backlog = toNumber(argsLength > 1 && hostname) || toNumber(argsLength > 2 && backlogArg);

  let options;
  const hasNoAddress = argsLength === 0 || typeof port === "function";
  if (hasNoAddress) {
    // Node publishes the callback as the port.
    options = {};
  } else if (port !== null && typeof port === "object") {
    options = port;
  } else if (isPipeName(port)) {
    options = { path: port };
  } else {
    options = typeof hostname === "string" ? { port, host: hostname } : { port };
  }

  // A subscriber can change the options.
  if (listenStartChannel.hasSubscribers) listenStartChannel.publish({ server: this, options });
  if (options !== port) options = { __proto__: null, ...options };
  if (hasNoAddress) options.port ??= 0;

  try {
    listenWithOptions(this, options, backlog, onListen);
  } catch (error) {
    // Node publishes nothing for what listen() throws.
    publishListenError(this, error);
    throw error;
  }
  return this;
};

function listenWithOptions(server: $Node.NetServer, options, backlog, onListen) {
  addServerAbortSignalOption(server, options);

  let bound;
  const handle = readOption(options, "_handle") || readOption(options, "handle") || options;
  if (handle instanceof BoundSocket) bound = handle[kBoundSocketConsume]();
  else if (handle.fd >= 0) bound = require("internal/net/bound_handle").toListenHandle(handle);
  if (bound !== undefined) options = { __proto__: null, fd: bound.fd, exclusive: true };
  if (process.platform === "win32" && (bound ?? handle).fd === -1) {
    const pipeName = require("internal/net/bound_handle").releasePipeName(bound ?? handle);
    if (pipeName !== undefined) {
      options = { __proto__: null, path: pipeName, exclusive: true };
      bound = undefined;
    }
  }

  let hostname = options.host;
  let exclusive = options.exclusive;
  let path = options.path;
  let port = options.port;
  const ipv6Only = options.ipv6Only;
  // NOTE: options.allowHalfOpen for a server is consumed by the Server
  // constructor (it shapes accepted sockets' Duplex behavior); the native
  // listen always uses allowHalfOpen: true.
  const reusePort = options.reusePort;
  backlog = options.backlog || backlog;
  // For a unix-socket listen, readableAll/writableAll chmod the socket file
  // in kRealListen; threaded through as locals (not stashed on the instance).
  const readableAll = options.readableAll;
  const writableAll = options.writableAll;

  let fd;
  const optionsFd = options.fd;
  if (typeof optionsFd === "number" && optionsFd >= 0) {
    fd = optionsFd;
    port = 0;
  }

  const isLinux = process.platform === "linux" || process.platform === "android";

  // Match Node's listen() option normalization + validation.
  // https://github.com/nodejs/node/blob/614050b657e9757c1097aa85f92f2cb51149dc0d/lib/net.js#L2145
  if ((port === undefined && "port" in options) || port === null) {
    port = 0;
  }

  if (typeof port === "number" || typeof port === "string") {
    // validatePort coerces "0" -> 0 and throws ERR_SOCKET_BAD_PORT for
    // out-of-range/non-numeric values; a valid port takes precedence over path.
    validatePort(port, "options.port");
    port = +port | 0;
    // A valid port takes precedence over `path` (Node listens on TCP when both are given).
    path = undefined;
  } else if (isPipeName(path)) {
    const isAbstractPath = path.startsWith("\0");
    if (isLinux && isAbstractPath && (options.writableAll || options.readableAll)) {
      const reason = "can not set readableAll or writableAllt to true when path is abstract unix socket";
      throw $ERR_INVALID_ARG_VALUE("options", options, reason);
    }

    hostname = path;
    port = undefined;
  } else if (!("port" in options) && !("path" in options)) {
    throw $ERR_INVALID_ARG_VALUE("options", options, 'must have the property "port" or "path"');
  } else {
    throw $ERR_INVALID_ARG_VALUE("options", { ...options });
  }

  // port <number>
  // host <string>
  // path <string> Will be ignored if port is specified. See Identifying paths for IPC connections.
  // backlog <number> Common parameter of server.listen() functions.
  // exclusive <boolean> Default: false
  // readableAll <boolean> For IPC servers makes the pipe readable for all users. Default: false.
  // writableAll <boolean> For IPC servers makes the pipe writable for all users. Default: false.
  // ipv6Only <boolean> For TCP servers, setting ipv6Only to true will disable dual-stack support, i.e., binding to host :: won't make 0.0.0.0 be bound. Default: false.
  // signal <AbortSignal> An AbortSignal that may be used to close a listening server.

  const { callback } = options;
  if (typeof callback === "function") onListen = callback;
  if (reusePort === true) {
    exclusive = true;
  }
  const clusterHost: string | null = typeof hostname === "string" && hostname.length > 0 ? hostname : null;
  let hostDefaulted = !hostname && fd === undefined;
  hostname = hostname || "::";

  if (onListen != null) {
    server.once("listening", onListen);
  }

  try {
    var tls: ServerTLSOptions | undefined = undefined;
    var TLSSocketClass: $Node.SocketConstructor | undefined = undefined;
    const bunTLS = server[bunTlsSymbol];
    const serverOptions = server[bunSocketServerOptions]!;
    let contexts: Map<string, $Node.SecureContext> | null = null;
    if (typeof bunTLS === "function") {
      [tls, TLSSocketClass] = bunTLS.$call(server, hostname);
      serverOptions.servername = tls!.serverName;
      serverOptions[kSocketClass] = TLSSocketClass;
      serverOptions[kPsk] = tls![kPsk];
      contexts = tls!.contexts;
    } else {
      serverOptions[kSocketClass] = Socket;
    }

    const flags = (ipv6Only === true ? 1 : 0) | (reusePort === true ? 2 : 0);
    let queryAddress: string | null = null;
    let queryPort: number | null | undefined = port;
    let queryAddressType: number | null = 4;
    if (path) {
      queryAddress = path;
      queryPort = -1;
      queryAddressType = -1;
    } else if (fd !== undefined) {
      queryPort = null;
      queryAddressType = null;
    } else if (typeof clusterHost === "string") {
      queryAddress = clusterHost;
      queryAddressType = isIP(clusterHost) || 4;
    }

    for (;;) {
      try {
        listenInCluster(
          server,
          queryAddress,
          queryPort,
          queryAddressType,
          backlog,
          fd,
          exclusive,
          ipv6Only,
          reusePort,
          readableAll,
          writableAll,
          flags,
          path,
          hostname,
          tls,
          contexts,
        );
        if (bound !== undefined) {
          bound.didListen(server);
          server[kBound] = bound;
        }
        break;
      } catch (err: any) {
        // https://github.com/nodejs/node/blob/v26.5.0/lib/net.js#L2127-L2139. libuv reports EADDRINUSE later, from listen().
        if (!hostDefaulted || err?.syscall !== "listen" || err.code === "EADDRINUSE") throw err;
        hostDefaulted = false;
        hostname = "0.0.0.0";
      }
    }
  } catch (err) {
    bound?.close();
    if (!IS_COMPILED_AHEAD_OF_TIME && hasPermissionModel && (err as any)?.code === "ERR_ACCESS_DENIED") throw err;
    const address = path ?? (fd === undefined ? hostname : null);
    const { listenException } = require("internal/net/errors");
    failToListen(server, listenException(err, address, path != null ? -1 : port));
  }
}

function publishListenError(server: $Node.NetServer, error: unknown) {
  if (listenErrorChannel.hasSubscribers) listenErrorChannel.publish({ server, error });
}

function failToListen(server: $Node.NetServer, error: unknown) {
  publishListenError(server, error);
  process.nextTick(emitErrorNextTick, server, error);
}

function announceListening(server: $Node.NetServer) {
  if (listenEndChannel.hasSubscribers) listenEndChannel.publish({ server });
  // A tick, not a timer, so a close() from 'listening' runs before the loop accepts anything (as in Node).
  const { hooks } = asyncWrap;
  if (hooks === undefined) process.nextTick(emitListeningNextTick, server);
  else hooks.bindTriggerResource(server, process.nextTick)(emitListeningNextTick, server);
}

Server.prototype[kRealListen] = function (
  this: $Node.NetServer,
  path: string | undefined,
  port: number | null | undefined,
  hostname: string | undefined,
  exclusive: boolean,
  ipv6Only: boolean,
  reusePort: boolean,
  readableAll: boolean,
  writableAll: boolean,
  tls: ServerTLSOptions | undefined,
  contexts: Map<string, $Node.SecureContext> | null,
  fd: number | undefined,
) {
  // NOTE: accepted sockets are always allowHalfOpen:true at the native layer
  // (hardcoded below); the stream layer implements allowHalfOpen=false
  // semantics itself, so the server option is consumed in JS only.
  if (reusePort) {
    exclusive = false;
  }
  const serverOptions = this[bunSocketServerOptions];
  const listenOptions: any = {
    tls,
    allowHalfOpen: true,
    reusePort: reusePort || serverOptions?.reusePort || false,
    ipv6Only: ipv6Only || serverOptions?.ipv6Only || false,
    exclusive: exclusive || serverOptions?.exclusive || false,
    socket: asyncWrap.hooks?.trackSocketHandlers(serverHandlersFor(this)) ?? serverHandlersFor(this),
    data: this,
    pauseOnConnect: this.pauseOnConnect,
    ...(path ? { unix: path } : fd != null ? { fd, hostname } : { port, hostname }),
  };
  $putByIdDirectPrivate(listenOptions, "defaultTimeout", false);
  this._handle = Bun.listen(listenOptions) as unknown as ListenerHandle;
  (this._handle as any).close = closeListener;
  asyncWrap.hooks?.initServer(this, this._handle, !!path);
  if (path) {
    // Mirror libuv uv_pipe_chmod: readableAll/writableAll relax the unix socket
    // file's group/other permission bits. Skipped on Windows and abstract
    // sockets (no filesystem entry). uSockets binds synchronously, so the file
    // exists by the time Bun.listen returns.
    // https://github.com/nodejs/node/blob/614050b657e9757c1097aa85f92f2cb51149dc0d/lib/net.js#L1899
    if ((readableAll || writableAll) && process.platform !== "win32" && path.charCodeAt(0) !== 0) {
      let desired = 0;
      if (readableAll) desired |= 0o44; // S_IRGRP | S_IROTH
      if (writableAll) desired |= 0o22; // S_IWGRP | S_IWOTH
      try {
        const fs = require("node:fs");
        const cur = fs.statSync(path).mode;
        if ((cur & desired) !== desired) fs.chmodSync(path, cur | desired);
      } catch (e) {
        // _handle is a Bun.listen SocketListener: it exposes stop(), not close().
        this._handle?.stop?.(true);
        this._handle = null;
        throw e;
      }
    }
  }

  this._handle![owner_symbol] = this;
  (this._handle as ListenerHandle).onconnection = onconnection;
  require("internal/handle_wrap").wrapListener(this._handle);

  const addr = this.address();
  if (addr && typeof addr === "object") {
    const familyLast = String(addr.family).slice(-1);
    this._connectionKey = `${familyLast}:${addr.address}:${port}`;
  } else if (typeof addr === "string") {
    this._connectionKey = `-1:${addr}:-1`;
  }

  if (contexts) {
    for (const [name, context] of contexts) {
      // tls.ts stores the InternalSecureContext wrapper; the native side wants
      // the native SSL_CTX wrapper at `.context`.
      addServerName(this._handle as ListenerHandle, name, context.context ?? context);
    }
  }

  // Unref the handle if the server was unref'ed prior to listening
  if (this._unref) this.unref();
};

Server.prototype[EventEmitter.captureRejectionSymbol] = function (
  this: $Node.NetServer,
  err: Error,
  event: string | symbol,
  sock: $Node.Socket,
) {
  switch (event) {
    case "connection":
    case "secureConnection":
      sock.destroy(err);
      break;
    default:
      this.emit("error", err);
  }
};

Server.prototype.getsockname = function getsockname(this: $Node.NetServer, out: $Node.SocketName) {
  out.port = (this.address() as $Node.SocketName).port;
  return out;
};

function emitErrorNextTick(self: $Node.NetServer, error: unknown) {
  self.emit("error", error);
}

function emitListeningNextTick(self: $Node.NetServer) {
  // (Or the Bun.ModuleGraph whose script listened has been disposed: its listener was closed with it.)
  if (!self._handle || isStoppedModuleGraphRunning()) return;
  self.emit("listening");
}

const { isPrimary, loadChild } = require("internal/cluster/isPrimary");
let cluster: typeof import("internal/cluster/child").default | undefined;

function listenInCluster(
  server: $Node.NetServer,
  address: string | null,
  port: number | null | undefined,
  addressType: number | null,
  backlog: number | undefined,
  fd: number | undefined,
  exclusive: boolean,
  ipv6Only: boolean,
  reusePort: boolean,
  readableAll: boolean,
  writableAll: boolean,
  flags: number,
  path: string | undefined,
  hostname: string | undefined,
  tls: ServerTLSOptions | undefined,
  contexts: Map<string, $Node.SecureContext> | null,
) {
  exclusive = !!exclusive;

  // A worker's first require of node:cluster runs its bootstrap (IPC handlers, 'online'); listen() has always been one
  // of the places that happens, exclusive or not.
  if (!isPrimary && cluster === undefined) {
    cluster = loadChild();
  }

  // Node looks IP addresses up too. Here listen(port, ip) binds before it returns.
  if (typeof address === "string" && address.length > 0 && typeof port === "number" && port >= 0 && !isIP(address)) {
    const lookupListeningId = (server[kClusterListeningId] = (server[kClusterListeningId] || 0) + 1);
    // https://github.com/nodejs/node/blob/v26.12.1/lib/net.js#L2710-L2730
    require("node:dns").lookup(address, { all: true }, (err, addresses) => {
      if (lookupListeningId !== server[kClusterListeningId]) return;
      if (err) {
        publishListenError(server, err);
        server.emit("error", err);
        return;
      }
      // The first that is not IPv6 link-local (fe80::/10).
      const { address: ip, family } =
        addresses.find(({ address }) => isIP(address) !== 6 || (parseInt(address, 16) & 0xffc0) !== 0xfe80) ??
        addresses[0];
      try {
        // A setSecureContext() made during the lookup counts.
        if (tls) {
          tls = server[bunTlsSymbol]!(hostname)[0];
          contexts = tls.contexts;
        }
        listenInCluster(
          server,
          ip,
          port,
          family === 6 ? 6 : 4,
          backlog,
          fd,
          exclusive,
          ipv6Only,
          reusePort,
          readableAll,
          writableAll,
          flags,
          path,
          ip,
          tls,
          contexts,
        );
      } catch (err) {
        failToListen(server, require("internal/net/errors").listenException(err, ip, port));
      }
    });
    return;
  }

  if (isPrimary || exclusive) {
    server[kRealListen](
      path,
      port,
      hostname,
      exclusive,
      ipv6Only,
      reusePort,
      readableAll,
      writableAll,
      tls,
      contexts,
      fd,
    );
    announceListening(server);
    return;
  }

  const serverQuery = {
    address: address,
    port: port,
    addressType: addressType,
    fd: fd,
    flags,
    backlog,
    readableAll,
    writableAll,
    sharedOnly: tls ? true : undefined,
  };
  const listeningId = (server[kClusterListeningId] = (server[kClusterListeningId] || 0) + 1);
  // https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L2080-L2102
  cluster!._getServer(
    server,
    serverQuery,
    function listenOnPrimaryHandle(
      err: number | undefined,
      handle: ClusterFauxHandle | ClusterSharedHandle | null,
      _reply?: { bunHint?: unknown },
    ) {
      if (listeningId !== server[kClusterListeningId]) {
        handle?.close();
        return;
      }
      err = checkBindError(err, port, handle);
      if (err) {
        const ex = new ExceptionWithHostPort(err, "bind", address!, port!);
        if (typeof _reply?.bunHint === "string") ex.message += `\n  note: ${_reply.bunHint}`;
        // Node publishes nothing.
        publishListenError(server, ex);
        server.emit("error", ex);
        return;
      }
      const sharedFd = handle?.sharedFd;
      if (handle && typeof sharedFd === "number") {
        server[kClusterHandle] = handle;
        handle[kClusterOwner] = server;
        // The primary owns the socket file; the adopted fd only needs to report it from address().
        server[kClusterUnixPath] = path;
        try {
          // The reply is asynchronous: a setSecureContext() or addContext() made since listen() counts.
          if (tls) {
            tls = server[bunTlsSymbol]!(hostname)[0];
            contexts = tls.contexts;
          }
          server[kRealListen](
            undefined,
            port,
            hostname,
            exclusive,
            ipv6Only,
            reusePort,
            readableAll,
            writableAll,
            tls,
            contexts,
            sharedFd,
          );
          handle.adopted = true;
        } catch (err) {
          server[kClusterHandle] = null;
          server[kClusterUnixPath] = undefined;
          handle[kClusterOwner] = null;
          handle.close();
          failToListen(server, err);
          return;
        }
        announceListening(server);
        return;
      }
      server[kClusterFauxListen](handle!, backlog, path);
    },
  );
}

const kClusterListeningId = Symbol("kClusterListeningId");
const kClusterHandle = Symbol("kClusterHandle");
const kClusterUnixPath = Symbol("kClusterUnixPath");
const kClusterFauxListen = Symbol("kClusterFauxListen");
const { kClusterOwner } = require("internal/shared");

Server.prototype[kClusterFauxListen] = function (
  this: $Node.NetServer,
  handle: ClusterFauxHandle,
  backlog: number | undefined,
  path: string | undefined,
) {
  this[kClusterHandle] = handle;
  this._handle = handle;
  if (path) {
    handle.unix = path;
  }
  handle.onconnection = onClusterConnection;
  handle[kClusterOwner] = this;
  handle.listen(backlog || 511);
  if (this._unref) this.unref();
  announceListening(this);
};

function onClusterConnection(this: ClusterFauxHandle, err: number, clientHandle: ClusterClientHandle) {
  const self: $Node.NetServer | null | undefined = this[kClusterOwner];
  if (!self || self[kClusterHandle] !== this) {
    clientHandle?.close();
    return;
  }
  if (err) {
    self.emit("error", new ErrnoException(err, "accept"));
    return;
  }
  if (self.maxConnections != null && self._connections >= self.maxConnections) {
    self.emit("drop");
    clientHandle.close();
    return;
  }
  const socket: $Node.Socket = new Socket({
    allowHalfOpen: self.allowHalfOpen,
    highWaterMark: self.highWaterMark,
  });
  socket.isServer = true;
  if (self.noDelay) socket[kSetNoDelay] = true;
  if (self.keepAlive) {
    socket[kSetKeepAlive] = true;
    socket[kSetKeepAliveInitialDelay] = self.keepAliveInitialDelay;
  }
  try {
    socket.connect({ fd: clientHandle.fd, fdIsRawSocket: true, pauseOnConnect: self.pauseOnConnect });
  } catch {
    // The event loop refused the descriptor. A listener drops such a connection too.
    clientHandle.close();
    return;
  }
  const blockList = self.blockList;
  if (blockList) {
    const remote = socket.remoteAddress;
    const t = isIP(remote);
    if (t && blockList.check(remote!, `ipv${t}`)) {
      // node's onconnection closes a blocked peer silently; 'drop' is for maxConnections only.
      socket.destroy();
      return;
    }
  }
  socket.server = self;
  socket._server = self;
  self._connections++;
  try {
    self.emit("connection", socket);
  } finally {
    if (serverSocketChannel.hasSubscribers) serverSocketChannel.publish({ socket });
  }
}

function createServer(
  options?: $Node.NetServerOptions | ConnectionListener | null,
  connectionListener?: ConnectionListener,
): $Node.NetServer {
  return new Server(options, connectionListener);
}

function normalizeArgs(args: unknown[]): [options: ConnectOptions, cb: (() => void) | null] {
  // while (args.length && args[args.length - 1] == null) args.pop();
  let arr;

  if (args.length === 0) {
    arr = [{}, null];
    arr[normalizedArgsSymbol as symbol] = true;
    return arr;
  }

  const arg0 = args[0];
  let options: any = {};
  if (typeof arg0 === "object" && arg0 !== null) {
    options = arg0;
  } else if (isPipeName(arg0)) {
    options.path = arg0;
  } else {
    options.port = arg0;
    if (args.length > 1 && typeof args[1] === "string") {
      options.host = args[1];
    }
  }

  const cb = args[args.length - 1];
  if (typeof cb !== "function") arr = [options, null];
  else arr = [options, cb];
  arr[normalizedArgsSymbol as symbol] = true;

  return arr;
}

function closeListener(this: { stop(closeActiveConnections: boolean): void }, callback?: () => void) {
  this.stop(false);
  if (typeof callback === "function") setImmediate(callback);
}

// Called when creating new Socket, or when re-using a closed Socket
function initSocketHandle(self: $Node.Socket) {
  self._undestroy();
  self._sockname = null;
  self[kclosed] = false;
  self[kended] = false;
  self[kHungUp] = false;
  self[kLastBytesSent] = 0;
  // Bytes the onread callback declined belong to the previous connection.
  if (self[kOnreadTail] !== undefined) {
    self[kOnreadTail] = undefined;
    self[kOnreadPendingEnd] = false;
  }

  // Handle creation may be deferred to bind() or connect() time.
  const handle = self._handle;
  if (handle) {
    handle[owner_symbol] = self;
    // A fresh handle (e.g. an autoSelectFamily retry) inherits a prior unref()/pause().
    if (self[kUserUnrefed] || self[kPausedUnref]) releaseLoop(handle);
  }
}

// Node's handle.close(callback) takes a completion callback; userland code
// intercepts close on `socket._handle` and invokes it, so always pass one.
function onSocketHandleClosed() {}

type CloseScheduler = (emit: typeof emitClose, self: $Node.Socket, isException: boolean) => unknown;

function closeSocketHandle(
  self: $Node.Socket,
  handle: SocketHandle,
  isException: boolean,
  isCleanupPending = false,
  scheduleClose: CloseScheduler = setImmediate,
) {
  $debug("closeSocketHandle", isException, isCleanupPending);
  // Ahead of the setImmediate below: the transport's 'close' precedes this socket's.
  const transport = transportToDestroy(self);
  if (transport !== undefined) abortTransport(transport);
  // Left unread, a ClientHello would put a reset behind the FIN, and macOS reports the reset first.
  if (handle[kAdoptedTLSRaw] && self.writableFinished) discardInput(handle);
  // The owner of a wrapped socket destroyed it: the TLS socket goes first, so the close of their fd is nothing to report.
  (handle[kAdoptedTLSRaw] as $Node.Socket | undefined)?.destroy();
  handle.close(onSocketHandleClosed);
  // Arguments instead of a closure, so no scope keeps the closed handle alive.
  const { hooks } = asyncWrap;
  if (hooks !== undefined) {
    if (isCleanupPending) hooks.closeSocket(handle, setImmediate, emitCloseAndDetachHandle, self, isException);
    else hooks.closeSocket(handle, scheduleClose, emitClose, self, isException);
  } else if (isCleanupPending) setImmediate(emitCloseAndDetachHandle, self, isException, handle);
  else scheduleClose(emitClose, self, isException);
}

function emitClose(self: $Node.Socket, isException: boolean) {
  $debug("emit close");
  self.emit("close", isException);
}

function emitCloseAndDetachHandle(self: $Node.Socket, isException: boolean, handle: SocketHandle) {
  emitClose(self, isException);
  // connect() may have replaced it since.
  if (self._handle === handle) detachSocket(self);
}

function checkBindError(
  err: number | undefined,
  port: number | null | undefined,
  handle: { getsockname?(out: $Node.SocketName): number | undefined } | null,
) {
  // EADDRINUSE may not be reported until we call listen() or connect().
  // To complicate matters, a failed bind() followed by listen() or connect()
  // will implicitly bind to a random port. Ergo, check that the socket is
  // bound to the expected port before calling listen() or connect().
  if (err === 0 && port! > 0 && handle!.getsockname) {
    const out: { port?: number } = {};
    err = handle!.getsockname(out);
    let outPort;
    if (err === 0 && port !== (outPort = out.port)) {
      $debug(`checkBindError, bound to ${outPort} instead of ${port}`);
      const UV_EADDRINUSE = -4091;
      err = UV_EADDRINUSE;
    }
  }
  return err;
}

function isPipeName(s: unknown): s is string {
  return typeof s === "string" && toNumber(s) === false;
}

function toNumber(x: unknown) {
  return (x = Number(x)) >= 0 ? x : false;
}

let warnSimultaneousAccepts = true;
function _setSimultaneousAccepts() {
  if (warnSimultaneousAccepts) {
    process.emitWarning(
      "net._setSimultaneousAccepts() is deprecated and will be removed.",
      "DeprecationWarning",
      "DEP0121",
    );
    warnSimultaneousAccepts = false;
  }
}

Server.prototype[kArmHandshakeTimeout] = function (this: $Node.NetServer, socket: $Node.TLSSocket) {
  initAcceptedTLSSocket(this, socket);
};

function duplicateHandle(handle: object, name: string): number {
  const fd = $bindgen("ipc_host.bind.ts", "duplicateSocket")(handle);
  if (fd < 0) throw $ERR_WORKER_HANDLE_NOT_TRANSFERABLE(name);
  return fd;
}

Socket.prototype[kTransferList] = function (this: $Node.Socket) {
  if (
    this._handle == null ||
    this[bunTlsSymbol] !== undefined ||
    this.destroyed ||
    this.connecting ||
    this.remoteFamily === undefined ||
    this.bytesRead > 0 ||
    this.bytesWritten! > 0 ||
    this.readableLength > 0 ||
    this.writableLength > 0 ||
    this.readableEncoding != null ||
    // Its server could not count it any more.
    this.server?.maxConnections != null
  ) {
    throw $ERR_WORKER_HANDLE_NOT_TRANSFERABLE("net.Socket");
  }
  return [];
};

Socket.prototype[kTransfer] = function (this: any) {
  this[kTransferList]();
  const handle = this._handle;
  const fd = duplicateHandle(handle, "net.Socket");
  handle.data = undefined;
  this._handle = null;
  handle.close();
  this.destroy();
  return { data: { fd, allowHalfOpen: this.allowHalfOpen }, deserializeInfo: "net:Socket", [kOwnedSocket]: fd };
};

Socket.prototype[kDeserialize] = function (this: any, { fd, allowHalfOpen }) {
  this.allowHalfOpen = allowHalfOpen;
  this.connect({ fd, fdIsRawSocket: true, pauseOnConnect: true });
  this.readableFlowing = null;
};

Server.prototype[kTransferList] = function (this: $Node.NetServer) {
  // It arrives as a net.Server.
  if (
    this._handle == null ||
    this[bunTlsSymbol] !== undefined ||
    Object.getPrototypeOf(this) !== Server.prototype ||
    typeof this.address() === "string"
  ) {
    throw $ERR_WORKER_HANDLE_NOT_TRANSFERABLE("net.Server");
  }
  return [];
};

Server.prototype[kTransfer] = function (this: any) {
  this[kTransferList]();
  const handle = this._handle;
  const fd = duplicateHandle(handle, "net.Server");
  this._handle = null;
  handle.stop(false);
  asyncWrap.hooks?.destroyResource(handle);
  return {
    data: {
      fd,
      allowHalfOpen: this.allowHalfOpen,
      pauseOnConnect: this.pauseOnConnect,
      noDelay: this.noDelay,
      keepAlive: this.keepAlive,
      keepAliveInitialDelay: this.keepAliveInitialDelay,
      highWaterMark: this.highWaterMark,
      blockList: this.blockList,
      maxConnections: this.maxConnections,
    },
    deserializeInfo: "net:Server",
    [kOwnedSocket]: fd,
  };
};

Server.prototype[kDeserialize] = function (this: any, { fd, ...options }) {
  Object.assign(this, options);
  this.listen({ fd, exclusive: true });
};

interface NetModule {
  _TransferredBoundSocket: typeof _TransferredBoundSocket;
  createServer: typeof createServer;
  Server: $Node.NetServerConstructor;
  createConnection: typeof createConnection;
  connect: typeof createConnection;
  isIP: typeof isIP;
  isIPv4: typeof isIPv4;
  isIPv6: typeof isIPv6;
  Socket: $Node.SocketConstructor;
  BoundSocket: typeof BoundSocket;
  _normalizeArgs: typeof normalizeArgs;
  _setSimultaneousAccepts: typeof _setSimultaneousAccepts;
  getDefaultAutoSelectFamily: typeof getDefaultAutoSelectFamily;
  setDefaultAutoSelectFamily: typeof setDefaultAutoSelectFamily;
  getDefaultAutoSelectFamilyAttemptTimeout: typeof getDefaultAutoSelectFamilyAttemptTimeout;
  setDefaultAutoSelectFamilyAttemptTimeout: typeof setDefaultAutoSelectFamilyAttemptTimeout;
  BlockList: $Node.BlockListConstructor;
  SocketAddress: $Node.SocketAddressConstructor;
  Stream: $Node.SocketConstructor;
}

const netExports: NetModule = {
  _TransferredBoundSocket,
  createServer,
  Server: Server as unknown as $Node.NetServerConstructor,
  createConnection,
  connect: createConnection,
  isIP,
  isIPv4,
  isIPv6,
  Socket: Socket as unknown as $Node.SocketConstructor,
  BoundSocket,
  _normalizeArgs: normalizeArgs,
  _setSimultaneousAccepts,

  getDefaultAutoSelectFamily,
  setDefaultAutoSelectFamily,
  getDefaultAutoSelectFamilyAttemptTimeout,
  setDefaultAutoSelectFamilyAttemptTimeout,

  get BlockList() {
    return lazyBlockList();
  },
  set BlockList(value) {
    Object.defineProperty(netExports, "BlockList", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  },
  get SocketAddress() {
    return (SocketAddress ??= $bindgen(
      "SocketAddress.bind.ts",
      "SocketAddress",
    ) as unknown as $Node.SocketAddressConstructor);
  },
  set SocketAddress(value) {
    Object.defineProperty(netExports, "SocketAddress", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  },
  // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/net.js#L2456
  Stream: Socket as unknown as $Node.SocketConstructor,
};
export default netExports;
