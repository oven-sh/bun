"use strict";
let dns;
// The part of `Bun` that needs nothing but files.
const errors = require("internal/errors");
const KINDS = ["text", "json", "arrayBuffer", "bytes", "blob", "formData", "array"];
const consumer = kind => (stream, more) => binding.streams().internals.consume(stream, KINDS.indexOf(kind), more);
const standard = [undefined, undefined, undefined];
binding.bytesIfBlob = v => {
  if (binding.net().isElsewhere(v))
    throw binding.coded(new TypeError("File blob cannot be used here"), "ERR_INVALID_ARG_TYPE");
  return binding.net().isBlob(v) ? binding.net().contents(v) : v;
};

const { peek } = binding;
Object.defineProperty(peek, "status", { __proto__: null, value: binding.dress(binding, "status=/1").status, enumerable: true });

function resolveSync(moduleId, parent, isImport = true) {
  const invalid = (name, type) => binding.coded(new TypeError(`${name} must be a ${type}`), "ERR_INVALID_ARG_TYPE");
  const [id, from] = [moduleId, parent].map(v => (v == null ? v : `${v}`));
  if (typeof isImport !== "boolean") throw invalid("esm", "boolean");
  if (id == null) throw invalid("moduleId", "string");
  if (from == null) throw invalid("parent", "string");
  return binding.resolveFor(id, from, false, isImport ? 2 : 3);
}

let nothing;

function sleepSync(ms) {
  const invalid = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
  if (typeof ms !== "number") throw invalid("milliseconds must be a number");
  const whole = Math.min(Math.max(Math.trunc(ms) || 0, -2147483648), 2147483647);
  if (whole < 0) throw invalid(`argument to sleepSync must not be negative, got ${whole}`);
  if (whole > 0) Atomics.wait((nothing ??= new Int32Array(new SharedArrayBuffer(4))), 0, 0, whole);
}

function fileURLToPath(url) {
  if (typeof url !== "string" && !(url instanceof URL)) throw require("internal/errors").ERR_INVALID_ARG_TYPE("url", "of type string", url);
  return require("internal/whatwg-url").fileURLToPath(url);
}

function concatArrayBuffers(list, most = Infinity, asBytes = false) {
  if (typeof most === "number" && !(most >= 0)) throw new RangeError("Bun.concatArrayBuffers() expects maxLength to be a number >= 0");
  if (typeof most !== "number") most = Infinity;
  if (list == null && arguments.length > 0) list = [];
  if (!Array.isArray(list)) throw new TypeError("Bun.concatArrayBuffers() expects an array of ArrayBuffers and typed arrays");
  const quick = most === Infinity ? binding.joined(list, !!asBytes) : undefined;
  if (quick !== undefined) return quick;
  const parts = Array.from(list).map(b => {
    const isView = ArrayBuffer.isView(b);
    if (!isView && !require("util/types").isAnyArrayBuffer(b)) throw new TypeError("Expected an ArrayBuffer or a typed array");
    if (binding.option(isView ? b.buffer : b, "detached")) throw require("internal/errors").ERR_INVALID_STATE("Cannot validate on a detached buffer");
    return isView ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
  });
  const size = Math.min(
    parts.reduce((sum, b) => sum + b.length, 0),
    most,
  );
  if (size > 2 ** 32) throw new RangeError("Failed to allocate ArrayBuffer");
  const { buffer } = Buffer.concat(parts, Math.trunc(size));
  return asBytes ? new Uint8Array(buffer) : buffer;
}

const values = {
  __proto__: null,
  get argv() {
    return process.argv;
  },
  get env() {
    return require("process"), binding.ownEnvironment();
  },
  get cwd() {
    return binding.existingCwd();
  },
  get inspect() {
    return binding.newInspect();
  },
  get JSONL() {
    return binding.newJsonLines();
  },
  get enableANSIColors() {
    return binding.hasColors(1) || binding.hasColors(2);
  },
  set main(value) {
    binding.showAsMain(value);
  },
  get stdin() {
    return (standard[0] ??= binding.net().file(0));
  },
  get stdout() {
    return (standard[1] ??= binding.net().file(1));
  },
  get stderr() {
    return (standard[2] ??= binding.net().file(2));
  },
  get plugin() {
    return require("internal/plugins");
  },
  get dns() {
    return (dns ??= require("internal/dns-natives").$natives.bunDns());
  },
  get connect() {
    return binding.net().connect;
  },
  get udpSocket() {
    return binding.net().udpSocket;
  },
  get listen() {
    return binding.net().listen;
  },
  get serve() {
    return binding.net().serve;
  },
  get fetch() {
    return binding.net().fetchOfBun;
  },
  get FetchSession() {
    return binding.net().FetchSession;
  },
  JSON5: binding.JSON5,
  JSONC: binding.JSONC,
  TOML: binding.TOML,
  YAML: binding.YAML,
  allocUnsafe: size => binding.staleBytes(errors.expectInteger(size, "size", 0, 4294967295)),
  concatArrayBuffers,
  deepEquals: binding.deepEquals,
  deepMatch: binding.deepMatch,
  escapeHTML: binding.escapeHTML,
  fileURLToPath,
  gc: binding.gcOfBun,
  hash: binding.hash,
  indexOfLine: binding.indexOfLine,
  isMainThread: binding.isMainThread,
  nanoseconds: binding.nanoseconds,
  origin: "",
  pathToFileURL: path => require("internal/whatwg-url").pathAsWritten(`${path}`),
  peek,
  readableStreamToArray: consumer("array"),
  readableStreamToArrayBuffer: consumer("arrayBuffer"),
  readableStreamToBlob: consumer("blob"),
  readableStreamToBytes: consumer("bytes"),
  readableStreamToFormData: consumer("formData"),
  readableStreamToJSON: consumer("json"),
  readableStreamToText: consumer("text"),
  registerMacro() {},
  resolve: (moduleId, parent, isImport = true) => new Promise(resolve => resolve(resolveSync(moduleId, parent, isImport))),
  resolveSync,
  revision: "626d013105f3e5cb3019c7de6b7337e3a6b30684",
  semver: binding.semver,
  shrink() {},
  sleep(ms) {
    if (ms instanceof Date) ms = Math.max(Math.ceil(ms - binding.wallClock()), 0);
    if (typeof ms !== "number") throw new TypeError("Bun.sleep() expects a number of milliseconds or a Date");
    return (binding.faked?.sleep ?? binding.sleep)(ms);
  },
  sleepSync,
  stringWidth: binding.stringWidth,
  stripANSI: binding.stripANSI,
  wrapAnsi: binding.wrapAnsi,
  sliceAnsi: binding.sliceAnsi,
  version: "1.4.6",
  version_with_sha: "v1.4.6-canary.1 (626d01310)",
  which: binding.which,
};
const UNSUPPORTED = "Archive FileSystemRouter build color";
for (const name of UNSUPPORTED.split(" ")) values[name] = errors.unsupported("Bun." + name);
if (binding.hasTranslated)
  values.build = function build(config) {
    return binding.translated().build(config);
  };
let shell;
function newShell() {
  const { createShellInterpreter, createParsedShellScript, braces, shellEscape } = binding;
  const made = require("internal/bun/shell").createBunShellTemplateFunction(createShellInterpreter, createParsedShellScript);
  return Object.defineProperties(made, { braces: { __proto__: null, value: braces, enumerable: true }, escape: { __proto__: null, value: shellEscape, enumerable: true } });
}
Object.defineProperty(values, "$", { __proto__: null, get: () => (shell ??= newShell()), set: v => void (shell = v), enumerable: true });
Object.defineProperty(values, "jest", {
  __proto__: null,
  value: path => require("internal/loading").testModuleFor(path),
  writable: true,
});
function lazy(name, make) {
  const settle = value => (Object.defineProperty(values, name, { __proto__: null, value, writable: true, enumerable: true }), value);
  Object.defineProperty(values, name, { __proto__: null, get: () => settle(make()), set: settle, enumerable: true, configurable: true });
}
if (binding.hasTranslated) {
  for (const key of "Archive.Archive filesystem_router.FileSystemRouter XMLObject.XML color_js.color DiffObject.diff MarkdownObject.markdown".split(
    " ",
  )) {
    lazy(key.split(".")[1], () => require("internal/bindings").bound(key));
  }
}
for (const name of ["file", "write"]) lazy(name, () => binding.net()[name]);
lazy("isStandaloneExecutable", () => binding.isStandalone);
lazy("embeddedFiles", () =>
  binding
    .listedFiles()
    .sort()
    .map(path => Object.defineProperty(binding.net().file(path), "name", { __proto__: null, value: binding.listedAs(path) })),
);
for (const name of "deflateSync gunzipSync gzipSync inflateSync zstdCompress zstdCompressSync zstdDecompress zstdDecompressSync".split(
  " ",
)) {
  lazy(name, () => binding.zlib()[name]);
}
lazy("S3Client", () => binding.net().s3Client());
lazy("s3", () => binding.net().usualS3Client());
lazy("ArrayBufferSink", binding.newArrayBufferSinkClass);
lazy("Transpiler", () =>
  binding.hasTranslated ? require("internal/bindings").bound("Transpiler.Transpiler") : binding.newTranspilerClass(errors.buildMessage),
);
for (const name of ["FFI", "mmap"]) lazy(name, () => require("internal/ffi")[name]);
lazy("ModuleGraph", binding.newModuleGraphClass);
lazy("Terminal", binding.terminalClass);
lazy("cron", binding.newCron);
lazy("RedisClient", () => binding.net().redisClass());
lazy("redis", () => (values.RedisClient, binding.net().newRedis()));
lazy("Image", () => binding.net().imageClass());
lazy("WebView", () => require("internal/webview").WebView);
lazy("Glob", () => require("internal/glob").Glob);
for (const name of ["spawn", "spawnSync"]) lazy(name, () => require("internal/spawn")[name]);
for (const name of ["Cookie", "CookieMap"]) lazy(name, () => require("internal/cookies")[name]);
lazy("SQL", () => require("internal/bun/sql").SQL);
for (const name of ["postgres", "sql"]) lazy(name, () => require("internal/bun/sql").default);
lazy("password", () => require("internal/password"));
lazy("secrets", () => require("internal/secrets"));
lazy("unsafe", () => require("internal/unsafe"));
lazy("generateHeapSnapshot", () => require("internal/snapshots").generateHeapSnapshot);
lazy("openInEditor", () => require("internal/editors"));
for (const name of ["CSRF", "randomUUIDv5", "randomUUIDv7"]) lazy(name, () => require("internal/tokens")[name]);
for (const name of ["CryptoHasher", "MD4", "MD5", "SHA1", "SHA224", "SHA256", "SHA384", "SHA512", "SHA512_256", "sha"]) {
  lazy(name, () => require("internal/hashers")[name]);
}

// `!`: read-only, `?`: not enumerable, `=`: the name of a function, `/`: its length
const NAMES = [
  "$ Archive ArrayBufferSink !Cookie !CookieMap CryptoHasher FFI FetchSession FileSystemRouter Glob Image MD4 MD5 !ModuleGraph SHA1 SHA224",
  "SHA256 SHA384 SHA512 SHA512_256 JSONC JSON5 !JSONL markdown TOML XML YAML Transpiler embeddedFiles S3Client s3 CSRF allocUnsafe argv",
  "build concatArrayBuffers/3 connect cron cwd? color/2 deepEquals deepMatch deflateSync diff !dns enableANSIColors !env escapeHTML !fetch",
  "file/1 fileURLToPath gc generateHeapSnapshot/2 gunzipSync gzipSync hash indexOfLine inflateSync inspect !isMainThread",
  "!isStandaloneExecutable jest?/1 listen udpSocket main mmap/1 nanoseconds openInEditor/1 !origin? !version_with_sha? password pathToFileURL",
  "peek=/1 !plugin randomUUIDv7 randomUUIDv5 readableStreamToArray/1 readableStreamToArrayBuffer/1",
  "readableStreamToBytes/1 readableStreamToBlob/1 readableStreamToFormData/1 readableStreamToJSON/1 readableStreamToText/1",
  "registerMacro?/1 resolve/1 resolveSync/1 !revision !semver sql postgres",
  "SQL serve sha shrink sliceAnsi sleep sleepSync spawn/1 spawnSync/1 stderr stdin stdout stringWidth stripANSI wrapAnsi Terminal unsafe",
  "!version !WebView which RedisClient redis secrets write zstdCompressSync zstdDecompressSync zstdCompress zstdDecompress",
];
module.exports = binding.newTable(NAMES.join(" "), values, "main", binding.shownMain);
Object.defineProperty(module.exports, Symbol.toStringTag, { __proto__: null, value: "Bun", configurable: true });
