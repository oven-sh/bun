// The rows of ./fresh-results.ts that no call written from the table's own types reaches. `calls`: the statements of an async function; the last line is the expression whose value is
// judged. An `import { a } from "b";` line loads a module. `notCalled`: why a row is not called at all.
const temporary =
  'import { mkdtempSync } from "node:fs";\nimport { tmpdir } from "node:os";\nconst folder = mkdtempSync(tmpdir() + "/fresh-results-");';
const served = 'const server = Bun.serve({ port: 0, fetch: () => new Response("[1.5]") });';

const internals = 'import { privateGlobalFunctions } from "bun:internal-for-testing";';

// The form makes a File of the Blob at the first read.
const form = 'const form = new FormData();\nform.append("text", "a");\nform.append("file", new Blob(["bytes"]));';
const cookies = 'const cookies = new Bun.CookieMap("first=1");\ncookies.set("second", "2");\ncookies.delete("first");';

/** What a handler of a server is handed. `more` are options of the server, `asked` is what the client does with `server`. */
const handedToServer = (more: string, asked: string, start = "Bun.serve") => [
  "const { promise, resolve } = Promise.withResolvers();",
  `const server = ${start}({ port: 0, fetch: () => new Response("x"), ${more} });`,
  asked,
  "const handed = await promise;",
  "await server.stop(true);",
  "handed",
];
const reloaded =
  'const first = Bun.serve({ port: 0, fetch: () => new Response("x") });\nconst reload = options => (first.reload(options), first);';
const requestHandler = 'fetch: request => (resolve(request), new Response("x"))';
const routeHandler = 'routes: { "/:name": request => (resolve(request), new Response("x")) }';
const get = 'await fetch(new URL("/a", server.url));';
const upgrades = "fetch: (request, server) => void server.upgrade(request)";
const dials = (then: string) => `const client = new WebSocket(server.url.href.replace("http", "ws"));\n${then}`;
const closes = "promise.then(() => client.close());";
const says = (binaryType: string) =>
  handedToServer(
    `${upgrades}, websocket: { binaryType: "${binaryType}", message: (socket, message) => resolve(message) }`,
    dials(`client.onopen = () => client.send(new Uint8Array([1, 2]));\n${closes}`),
  ).join("\n");

/** What a handler of a socket is handed. */
const handedToSocket = (side: "listen" | "connect", handler: string, binaryType = "buffer") =>
  [
    "const { promise, resolve } = Promise.withResolvers();",
    'const quiet = { data() {}, open(socket) {\n  socket.write("a");\n}, close() {}, error() {} };',
    `const loud = { ...quiet, binaryType: "${binaryType}", ${handler} };`,
    `const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: ${side === "listen" ? "loud" : "quiet"} });`,
    `const socket = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: ${side === "connect" ? "loud" : "quiet"} });`,
    "const handed = await promise;",
    "socket.end();",
    "listener.stop(true);",
    "handed",
  ].join("\n");
/** What the `data` handler of a datagram socket is handed. */
const handedDatagram = (binaryType: string) =>
  [
    "const { promise, resolve } = Promise.withResolvers();",
    `const handlers = { data: (socket, data) => resolve(data) };`,
    `const socket = await Bun.udpSocket({ hostname: "127.0.0.1", binaryType: "${binaryType}", socket: handlers });`,
    'socket.send("a", socket.port, "127.0.0.1");',
    "const handed = await promise;",
    "socket.close();",
    "handed",
  ].join("\n");
const opened = 'open(socket) {\n  socket.write("a");\n  resolve(socket);\n}';
const told = "data: (socket, data) => resolve(data)";

// A server with `development: true` is of the class of a server without it in a build without assertions.
const ofServers = (member: string, classes: string, text: string[]) =>
  Object.fromEntries([`%HTTPServer%.prototype.${member} > ${classes}`].map(key => [key, text]));

const stats = (bigint: boolean) =>
  `import { statSync } from "node:fs";\nconst stats = statSync(".", { bigint: ${bigint} });`;
const callsOfFileSystem: Record<string, string[]> = {
  statSync: ['import { statSync } from "node:fs";\nstatSync(".")', `${stats(false)}\nstats`, `${stats(true)}\nstats`],
  lstatSync: [
    'import { lstatSync } from "node:fs";\nlstatSync(".")',
    'import { lstatSync } from "node:fs";\nlstatSync(".", { bigint: true })',
  ],
  readdirSync: [
    'import { readdirSync } from "node:fs";\nreaddirSync("/")',
    'import { readdirSync } from "node:fs";\nreaddirSync("/", { withFileTypes: true })',
  ],
  fstatSync: [
    'import { fstatSync } from "node:fs";\nfstatSync(0)',
    'import { fstatSync } from "node:fs";\nfstatSync(0, { bigint: true })',
  ],
};
const observed = [
  "const { promise, resolve } = Promise.withResolvers();",
  "const observer = new PerformanceObserver(list => (observer.disconnect(), resolve(list)));",
  'observer.observe({ entryTypes: ["mark"] });',
  'performance.mark("fresh-results");',
  "const list = await promise;",
].join("\n");
const ofJSC = (name: string, operands = "") => [`import { ${name} } from "bun:jsc";\n${name}(${operands})`];

const histograms =
  'import { createHistogram } from "node:perf_hooks";\nconst histogram = createHistogram(), other = createHistogram();\nfor (const value of [1, 2, 3, 40]) histogram.record(value), other.record(value + 1);';
// node:perf_hooks puts another function in its place.
Object.assign(globalThis, { nativePerformanceToJSON: Performance.prototype.toJSON });

export const calls: Record<string, string[]> = {
  // The rows under the names of the classes are the constructors'. What native code makes is judged under the methods of the binding, as node:fs hands it on.
  "%Stats%": [`${stats(false)}\nnew stats.constructor(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14)`],
  "%BigIntStats%": [
    `${stats(true)}\nnew stats.constructor(1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n, 14n)`,
  ],
  // Only the node:fs of a compiled program holds the functions. A function and the method of its name make what they answer in the same code (node_fs.rs).
  ...Object.fromEntries(
    Object.entries(callsOfFileSystem).flatMap(([name, texts]) => [
      [`%NodeJSFS%.prototype.${name}`, texts],
      [`native:Bindgen:node_fs_binding.bind.ts:${name}`, texts],
    ]),
  ),
  // With an options object the Buffer may lie over the view under `buffer`. Only the function has a row for a call without one.
  "native:Bindgen:node_fs_binding.bind.ts:readFileSync": [
    'import { readFileSync } from "node:fs";\nreadFileSync("/etc/hostname")',
  ],
  "%NodeJSFS%.prototype.realpathSync": ['import { realpathSync } from "node:fs";\nrealpathSync("/", "buffer")'],
  ...Object.fromEntries(
    ["atime", "birthtime", "ctime", "mtime"].flatMap(name => [
      [`%Stats%.prototype.${name} > Date`, [`${stats(false)}\nconst date = stats.${name};\ndate`]],
      [`%BigIntStats%.prototype.${name} > Date`, [`${stats(true)}\nconst date = stats.${name};\ndate`]],
      [
        `%Stats%.prototype.${name}Instant > TemporalInstant`,
        [`${stats(false)}\nconst instant = stats.${name}Instant;\ninstant`],
      ],
      [
        `%BigIntStats%.prototype.${name}Instant > TemporalInstant`,
        [`${stats(true)}\nconst instant = stats.${name}Instant;\ninstant`],
      ],
    ]),
  ),
  "%Dirent%": ['import { Dirent } from "node:fs";\nnew Dirent("name", 1, "/path")'],
  "PerformanceObserver > PerformanceObserverEntryList": [`${observed}\nlist`],
  "PerformanceObserverEntryList.prototype.getEntries": [`${observed}\nlist.getEntries()`],
  "PerformanceObserverEntryList.prototype.getEntriesByName": [`${observed}\nlist.getEntriesByName("fresh-results")`],
  "PerformanceObserverEntryList.prototype.getEntriesByType": [`${observed}\nlist.getEntriesByType("mark")`],
  "PerformanceObserver.prototype.takeRecords": [
    'const observer = new PerformanceObserver(() => {});\nobserver.observe({ entryTypes: ["mark"] });\nobserver.takeRecords()',
  ],
  // A mark and a measure have a toJSON() of their own.
  "PerformanceEntry.prototype.toJSON": ['PerformanceEntry.prototype.toJSON.call(performance.mark("fresh-results"))'],
  "%IntlSegmentIterator%.prototype.next > ": [
    'const step = new Intl.Segmenter("en").segment("ab")[Symbol.iterator]().next();\nconst value = step.value;\nvalue',
  ],
  "%Subprocess%.prototype.stdio": ['const child = Bun.spawn(["true"]);\nawait child.exited;\nchild.stdio'],
  "%ResourceUsage%.prototype.messages": ['const usage = Bun.spawnSync(["true"]).resourceUsage;\nusage.messages'],
  "%Histogram%.prototype.toJSON": ['import { createHistogram } from "node:perf_hooks";\ncreateHistogram().toJSON()'],
  ...Object.fromEntries(
    Object.entries({
      logBuckets: "1, 2",
      mannWhitneyTest: "other",
      meanCI: "",
      percentileCI: "50",
      percentilesAt: "[50, 90]",
      welchTest: "other",
    }).map(([name, operands]) => [`%Histogram%.prototype.${name}`, [`${histograms}\nhistogram.${name}(${operands})`]]),
  ),
  "Performance.prototype.toJSON": ["nativePerformanceToJSON.call(performance)"],
  "native:NewCppFunction:node/NodeTimers.cpp:functionSetImmediate": ["setImmediate(() => {})"],
  "native:NewCppFunction:node/NodeTimers.cpp:functionSetTimeout": ["setTimeout(() => {}, 1)"],
  "%AttributeIterator%.prototype.next": [
    'let step;\nnew HTMLRewriter().on("p", { element: element => void (step = element.attributes.next()) }).transform(\'<p a="b"></p>\');\nstep',
  ],
  "node:module._nodeModulePaths": ['import { _nodeModulePaths } from "node:module";\n_nodeModulePaths("/a/b")'],
  "bun:jsc.generateHeapSnapshotForDebugging": ofJSC("generateHeapSnapshotForDebugging"),
  "bun:jsc.heapStats": ofJSC("heapStats"),
  "bun:jsc.memoryUsage": ofJSC("memoryUsage"),
  "bun:jsc.serialize": ofJSC("serialize", "{ a: 1 }"),
  "Bun.Cookie.from": ['Bun.Cookie.from("name", "value")'],
  "Bun.Cookie.parse": ['Bun.Cookie.parse("name=value")'],
  "Bun.dns.getServers": ["Bun.dns.getServers()"],
  "Performance.prototype.timing > PerformanceTiming": ["const timing = performance.timing;\ntiming"],
  "Performance.prototype.toJSON > PerformanceTiming": ["const timing = performance.toJSON().timing;\ntiming"],
  "PerformanceTiming.prototype.toJSON": ["performance.timing.toJSON()"],
  "Bun.serve > ServerWebSocket": [
    handedToServer(`${upgrades}, websocket: { open: resolve, message() {} }`, dials(closes)).join("\n"),
  ],
  "Bun.serve > Request": [handedToServer(requestHandler, get).join("\n")],
  "Bun.serve > BunRequest": [handedToServer(routeHandler, get).join("\n")],
  "Bun.serve > ArrayBuffer Blob Buffer Uint8Array": [says("nodebuffer"), says("arraybuffer"), says("uint8array")],
  ...ofServers("reload", "ServerWebSocket", [
    [
      reloaded,
      ...handedToServer(`${upgrades}, websocket: { open: resolve, message() {} }`, dials(closes), "reload"),
    ].join("\n"),
  ]),
  ...ofServers("reload", "Request", [[reloaded, ...handedToServer(requestHandler, get, "reload")].join("\n")]),
  ...ofServers("reload", "BunRequest", [[reloaded, ...handedToServer(routeHandler, get, "reload")].join("\n")]),
  ...ofServers("reload", "ArrayBuffer Blob Buffer Uint8Array", [
    [
      reloaded,
      ...handedToServer(
        `${upgrades}, websocket: { message: (socket, message) => resolve(message) }`,
        dials(`client.onopen = () => client.send(new Uint8Array([1, 2]));\n${closes}`),
        "reload",
      ),
    ].join("\n"),
  ]),
  ...ofServers("fetch", "Request", [handedToServer(requestHandler, 'await server.fetch("/a");').join("\n")]),
  "%PrivateGlobals%.webStreamClosedPromise > Promise": [
    `${internals}\nprivateGlobalFunctions.webStreamClosedPromise(new ReadableStream())`,
  ],
  "%PrivateGlobals%.makeAbortError": [
    `${internals}\nprivateGlobalFunctions.makeAbortError("m")`,
    `${internals}\nprivateGlobalFunctions.makeAbortError(undefined, { cause: 1 })`,
  ],
  "%PrivateGlobals%.makeErrorWithCode": [
    `${internals}\nprivateGlobalFunctions["makeErrorWithCode ERR_OUT_OF_RANGE"]("a", "b", 1)`,
    `${internals}\nprivateGlobalFunctions["makeErrorWithCode ERR_INVALID_ARG_VALUE"]("a", 1, "b")`,
    `${internals}\nprivateGlobalFunctions["makeErrorWithCode ERR_INVALID_STATE"]("a")`,
    `${internals}\nprivateGlobalFunctions["makeErrorWithCode ERR_MISSING_ARGS"]("a", "b", "c")`,
  ],
  "node:module.builtinModules > Array": ['import { builtinModules } from "node:module";\nbuiltinModules'],
  "node:string_decoder.StringDecoder > NodeString_decoderStringDecoder": [
    'import { StringDecoder } from "node:string_decoder";\nStringDecoder("utf8")',
  ],
  "Bun.listen > TCPSocket TLSSocket": [handedToSocket("listen", opened)],
  "Bun.connect > TCPSocket TLSSocket": [handedToSocket("connect", opened)],
  "Bun.listen > Buffer": [handedToSocket("listen", told)],
  "Bun.connect > Buffer": [handedToSocket("connect", told)],
  "Bun.listen > ArrayBuffer Buffer Uint8Array": [
    handedToSocket("listen", told, "arraybuffer"),
    handedToSocket("listen", told, "uint8array"),
  ],
  "Bun.connect > ArrayBuffer Buffer Uint8Array": [
    handedToSocket("connect", told, "arraybuffer"),
    handedToSocket("connect", told, "uint8array"),
  ],
  "Bun.stderr > Blob": ["Bun.stderr"],
  "Bun.stdin > Blob": ["Bun.stdin"],
  "Bun.stdout > Blob": ["Bun.stdout"],
  "Bun.argv > Array": ["Bun.argv"],
  "process.argv > Array": ["process.argv"],
  "process.execArgv > Array": ["process.execArgv"],
  "AbortController.prototype.signal > AbortSignal": ["new AbortController().signal"],
  "Request.prototype.headers > Headers": [
    'new Request("https://example.com/a").headers',
    'new Request("https://example.com/a", { headers: { first: "1" } }).headers',
    [...handedToServer(requestHandler, get).slice(0, -1), "handed.headers"].join("\n"),
  ],
  "Response.prototype.headers > Headers": [
    'new Response("x").headers',
    'Response.json(1, { headers: { first: "1" } }).headers',
  ],
  "CompressionStream.prototype.readable > ReadableStream": ['new CompressionStream("gzip").readable'],
  "CompressionStream.prototype.writable > WritableStream": ['new CompressionStream("gzip").writable'],
  "DecompressionStream.prototype.readable > ReadableStream": ['new DecompressionStream("gzip").readable'],
  "DecompressionStream.prototype.writable > WritableStream": ['new DecompressionStream("gzip").writable'],
  "TextDecoderStream.prototype.readable > ReadableStream": ["new TextDecoderStream().readable"],
  "TextDecoderStream.prototype.writable > WritableStream": ["new TextDecoderStream().writable"],
  "TextEncoderStream.prototype.readable > ReadableStream": ["new TextEncoderStream().readable"],
  "TextEncoderStream.prototype.writable > WritableStream": ["new TextEncoderStream().writable"],
  "TransformStream.prototype.readable > ReadableStream": ["new TransformStream().readable"],
  "TransformStream.prototype.writable > WritableStream": ["new TransformStream().writable"],
  "WritableStream.prototype.getWriter": ["new WritableStream().getWriter()"],
  "URL.prototype.searchParams > URLSearchParams": ['new URL("https://example.com/a?first=1").searchParams'],
  "FormData.prototype.entries": [`${form}\nform.entries()`],
  "FormData.prototype.keys": [`${form}\nform.keys()`],
  "FormData.prototype.values": [`${form}\nform.values()`],
  "FormData.prototype.getAll": [
    `${form}\nform.getAll("text")`,
    `${form}\nform.getAll("file")`,
    `${form}\nform.getAll("none")`,
  ],
  "FormData.prototype.toJSON": [`${form}\nform.toJSON()`, "new FormData().toJSON()"],
  "FormData.prototype.get > File": [`${form}\nform.get("file")`],
  "FormData.prototype.getAll > File": [`${form}\nform.getAll("file")[0]`],
  "FormData.prototype.toJSON > File": [`${form}\nform.toJSON().file`],
  "FormData.prototype.forEach > File": [`${form}\nlet handed;\nform.forEach(value => void (handed = value));\nhanded`],
  "%FormDataIterator%.prototype.next > File": [`${form}\nArray.from(form.values())[1]`],
  "Bun.CookieMap": [
    "new Bun.CookieMap()",
    'new Bun.CookieMap("first=1; second=2")',
    'new Bun.CookieMap([["first", "1"]])',
    'new Bun.CookieMap({ first: "1" })',
  ],
  "Bun.CookieMap.prototype.entries": [`${cookies}\ncookies.entries()`],
  "Bun.CookieMap.prototype.keys": [`${cookies}\ncookies.keys()`],
  "Bun.CookieMap.prototype.values": [`${cookies}\ncookies.values()`],
  "Bun.CookieMap.prototype.toJSON": [`${cookies}\ncookies.toJSON()`, "new Bun.CookieMap().toJSON()"],
  "Bun.CookieMap.prototype.toSetCookieHeaders": [
    `${cookies}\ncookies.toSetCookieHeaders()`,
    "new Bun.CookieMap().toSetCookieHeaders()",
  ],
  "%BunRequest%.prototype.cookies > BunCookieMap": [
    [...handedToServer(routeHandler, get).slice(0, -1), "handed.cookies"].join("\n"),
  ],
  "WebAssembly.instantiate": [
    "WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))",
    "WebAssembly.instantiate(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])))",
  ],
  "WebAssembly.Memory.prototype.buffer > ArrayBuffer SharedArrayBuffer": [
    "new WebAssembly.Memory({ initial: 1 }).buffer",
    "new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }).buffer",
  ],
  "WebAssembly.Memory.prototype.toFixedLengthBuffer > ArrayBuffer SharedArrayBuffer": [
    "new WebAssembly.Memory({ initial: 1 }).toFixedLengthBuffer()",
  ],
  "WebAssembly.Memory.prototype.toResizableBuffer > ArrayBuffer SharedArrayBuffer": [
    "new WebAssembly.Memory({ initial: 1, maximum: 2 }).toResizableBuffer()",
  ],
  ...Object.fromEntries(
    [
      ["addListener", '"x", () => {}'],
      ["emit", '"x"'],
      ["eventNames", ""],
      ["getMaxListeners", ""],
      ["listenerCount", '"x"'],
      ["listeners", '"x"'],
      ["off", '"x", () => {}'],
      ["on", '"x", () => {}'],
      ["once", '"x", () => {}'],
      ["prependListener", '"x", () => {}'],
      ["prependOnceListener", '"x", () => {}'],
      ["rawListeners", '"x"'],
      ["removeAllListeners", ""],
      ["removeListener", '"x", () => {}'],
      ["setMaxListeners", "1"],
    ].map(([name, operands]) => [
      `%EventEmitter%.prototype.${name} > EventEmitter`,
      [`const other = {};\nprocess.${name}.call(other${operands === "" ? "" : `, ${operands}`});\nother._events`],
    ]),
  ),
  "native:Bindgen:Counters.bind.ts:createCountersObject": [
    'import { getCounters } from "bun:internal-for-testing";\ngetCounters()',
  ],
  "native:Bindgen:dns_internals.bind.ts:seedCacheForTesting": [
    'import { dnsCacheSeed } from "bun:internal-for-testing";\ndnsCacheSeed("fresh-results.invalid", ["127.0.0.1", "::1"])',
  ],
  "native:Bindgen:event_loop.bind.ts:getActiveTasks": [
    'import { getEventLoopStats } from "bun:internal-for-testing";\ngetEventLoopStats()',
  ],
  "native:Bindgen:virtual_machine_exports.bind.ts:rustDomainsForTesting": [
    'import { dedicatedByteRange } from "bun:internal-for-testing";\ndedicatedByteRange.rustDomains()',
  ],
  "native:Bindgen:headers_jsc.bind.ts:h2LiveCounts": [
    'import { fetchH2Internals } from "bun:internal-for-testing";\nfetchH2Internals.liveCounts()',
  ],
  "native:Bindgen:headers_jsc.bind.ts:h3LiveCounts": [
    'import { fetchH3Internals } from "bun:internal-for-testing";\nfetchH3Internals.liveCounts()',
  ],
  "native:Bindgen:linear_fifo_testing.bind.ts:orderedRemoveProbe": [
    'import { linearFifoOrderedRemoveProbe } from "bun:internal-for-testing";\nlinearFifoOrderedRemoveProbe(0)',
  ],
  "native:Bindgen:node_fs_binding.bind.ts:rmOptionsForTesting": [
    `import { exposedInternals } from "bun:internal-for-testing";\n${temporary}\nexposedInternals["internal/fs/utils"].validateRmOptionsSync(folder, { recursive: true, force: true }, false)`,
  ],
  "native:Bindgen:pack_command.bind.ts:readTarball": [
    `import { readTarball } from "bun:internal-for-testing";\n${temporary}\nawait Bun.write(folder + "/a.tgz", await new Bun.Archive({ "package/package.json": "{}" }, { compress: "gzip" }).bytes());\nreadTarball(folder + "/a.tgz")`,
  ],
  "native:Bindgen:node_tls_binding.bind.ts:getDefaultCA": [
    'import { getCACertificates, setDefaultCACertificates } from "node:tls";\nsetDefaultCACertificates(getCACertificates("default"));\ngetCACertificates("default")',
  ],
  "native:NewCppFunction:NodeTLS.cpp:getBundledRootCertificates": [
    'import { getCACertificates } from "node:tls";\nconst list = getCACertificates("bundled");\nlist',
  ],
  "native:NewCppFunction:NodeTLS.cpp:getExtraCACertificates": [
    'import { getCACertificates } from "node:tls";\nconst list = getCACertificates("extra");\nlist',
  ],
  "native:NewCppFunction:NodeTLS.cpp:getOpenSSLDefaultCertificates": [
    'import { getCACertificates } from "node:tls";\nconst list = getCACertificates("default");\nlist',
  ],
  "native:NewCppFunction:NodeTLS.cpp:getSystemCACertificates": [
    'import { getCACertificates } from "node:tls";\nconst list = getCACertificates("system");\nlist',
  ],
  "%FrameworkFileSystemRouter%": [
    `import { frameworkRouterInternals } from "bun:internal-for-testing";\n${temporary}\nnew frameworkRouterInternals.FrameworkRouter({ root: folder, style: "nextjs-pages" })`,
  ],
  "%NodeHTTPResponse%.prototype.ondata > Buffer": [
    [
      'import { createServer } from "node:http";',
      "const { promise, resolve } = Promise.withResolvers();",
      "const server = createServer((request, response) => {",
      '  request.on("data", resolve);',
      '  response.end("x");',
      "}).listen(0);",
      'await new Promise(listening => server.on("listening", listening));',
      'await fetch("http://127.0.0.1:" + server.address().port, { method: "POST", body: "abc" });',
      "const handed = await promise;",
      "server.close();",
      "handed",
    ].join("\n"),
  ],
  "native:Bindgen:FrameworkRouter.bind.ts:parseRoutePattern": [
    'import { frameworkRouterInternals } from "bun:internal-for-testing";\nframeworkRouterInternals.parseRoutePattern("nextjs-pages", "/a/[b].tsx")',
  ],
  "native:Bindgen:InternalSourceMap.bind.ts:find": [
    'import { internalSourceMap } from "bun:internal-for-testing";\ninternalSourceMap.find(internalSourceMap.fromVLQ("AAAA;AACA"), 1, 0)',
  ],
  "native:Bindgen:InternalSourceMap.bind.ts:parseMappings": [
    'import { internalSourceMap } from "bun:internal-for-testing";\ninternalSourceMap.parseMappings("AAAA;AACA", 1, [1, 0])',
  ],
  "native:Bindgen:error_jsc.bind.ts:sigactionLayout": [
    'import { sigactionLayout } from "bun:internal-for-testing";\nsigactionLayout()',
  ],
  "native:Bindgen:hosted_git_info_jsc.bind.ts:fromUrl": [
    'import { hostedGitInfo } from "bun:internal-for-testing";\nhostedGitInfo.fromUrl("github:a/b")',
  ],
  "native:Bindgen:proxy_testing.bind.ts:parseURL": [
    'import { proxyInternals } from "bun:internal-for-testing";\nproxyInternals.parseURL("http://u:p@a.b:1/c")',
  ],
  "%HTTPServer%.prototype.address": [`${served}\nconst address = server.address;\nawait server.stop(true);\naddress`],
  "%HTTPServer%.prototype.requestIP": [
    handedToServer('fetch: (request, server) => (resolve(server.requestIP(request)), new Response("x"))', get).join(
      "\n",
    ),
  ],
  "%IntlSegments%.prototype.containing": ['new Intl.Segmenter("en").segment("ab").containing(0)'],
  "Bun.dns.getCacheStats": ["Bun.dns.getCacheStats()"],
  "Bun.FFI.ptr": ["Bun.FFI.ptr({})", "Bun.FFI.ptr(new Uint8Array(0))"],
  "Bun.FFI.toArrayBuffer": ["const bytes = new Uint8Array(8);\nBun.FFI.toArrayBuffer(Bun.FFI.ptr(bytes), 0, 8)"],
  "Bun.FFI.toBuffer": ["const bytes = new Uint8Array(8);\nBun.FFI.toBuffer(Bun.FFI.ptr(bytes), 0, 8)"],
  "WebAssembly.Module.exports": [
    "WebAssembly.Module.exports(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 4, 1, 2, 0, 11])))",
  ],
  "WebAssembly.Module.imports": [
    "WebAssembly.Module.imports(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 2, 7, 1, 1, 97, 1, 98, 0, 0])))",
  ],
  "Intl.DurationFormat.prototype.formatToParts": [
    'new Intl.DurationFormat("en").formatToParts({ hours: 1, minutes: 2 })',
  ],
  "Intl.RelativeTimeFormat.prototype.formatToParts": ['new Intl.RelativeTimeFormat("en").formatToParts(1, "day")'],
  "native:Bindgen:node_os.bind.ts:loadavg": ['import { loadavg } from "node:os";\nloadavg()'],
  "native:Bindgen:node_path.bind.ts:parsePosix": ['import { posix } from "node:path";\nposix.parse("/a/b.c")'],
  "native:Bindgen:node_path.bind.ts:parseWin32": ['import { win32 } from "node:path";\nwin32.parse("C:\\\\a\\\\b.c")'],
  "native:Bindgen:socket_body.bind.ts:createSocketPair": [
    'import { createSocketPair } from "bun:internal-for-testing";\nimport { closeSync } from "node:fs";\nconst pair = createSocketPair();\npair.forEach(each => closeSync(each));\npair',
  ],
  "%CrashHandlerJscCrashHandler%.getFeatureData": [
    'import { crash_handler } from "bun:internal-for-testing";\ncrash_handler.getFeatureData()',
  ],
  "%Generator%.prototype.throw": [
    "function* numbers() {\n  try {\n    yield 1;\n  } catch {\n    yield 2;\n  }\n}\nconst generator = numbers();\ngenerator.next();\ngenerator.throw(1)",
  ],
  "%BunRequest%.prototype.clone": [
    'let asked;\nconst server = Bun.serve({\n  port: 0,\n  routes: {\n    "/:name": request => {\n      asked = request.clone();\n      return new Response("x");\n    },\n  },\n});\nawait fetch(new URL("/a", server.url));\nawait server.stop(true);\nasked',
  ],
  "%BunRequest%.prototype.clone > BunCookieMap": [
    'let asked;\nconst server = Bun.serve({\n  port: 0,\n  routes: {\n    "/:name": request => {\n      request.cookies.set("first", "1");\n      asked = request.clone().cookies;\n      return new Response("x");\n    },\n  },\n});\nawait fetch(new URL("/a", server.url));\nawait server.stop(true);\nasked',
  ],
  "%BlockList%": ['import { BlockList } from "node:net";\nnew BlockList()'],
  "%MIMEParams%": ['import { MIMEParams } from "node:util";\nnew MIMEParams()'],
  "%MIMEType%": ['import { MIMEType } from "node:util";\nnew MIMEType("text/plain;a=b")'],
  "%NodeEventTarget%": ["new (Object.getPrototypeOf(MessagePort))()"],
  "%ChannelWrap%": ['import { Resolver } from "node:dns";\nnew (new Resolver()._handle.constructor)(-1, 4, 0)'],
  "%SocketAddress%": [
    'import { SocketAddress } from "node:net";\nnew SocketAddress({ address: "127.0.0.1", port: 1 })',
  ],
  "%NativeZlib%": ['import { createGzip } from "node:zlib";\nnew (createGzip()._handle.constructor)(1)'],
  "%NativeBrotli%": [
    'import { createBrotliCompress } from "node:zlib";\nnew (createBrotliCompress()._handle.constructor)(8)',
  ],
  "%NativeZstd%": [
    'import { createZstdCompress } from "node:zlib";\nnew (createZstdCompress()._handle.constructor)(10)',
  ],
  "%SecureContext%": ['import { createSecureContext } from "node:tls";\ncreateSecureContext().context'],
  "%HTTPParser%": ['import { HTTPParser } from "node:_http_common";\nnew HTTPParser()'],
  CompressionStream: ['new CompressionStream("gzip")'],
  DecompressionStream: ['new DecompressionStream("gzip")'],
  FinalizationRegistry: ["new FinalizationRegistry(() => {})"],
  HTMLRewriter: ["new HTMLRewriter()"],
  Iterator: ["new (class extends Iterator {})()"],
  URL: ['new URL("https://user:secret@example.com:8080/a/b?first=1#part")', 'new URL("/a", "https://example.com")'],
  URLPattern: ['new URLPattern({ pathname: "/a/:b" })', 'new URLPattern("/a/*", "https://example.com")'],
  "URLPattern.prototype.exec": [
    'new URLPattern({ pathname: "/a/:b" }).exec("https://example.com/a/1")',
    'new URLPattern({ pathname: "/a/:b?" }).exec({ pathname: "/a" })',
    'new URLPattern().exec("/a", "https://example.com")',
  ],
  "Error.prepareStackTrace > Array": [
    'let handed;\nError.prepareStackTrace = (error, sites) => ((handed = sites), "");\nvoid new Error("x").stack;\nError.prepareStackTrace = undefined;\nhanded',
  ],
  Worker: [
    'const worker = new Worker(URL.createObjectURL(new Blob([""], { type: "text/javascript" })));\nworker.unref();\nworker.terminate();\nworker',
  ],
  fetch: [`${served}\nconst asked = fetch(server.url);\nawait asked;\nawait server.stop(true);\nasked`],
  "Bun.fetch": [`${served}\nconst asked = Bun.fetch(server.url);\nawait asked;\nawait server.stop(true);\nasked`],
  "node:string_decoder.StringDecoder": [
    'import { StringDecoder } from "node:string_decoder";\nnew StringDecoder("utf8")',
  ],
  "node:string_decoder.StringDecoder.prototype.lastChar": [
    'import { StringDecoder } from "node:string_decoder";\nnew StringDecoder("utf8").lastChar',
  ],
  "AbortSignal.abort": ["AbortSignal.abort()", 'AbortSignal.abort("why")'],
  "AbortSignal.any": ["AbortSignal.any([new AbortController().signal])", "AbortSignal.any([AbortSignal.abort()])"],
  "AbortSignal.timeout": ["AbortSignal.timeout(1)"],
  "Buffer.concat": ['Buffer.concat([Buffer.from("a"), Buffer.from("b")])', "Buffer.concat([])"],
  "Bun.Archive": ['new Bun.Archive({ "a.txt": "a" })'],
  "Bun.CryptoHasher": ['new Bun.CryptoHasher("sha256")', 'new Bun.CryptoHasher("sha256", "key")'],
  "Bun.FileSystemRouter": [`${temporary}\nnew Bun.FileSystemRouter({ style: "nextjs", dir: folder })`],
  "Bun.S3Client": ["new Bun.S3Client({})"],
  "Bun.Transpiler": ["new Bun.Transpiler()"],
  "Bun.Transpiler.prototype.scan": ['new Bun.Transpiler().scan(`import a from "b"; export const c = a;`)'],
  "Bun.Transpiler.prototype.scanImports": ['new Bun.Transpiler().scanImports(`import a from "b";`)'],
  "Bun.Transpiler.prototype.transform": ['new Bun.Transpiler().transform("const a = 1;")'],
  "Bun.build": [
    `${temporary}\nawait Bun.write(folder + "/a.js", "export default 1;");\nconst asked = Bun.build({ entrypoints: [folder + "/a.js"] });\nawait asked;\nasked`,
  ],
  "Bun.connect": [
    'const handlers = { data() {}, open() {}, close() {}, error() {} };\nconst listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: handlers });\nconst asked = Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: handlers });\n(await asked).end();\nlistener.stop(true);\nasked',
  ],
  "Bun.cron": ['const job = Bun.cron("0 0 1 1 *", () => {});\njob.stop();\njob'],
  "Bun.file": [
    'Bun.file("/does/not/exist")',
    "Bun.file(0)",
    'Bun.file("s3://bucket/key")',
    'Bun.file(new URL("file:///a"))',
  ],
  "Bun.generateHeapSnapshot": ['Bun.generateHeapSnapshot("v8", "arraybuffer")', "Bun.generateHeapSnapshot()"],
  "Bun.listen": [
    'const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });\nlistener.stop(true);\nlistener',
  ],
  "Bun.resolve": ['Bun.resolve("node:fs", "/")'],
  "Bun.serve": [`${served}\nawait server.stop(true);\nserver`],
  "Bun.sleep": ["Bun.sleep(1)", "Bun.sleep(new Date())"],
  "Bun.spawnSync": [
    'Bun.spawnSync(["true"])',
    'Bun.spawnSync({ cmd: ["true"], stdout: "pipe", stderr: "pipe" })',
    'Bun.spawnSync({ cmd: ["sleep", "5"], timeout: 1 })',
    'Bun.spawnSync({ cmd: ["true"], stdout: "ignore", stderr: "inherit" })',
    'Bun.spawnSync({ cmd: ["echo", "aaaa"], maxBuffer: 1 })',
  ],
  "Bun.udpSocket": ["const asked = Bun.udpSocket({});\n(await asked).close();\nasked"],
  "Bun.udpSocket > ArrayBuffer Buffer Uint8Array": ["buffer", "arraybuffer", "uint8array"].map(handedDatagram),
  "Bun.write": [
    `${temporary}\nBun.write(folder + "/a", "a")`,
    `${temporary}\nBun.write(Bun.file(folder + "/b"), new Response("b"))`,
  ],
  "WebAssembly.CompileError": ['new WebAssembly.CompileError("m")', 'WebAssembly.CompileError("m")'],
  "WebAssembly.LinkError": ['new WebAssembly.LinkError("m")', 'WebAssembly.LinkError("m")'],
  "WebAssembly.RuntimeError": ['new WebAssembly.RuntimeError("m")', 'WebAssembly.RuntimeError("m")'],
  "WebAssembly.SuspendError": ['new WebAssembly.SuspendError("m")', 'WebAssembly.SuspendError("m")'],
  "WebAssembly.Exception": ['new WebAssembly.Exception(new WebAssembly.Tag({ parameters: ["i32"] }), [1])'],
  "WebAssembly.Global": ['new WebAssembly.Global({ value: "i32", mutable: true }, 1)'],
  "WebAssembly.Memory": ["new WebAssembly.Memory({ initial: 1 })"],
  "WebAssembly.Module": ["new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))"],
  "WebAssembly.Table": ['new WebAssembly.Table({ element: "anyfunc", initial: 1 })'],
  "WebAssembly.Tag": ['new WebAssembly.Tag({ parameters: ["i32"] })'],
  "WebAssembly.compile": ["WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))"],
  "WebAssembly.Module.customSections": [
    'WebAssembly.Module.customSections(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 0, 3, 1, 97, 1])), "a")',
  ],
  "process._getActiveHandles": ["process._getActiveHandles()"],
  "process._getActiveRequests": ["process._getActiveRequests()"],
  "Blob.prototype.delete": [`${temporary}\nawait Bun.write(folder + "/a", "a");\nBun.file(folder + "/a").delete()`],
  "Blob.prototype.unlink": [
    `${temporary}\nawait Bun.write(folder + "/a", "a");\nBun.file(folder + "/a").unlink()`,
    'Bun.file("/does/not/exist").unlink()',
  ],
  "Blob.prototype.write": [`${temporary}\nBun.file(folder + "/a").write("a")`],
  "Blob.prototype.writer": [`${temporary}\nconst sink = Bun.file(folder + "/a").writer();\nawait sink.end();\nsink`],
  "Bun.dns.lookup": ['Bun.dns.lookup("localhost")'],
  "Iterator.prototype.chunks": ["[1, 2, 3].values().chunks(2)"],
  "Iterator.prototype.windows": ["[1, 2, 3].values().windows(2)"],
  "Request.prototype.clone": ['new Request("https://example.com/a", { method: "POST", body: "a" }).clone()'],
  "Uint8Array.prototype.setFromHex": ['new Uint8Array(2).setFromHex("ff01")'],
};

const temporalSamples: Record<string, string> = {
  Duration: 'Temporal.Duration.from("PT1H")',
  Instant: 'Temporal.Instant.from("2020-01-01T00:00Z")',
  PlainDate: 'Temporal.PlainDate.from("2020-01-01")',
  PlainDateTime: 'Temporal.PlainDateTime.from("2020-01-01T00:00")',
  PlainMonthDay: 'Temporal.PlainMonthDay.from("01-01")',
  PlainTime: 'Temporal.PlainTime.from("01:00")',
  PlainYearMonth: 'Temporal.PlainYearMonth.from("2020-01")',
  ZonedDateTime: 'Temporal.ZonedDateTime.from("2020-01-01T00:00[UTC]")',
};

/** Rows that are called with the first of `operands` that they take. */
export const families: { rows: RegExp; callee(path: string, mode: string): string | null; operands: string[] }[] = [
  {
    rows: /^Temporal\./,
    callee(path, mode) {
      const method = /^Temporal\.([A-Za-z]+)\.prototype\.([A-Za-z]+)$/.exec(path);
      if (method !== null) return `${temporalSamples[method[1]]}.${method[2]}`;
      return mode === "Construct" ? `new ${path}` : path;
    },
    operands: [
      "",
      '"PT1H"',
      "{ hours: 1 }",
      "{ days: 1 }",
      "{ months: 1 }",
      '"2020-01-02"',
      '"2020-01-02T00:00Z"',
      '"2020-01-02T00:00"',
      '"2020-01-02T00:00[UTC]"',
      '"02:00"',
      '"2020-02"',
      '"01-02"',
      '"UTC"',
      '"iso8601"',
      '"next"',
      '{ smallestUnit: "hour" }',
      '{ smallestUnit: "day" }',
      "{ year: 2021 }",
      "{ day: 2 }",
      "{ hour: 2 }",
      "{ month: 2 }",
      "0",
      "0n",
      '0n, "UTC"',
      "2020, 1, 1",
      "2020, 1",
      "1, 1",
    ],
  },
];

/** Names that a library module puts on an object of the table when it is loaded, which the compiler sees it do. */
export const addedByLibraryCode: Record<string, string[]> = {
  "%NativeZlib%.prototype": ["jsref"],
};

const ofTheEngine = "a private function of the engine's own library code: no other text can name it";
const ofTheCompiler = "the compiler puts it in the place of other calls: only compiled code calls it";
const ofOneModule = (module: string) => `only ${module} holds it, and hands it to nobody`;
const withCertificate =
  "it takes a server with a certificate; the native code that makes the object is the one of a server without";
const alwaysThrows = "the constructor throws whatever it is given";

/** Rows that are not called, by what their paths look like. */
export const familiesNotCalled: { rows: RegExp; why: string }[] = [
  {
    rows: /^%Expect%\.prototype\.|^bun:test\./,
    why: "a matcher and a hook of bun:test answer in a test run alone, and this process is none",
  },
  {
    rows: /^%NodeJSFS%\.prototype\./,
    why: "only internal/fs/binding holds the object, and node:fs hands on what its methods answer: %Stats%, %BigIntStats% and %Dirent% are judged as node:fs hands them out",
  },
  {
    rows: /^(native:Bindgen:(node_net_binding|socket_body)\.bind\.ts:|%NativeFunctions%\.(Node_net_binding|Socket_body)BindTs)/,
    why: "only node:net and node:tls hold it, and hand it to nobody",
  },
  {
    rows: /[:p][Ff]unctionSetNativeImmediate$/,
    why: "only node:net holds it, and drops what it answers, which is made as what setImmediate() answers is",
  },
  {
    rows: /^(native:Bindgen:node_assert_binding\.bind\.ts:|%NativeFunctions%\.Node_assert_bindingBindTs)/,
    why: "only internal/assert/myers_diff holds it, and hands it to nobody",
  },
  {
    rows: /^(native:Bindgen:node_options_binding\.bind\.ts:|%NativeFunctions%\.Node_options_bindingBindTs)/,
    why: "only internal/options and the modules that start a process hold it, and hand it to nobody",
  },
  {
    rows: /^(native:Bindgen:bundler_plugin\.bind\.ts:|%NativeFunctions%\.Bundler_pluginBindTs)/,
    why: "only the built-in code of bundler plugins holds it, and it takes a request of a running build",
  },
  {
    rows: /_test\.bind\.ts:|^%NativeFunctions%\.[A-Za-z0-9_]+_testBindTs/,
    why: "it exists for the tests of the generator of bindings, and only a build with assertions has it",
  },
];

export const notCalled: Record<string, string> = {
  "%Expect%": alwaysThrows,
  "%ExpectTypeOf%": alwaysThrows,
  "%ServerWebSocket%": alwaysThrows,
  "%TypedArray%": alwaysThrows,
  "%LinkTimeConstant:arrayFromFastWithoutMapFn%": ofTheEngine,
  "%LinkTimeConstant:asyncFromSyncIteratorCreate%": ofTheEngine,
  "%AsyncFromSyncIterator%.prototype.next":
    "the engine alone enters it, behind `for await` and `yield*` over an iterator that is not async: no text gets hold of such an object (ECMA-262 27.1.6)",
  "%AsyncFromSyncIterator%.prototype.return":
    "the engine alone enters it, behind `for await` and `yield*` over an iterator that is not async: no text gets hold of such an object (ECMA-262 27.1.6)",
  "%AsyncFromSyncIterator%.prototype.throw":
    "the engine alone enters it, behind `for await` and `yield*` over an iterator that is not async: no text gets hold of such an object (ECMA-262 27.1.6)",
  "%LinkTimeConstant:iteratorHelperCreate%": ofTheEngine,
  "%LinkTimeConstant:makeTypeError%": ofTheEngine,
  "%LinkTimeConstant:newRejectedPromise%": ofTheEngine,
  "%LinkTimeConstant:newResolvedPromise%": ofTheEngine,
  "%LinkTimeConstant:promiseReject%": ofTheEngine,
  "%LinkTimeConstant:promiseResolve%": ofTheEngine,
  "%LinkTimeConstant:typedArrayFromFast%": ofTheEngine,
  "%LinkTimeConstant:wrapForValidIteratorCreate%": ofTheEngine,
  "%CompilerHelpers%.arrayFromLength": ofTheCompiler,
  "%CompilerHelpers%.arrayFromList": ofTheCompiler,
  "%CompilerHelpers%.takeFromIterable": ofTheCompiler,
  "%PrivateGlobals%.esmRegistryEvaluatedKeys": "a private global of Bun's own library code: no other text can name it",
  "%PrivateGlobals%.requireMap > Map": "a private global of Bun's own library code: no other text can name it",
  "bun:jsc.bytecodeOrderStats": "it answers only where the engine was started to record the order of bytecode",
  "bun:jsc.samplingProfilerStackTraces": "it answers only while the sampling profiler runs",
  "node:module.enableCompileCache": "it lays a folder for a cache into the user's temporary files",
  "PerformanceServerTiming.prototype.toJSON":
    "no entry of this process has a server's timing: only a fetched resource has",
  "%CompilerHelpers%.arrayOfUndefined": ofTheCompiler,
  "%CompilerHelpers%.filledArray": ofTheCompiler,
  "%CompilerHelpers%.importRejectedByLoader": ofTheCompiler,
  "%CompilerHelpers%.mappedFilledArray": ofTheCompiler,
  "%CompilerHelpers%.newResponseFromParts": ofTheCompiler,
  "%CompilerHelpers%.newResponseOfJSONFromParts": ofTheCompiler,
  "%CompilerHelpers%.ownEntriesFlat": ofTheCompiler,
  "%CompilerHelpers%.plainQueryEntries": ofTheCompiler,
  "%CompilerHelpers%.plainQueryKeys": ofTheCompiler,
  "%CompilerHelpers%.plainQueryValues": ofTheCompiler,
  "%CompilerHelpers%.toSortedByDifference": ofTheCompiler,
  "%CompilerHelpers%.toSortedByKeys": ofTheCompiler,
  "%CompilerHelpers%.toSortedByReversedDifference": ofTheCompiler,
  "%DTLSContext%": ofOneModule("node:dtls"),
  "native:Bindgen:node_cluster_binding.bind.ts:clusterSockName": ofOneModule("internal/net/bound_handle"),
  "native:Bindgen:node_module_binding.bind.ts:stripTypeScriptTypes": ofOneModule("internal/modules/typescript"),
  "native:Bindgen:node_timing.bind.ts:loopCounters": ofOneModule("node:perf_hooks"),
  "native:Bindgen:node_timing.bind.ts:loopTimes": ofOneModule("node:perf_hooks"),
  "native:Bindgen:node_tls_binding.bind.ts:getCertificateCompressionAlgorithms": ofOneModule("node:tls"),
  "native:Bindgen:DOMURL.bind.ts:previewURLSearchParamsIterator": ofOneModule("internal/util/inspect"),
  "native:Bindgen:FetchHeaders.bind.ts:previewHeaders": ofOneModule("internal/util/inspect"),
  "native:Bindgen:node_util_binding.bind.ts:getDuplicateErrorFrameRanges": ofOneModule("internal/util/inspect"),
  "native:Bindgen:node_util_binding.bind.ts:parseEnv": ofOneModule("node:util"),
  "native:NewCppFunction:UtilInspect.cpp:jsFunctionPreviewEntries": ofOneModule("internal/util/inspect"),
  "native:NewCppFunction:WebLocks.cpp:jsFunctionWebLocksQuery": ofOneModule("internal/locks"),
  "native:Bindgen:WebSocket.bind.ts:remoteAddress": ofOneModule("ws"),
  "native:Bindgen:ffi.bind.ts:linkLibrary": ofOneModule("bun:ffi"),
  "native:Bindgen:ffi.bind.ts:openLibrary": ofOneModule("bun:ffi"),
  "native:Bindgen:ffi.bind.ts:printSource": ofOneModule("bun:ffi"),
  "native:Bindgen:node_fs_binding.bind.ts:binding": ofOneModule("internal/fs/binding"),
  "native:Bindgen:node_tls_binding.bind.ts:getDefaultCACertificateTypes": ofOneModule("node:tls"),
  "native:Bindgen:node_util_binding.bind.ts:diffNumbers": ofOneModule("internal/util/diff"),
  "native:Bindgen:node_util_binding.bind.ts:extractedSplitNewLinesFastPathStringsOnly":
    ofOneModule("internal/util/inspect"),
  "native:Bindgen:node_util_binding.bind.ts:internalErrorEntries": ofOneModule("node:util"),
  "native:Bindgen:node_util_binding.bind.ts:moduleToForkInExecutable": ofOneModule("node:child_process"),
  "native:NewCppFunction:BunCompiledModules.cpp:jsFunctionCallOwnFunctionsWithoutParameters": ofOneModule(
    "ahead-of-time/internal/primordials",
  ),
  "native:NewCppFunction:BunProcess.cpp:Process_functionWriteToStandardSink":
    "native code hands it to a function of builtins/stdio, which hands it to nobody",
  "native:NewCppFunction:NodeTLS.cpp:parseCACertificates": ofOneModule("node:tls"),
  "native:NewCppFunction:UtilInspect.cpp:jsFunctionGetOwnNonIndexProperties": ofOneModule("internal/util/inspect"),
  "%ZipIndex%.prototype.names": ofOneModule("internal/zip"),
  "%NpmJscNpmManifestTestHelpers%.parseManifest": "it reads a manifest that `bun install` has stored",
  "Bun.secrets.delete": "it writes to the store of secrets of the operating system",
  "Bun.secrets.get": "the store of secrets of the operating system may ask the person at the machine",
  "Bun.secrets.set": "it writes to the store of secrets of the operating system",
  "process.nextTick > Array": "the list goes to a function of internal/process/task_queues, which hands it to nobody",
  ...Object.fromEntries(
    ["ServerWebSocket", "Request", "BunRequest", "ArrayBuffer Blob Buffer Uint8Array"].map(classes => [
      `%HTTPSServer%.prototype.reload > ${classes}`,
      withCertificate,
    ]),
  ),
  "%HTTPSServer%.prototype.address": withCertificate,
  "%HTTPSServer%.prototype.requestIP": withCertificate,
  "%HTTPSServer%.prototype.fetch > Request": withCertificate,
};
