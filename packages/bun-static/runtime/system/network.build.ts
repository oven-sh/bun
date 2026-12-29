import { ClientRequest, IncomingMessage, ServerResponse, STATUS_CODES } from "node:http";
import { Agent, Server } from "node:https";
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
const ofClasses = [TLSSocket, ClientRequest, IncomingMessage, ServerResponse, Agent, Server, Readable].flatMap(C =>
  keysOfChain(C.prototype),
);
/** What other modules take from node:net and node:tls. */
const ofModules = ["Socket", "TLSSocket", "Server", "_normalizeArgs", "isIP", "convertALPNProtocols"];
const methodsOfNetwork = new Set([...ofClasses, ...ofModules].sort());
export const data = {
  methodsOfNetwork: ` ${[...methodsOfNetwork].join(" ")} `,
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
 * The engine's node:http2 cannot take the handle, so it writes to the socket and hears its errors. In Bun the writes of a session
 * raise no EPIPE, and clients know a lost connection by ECONNRESET. The socket keeps its error, since a session hides a reset that
 * nothing listens for.
 */
const ERROR_FOR_HTTP2 = `error => errorsOfHttp2?.has(error) && error.code === "EPIPE" ? new ErrnoException(uv().UV_ECONNRESET, "write") : error`;
/** With TLS over another stream, Bun's session hears the errors of that too. */
const WRITE_FOR_HTTP2 = `(socket, chunk) => {
  const below = socket[kupgraded];
  if (!below || (below instanceof Socket && !below.encrypted)) {
    const unsent = (unsentOfHttp2 ??= new WeakMap()).get(socket);
    if (unsent === undefined || socket._handle?.reader)
      require("./firstSettings").noteOutput(socket, chunk, unsent === undefined);
    unsentOfHttp2.set(socket, (unsent ?? 0) + chunk.length);
  }
  return socket.write(chunk);
}`;
/** Notes the errors that a handle raises while nothing but such a session has written. After any other write, its count is NaN. */
const notesErrorsOfHttp2: Patch[] = [
  [
    "function onWriteComplete(",
    `let unsentOfHttp2, errorsOfHttp2;
    function takeOfHttp2(socket, chunk) {
      const unsent = unsentOfHttp2.get(socket);
      if (unsent === undefined) return false;
      const isAlone = unsent === socket.writableLength;
      return (unsentOfHttp2.set(socket, isAlone ? unsent - chunk.length : NaN), isAlone);
    }
    $&`,
  ],
  ["const status = socket.writeBuffered(", "const isOfHttp2 = !!unsentOfHttp2 && takeOfHttp2(this, chunk); $&"],
  ["writeHandle: socket, writeCallback: callback,", "$& isOfHttp2,"],
  ['new ErrnoException(status, "write", reason);', "$& if (req.isOfHttp2) (errorsOfHttp2 ??= new WeakSet()).add(err);"],
  [
    'uv().UV_EPIPE : status, "write");',
    `$& if (isOfHttp2) {
      (errorsOfHttp2 ??= new WeakSet()).add(err);
      if (require("./firstSettings").takesFailure(socket, callback, err)) return;
    }`,
  ],
];
/** See kStaticNet in net.ts and http2.ts. */
const FOR_TLS = `{
  key: Symbol.for("::bunStaticNet::"),
  kclosed,
  kReadError,
  kSessionAccepted,
  isBusy: socket => socket.writableLength > 0 || socket[kWriteReq] !== undefined || require("./handles").isBusy(socket._handle),
  hasEnded: socket => !!socket[kended] && !socket[kclosed],
  give: (socket, own, engine) => require("./adoption").give(socket._handle, own, engine),
  detach: socket => detachSocket(socket),
  beginHttp2: socket => void ((socket.readableLength || socket.bytesRead) && require("./firstSettings").noteEarlyInput(socket)),
  writeForHttp2: ${WRITE_FOR_HTTP2},
  errorForHttp2: ${ERROR_FOR_HTTP2},
}`;
const LEAVE_HTTP = `function (socket, request) { this[kLeaveHttp]?.(socket, request); if (this[kLeaveHttp] && socket.encrypted && socket._handle) require("./connections").isolateCallbacks(socket); }`;
/** Notes what the objects of MIRRORED in protocol.js begin with. */
const mirrors = (module: string) =>
  atEnd(
    MIRRORED()
      .filter(([path]) => path.split(".")[0] === module)
      .map(([path, keys]) => {
        const o = path.replace(module, "module.exports");
        // $mirror adds that one. A read of an inherited method here would change the predictions for the whole module.
        const own = keys.filter(key => key !== "emit");
        const first = path.includes("globalAgent") ? `...o, ...o._events` : own.map(key => `${key}: o.${key}`);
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
const hooked = (module: string, names: string) =>
  atEnd(names.replace(/\w+/g, name => `$noteHooked("${module}.${name}", ${name});`));
const checksServer: Patch = [/^Server\.prototype\.listen = .*/m, "$& $mirrors?.checkServer(this);"];
/** See NETWORK_SYMBOLS in engine.js. */
const sharedSymbols = (names: string) =>
  names.split(" ").map((name): Patch => [`Symbol("${name}")`, `__annotations.symbol("network", "${name}")`]);
const tierIsRunning: Patch = [/\$newCppFunction\(.*"jsFunctionIsStaticTierRunning".*\)/, "true"];
const agentForAll: Patch = ["globalAgent: new Agent(", "globalAgent: $newForAll(Agent, "];
const serverOfEngine = (module: string, condition = "$isClusterWorker()"): Patch => [
  /^function Server\(.*/m,
  `$& if (${condition}) return $madeByEngine("node:${module}.Server", arguments, new.target, Server);`,
];

export const patches: Area["patches"] = {
  "thirdparty/ws": [
    tierIsRunning,
    [/Bun\.SHA1\.hash\((.*?) \+ GUID, "base64"\)/g, "$sys.framesAcceptValue($1)"],
    [/globalThis\.(?=(set|clear)Timeout)/g, ""],
    // Otherwise each agent of the engine would seem to have its own way to connect.
    [
      "agent[kStaticAgents]?.()",
      `$& ?? ($$extendsOtherVersion(agent, "node:http.Agent") ? $$prelude.engine("agentClasses") : undefined)`,
    ],
    ["value instanceof Blob", "!$$isPlainBytes(value) && $&"],
    [/error\.\$detail/g, `require("./frames").detailOf(error)`],
    ["Buffer.from(crypto.getRandomValues(new Uint8Array(16)).buffer)", `require("node:crypto").randomBytes(16)`],
  ],
  "node:net": [
    noTracing,
    tierIsRunning,
    [/const setImmediate = .*/, ""],
    [`require("internal/cluster/isPrimary")`, "{ isPrimary: true }"],
    [`require("node:cluster")`, "undefined"],
    serverOfEngine("net"),
    [/\$putByIdDirectPrivate\((\w+), "(\w+)", /g, "($1.$2 = "],
    ["socket.$write(", "socket.writeBuffered("],
    ["Bun.listen(", `($$checkOriginal("servers of net", "Bun.listen"), require("./handles")).listen(`],
    [/\$bindgen\("SocketAddress.*\)/, `$inEngine("node:net.SocketAddress")`],
    checksServer,
    acceptsOthers("net.Server.prototype"),
    standsFor("net", "Socket Server"),
    forEngine("Socket", "Send", `function (keepsOpen) { return require("./handles").sendSocket(this, keepsOpen); }`),
    onlyForEngine("Socket", "Net", FOR_TLS),
    ...notesErrorsOfHttp2,
    ["this[kTimeout] = setTimeout(", "if (this._handle?.above === this._handle) this._handle?.noteTimeout(); $&"],
    [
      /^function closeWithTLSSocket\(.*\n.*/m,
      `$& if ($prelude.isHost(tlsSocket)) return require("./adoption").closeWithTLSSocket(self, raw);`,
    ],
    // A server's TLSSocket over a socket of the engine is the engine's, which has private symbols of its own.
    [
      "initAcceptedTLSSocket(this, socket)",
      `$prelude.isHost(socket) ? require("./handles").acceptInEngine(this, socket) : $&`,
    ],
    onlyForEngine("Server", "Send", `function () { return require("./handles").sendServer(this); }`),
    [/^function (setDefaultAutoSelectFamily\w*)\([^]*?Default = value;/gm, `$& $prelude.setLater("net", "$1", value);`],
    acceptsOthers("net.Socket.prototype"),
    // The constructor does not know yet whether a socket is a client.
    [
      'const isTLS = typeof this[bunTlsSymbol] === "function";',
      "$& if ($mirrors && options.fd == null) $mirrors.checkSocket(this); if (isTLS) $mirrors?.checkClient();",
    ],
    accepted("net", "Socket"),
    accepted("net.Server", "Server"),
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
      `if ($prelude.isHost(connectOptions.secureContext?.context)) return $inEngine("node:tls.connect")(connectOptions, normal[1]); $mirrors?.checkSocket(TLSSocket.prototype); $mirrors?.checkClient(); $&`,
    ],
    standsFor("tls", "TLSSocket"),
    atEnd(`$lazyMembers(tlsExports, ["Server"], () => $classOfServers("node:tls.Server", Server));`),
    hooked("tls", "Server"),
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
    hooked("http", "IncomingMessage OutgoingMessage"),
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
      `let made; function makeServer() { require("node/_http_server");\n$&return (linkServerClass(), $leavesTlsServers() || $noteHooked("https.Server", Server), Server); }\n`,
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
    [/^Agent\.prototype\.addRequest = .*/m, "$& $mirrors?.checkAgent(this, req);"],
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
    ["Bun.serve(", `new ($$checkOriginal("servers of http", "Bun.serve"), require("./servers").Listening)(`],
    [/\$(HPE_\w+)\((".*")\)/g, `Object.assign(new Error($2), { code: "$1" })`],
    ["pendingPromise = $newPromise()", "pendingPromise = handle"],
    [/\$resolvePromiseWithFirstResolvingFunctionCallCheck\(pendingPromise.*\)/, "pendingPromise.settle()"],
    [/\$newArrayWithSize\(/g, "new Array("],
    [/\$putByValDirect\((\w+), (\w+), /g, "($1[$2] = "],
    [/defineProperty\(server, "\w+", \{|function assignablePeerMember.*\s*return \{/g, "$& __proto__: null,"],
    checksServer,
    hooked("http", "Server ServerResponse"),
    // An https.Server is no http.Server.
    onlyForEngine(`require("node:events")`, "LeaveHttp", LEAVE_HTTP),
  ],
  "node/http2": [
    ownParts,
    tierIsRunning,
    [/^const \{ \$data \} = .*\n.*/m, ""],
    // It needs the listener even if it has others, since that of pipe() throws the error again.
    [`this[kPush] && this.listenerCount("error") === 0`, "(($&) || H2FrameParser.isCutOff(session, this))"],
    // Without a descriptor it only makes an error that nobody sees.
    [/^function tryClose\(fd\) \{/m, "$& if (fd === undefined) return;"],
    // It is a number by then.
    ["fd instanceof FileHandle", "false"],
    // The first is the server's. A reset behind a GOAWAY is no error, see isEconnresetAfterGoaway.
    [/parser\.forEachStream\(streamCancel\)/, "this[kGoawayCode] === undefined && parser.failCutStreams(), $&"],
    mirrors("http2"),
  ],
  "node/_http_client": [
    noTracing,
    ownParts,
    // The engine counts up, and an agent shares a connection between requests with the same number.
    [/\+\+(?=perRequestCheckServerIdentityIndex)/g, "--"],
    [/^ClientRequest\.prototype\.onSocket = .*/m, "$& $mirrors?.checkRequest(this, socket);"],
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
