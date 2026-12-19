import { STATUS_CODES } from "node:http";
import type { Area } from "../../src/system";

// Servers of TLS and sockets with a pre-shared key are the engine's. So are the modules named node:_http_*, as the program sees them.
export const compiles = ["node:net", "node:tls", "node:http", "node:https", "node:dns", "node:dns/promises"];

const { HTTPParser, methods, allMethods } = (process as any).binding("http_parser");
export const data = {
  parserConstants: { ...HTTPParser },
  parserMethods: { methods, allMethods },
  statusTexts: STATUS_CODES,
};

type Patch = NonNullable<Area["patches"]>[string][number];
const atEnd = (code: string): Patch => [/$/, `${code.replaceAll("$", "$$$$")}\n`];
const noTracing: Patch = [/require\("internal\/trace_events"\)/g, "{ isCategoryGroupEnabled() {} }"];
const ownParts: Patch = [/require\("node:(_http_\w+)"\)/g, `require("node/$1")`];
const settlers: Patch = [/\$(resolve|reject)PromiseWithFirstResolvingFunctionCallCheck\(promise, /g, "promise.$1("];
const standsFor = (module: string, names: string) =>
  atEnd(names.replace(/\w+/g, name => `$standsFor(${name}, "node:${module}.${name}");`));
/** Bun's own ws and IPC are the engine's, and look for these. */
const forEngine = (name: string, key: string, value: string) =>
  atEnd(`Object.defineProperty(${name}.prototype, Symbol.for("::bunStatic${key}::"), { value: ${value} });`);
/** The engine's node:http2 and ws connect through these, and a program may replace them to restrict that. */
const mirrors = (module: string, ...keys: string[]) =>
  atEnd(`$prelude.mirror(module.exports, "node:${module}", ${JSON.stringify(keys)});`);

export const patches: Area["patches"] = {
  "internal/shared": [["new BuiltinChannel", "$channelOfEngine(name)"]],
  "node:net": [
    noTracing,
    [/const setImmediate = .*/, ""],
    [`require("internal/cluster/isPrimary")`, "{ isPrimary: true }"],
    [`require("node:cluster")`, "undefined"],
    [
      /^function Server\(.*/m,
      `$& if (process.env.NODE_UNIQUE_ID) return $madeByEngine("node:net.Server", arguments, new.target, Server);`,
    ],
    [/\$putByIdDirectPrivate\((\w+), "(\w+)", /g, "($1.$2 = "],
    ["socket.$write(", "socket.writeBuffered("],
    ["Bun.listen(", `require("./handles").listen(`],
    [/\$bindgen\("SocketAddress.*\)/, `$inEngine("node:net.SocketAddress")`],
    standsFor("net", "Socket Server"),
    forEngine("Socket", "Send", `function (keepsOpen) { return require("./handles").sendSocket(this, keepsOpen); }`),
    forEngine("Server", "Send", `function () { return require("./handles").sendServer(this); }`),
    mirrors("net", "connect"),
  ],
  "node:tls": [
    // Bun's process.env has this as its own even when it is not set.
    ["process.env.NODE_TLS_REJECT_UNAUTHORIZED", "$$optionsIn(process.env).NODE_TLS_REJECT_UNAUTHORIZED"],
    [/^function (Server|SNICallback|defaultSessionIdContext)\([^]*?^\}/gm, ""],
    [/^\$toClass\(Server,[^]*?(?=^function createServer)/m, "let Server;"],
    ["new Server(", `new ($inEngine("node:tls.Server"))(`],
    [
      /^function TLSSocket\(.*/m,
      `$& const asked = options ?? (socket && !hasStreamMethods(socket) && socket); if (asked?.isServer || asked?.pskCallback) return require("./handles").endPlainText(socket, () => $madeByEngine("node:tls.TLSSocket", arguments, new.target, TLSSocket));`,
    ],
    [
      "let normal = normalizeConnectArgs(args);",
      `$& if (normal[0].pskCallback) return require("./handles").endPlainText(normal[0].socket, () => $inEngine("node:tls.connect")(...args));`,
    ],
    [/this\.context = newNativeSecureContext.*/, `$& $prelude.crossesAs(this, require("./tls").makeSecureContext);`],
    [/\$ERR_TLS_CERT_ALTNAME_INVALID\(.*\)/, "Object.assign($&, { reason, host: hostname, cert })"],
    [/RegExpPrototypeSymbolReplace\.\$call\((\/.*?\/g?), ([\w()]+), /g, "$2.replace($1, "],
    [/set (DEFAULT_(?:M.._VERSION|ECDH_CURVE))\(value\) \{/g, `$& $prelude.setLater("node:tls", "$1", value);`],
    standsFor("tls", "TLSSocket"),
    atEnd(`$membersOfEngine(tlsExports, "node:tls", { Server });`),
    mirrors("tls", "connect", "createSecureContext"),
  ],
  "node:http": [
    [`require("node:_http_server")`, "{}"],
    ownParts,
    [
      "new Server(",
      `new (require("./servers").serverClass(http_exports, { IncomingMessage, OutgoingMessage }, options))(`,
    ],
    forEngine("Agent", "Agents", `() => [Agent, require("node:https").Agent]`),
    [/^  (WebSocket|CloseEvent|MessageEvent)\b/gm, "get $1() { return globalThis.$1; }"],
    atEnd(
      `$membersOfEngine(http_exports, "node:http", { _connectionListener, Server, ServerResponse, IncomingMessage, OutgoingMessage });`,
    ),
  ],
  "node:https": [
    ownParts,
    [
      /^function Server\([^]*?(?=^function createServer)/m,
      "let Server, serverClassLinked, linkServerClass, materializeServerExport;",
    ],
    ["new Server(", `new ($inEngine("node:https.Server"))(`],
    atEnd(`$membersOfEngine(https, "node:https", { Server });`),
  ],
  "node/_http_server": [
    noTracing,
    ownParts,
    [`process.binding("http_parser")`, `require("./http")`],
    [`require("internal/cluster/isPrimary")`, "{ isPrimary: true }"],
    [`require("node:cluster")`, "undefined"],
    [
      /^function Server\(.*/m,
      `$& if (require("./servers").needsEngine(options)) return $madeByEngine("node:http.Server", arguments, new.target, Server);`,
    ],
    ["Bun.serve(", `new (require("./servers").Listening)(`],
    [/\$(HPE_\w+)\((".*")\)/g, `Object.assign(new Error($2), { code: "$1" })`],
    ["pendingPromise = $newPromise()", "pendingPromise = handle"],
    [/\$resolvePromiseWithFirstResolvingFunctionCallCheck\(pendingPromise.*\)/, "pendingPromise.settle()"],
    [/\$newArrayWithSize\(/g, "new Array("],
    [/\$putByValDirect\((\w+), (\w+), /g, "($1[$2] = "],
    forEngine("Server", "LeaveHttp", "Server.prototype[kLeaveHttp]"),
  ],
  "node/_http_client": [noTracing, ownParts],
  "node/_http_common": [ownParts, [`process.binding("http_parser")`, `require("./http")`]],
  "node/_http_outgoing": [ownParts],
  // Bun's build inlines the enums.
  "internal/http": [
    ownParts,
    [/^export \{/m, "$& NodeHTTPResponseAbortEvent, NodeHTTPBodyReadState, NodeHTTPResponseFlags,"],
  ],
  "internal/dns": [
    settlers,
    ["Bun.dns", "{ ADDRCONFIG: 32, ALL: 16, V4MAPPED: 8 }"],
    [/\$bindgen\("node_util_binding.*\)/, `errno => require("./errors").errnoName(errno)`],
    [`require("internal/util/inspect")`, `require("node:util")`],
  ],
  "node:dns": [mirrors("dns", "lookup")],
  "node:dns/promises": [
    settlers,
    [/\$newPromise\(\)/g, "Promise.withResolvers()"],
    [/return promise;/g, "return promise.promise;"],
  ],
};
