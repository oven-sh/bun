const ASKS_LATE: [string, string, string] = ["const { isPrimary } =", ";", 'const clustering = require("internal/cluster/isPrimary");\nlet isPrimary = true;\nbinding.whenAskedFor(() => void ({ isPrimary } = clustering))'];

const AS_IT_WAS_MADE = `const globalsNow = () => [Symbol, Object, Date, Number, Error, BigInt, Boolean, Function, JSON, Math, Reflect], madeWith = globalsNow();
binding.whenAskedFor(() => {
  const now = globalsNow();
  for (let i = 0; i < now.length; i++) if (now[i] !== madeWith[i]) return binding.loadAnew("internal/bun/util/inspect");
});
`;

/** For each file: what goes from the first text up to the second, or to the end if that is empty, is replaced by the third. */
export const patches: Record<string, [string, string, string][]> = {
  "node/worker_threads": [
    ["injectFakeEmitter(_MessagePort);", "\n", ""],
    ["const nativeMessagePortClose =", " MessagePort", "binding.whenAskedFor(() => {\ninjectFakeEmitter(_MessagePort);\nconst nativeMessagePortClose ="],
    ["let resourceLimits =", " {}", "});\nlet resourceLimits ="],
    ["  const stdoutStream = process.stdout;", "\n}", '  require("internal/stdio").usePorts(process);'],
    ["    const builtinsGeneratorHatesEval =", " ", "    binding.expectWorker();\n    const builtinsGeneratorHatesEval ="],
  ],
  "internal/cluster/isPrimary": [
    ["export default {", "", 'const clustering = { isPrimary: true, loadChild };\nbinding.whenAskedFor(() => void (clustering.isPrimary = !Object.prototype.hasOwnProperty.$call(process.env, "NODE_UNIQUE_ID")));\nexport default clustering;'],
  ],
  "node/net": [ASKS_LATE],
  "node/_http_server": [ASKS_LATE, ["handle.onabort = socket", ";", "handle.tellOfAbort((socket[kBoundOnAbort] ??= onServerRequestEvent.bind(socket)))"]],
  "node/zlib": [
    ["const kMaxLength =", "\n", "let kMaxLength;\nbinding.whenAskedFor(() => void (kMaxLength = BufferModule.kMaxLength));"],
    ["const idleHandles:", "\n", "const idleHandles = Array.from({ __proto__: null, length: 12 });"],
  ],
  "node/perf_hooks": [
    ["const nodeTiming =", " create", "binding.whenAskedFor(() => {\nconst nodeTiming ="],
    ["export default {", "\n  timerify", "});\nexport default {"],
  ],
  "node/timers": [
    ["export default {", "\n", "const timers = {"],
    ["throwNotImplemented(\"'timers.enroll'\");", "", "throwNotImplemented(\"'timers.enroll'\");\n  },\n};\nbinding.whenAskedFor(() => {\n  for (const name of Object.keys(timers).slice(0, 6)) timers[name] = globalThis[name];\n});\nexport default timers;\n"],
  ],
  "node/vm": [["new WeakRef(context)", ");", "binding.weakly(context)"]],
  "internal/repl/node-inspect": [
    ["const nativeStringWidth:", "\n\n", "const { widthOfClusters } = binding;"],
    ["  return nativeStringWidth(", "\n", "  return widthOfClusters(str);"],
  ],
  "internal/validators": [
    ["const tokenRegExp =", "\n", "const { isToken } = binding;"],
    ["  return RegExpPrototypeExec.$call(tokenRegExp", "\n", "  return isToken(val);"],
  ],
  "node/_http_common": [
    ["export default {", "\n", 'binding.whenAskedFor(() => void (process.binding("http_parser").HTTPParser === HTTPParser || binding.loadAnew("_http_common")));\nexport default {'],
    ["let strictHeaderCharRegex", ";", "const { isQuotable } = binding"],
    ["  strictHeaderCharRegex ??=", "\n}", "  return !isQuotable(val);"],
  ],
  "internal/util/diff": [
    [
      "  for (let i = 0; i < value.length; i++) validateString(",
      "\n}",
      "  for (let i = 0; i < value.length; i++) {\n    const each = value[i];\n" +
        "    if (typeof each !== 'string') validateString(each, `${name}[${i}]`);\n  }",
    ],
  ],
  "internal/readline/interface": [
    [
      "    let newPartContainsEnding =",
      "    } else if (string) {",
      "    const lines = binding.linesIn(this[kLine_buffer] || '', string);\n    if (lines !== undefined) {\n" +
        "      this[kSawReturnAt] = StringPrototypeEndsWith(string, '\\r') ? DateNow() : 0;\n      const last = lines.length - 1;\n" +
        "      this[kLine_buffer] = lines[last];\n      for (let i = 0; i < last; i++) this[kOnLine](lines[i]);\n",
    ],
  ],
  "internal/fs/streams": [
    ["const { read, write, fsync, writev } =", "\n", "let read, write, fsync, writev, fileHandlePrototypeRead, fileHandlePrototypeWrite, fileHandlePrototypeFsync, fileHandlePrototypeWritev;"],
    ["const {\n  read: fileHandlePrototypeRead,", "\n", "binding.whenAskedFor(() => void (({ read, write, fsync, writev } = fs), ({\n  read: fileHandlePrototypeRead,"],
    ["} = FileHandle.prototype", ";", "} = FileHandle.prototype)))"],
    ["  const buf = Buffer.allocUnsafeSlow(n);", "\n", "  const buf = n <= 1048576 && n % 1 === 0 ? undefined : Buffer.allocUnsafeSlow(n);"],
    ["  this[kFs].read(this.fd, buf, 0, n, this.pos,", " (er", "  readChunk(this[kFs], this.fd, buf, n, this.pos,"],
    [
      "readStreamPrototype._read =",
      " function",
      "function readChunk(fs, fd, early, n, pos, done) {\n  const isUsual = fs.read === $natives.fs.quickRead && early === undefined && typeof fd === 'number';\n" +
        "  if (isUsual && $natives.fs.readChunk(fd, n, pos, (er, buf) => done(er, buf ? buf.length : 0, buf))) return;\n" +
        "  fs.read(fd, early ?? Buffer.allocUnsafeSlow(n), 0, n, pos, done);\n}\nreadStreamPrototype._read =",
    ],
  ],
  "internal/zip": [["const binding =", "\n", "const binding = $natives.fs;"]],
  "builtins/ConsoleObject": [["$overriddenName =", "// This is the `console.Console` constructor", ""]],
  "builtins/ProcessObjectInternals": [
    ["native.$bunNativePtr", ";", "binding.streams().internals.sourceOf(native)"],
    ["type NextTickQueue =", "export function getChannel", ""],
    ['          : (process.platform === "win32"', "(argv0);", "          : (path => /([^/]*)\\/*$/.exec(path)[1])"],
  ],
  "builtins/shell": [["export function create", "BunShell", 'const { Blob } = require("node:buffer");\nexport function create']],
  "internal-for-testing": [
    ["const fmtBinding =", "const rustNormalizeEncoding", ""],
    ["export const arrayBufferViewHasBuffer", "", ""],
  ],
  "internal/dns": [["const { ADDRCONFIG: AI_ADDRCONFIG", "\n", "const AI_ADDRCONFIG = 32, AI_ALL = 16, AI_V4MAPPED = 8;"]],
  "internal/trace_events": [['const binding = require("internal/fs/binding");', "\n", "const binding = fsBinding;\nbinding.expectTracing();"], ["arch: process.arch", ",", "arch: $natives.arch"]],
  "internal/repl/utils": [["  let recoverable = false;", "\n}\n\nfunction setupPreview", "  return acorn.isIncomplete(code);"]],
  // Until node/_http_* are ported anew
  "internal/shared": [["  kWeakHandler,", "\n", '  kWeakHandler,\n  kAutoDestroyed: Symbol("kAutoDestroyed"),']],
  "internal/stream": [
    ["const streamKeys =", " ObjectKeys(", "binding.whenAskedFor(() => {\nconst streamKeys ="],
    ["Stream.Writable =", " require(", "});\nStream.Writable ="],
  ],
  "internal/streams/native-readable": [['  $putByIdDirectPrivate(stream, "bunNativePtr"', "\n", "  stream.$bunNativePtr = bunNativePtr;"]],
  "internal/streams/writable": [["Number(kDestroyed !== 0)", " ||", "1"]],
  "builtins/Histogram": [["$overriddenName", "export function", ""]],
  "internal/util/colors": [["exports.refresh();", "\n", "binding.whenAskedFor(exports.refresh);"]],
  "internal/util/inspect": [
    ["colors: Bun.enableANSIColors,", "\nconst ", "colors: false,\n  showProxy: true,\n});\nbinding.whenAskedFor(() => void (inspectReplDefaults.colors = Bun.enableANSIColors));\n" + AS_IT_WAS_MADE],
    ['      $requireMap.$get("buffer")?.exports.INSPECT_MAX_BYTES ??', " require(", ""],
    ["const strEscapeSequencesRegExp =", "const strEscapeSequencesReplacer =", ""],
    ["const strEscapeSequencesRegExpSingle =", "const extractedNewLineRe =", "const { strEscape } = $natives;\n"],
    ["function addQuotes(", "function escapeFn(", ""],
    ["function strEscape(", "declare namespace highlightRegExp", ""],
    ["    const iteratedObject = $getInternalField(val, 1", "\n    const isEntries", "    const [iteratedObject, kind] = $natives.iteratorDetails(val);"],
    ["const StringPrototypeNormalize =", "\n", ""],
    ["const internalGetStringWidth:", "\n\n", "const { widthOfComposed } = binding;"],
    ["  str = StringPrototypeNormalize.$call(", "\n}", "  return widthOfComposed(str);"],
  ],
  "internal/webstreams_adapters": [
    ['require("internal/streams/native-readable")', ".try", 'require("internal/bun/streams/native-readable")'],
    ["readableStream.$bunNativePtr !== undefined", " ?", "binding.streams().internals.isNative(readableStream)"],
  ],
  "node/async_hooks": [['        require("internal/process/next_tick_queue").ring.pushWithInitHooks', '        require("internal/async_hooks_tick")', "        $natives.showTicksToHooks();\n"]],
  "node/diagnostics_channel": [
    ["  $evaluateCommonJSModule(module", "\n", "  $natives.evaluateCommonJSModule(module);"],
    ['  $putByIdDirectPrivate($requireMap, "traceRequire",', " hasSubscribers", '  setHook("traceRequire",'],
  ],
  "node/querystring": [
    ["var __commonJS =", "\n", "const encoded = encodeURIComponent, isWellFormed = String.prototype.isWellFormed;\nvar __commonJS ="],
    [
      "    const customDecode =",
      " decode !== qsUnescape",
      '    const isUsual = (!sep || sep === "&") && (!eq || eq === "=") && decode === qsUnescape && QueryString.unescapeBuffer === unescapeBuffer;\n' +
        "    if (isUsual && $natives.parseQuery(obj, qs, pairs)) return obj;\n    const customDecode =",
    ],
    [
      "    const convert =",
      " encode === qsEscape",
      '    const quick = encode === qsEscape && sep === "&" && eq === "=" ? $natives.stringifyQuery(obj) : undefined;\n' +
        "    if (quick !== undefined) return quick;\n    const convert =",
    ],
    ["    return encodeStr(str as string,", " noEscape", "    return isWellFormed.$call(str) ? encoded(str) : encodeStr(str as string,"],
  ],
  // Without loading `process`
  "internal/net/isIP": [
    [
      "  return (IPv4Reg ??=",
      "\n",
      "  const text = `${s}`;\n  let dots = 0, n = -1;\n  for (let i = 0; i < text.length; i++) {\n    const c = text.$charCodeAt(i) - 48;\n" +
        "    if (c === -2 && n >= 0) (dots++, (n = -1));\n    else if (c < 0 || c > 9 || n === 0 || (n = n < 0 ? c : n * 10 + c) > 255) return false;\n  }\n  return dots === 3 && n >= 0;",
    ],
  ],
  "node/events": [
    ["    switch (args.length) {\n      case 0:\n        handler.$call(this);", "    return true;", "    handler.$apply(this, args);\n"],
    ["    switch (args.length) {\n      case 0:\n        listener.$call(this);", "  }\n  return true;", "    listener.$apply(this, args);\n"],
    ["// Node: `Object.getPrototypeOf(process) instanceof", "export default", "binding.whenAskedFor(() => $natives.makeProcessInheritFrom(EventEmitter.prototype));\n"],
    ["function copyWithInserted(", "  if (list.warned)", "const { toSpliced } = Array.prototype;\nfunction copyWithInserted(list, fn, prepend) {\n  const copy = toSpliced.$call(list, prepend ? 0 : list.length, 0, fn);\n"],
    ["  const n = list.length;\n  const copy: ListenerList = $newArrayWithSize(n - 1);", "  if (list.warned)", "  const copy = toSpliced.$call(list, position, 1);\n"],
  ],
  "node/fs": [
    ["const nextTick =", "\n", "let nextTick;\nbinding.whenAskedFor(() => void (nextTick = process.nextTick));"],
    ["// Preserve the names", "setName(opendir,", "fs.hasten(exports);\n//"],
  ],
  // Until node/http2 and node/worker_threads are ported anew
  "node/fs.promises": [["  $data: private", "_symbols,", "  [$private.data]: binding.fileHandles = private"]],
  "node/http2": [["const { $data } =", "\nconst bunSocketServerOptions", 'require("node:fs/promises");\nconst { FileHandle } = binding.fileHandles;']],
  "node/os": [
    ["      return navigator.hardwareConcurrency;", "\n", '      return require("internal/os").allowedCpus();'],
    ["() => {\n    const array: CpuInfo[]", ");", "(array: CpuInfo[] = []) => {\n    array.length = hostCpuCount("],
    ["cpus: lazyCpus(binding)", ",", "cpus: (now => () => $natives.listLater(now) ?? now())(lazyCpus(binding))"],
    ["      return process.arch;", "\n", "      return $natives.arch;"],
    ['      return process.arch === "arm64"\n', "\n    },", '      return $natives.arch === "x64" ? "x86_64" : "arm64";'],
  ],
  // It takes time to make URLPattern
  "node/url": [
    ["export default {", "\n", "const all = binding.newDeferring(Object.prototype, {"],
    [
      "  URL,\n  URLPattern,",
      "\n",
      '  URL,\n});\nbinding.defer(all, "URLPattern", () => (binding.hasTranslated ? URLPattern : undefined));\nObject.assign(all, {',
    ],
    ["  domainToUnicode,\n};", "\n", "  domainToUnicode,\n});\nexport default all;"],
  ],
};
