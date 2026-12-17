// What the compiler reads in place of src/js/internal/net/symbols.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 aff9f150c6a2fd0b8bf09e4542ff9c4273b5a8937f85814198b4a0814debc2df.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

export default {
  // The tls.Server that accepted this TLSSocket. Cleared by that server's 'connection' listener.
  kAcceptedTLS: Symbol("kAcceptedTLS"),
  kArmHandshakeTimeout: Symbol("kArmHandshakeTimeout"),
  // Set while a socket must receive nothing (an idle socket in an http.Agent
  // pool): the read path destroys the socket instead of delivering the bytes.
  kDestroyOnRead: Symbol("kDestroyOnRead"),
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
  kVerifyError: Symbol("kVerifyError"),
  // net.Socket.prototype method behind the client-side `new tls.TLSSocket(socket)`.
  kUpgradeClientTLS: Symbol("kUpgradeClientTLS"),
  // True on a client-side `new tls.TLSSocket(socket)`. The TLSSocket constructor sets it.
  kStandaloneWrap: Symbol("kStandaloneWrap"),
  // The socket that is pushing what its handle has read, and that chunk, while it does.
  readInProgress: { socket: undefined, chunk: undefined },
  // node:http puts a function here as it loads: whether its responses write to the connection of a socket, past the stream.
  nodeHttp: { ownsConnection: undefined },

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
} as unknown as {
  readonly kAcceptedTLS: unique symbol;
  readonly kArmHandshakeTimeout: unique symbol;
  readonly kDestroyOnRead: unique symbol;
  readonly kSharesWrites: unique symbol;
  readonly kCarriesHttp2: unique symbol;
  readonly kForeignListener: unique symbol;
  readonly kHandleClosed: unique symbol;
  readonly kPreHandshakeWrite: unique symbol;
  readonly kPsk: unique symbol;
  readonly kRealListen: unique symbol;
  readonly kReadStop: unique symbol;
  readonly kSecureConnectDone: unique symbol;
  readonly kSNIError: unique symbol;
  readonly kSNIContexts: unique symbol;
  readonly kVerifyError: unique symbol;
  readonly kUpgradeClientTLS: unique symbol;
  readonly kStandaloneWrap: unique symbol;
  readonly readInProgress: { socket: unknown; chunk: unknown };
  readonly nodeHttp: { ownsConnection: ((socket: $Node.HttpServerSocket) => boolean) | undefined };
  readonly bunTlsSymbol: unique symbol;
  readonly bunSocketServerOptions: unique symbol;
  readonly kNativeSecureContextCtor: unique symbol;
  readonly kUpgradeServerTLS: unique symbol;
  readonly constructors: { Socket: $Node.SocketConstructor | undefined };
  resumeOfSocket: unknown;
};
