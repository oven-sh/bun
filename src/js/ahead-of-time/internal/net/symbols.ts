// What the compiler reads in place of src/js/internal/net/symbols.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 cfcf561bb5852a9e24625357d1207178c2f2da642b33937bdba89d601bc881a5.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

export default {
  // The tls.Server that accepted this TLSSocket. Cleared by that server's 'connection' listener.
  kAcceptedTLS: Symbol("kAcceptedTLS"),
  // On the handle of the net.Socket that a TLS server emits as 'connection'.
  kAcceptedTLSSocket: Symbol("kAcceptedTLSSocket"),
  kArmHandshakeTimeout: Symbol("kArmHandshakeTimeout"),
  // On node:http's TLS listener: the server names that select its default context.
  kDefaultContextNames: Symbol("kDefaultContextNames"),
  // On the listener of listen({ tls }), and on the TLSSockets it accepts.
  kListenVerifyMode: Symbol("kListenVerifyMode"),
  // net.BoundSocket.prototype method: gives up its handle.
  kBoundSocketConsume: Symbol("kBoundSocketConsume"),
  // Set while a socket must receive nothing (an idle socket in an http.Agent
  // pool): the read path destroys the socket instead of delivering the bytes.
  kDestroyOnRead: Symbol("kDestroyOnRead"),
  // The `enableTrace` option, on a tls.Server or a TLSSocket.
  kEnableTrace: Symbol("kEnableTrace"),
  // True on a TLSSocket whose connection node:http's responses write to as well. They would overtake a write that waits in the stream's buffer.
  kSharesWrites: Symbol("kSharesWrites"),
  // True on a socket whose connection an http2 session writes its frames to.
  kCarriesHttp2: Symbol("kCarriesHttp2"),
  // net.Server.prototype method. node:http calls it on its own server, whose connections uWS accepts.
  kForeignListener: Symbol("kForeignListener"),
  // A function that node:http puts on a socket it handed to 'connect' or 'upgrade'. net.Socket calls it when the connection has closed.
  kHandleClosed: Symbol("kHandleClosed"),
  kPreHandshakeWrite: Symbol("kPreHandshakeWrite"),
  // What readPskOptions() of internal/tls answered, on a TLSSocket and on the options of a listener.
  kPsk: Symbol("kPsk"),
  // http.Server.prototype method that starts the native server. process.send() asks a net.Server for it, and that loads none of node:http.
  kRealListen: Symbol("kRealListen"),
  // net.Socket.prototype method for child_process: Node's handle.readStop().
  kReadStop: Symbol("kReadStop"),
  // Internal handshake-settled signal: server-side sockets emit no user
  // 'secureConnect' (node parity), so internal deferrals park on this instead.
  kSecureConnectDone: Symbol("kSecureConnectDone"),
  // The error of an SNICallback, on the socket whose handshake it aborted, for 'tlsClientError'.
  kSNIError: Symbol("kSNIError"),
  // tls.Server's addContext() map of hostname to SecureContext. https.Server adds the entries to its own listener.
  kSNIContexts: Symbol("kSNIContexts"),
  // http.Server.prototype method: the tls.Server that holds its TLS options, if any.
  kInnerTLSServer: Symbol("kInnerTLSServer"),
  // The server's own 'connection' listener.
  kOwnListener: Symbol("kOwnListener"),
  // A function on a 'connection' socket that did not reach that listener at once. The listener calls it.
  kResumeHandshake: Symbol("kResumeHandshake"),
  kVerifyError: Symbol("kVerifyError"),
  // net.Socket.prototype method behind the client-side `new tls.TLSSocket(socket)`.
  kUpgradeClientTLS: Symbol("kUpgradeClientTLS"),
  // True on a client-side `new tls.TLSSocket(socket)`. The TLSSocket constructor sets it.
  kStandaloneWrap: Symbol("kStandaloneWrap"),
  // The socket that is pushing what its handle has read, and that chunk, while it does.
  readInProgress: { socket: undefined, chunk: undefined },

  // Registered symbols: other modules name them by their keys. `bun run` asks the registry for one where a module spells it, and a test that has
  // replaced Symbol.for hears that: in such a run the modules ask there too, and nothing is asked here.
  bunTlsSymbol: CAN_REPLACE_BUILT_IN_FUNCTIONS ? undefined : Symbol.for("::buntls::"),
  bunSocketServerOptions: CAN_REPLACE_BUILT_IN_FUNCTIONS ? undefined : Symbol.for("::bunnetserveroptions::"),
  // On a tls.TLSSocket and a tls.Server: the constructor of the native SecureContext.
  kNativeSecureContextCtor: CAN_REPLACE_BUILT_IN_FUNCTIONS
    ? undefined
    : Symbol.for("::buntlsnativesecurecontextctor::"),
  // net.Socket.prototype method behind the server-side `new tls.TLSSocket(socket, { isServer: true })`.
  kUpgradeServerTLS: CAN_REPLACE_BUILT_IN_FUNCTIONS ? undefined : Symbol.for("::bunUpgradeServerTLS::"),

  constructors: { Socket: undefined },
  resumeOfSocket: undefined,
  // Set by node:tls, so a program that never loads node:tls leaves out the helpers node:net only needs for TLS sockets.
  tlsHelpers: undefined,
} as unknown as {
  readonly kAcceptedTLS: unique symbol;
  readonly kAcceptedTLSSocket: unique symbol;
  readonly kDefaultContextNames: unique symbol;
  readonly kListenVerifyMode: unique symbol;
  readonly kArmHandshakeTimeout: unique symbol;
  readonly kBoundSocketConsume: unique symbol;
  readonly kDestroyOnRead: unique symbol;
  readonly kSharesWrites: unique symbol;
  readonly kCarriesHttp2: unique symbol;
  readonly kForeignListener: unique symbol;
  readonly kHandleClosed: unique symbol;
  readonly kPreHandshakeWrite: unique symbol;
  readonly kEnableTrace: unique symbol;
  readonly kPsk: unique symbol;
  readonly kRealListen: unique symbol;
  readonly kReadStop: unique symbol;
  readonly kSecureConnectDone: unique symbol;
  readonly kSNIError: unique symbol;
  readonly kSNIContexts: unique symbol;
  readonly kInnerTLSServer: unique symbol;
  readonly kOwnListener: unique symbol;
  readonly kResumeHandshake: unique symbol;
  readonly kVerifyError: unique symbol;
  readonly kUpgradeClientTLS: unique symbol;
  readonly kStandaloneWrap: unique symbol;
  readonly readInProgress: { socket: unknown; chunk: unknown };
  readonly bunTlsSymbol: unique symbol;
  readonly bunSocketServerOptions: unique symbol;
  readonly kNativeSecureContextCtor: unique symbol;
  readonly kUpgradeServerTLS: unique symbol;
  readonly constructors: { Socket: $Node.SocketConstructor | undefined };
  resumeOfSocket: unknown;
  tlsHelpers:
    | (Pick<
        $BunModules["internal/tls"],
        | "applyAssignedVerifyMode"
        | "askPskCallback"
        | "getSessionForReuse"
        | "hasStreamMethods"
        | "isValidPskIdentityHint"
        | "requestClientCertificate"
        | "tlsHandshakeError"
        | "wrapSessionState"
      > & {
        callbacks(): typeof import("internal/tls_callbacks").default;
        acceptedTransport(): typeof import("internal/net/accepted_transport").default;
      })
    | undefined;
};
