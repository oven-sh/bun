import * as b from "../../codegen/bindgen-lib.ts";
import { socketOptions } from "../../codegen/builtins/host/socket-options.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { SecureContext } from "../api/bun/SecureContext.bind.ts";
import { ServerWebSocket } from "../server/server.bind.ts";
import { WebSocket } from "../webcore/WebSocket.bind.ts";

export default b.module({ rustPath: "crate::socket::socket_body" });

const js = { capability: "js", throws: true } as const;
const textIfOpen = b.any.returning("string", "undefined");
const cached = { ...js, getter: textIfOpen, cache: true } as const;
const write = {
  ...js,
  args: { data: b.any, byteOffset: b.any, byteLength: b.any, encoding: b.any },
  returns: b.any.returning("number"),
  length: 3,
} as const;
const end = write;
const buffered = { ...js, args: { data: b.any, encoding: b.any } } as const;
const bufferIfAny = { returns: b.any.returning("Buffer", "undefined"), ...js } as const;
const objectIfAny = { returns: b.any.returning("object", "undefined"), ...js } as const;

/** Members of the trait `TlsHandle`. */
const tlsHandle = {
  alpnProtocol: { ...js, getter: b.any.returning("string", "boolean") },
  disableRenegotiation: {},
  exportKeyingMaterial: { ...bufferIfAny, args: { length: b.any, label: b.any, context: b.any } },
  getCertificate: objectIfAny,
  getCipher: objectIfAny,
  getEphemeralKeyInfo: { returns: b.any.returning("object", "null"), ...js },
  getPeerCertificate: {
    ...js,
    args: { abbreviated: b.any },
    returns: b.any.returning("object", "undefined", "null"),
  },
  getPeerX509Certificate: objectIfAny,
  getServername: { returns: textIfOpen, ...js },
  getSession: bufferIfAny,
  getSharedSigalgs: { returns: b.any.returning("Array", "null", "undefined"), ...js },
  getTLSFinishedMessage: bufferIfAny,
  getTLSPeerFinishedMessage: bufferIfAny,
  getTLSTicket: bufferIfAny,
  getTLSVersion: { returns: b.any.returning("string", "null"), ...js },
  getX509Certificate: objectIfAny,
  isSessionReused: { returns: b.bool },
  renegotiate: js,
  resumeSNI: { args: { context: SecureContext.nullable, isError: b.bool.loose }, capability: "js" },
  setKeyCert: { ...js, args: { context: b.any } },
  setMaxSendFragment: { ...js, args: { size: b.any }, returns: b.any.returning("boolean") },
  setSession: { ...js, args: { session: b.any } },
} as const;
const rustTraits = ["crate::socket::socket_body::TlsHandle"];
/** The order `for-in` shows. */
const byName = <const T extends object>(members: T) =>
  Object.fromEntries(Object.entries(members).sort(([a], [b]) => (a < b ? -1 : 1))) as T;

/** What `Bun.connect()` resolves to and the `open` handler of `Bun.listen()` takes. */
function socket<SSL extends boolean>(ssl: SSL) {
  return b.class({
    rustPath: ssl ? "crate::socket::TLSSocket" : "crate::socket::TCPSocket",
    refCounted: true,
    finalize: true,
    thisValue: "this_value",
    memoryCost: true,
    rustTraits,
    /** `handlers` is shared with the listener and its other sockets. `duplex*` serve a `TLSSocket` over a `Duplex`. */
    internalFields: [
      "handlers",
      "data",
      ...(ssl ? ["duplexOrigin", "duplexOnData", "duplexOnEnd", "duplexOnClose"] : []),
    ],
    proto: {
      ...byName({
        ...tlsHandle,
        authorized: { getter: b.bool, pure: true },
        bytesWritten: { getter: b.f64, pure: true },
        /** Can call the socket's handlers. */
        close: { capability: "js" },
        data: { setter: true, internalField: "data" },
        end,
        fd: { getter: b.any.returning("number"), capability: "heap" },
        flush: { capability: "js" },
        getAuthorizationError: { returns: b.any.returning("Error", "null"), capability: "js" },
        getTypeOfService: { returns: b.i32 },
        /** Node's `handle.hasPendingRead()`: data, a FIN or an error that the loop has not polled for yet. */
        hasPendingRead: { returns: b.bool },
        listener: { getter: b.any.returning("Listener", "undefined"), capability: "heap" },
        localAddress: cached,
        localFamily: { getter: textIfOpen, cache: true, capability: "js" },
        localPort: { getter: b.u16.optional, cache: true },
        pause: { capability: "js" },
        readyState: { getter: b.i32 },
        ref: { rustName: "js_ref" },
        reload: { ...js, args: { options: b.any } },
        remoteAddress: cached,
        remoteFamily: { getter: textIfOpen, cache: true, capability: "js" },
        remotePort: { getter: b.u16.optional },
        resume: { capability: "js" },
        setKeepAlive: {
          ...js,
          args: { enable: b.bool.loose, initialDelay: b.any, interval: b.any, count: b.any },
          length: 2,
          returns: b.bool,
        },
        /** No argument enables it, `undefined` disables it. */
        setNoDelay: { args: { noDelay: b.any.variadic }, returns: b.bool, length: 1 },
        setServername: { ...js, args: { name: b.any } },
        setTypeOfService: { ...js, args: { tos: b.any }, returns: b.i32 },
        setVerifyMode: { ...js, args: { requestCert: b.any, rejectUnauthorized: b.any } },
        shutdown: { ...js, args: { how: b.any } },
        terminate: { capability: "js" },
        timeout: { ...js, args: { seconds: b.any } },
        unref: { rustName: "js_unref" },
        upgradeTLS: { ...js, args: { options: b.any }, returns: b.any.returning("Array", "undefined") },
        write,
        /** Node's `handle.writeQueueSize`, for the `_handle` of a `net.Socket`. */
        writeQueueSize: { ...js, getter: b.f64, enumerable: false },
      }),
      "@@dispose": { ...end, rustName: "end", length: 0 },
      writeBuffered: { ...buffered, returns: b.any.returning("boolean", "number"), privateSymbol: "write" },
      holdLoop: { rustName: "js_ref", privateSymbol: "holdLoop" },
      releaseLoop: { rustName: "js_unref", privateSymbol: "releaseLoop" },
    },
  });
}

export const TCPSocket = socket(false);
export const TLSSocket = socket(true);

export const BunSocket = b.union({ tcp: TCPSocket, tls: TLSSocket });
/** The `_handle` of a `net.Socket`: `new net.Socket({ handle })` keeps any object. */
export const SocketHandle = b.union({ tcp: TCPSocket, tls: TLSSocket, ignored: b.any });

const upgradeOptions = [...socketOptions, table.runs(table.named("isServer", "initialData"))];
const newListOf = (element: table.TableType) => table.instance("Array").holding({ element }).fresh;
/** `upgradeTLS()` for node:tls: `upgrade_tls_impl`. Returns the raw socket and the `TLSSocket`, or undefined for a socket that is detached. */
export const upgradeTLSDeferred = b.fn({
  args: { socket: BunSocket, options: b.any },
  returns: b.any.returning(
    table.union(newListOf(table.union(table.instance("TCPSocket"), table.instance("TLSSocket"))), table.undefined).spec,
  ),
  capability: "js",
  throws: true,
  uses: {
    socket: table.retainedByNativeCode,
    options: upgradeOptions,
  },
});
/** Moves an accepted connection that has not read yet to a `TCPSocket` with the same handlers. Undefined if it is closed, shut down or a Windows named pipe. */
export const removeTLS = b.fn({
  args: { socket: BunSocket },
  returns: b.any.returning(table.union(table.instance("TCPSocket"), table.undefined).spec),
  capability: "js",
});
/**
 * Returns the `TLSSocket` and the listeners for the duplex's `data`, `end` and `close`.
 * The options are those of `upgradeTLSDeferred`. UpgradedDuplex.rs keeps the duplex, calls its `pause`, `resume`, `write` and `end`
 * and reads `_readableState.ended`, `writableEnded` and `destroyed`.
 * Without `halfOpen`, the peer's close_notify closes the `TLSSocket`.
 */
export const upgradeDuplexToTLS = b.fn({
  args: { duplex: b.any, options: b.any, halfOpen: b.bool },
  returns: b.any.returning(
    newListOf(table.union(table.instance("TLSSocket"), table.instance("Array").holding({ element: table.callable })))
      .spec,
  ),
  capability: "js",
  throws: true,
  uses: {
    duplex: [
      ...table.retainedByNativeCode,
      ...["pause", "resume"].map(name =>
        table.memberCalled([name], { times: "PerEvent", this: table.operand("duplex"), args: [], result: "Ignored" }),
      ),
      ...["write", "end"].map(name =>
        table.memberCalled([name], {
          times: "PerEvent",
          this: table.operand("duplex"),
          args: [table.union(table.instance("Buffer"), table.strictNull).fresh],
          result: "Ignored",
        }),
      ),
      table.runsTransitively(table.named("_readableState", "ended", "writableEnded", "destroyed")),
      table.membersOnlyInspected,
    ],
    options: upgradeOptions,
  },
});
export const discardInput = b.fn({ args: { socket: SocketHandle } });
export const releaseHeldFlight = b.fn({ args: { socket: SocketHandle } });
export const checkServerIdentityInHandshake = b.fn({ args: { socket: SocketHandle, inHandshake: b.bool } });
export const firstFlightBeforeFin = b.fn({ args: { socket: SocketHandle } });
export const usePsk = b.fn({ args: { socket: SocketHandle, identityHint: b.string.utf8 }, returns: b.bool });
export const enableTLSCallbacks = b.fn({ args: { socket: SocketHandle, sessions: b.bool, ocsp: b.bool } });
export const enableTLSTrace = b.fn({ args: { socket: SocketHandle } });
export const answerTLSCallback = b.fn({
  args: { socket: SocketHandle, kind: b.i32, data: b.bytes({ from: ["buffer"] }) },
  returns: b.bool,
});
/** How much of `data` was written, or `US_PLAINTEXT_*`. `tlsCallback` says when to write the rest. */
export const writeBypassingTLS = b.fn({
  args: { socket: SocketHandle, data: b.bytes({ from: ["buffer"] }) },
  returns: b.i32,
});
/** Whether a peer whose certificate does not verify is dropped after the handshake. */
export const rejectsUnauthorized = b.fn({ args: { socket: SocketHandle }, returns: b.bool });
export const usesSecureContext = b.fn({ args: { socket: SocketHandle, context: SecureContext }, returns: b.bool });
export const isNamedPipeSocket = b.fn({ args: { socket: SocketHandle }, returns: b.bool });
/** Node's `handle.hasPendingRead()`: data, a FIN or an error that the loop has not polled for yet. */
export const hasPendingRead = b.fn({ args: { socket: SocketHandle }, returns: b.bool });
/** Whether this is `req.socket._handle` of a node:http server, and the connection has not left HTTP. */
export const isOwnedByHTTP = b.fn({ args: { socket: SocketHandle }, returns: b.bool });
export const getBytesRead = b.fn({ args: { socket: SocketHandle }, returns: b.f64 });
/** Gives back what the `data` handler got, which nothing uses any more. The next read may overwrite it. */
export const recycleReadBuffer = b.fn({ capability: "js", args: { socket: SocketHandle, buffer: b.any } });

// `bun:internal-for-testing`
export const createSocketPair = b.fn({ ...js, returns: b.array(b.i32) });
/** `other` is the native handle of a node:http server socket. */
export const AnySocket = b.union({
  tcp: TCPSocket,
  tls: TLSSocket,
  serverWebSocket: ServerWebSocket,
  webSocket: WebSocket,
  other: b.any,
});
export const setSocketOptions = b.fn({ ...js, args: { socket: AnySocket, option: b.i32, size: b.i32 } });
const testing = (name: string) => `crate::socket::socket_body::testing_apis::${name}`;
export const socketFaultInjectionAvailable = b.fn({
  returns: b.bool,
  rustPath: testing("socket_fault_injection_available"),
});
export const namedPipeLiveCount = b.fn({ returns: b.usize, rustPath: testing("named_pipe_live_count") });
export const upgradedDuplexLiveCount = b.fn({ returns: b.usize, rustPath: testing("upgraded_duplex_live_count") });
export const sweepSocketTimers = b.fn({
  ...js,
  args: { count: b.u16.validateInteger() },
  rustPath: testing("sweep_socket_timers"),
});
export const clearSocketFaults = b.fn({ ...js, rustPath: testing("clear_socket_faults") });
/** `socket`, `close` and `shutdown` have no hook in bsd.cpp: a rule for one would never fire. */
export const SocketFaultSyscall = b.enumeration([
  "recv",
  "send",
  "writev",
  "sendmsg",
  "recvmsg",
  "connect",
  "accept",
  "ssl_loop_buffer",
  "poll_start",
  "session_buffer",
  "ssl_write",
  "byte_stream_buffer",
]);
export const SocketFaultAction = b.enumeration(["errno", "short", "zero", "excess", "none"]);
export const SocketFaultErrnoName = b.enumeration([
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EAGAIN",
  "EWOULDBLOCK",
  "EINTR",
  "ENOBUFS",
  "ENOMEM",
  "EBADF",
  "EINVAL",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPROTOTYPE",
  "EMFILE",
  "EPERM",
]);
export const SocketFaultErrno = b.union({ name: SocketFaultErrnoName, code: b.i32 });
const count = b.i32.wrap.emptyStringAsNull;
export const SocketFaultRule = b.dictionary(
  {
    syscall: SocketFaultSyscall,
    action: SocketFaultAction,
    /** `errno` is a macro in C++. */
    errno: { type: SocketFaultErrno.emptyStringAsNull, rustName: "error" },
    bytes: count,
    fd: count,
    after: count,
    repeat: count,
  },
  { reportedAs: "rule" },
);
export const setSocketFault = b.fn({
  ...js,
  args: { rule: SocketFaultRule },
  returns: b.bool,
  rustPath: testing("set_socket_fault"),
});
