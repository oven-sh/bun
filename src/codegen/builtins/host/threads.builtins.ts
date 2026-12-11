// What the sharing analysis knows of Bun's APIs: "The library on other threads" in JavaScriptCore's docs/Threads.md. Nothing else reads these
// marks and rows. A wrong one lets threads race in code that takes no locks. A module or a class without a mark only makes a program with
// threads slower, but a new member of a marked one inherits the mark: list it as an exception if it keeps anything for the whole process.
import * as b from "bun-builtins-table";
import { fsOperandUses, heapsOfViews } from "./fs-operands.ts";

const words = (text: string) => text.trim().split(/\s+/);
const members = (holder: string, names: string) => words(names).map(name => `${holder}.${name}`);
const modules = (names: string) => words(names).map(name => `node:${name}`);
const marked = (mark: b.BuiltinMark, ...paths: (b.BuiltinPath | b.BuiltinPath[])[]) =>
  paths.flat().flatMap(path => b.extend(path, { marks: [mark] }));

const wraps = (holder: string, names: string, rowOf: (name: string) => b.BuiltinPath, ...marks: b.BuiltinMark[]) =>
  words(names).flatMap(name => b.extend(`${holder}.${name}`, { effectsLike: rowOf(name), marks }));
const forwards = (holder: string, names: string, rowOf: (name: string) => b.BuiltinPath) =>
  wraps(holder, names, rowOf, "OnlyForwardsToNativeCode");

const fsMethod = (name: string) => `%NodeJSFS%.prototype.${name}`;

// No object stands for these. Each is named for one of the exports that it describes.
const rows = "%EffectsOfExports%";
const like = (name: keyof typeof rowsOfExports) => () => `${rows}.${name}`;
const answers = (returns: b.TableType) =>
  ({
    args: { values: b.any.rest },
    returns,
    capability: "js",
    throws: true,
    runsOnlyOperandCode: true,
    uses: { values: [b.readsContents(), b.printedByFormatter("constructor")] },
    implementation: b.generic,
  }) satisfies b.FunctionField;
const doesAnything = { ...answers(b.any), runsOnlyOperandCode: false, uses: { values: [b.everything] } };
const listOf = (element: b.TableType) => b.instance("Array").holding({ element }).fresh;
const promiseOf = (value: b.TableType) =>
  b.instance("Promise").holding({ value, reason: b.instance("Error").fresh }).fresh;
// The row of the native function does not say that it takes options to get anything but names.
const listsDirectory = (wrap: (list: b.TableType) => b.TableType) => [
  { ...answers(wrap(listOf(b.string))), args: { path: b.string, options: b.undefined.optional }, uses: {} },
  {
    ...answers(wrap(listOf(b.union(b.string, b.instance("Buffer"), b.instance("Dirent")).fresh))),
    uses: { values: fsOperandUses },
    writes: heapsOfViews,
  },
];
const takes = (args: Record<string, b.TableType>, returns: b.TableType) => ({ ...answers(returns), args, uses: {} });
const encodingOfText = b.enumeration(words("ascii base64 base64url hex latin1 utf-8 utf8"));
const textOrBytes = b.union(b.string, b.instance("Buffer")).fresh;
const rowsOfHash = "%EffectsOfHash%";
const hash = b.builtin(rowsOfHash);
const methodsOfHash = {
  update: [
    {
      ...takes(
        { data: b.union(b.primitiveValue, b.instance("TypedArray")), encoding: b.primitiveValue.optional },
        hash,
      ),
      uses: { data: [b.readsContents()] },
    },
    { ...doesAnything, returns: hash },
  ],
  digest: [
    takes({ encoding: encodingOfText }, b.string),
    takes({ encoding: b.primitiveValue.optional }, textOrBytes),
    doesAnything,
  ],
};
// The global agents, and the settings on the `inspect` that a custom inspect function is given.
const namesOfCommonObjects = "_defaultAgent agent colors defaultOptions replDefaults styles";
const rowsOfExports = {
  format: answers(b.primitiveValue),
  hash: answers(textOrBytes),
  // Some other algorithms come with a warning.
  createHash: [
    takes(
      { algorithm: b.enumeration(words("md5 sha1 sha224 sha256 sha384 sha512")), options: b.undefined.optional },
      hash,
    ),
    doesAnything,
  ],
  readFileSync: [
    takes({ path: b.primitiveValue, encoding: encodingOfText }, b.string),
    { ...answers(textOrBytes), uses: { values: fsOperandUses }, writes: heapsOfViews },
  ],
  // Plain data is fresh only beside something that is.
  getHashes: answers(b.union(b.plainData, listOf(b.string))),
  readdir: listsDirectory(promiseOf),
  readdirSync: listsDirectory(list => list),
  inspect: doesAnything,
  ...Object.fromEntries(words(namesOfCommonObjects).map(name => [name, doesAnything])),
};

export default b.declarations(
  b.namespace(rows, rowsOfExports, { scope: "Module", listsAllMembers: true }),
  marked("NeedsThreads", rows, members(rows, Object.keys(rowsOfExports).join(" "))),

  b.namespace(rowsOfHash, methodsOfHash, { scope: "Module", listsAllMembers: true }),
  b.extend(rowsOfHash, {
    effectsLike: "node:crypto.Hash",
    marks: ["DescribesInstances", "NeedsThreads", "StaysOnCallingThread"],
  }),
  wraps(rowsOfHash, "digest update", name => `${rowsOfHash}.${name}`, "NeedsThreads", "OnlyForwardsToNativeCode"),
  marked("OnlyForwardsToNativeCode", "console", members("console", "debug error info log warn")),

  marked(
    "StaysOnCallingThread",
    modules(`
      assert assert/strict async_hooks buffer child_process constants crypto dgram dns dns/promises events fs fs/promises http http2
      https net os path path/posix path/win32 perf_hooks punycode querystring readline readline/promises stream stream/consumers
      stream/promises stream/web string_decoder timers timers/promises tls tty url util util/types zlib`),
    words(`
      %ImportMeta% bun:sqlite atob btoa clearImmediate clearInterval clearTimeout console crypto fetch navigator performance
      queueMicrotask setImmediate setInterval setTimeout structuredClone
      AbortController AbortSignal Blob Buffer CloseEvent CompressionStream Crypto CryptoKey CustomEvent DOMException DecompressionStream
      ErrorEvent Event EventTarget File FormData Headers MessageEvent Performance ReadableStream ReadableStreamBYOBReader
      ReadableStreamDefaultController ReadableStreamDefaultReader Request Response SubtleCrypto TextDecoder TextDecoderStream TextEncoder
      TextEncoderStream TransformStream URL URLPattern URLSearchParams WebSocket WritableStream WritableStreamDefaultWriter`),
    words(`%BigIntStats% %Dirent% %Immediate% %Stats% %Timeout% %S3File%.prototype %HTTPServer%.prototype %HTTPSServer%.prototype
      %Subprocess%.prototype %FormDataIterator%.prototype %HeadersIterator%.prototype %URLSearchParamsIterator%.prototype`),
    members(
      "Bun",
      `CryptoHasher Glob JSON5 JSONC JSONL MD5 SHA1 SHA256 SHA512 TOML YAML allocUnsafe concatArrayBuffers connect deepEquals deflateSync env
      escapeHTML file fileURLToPath gunzipSync gzipSync hash inflateSync listen nanoseconds password pathToFileURL randomUUIDv7 semver serve sleep
      sleepSync spawn spawnSync stringWidth stripANSI which write zstdCompress zstdCompressSync zstdDecompress zstdDecompressSync`,
    ),
    members("process", "cpuUsage cwd emitWarning env exit hrtime memoryUsage nextTick resourceUsage uptime versions"),
  ),
  marked(
    "ReachesOtherThreads",
    modules("module v8 vm worker_threads"),
    members("%ImportMeta%", "hot require resolve resolveSync"),
    members("console", "write takeHeapSnapshot"),
    "console.@@asyncIterator",
    "FinalizationRegistry",
    "node:async_hooks.executionAsyncResource",
    "node:buffer.resolveObjectURL",
    "URL.createObjectURL",
  ),
  marked(
    "KeepsOperandsForAllThreads",
    modules("diagnostics_channel"),
    members("console", "_stderr _stdout"),
    members("node:http", "METHODS globalAgent setGlobalProxyFromEnv"),
    members("process", "finalization stderr stdout"),
    "node:async_hooks.createHook",
    "node:https.globalAgent",
    "node:util.inspect",
  ),
  marked(
    "LeadsToCommonObject",
    members("node:http", "ClientRequest get request"),
    members("node:https", "get request"),
  ),
  marked(
    "LaysHook",
    "Bun.ModuleGraph",
    modules("async_hooks.createHook diagnostics_channel domain"),
    members("process", "finalization setUncaughtExceptionCaptureCallback"),
  ),
  // Each hook behind these asks Bun::skipsHook().
  marked(
    "RunsOnlyHooks",
    words("AbortController fetch process.nextTick setImmediate setInterval setTimeout %Timeout%.prototype.refresh"),
    members("AbortController.prototype", "abort signal"),
    members("Response.prototype", "arrayBuffer bytes headers json text"),
    "URL.prototype.searchParams",
    words("%Immediate% %Timeout% AbortController AbortSignal Headers Response URL URLSearchParams").map(
      it => `${it}.prototype`,
    ),
  ),
  marked("IsThrownByHost", "DOMException.prototype"),
  marked("NamesCommonObject", members(rows, namesOfCommonObjects)),
  marked("WritesToOperands", members("node:util", "_extend inherits")),
  marked("CopiesWhatIsWritten", members("process", "stderr stdout")),
  marked("FillsOnlyViews", "%NodeJSFS%.prototype", rows),
  marked("ConvertsWhatIsStored", "%ImportMeta%.env", "Bun.env", "process.env"),
  marked(
    "HoldsOnlyPrimitives",
    modules("crypto.constants fs.constants fs/promises.constants http.STATUS_CODES zlib.constants"),
    words("process.versions %BigIntStats%.prototype %Dirent%.prototype %Stats%.prototype"),
  ),
  marked("IsPrimitive", modules("os.EOL os.devNull path.delimiter path.sep")),
  marked("IsListOfStrings", "Bun.argv", "process.argv"),

  wraps("node:fs", "promises", () => "node:fs/promises"),
  wraps("node:path", "posix win32", () => "node:path"),
  modules("path/posix path/win32").flatMap(path => b.extend(path, { effectsLike: "node:path" })),

  forwards(
    "node:fs",
    `accessSync appendFileSync chmodSync chownSync closeSync copyFileSync fchmodSync fchownSync fdatasyncSync fstatSync fsyncSync
    ftruncateSync futimesSync lchownSync linkSync lstatSync lutimesSync mkdirSync mkdtempSync openSync readlinkSync
    renameSync statSync symlinkSync truncateSync unlinkSync utimesSync writeFileSync`,
    fsMethod,
  ),
  forwards("node:fs", "readFileSync", like("readFileSync")),
  forwards("node:fs", "readdirSync", like("readdirSync")),
  wraps("node:fs/promises", "readdir", like("readdir")),
  wraps("node:fs", "existsSync readSync realpathSync writeSync", fsMethod),
  wraps(
    "node:fs/promises",
    `access chmod chown copyFile lchown link lstat lutimes mkdir mkdtemp readFile readlink realpath rename stat symlink truncate
    unlink utimes`,
    fsMethod,
  ),
  forwards(
    "node:path",
    "basename dirname extname format isAbsolute join normalize parse relative resolve",
    name => `native:Bindgen:node_path.bind.ts:${name}Posix`,
  ),
  wraps(
    "node:os",
    "arch availableParallelism endianness freemem homedir hostname machine platform release tmpdir totalmem type uptime version",
    like("format"),
  ),
  wraps("node:os", "cpus loadavg networkInterfaces", like("getHashes")),
  forwards("node:crypto", "createHash", like("createHash")),
  wraps("node:crypto", "randomInt randomUUID timingSafeEqual", like("format")),
  wraps("node:crypto", "hash pbkdf2Sync randomBytes scryptSync", like("hash")),
  wraps("node:crypto", "getCiphers getCurves getHashes", like("getHashes")),
  wraps("node:url", "domainToASCII domainToUnicode fileURLToPath", like("format")),
  wraps("node:util", "stripVTControlCharacters toUSVString", like("format")),
  wraps("node:util", "inspect", like("inspect")),
  wraps("node:zlib", "crc32", like("format")),
);
