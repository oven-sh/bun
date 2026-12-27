import { ClientRequest, STATUS_CODES } from "node:http";
import { Readable } from "node:stream";
import { TLSSocket } from "node:tls";
import { MIRRORED } from "../../src/library";
import type { Area } from "../../src/system";

// The servers of a worker of node:cluster are the engine's. So is node:_http_common, as the program sees it.
export const compiles = ["net", "tls", "_tls_wrap", "http", "https", "dns", "dns/promises"].map(name => `node:${name}`);
export const unshared = ["node:http2", "node:ws", "node:dgram"];

const { HTTPParser, methods, allMethods } = (process as any).binding("http_parser");
const keysOfChain = (o: object): string[] =>
  o === Object.prototype ? [] : [...Object.getOwnPropertyNames(o), ...keysOfChain(Object.getPrototypeOf(o))];
// node:stream adds the operators.
const methodsOfClients = new Set([TLSSocket, ClientRequest, Readable].flatMap(C => keysOfChain(C.prototype)).sort());
export const data = {
  methodsOfClients: ` ${[...methodsOfClients].join(" ")} `,
  parserConstants: { ...HTTPParser },
  parserMethods: { methods, allMethods },
  statusTexts: STATUS_CODES,
};

type Patch = NonNullable<Area["patches"]>[string][number];
const atEnd = (code: string): Patch => [/$/, `${code.replaceAll("$", "$$$$")}\n`];
const noTracing: Patch = [/require\("internal\/trace_events"\)/g, "{ isCategoryGroupEnabled() {} }"];
const ownParts: Patch = [/require\("node:(_http_\w+)"\)/g, `require("node/$1")`];
const settlers: Patch = [/\$(resolve|reject)PromiseWithFirstResolvingFunctionCallCheck\(promise, /g, "promise.$1("];
const withResolvers: Patch[] = [
  settlers,
  [/\$newPromise\(\)/g, "Promise.withResolvers()"],
  [/return promise;/g, "return promise.promise;"],
];
/** A handle takes a read of its "fd" for the program's. */
const ownWaits: Patch[] = [
  [/const wasKeptWaiting = .*/, ""],
  [/wasKeptWaiting\((.*?\._handle)\?\.fd,/g, "$$sys.wasKeptWaiting($1?.channel?.fd ?? -1,"],
];
const standsFor = (module: string, names: string) =>
  atEnd(names.replace(/\w+/g, name => `$standsFor(${name}, "node:${module}.${name}");`));
/** The other direction. See acceptInstances in engine.js. */
const accepted = (module: string, name: string) => atEnd(`$accept("${module}", ${name}.prototype);`);
/** Otherwise a subclass that calls the constructor as a function would lose its options. */
const fillsOtherAgents = (module: string): Patch => [
  "!(this instanceof Agent)",
  `$& && !$$extendsOtherVersion(this, "node:${module}.Agent")`,
];
/** Bun's own ws and IPC are the engine's, and look for these. */
const forEngine = (name: string, key: string, value: string) =>
  atEnd(
    `Object.defineProperty(${name}.prototype, Symbol.for("::bunStatic${key}::"), { __proto__: null, value: ${value} });`,
  );
/** The like for a member that the program does not see, and that a trap of its proxies therefore does not find. */
const onlyForEngine = (name: string, key: string, value: string) =>
  atEnd(`$prelude.showToEngine(${name}.prototype, Symbol.for("::bunStatic${key}::"), ${value});`);
/**
 * The engine's TLS cannot adopt a descriptor, and a half-open one has to go on writing after the socket that it was given has closed.
 * So another socket adopts it, as in adoptServerTLS, and TLS runs over that.
 */
const CARRY_TLS = `function (secure, onReadError) {
  const isAdoptable = !(this.encrypted || this.destroyed || this[kclosed] || !this._handle || this.writableLength);
  // A client does not hear of an end that came before it.
  if (!secure.allowHalfOpen || (this[kended] && !secure.isServer)) return void (isAdoptable && require("./transports").link(secure, this, Socket));
  if (!isAdoptable) return this.once(kReadError, onReadError);
  const carrier = new Socket({ allowHalfOpen: true });
  [carrier.connecting, carrier[kupgraded], carrier._parent] = [true, this, this];
  destroyWhenUpgradedCloses(carrier, this);
  require("./transports").link(secure, carrier, Socket);
  // The engine reads this, and would send no close_notify to a peer that has ended its output.
  Object.defineProperty(carrier._readableState, "ended", { __proto__: null, value: false });
  // See endsWithoutError.
  if (this[kHandleClosed]) carrier[kHandleClosed] = noop;
  // It is no error if close_notify is all that cannot be written.
  let unsent = 0, isShutDown = false;
  const { write, _destroy } = carrier;
  const onWritten = error => void (error || unsent--);
  carrier.write = bytes => write.call(carrier, bytes, isShutDown || (secure._secureEstablished && secure._writableState.finalCalled) ? noop : (unsent++, onWritten));
  carrier._destroy = (error, done) => _destroy.call(carrier, error?.syscall === "write" && !unsent ? null : error, done);
  const pass = bytes => carrier.push(bytes);
  const close = (handle, error) => {
    // It is no end of the input if the program has closed the socket below, and a reset behind close_notify is no error.
    if ((this._handle && this.destroyed) || (error && !carrier[kended] && secure._readableState.ended)) carrier.destroy();
    // As in onReadEnd, a reset that nothing listens for is no error, unless it cuts off a write or a client's handshake.
    if (error && !secure.listenerCount("error")) {
      if (secure._readableState.ended) (secure.writableFinished && !unsent ? carrier : secure).destroy();
      else if (secure._secureEstablished ? !unsent : secure.isServer) carrier.destroy();
    }
    AcceptedHandlers.close(handle, error);
  };
  const adopt = () => {
    if (carrier.destroyed) return;
    if (this.writableLength && this.writable) return this.write("", () => process.nextTick(adopt));
    (this.pause().read(this.readableLength), this.off("data", pass).resume());
    const pair = !this.destroyed && require("./handles").handOver(this._handle, carrier, { ...AcceptedHandlers, close });
    if (!pair) return carrier.destroy();
    [pair[0][kAdoptedTLSRaw], carrier._handle] = [carrier, pair[1]];
    const shutDown = () => void ((isShutDown = true), secure._handle?.shutdown());
    pair[0].shutdown = () => (secure._secureEstablished ? require("./transports").endCarried(carrier, shutDown) : pair[1].shutdown());
    secure.once("end", () => carrier[kCloseRawConnection]());
    onUpgradedConnect(carrier, this);
    if (this[kended]) finishSocketEnd(carrier);
    if (this[kUserUnrefed]) carrier.unref();
  };
  this.on("data", pass);
  this.connecting ? this.once("connect", () => process.nextTick(adopt)) : process.nextTick(adopt);
  // A handshake cannot go on after the end. A client has its own error for that.
  if (secure.isServer) carrier.once("end", () => void (secure._secureEstablished || secure.writableEnded || carrier.destroy()));
  // After a failed write, it does not wait until its input has been read.
  return carrier.once("close", hadError => (hadError || unsent) && secure.bytesWritten && secure.destroy());
}`;
const LEAVE_HTTP = `function (socket, request) { this[kLeaveHttp]?.(socket, request); if (this[kLeaveHttp] && socket.encrypted && socket._handle) require("./connections").isolateCallbacks(socket); }`;
/** Until they are aborted, the responses that wait would take more output. */
const CLOSE_IF_OVERLOADED = `if (state.outgoing.length && require("./connections").isQueueOverloaded(state)) socket.destroy(), process.nextTick(abortOutgoing, state.outgoing);`;
/** Notes what the objects of MIRRORED in protocol.js begin with. */
const mirrors = (module: string) =>
  atEnd(
    MIRRORED()
      .filter(([path]) => path.split(".")[0] === module)
      .map(([path, keys]) => {
        const o = path.replace(module, "module.exports");
        // $mirror adds that one. A read of an inherited method here would change the predictions for the whole module.
        const own = keys.filter(key => key !== "emit");
        const first = path.includes("globalAgent") ? `...o` : own.map(key => `${key}: o.${key}`);
        return `{ const o = ${o}; $mirror("${path}", o, "${keys}", { ${first} }, () => require("./mirrors")); }`;
      })
      .join(""),
  );
/** What replaces a method gets the objects of both tiers, but only has the original of its own. */
const acceptsOthers = (path: string): Patch => [
  new RegExp(
    `^(?:${path.split(".")[1]}\\.prototype\\.\\w+ = )${path.startsWith("https") ? "?" : ""}function (${new Map(MIRRORED()).get(path)!.join("|")})\\(.*`,
    "gm",
  ),
  `$& const theirs = $mirrors?.otherMethodFor("${path}", "$1", this); if (theirs) return theirs.apply(this, arguments);`,
];
/** See NETWORK_SYMBOLS in engine.js. */
const sharedSymbols = (names: string) =>
  names.split(" ").map((name): Patch => [`Symbol("${name}")`, `__annotations.symbol("network", "${name}")`]);
const agentForAll: Patch = ["globalAgent: new Agent(", "globalAgent: $newForAll(Agent, "];
const serverOfEngine = (module: string, condition = "$isClusterWorker()"): Patch => [
  /^function Server\(.*/m,
  `$& if (${condition}) return $madeByEngine("node:${module}.Server", arguments, new.target, Server);`,
];

export const patches: Area["patches"] = {
  "thirdparty/ws": [
    [/Bun\.SHA1\.hash\((.*?) \+ GUID, "base64"\)/g, "$sys.framesAcceptValue($1)"],
    [/globalThis\.(?=(set|clear)Timeout)/g, ""],
    ["value instanceof Blob", "!$$isPlainBytes(value) && $&"],
    [/error\.\$detail/g, `require("./frames").detailOf(error)`],
    ["Buffer.from(crypto.getRandomValues(new Uint8Array(16)).buffer)", `require("node:crypto").randomBytes(16)`],
  ],
  "node:net": [
    noTracing,
    ...ownWaits,
    [/const setImmediate = .*/, ""],
    [`require("internal/cluster/isPrimary")`, "{ isPrimary: true }"],
    [`require("node:cluster")`, "undefined"],
    serverOfEngine("net"),
    [/\$putByIdDirectPrivate\((\w+), "(\w+)", /g, "($1.$2 = "],
    ["socket.$write(", "socket.writeBuffered("],
    ["Bun.listen(", `require("./handles").listen(`],
    [/\$bindgen\("SocketAddress.*\)/, `$inEngine("node:net.SocketAddress")`],
    acceptsOthers("net.Server.prototype"),
    standsFor("net", "Socket Server"),
    forEngine("Socket", "Send", `function (keepsOpen) { return require("./handles").sendSocket(this, keepsOpen); }`),
    onlyForEngine("Socket", "CarryTLS", CARRY_TLS),
    [/^Socket\.prototype\.end = .*/m, `$& if ($defersEndOfSocket?.(this, data, encoding, callback)) return this;`],
    [/^Socket\.prototype\._destroy = [^]*?\) \{$/m, `$& $beforeCloseOfSocket?.(this, err);`],
    onlyForEngine("Server", "Send", `function () { return require("./handles").sendServer(this); }`),
    [/^function (setDefaultAutoSelectFamily\w*)\([^]*?Default = value;/gm, `$& $prelude.setLater("net", "$1", value);`],
    acceptsOthers("net.Socket.prototype"),
    // The constructor does not know yet whether a socket is a client.
    ['const isTLS = typeof this[bunTlsSymbol] === "function";', "$& if (isTLS) $mirrors?.checkClient();"],
    accepted("net", "Socket"),
    mirrors("net"),
  ],
  // An import is put off until its first use, when the program may have replaced that function.
  "node:_tls_wrap": [
    [/^  connect\b/m, '$&: $prelude.isImported("_tls_wrap") ? $firstMembers("tls").connect : connect'],
  ],
  "node:tls": [
    // Bun's process.env has this as its own even when it is not set.
    [
      "process.env.NODE_TLS_REJECT_UNAUTHORIZED",
      `(process.env !== $$firstEnv || Object.hasOwn(process.env, "NODE_TLS_REJECT_UNAUTHORIZED") ? $& : undefined)`,
    ],
    [/Bun\.CryptoHasher\.hash\(("sha1"), (.*), ("hex")\)/, `$$sys.digestOf($$sys.digestNamed($1), $2).toString($3)`],
    serverOfEngine("tls", "$leavesTlsServers()"),
    // Only the engine can take over a socket that it has accepted.
    [
      /^function TLSSocket\(.*/m,
      `$& if (options?.isServer && $prelude.isHost(socket) && socket._handle) return $madeByEngine("node:tls.TLSSocket", arguments, new.target, TLSSocket); if ($sharesObjects() && options?.isServer) return require("./handles").endPlainText(socket, () => $madeByEngine("node:tls.TLSSocket", arguments, new.target, TLSSocket));`,
    ],
    [/this\.context = newNativeSecureContext.*/, `$& $prelude.crossesAs(this, require("./tls").makeSecureContext);`],
    [/RegExpPrototypeSymbolReplace\.\$call\((\/.*?\/g?), ([\w()]+), /g, "$2.replace($1, "],
    [/set (DEFAULT_(?:M.._VERSION|ECDH_CURVE))\(value\) \{/g, `$& $prelude.setLater("tls", "$1", value);`],
    // Only the engine can use a context that it has made.
    [
      /^  const \w+ = new TLSSocket\((?=.*connectOptions)/m,
      `if ($prelude.isHost(connectOptions.secureContext?.context)) return $inEngine("node:tls.connect")(connectOptions, normal[1]); $mirrors?.checkClient(); $&`,
    ],
    standsFor("tls", "TLSSocket"),
    atEnd(`$lazyMembers(tlsExports, ["Server"], () => $classOfServers("node:tls.Server", Server));`),
    accepted("tls", "TLSSocket"),
    mirrors("tls"),
  ],
  "node:http": [
    [`require("node:_http_server")`, "{}"],
    // For its warning, which the prelude's only gives with the first line of the log.
    [`require("node:util").debuglog(`, `$inEngine("node:util.debuglog")(`],
    ownParts,
    ["new Server(", `new (require("./servers").serverClass(options))(`],
    ["parsers.max = max;", `parsers.max = max; $prelude.callLater("node:http", "setMaxIdleHTTPParsers", max);`],
    forEngine("Agent", "Agents", `() => [Agent, require("node:https").Agent]`),
    [
      /^  (WebSocket|CloseEvent|MessageEvent)\b/gm,
      'get $1() { return globalThis.$1; }, set $1(value) { Object.defineProperty(this, "$1", { value, writable: true }); }',
    ],
    atEnd(
      `const messages = { IncomingMessage, OutgoingMessage };
      $lazyMembers(http_exports, Object.keys(messages), key => $classOfServers("node:http." + key, messages[key]));
      $lazyMembers(http_exports, ["_connectionListener", "Server", "ServerResponse"], key => require("./servers").memberOfHttp(key));`,
    ),
    accepted("http", "ClientRequest"),
    mirrors("http"),
  ],
  "node:https": [
    ownParts,
    agentForAll,
    fillsOtherAgents("https"),
    serverOfEngine("https", `require("./servers").needsEngine(options)`),
    // A client does not load the servers.
    [
      /^function Server\([^]*?(?=^function createServer)/m,
      `let made; function makeServer() { require("node/_http_server");\n$&return (linkServerClass(), Server); }\n`,
    ],
    ["new Server(options, requestListener);\n}", "new (serverClass())(options, requestListener);\n}"],
    [/^  get Server\(\)[^]*?(?=^  createServer)/m, "Server: undefined,\n"],
    atEnd(
      `const serverClass = () => (made ??= $classOfServers("node:https.Server", makeServer()));
      $lazyMembers(https, ["Server"], serverClass);`,
    ),
    acceptsOthers("https.Agent.prototype"),
    accepted("https", "Agent"),
    mirrors("https"),
  ],
  "node/_http_agent": [
    [/\.\.\.this\.options\b/g, "...($mirrors ? $mirrors.toSpread(this.options) : this.options)"],
    agentForAll,
    fillsOtherAgents("http"),
    acceptsOthers("_http_agent.Agent.prototype"),
    accepted("_http_agent", "Agent"),
    mirrors("_http_agent"),
  ],
  "node/_http_server": [
    noTracing,
    ownParts,
    [`process.binding("http_parser")`, `require("./http")`],
    [`require("internal/cluster/isPrimary")`, "{ isPrimary: true }"],
    [`require("node:cluster")`, "undefined"],
    serverOfEngine("http", `require("./servers").needsEngine(options)`),
    ["Bun.serve(", `new (require("./servers").Listening)(`],
    [/\$(HPE_\w+)\((".*")\)/g, `Object.assign(new Error($2), { code: "$1" })`],
    ["pendingPromise = $newPromise()", "pendingPromise = handle"],
    [/\$resolvePromiseWithFirstResolvingFunctionCallCheck\(pendingPromise.*\)/, "pendingPromise.settle()"],
    [/\$newArrayWithSize\(/g, "new Array("],
    [/\$putByValDirect\((\w+), (\w+), /g, "($1[$2] = "],
    [/defineProperty\(server, "\w+", \{|function assignablePeerMember.*\s*return \{/g, "$& __proto__: null,"],
    // A handle takes a read of its "fd" for the program's, and is then never reset.
    ["socket._handle?.fd >= 0", "(socket._handle?.channel ?? socket._handle)?.fd >= 0"],
    [/^function parserOnIncoming\(.*/m, `$&${CLOSE_IF_OVERLOADED}`],
    // Connections with the native parser also get here, and have no "sheddings".
    ["state.outgoingData += delta;", `$& if (delta > 0 && state.sheddings !== undefined) ${CLOSE_IF_OVERLOADED}`],
    // An https.Server is no http.Server.
    onlyForEngine(`require("node:events")`, "LeaveHttp", LEAVE_HTTP),
  ],
  "node/http2": [
    ownParts,
    ...ownWaits,
    [/^const \{ \$data \} = .*\n.*/m, ""],
    // Without a descriptor it only makes an error that nobody sees.
    [/^function tryClose\(fd\) \{/m, "$& if (fd === undefined) return;"],
    // It is a number by then.
    ["fd instanceof FileHandle", "false"],
    mirrors("http2"),
  ],
  "node/_http_client": [
    noTracing,
    ownParts,
    // The engine counts up, and an agent shares a connection between requests with the same number.
    [/\+\+(?=perRequestCheckServerIdentityIndex)/g, "--"],
    acceptsOthers("http.ClientRequest.prototype"),
  ],
  "node/_http_common": [
    ownParts,
    // The build may load this module.
    [/^const insecureHTTPParser = .*/m, "let insecureHTTPParser;"],
    [/^function isLenient\(.*/m, `$& insecureHTTPParser ??= $sys.startupOptions().includes("--insecure-http-parser");`],
    [`process.binding("http_parser")`, `require("./http")`],
  ],
  "node/_http_outgoing": [ownParts],
  "internal/net/symbols": sharedSymbols("kDestroyOnRead"),
  // Bun's build inlines the enums.
  "internal/http": [
    ownParts,
    ...sharedSymbols("kPerRequestCheckServerIdentity kProxyConfig kWaitForProxyTunnel"),
    [/^export \{/m, "$& NodeHTTPResponseAbortEvent, NodeHTTPBodyReadState, NodeHTTPResponseFlags,"],
  ],
  "internal/dns": [
    settlers,
    ["Bun.dns", "{ ADDRCONFIG: 32, ALL: 16, V4MAPPED: 8 }"],
    // Any connection needs this module, but not its queries.
    [
      /\$bindgen\("(dns_internals.bind.ts)", "(ChannelWrap|globalChannel|getnameinfo)"\)/g,
      `function (...args) {
        const f = $$optional("./resolvers")?.$2 ?? $$engineNative("$1:$2");
        return new.target ? new f(...args) : f(...args);
      }`,
    ],
    [/\$bindgen\("node_util_binding.*\)/, `errno => require("./errors").errnoName(errno)`],
    [`require("internal/util/inspect")`, `require("node:util")`],
  ],
  "node/dgram": [
    ...withResolvers,
    [`require("internal/cluster/isPrimary")`, "{ isPrimary: true }"],
    [/\$putByIdDirectPrivate\(udpOptions.*/, ";"],
    [/\$bindgen\(.*"ecanceledErrorCode"\)/, "-125"],
    ["Bun.udpSocket(", `require("./datagrams").udpSocket(`],
    standsFor("dgram", "Socket"),
    mirrors("dgram"),
    forEngine(
      "Socket",
      "Send",
      `function () { return require("./datagrams").send(this[kStateSymbol].handle, this.type); }`,
    ),
  ],
  "node:dns": [mirrors("dns")],
  "node:dns/promises": [...withResolvers, mirrors("dns/promises")],
};
