"use strict";
// What few programs ask of `process`
const errors = require("internal/errors");
const { ERR_INVALID_ARG_TYPE: badType, ERR_INVALID_ARG_VALUE: badValue } = errors;
const coded = (code, message, Base = Error) => errors.maker(code, Base, message)();
const errorMap = () => require("constants")[binding.privateName("groups")].errorMap();
const capitalized = text => text[0].toUpperCase() + text.slice(1);

function systemError(syscall, errno) {
  const [code, text] = errorMap().get(-errno) ?? ["UNKNOWN", "unknown error"];
  const e = Object.assign(new Error(`${syscall}() failed: ${code}: ${capitalized(text)}`), { syscall, errno });
  Object.defineProperty(e, "name", { __proto__: null, value: "SystemError", writable: true, configurable: true });
  return Object.assign(e, { code });
}

exports.argv0 = () => {
  try {
    return binding.programFile()?.[1] || binding.readText("/proc/self/cmdline").split("\0")[0] || "bun";
  } catch {
    return "bun";
  }
};

exports.versions = node => ({
  node,
  bun: Bun.version,
  boringssl: "0",
  openssl: "1.1.0",
  llhttp: "9.4.2",
  mimalloc: "0",
  uwebsockets: Bun.revision,
  webkit: "0",
  zig: "0",
  zlib: "1.3.2.1-motley",
  lolhtml: "0",
  ares: "1.34.9",
  usockets: Bun.revision,
  zstd: "1.5.7",
  v8: "14.6.202.34-node.40",
  uv: "1.48.0",
  napi: "10",
  icu: "78.3",
  unicode: "17.0",
  sqlite: "3.54.1",
  typescript: "7.0.2",
  modules: "147",
});

exports.config = () =>
  Object.freeze({
    target_defaults: {},
    variables: {
      v8_enable_i18n_support: 1,
      enable_lto: false,
      enable_thin_lto: false,
      lto_jobs: "",
      node_module_version: 147,
      napi_build_version: 10,
      node_builtin_shareable_builtins: [],
      node_byteorder: "little",
      node_without_node_options: true,
      clang: 0,
      control_flow_guard: false,
      coverage: false,
      dcheck_always_on: 0,
      debug_nghttp2: false,
      debug_node: false,
      enable_pgo_generate: false,
      enable_pgo_use: false,
      error_on_warn: false,
      force_dynamic_crt: 0,
      napi_build: "0.0",
      host_arch: binding.arch,
      target_arch: binding.arch,
      asan: 0,
    },
  });

exports.features = () => ({
  inspector: true,
  debug: false,
  uv: true,
  ipv6: true,
  tls_alpn: true,
  tls_sni: true,
  tls_ocsp: true,
  tls: true,
  cached_builtins: true,
  openssl_is_boringssl: true,
  quic: true,
  require_module: true,
  typescript: "transform",
});

exports.writeWarning = function (text, file) {
  try {
    binding.fs().appendFileSync(file, text);
  } catch {
    process.stderr.write(text);
  }
};

exports.chdir = function (directory) {
  errors.expectString(directory, "directory");
  if (directory === "") throw coded("ERR_INVALID_ARG_TYPE", "Expected path to be a non-empty string", TypeError);
  const before = binding.cwd();
  binding.chdir(directory);
  if (binding.hasTranslated && binding.cwd() !== before) binding.translated().followDirectory();
  return binding.cwd();
};

exports.umask = function (mask) {
  if (mask === undefined) {
    const now = binding.sys_umask(0);
    binding.sys_umask(now);
    return now;
  }
  if (typeof mask !== "string") return binding.sys_umask(errors.expectInteger(mask, "mask", 0, 4294967295) | 0);
  if (!/^\s*\+?[0-7]+\s*$/.test(mask) || parseInt(mask, 8) > 4294967295)
    throw badValue("mask", mask, "must be a 32-bit unsigned integer or an octal string");
  return binding.sys_umask(parseInt(mask, 8) | 0);
};

exports.openStdin = function () {
  const { stdin } = process;
  if (Object(stdin) !== stdin) throw new TypeError("stdin is not an object");
  const { resume } = stdin;
  if (resume != null && typeof resume !== "function") throw new TypeError("stdin.resume is not a function");
  if (resume != null) Reflect.apply(resume, stdin, []);
  return stdin;
};

// -- time and memory --

exports.hrtime = function (since) {
  const now = binding.bigint();
  const [seconds, nanos] = [Number(now / 1000000000n), Number(now % 1000000000n)];
  if (since === undefined) return [seconds, nanos];
  if (!Array.isArray(since) || require("internal/types").isProxy(since)) throw badType("time", "an instance of Array", since);
  if (since.length !== 2) throw errors.ERR_OUT_OF_RANGE("time", 2, since.length);
  const [before, part] = [+since[0], +since[1]];
  return nanos < part ? [seconds - before - 1, nanos + 1e9 - part] : [seconds - before, nanos - part];
};

const used = new Float64Array(16);

exports.timeUsed = function (isForThread, since) {
  binding.usage(isForThread, used);
  const now = { user: used[0], system: used[1] };
  if (since === undefined) return now;
  if (isForThread) errors.expectObject(since, "prevValue");
  else if (Object(since) !== since) throw badType("prevValue", "of type object", since);
  const before = { user: since.user, system: since.system };
  const isTime = n => typeof n === "number" && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
  if (isTime(before.user) && isTime(before.system)) return { user: now.user - before.user, system: now.system - before.system };
  if (!isForThread) for (const part of Object.keys(before)) errors.expectNumber(before[part], "prevValue." + part);
  for (const part of Object.keys(before)) {
    errors.expectNumber(before[part], "prevValue." + part);
    if (before[part] >= 0 && before[part] <= Number.MAX_SAFE_INTEGER) continue;
    throw coded("ERR_INVALID_ARG_VALUE", badValue("prevValue." + part, before[part]).message, RangeError);
  }
  return { user: now.user - before.user, system: now.system - before.system };
};

exports.resourceUsage = function () {
  binding.usage(false, used);
  return {
    userCPUTime: used[0],
    systemCPUTime: used[1],
    maxRSS: used[2],
    sharedMemorySize: used[3],
    unsharedDataSize: used[4],
    unsharedStackSize: used[5],
    minorPageFault: used[6],
    majorPageFault: used[7],
    swappedOut: used[8],
    fsRead: used[9],
    fsWrite: used[10],
    ipcSent: used[11],
    ipcReceived: used[12],
    signalsCount: used[13],
    voluntaryContextSwitches: used[14],
    involuntaryContextSwitches: used[15],
  };
};

const rss = () => {
  try {
    return binding.bytesInMemory();
  } catch ({ errno }) {
    const e = Object.assign(new Error("Failed to get memory usage"), { syscall: "memoryUsage", errno: -errno });
    throw Object.defineProperty(e, "name", { __proto__: null, value: "SystemError", writable: true, configurable: true });
  }
};
exports.memoryUsage = Object.assign(
  {
    memoryUsage() {
      const heapTotal = binding.heapInUse();
      return { rss: rss(), heapTotal, heapUsed: binding.heapLeft() || heapTotal, external: binding.heapInBuffers(), arrayBuffers: binding.bytesInArrayBuffers() };
    },
  }.memoryUsage,
  { rss },
);

// -- signals, users --

let numbers;
const signals = () => (numbers ??= require("constants")[binding.privateName("groups")].signals);

exports.reallyKill = function (pid, signal, watched) {
  const isSelf = signal > 0 && (pid === 0 || pid === -1 || Math.abs(pid) === binding.pid());
  if (isSelf && ![...watched].some(name => signals()[name] === signal)) binding.beforeSelfKill?.();
  return binding.sendSignal(pid, signal);
};

exports.kill = function (pid, signal) {
  if (pid != (pid | 0)) throw badType("pid", "of type number", pid);
  if (typeof signal === "string" && !Object.hasOwn(signals(), signal)) throw errors.ERR_UNKNOWN_SIGNAL(signal);
  if (signal != null && typeof signal !== "string" && typeof signal !== "number") throw badType("signal", "of type string or number", signal);
  const { _kill } = process;
  if (typeof _kill !== "function") throw new TypeError("process._kill is not a function");
  const number = typeof signal === "string" ? signals()[signal] : (signal ?? signals().SIGTERM) | 0;
  const errno = _kill.call(globalThis, pid | 0, number) | 0;
  if (errno !== 0) throw systemError("kill", errno);
  return true;
};

const isId = text => /^\s*\+?\d+$/.test(text) && text < 2 ** 32;

/** Those that make sense, with so many `numbers` after the password */
function rowsOf(file, numbers) {
  const all = (binding.exists(file) ? binding.readText(file) : "").split("\n").map(line => line.trimStart().split(":"));
  return all.filter(row => !/^[#+-]/.test(row[0]) && row.length >= 2 + numbers && row.slice(2, 2 + numbers).every(isId));
}
const users = () => rowsOf("/etc/passwd", 2), groups = () => rowsOf("/etc/group", 1);
const userWith = id => users().find(row => Number(row[2]) === id);

exports.homeOf = function (id) {
  const row = userWith(id);
  if (row !== undefined) return row[5] ?? "";
  throw Object.assign(new Error("ENOENT: no such file or directory, uv_os_homedir"), { code: "ENOENT", syscall: "uv_os_homedir", errno: -2 });
};

const unknown = (what, name) => coded("ERR_UNKNOWN_CREDENTIAL", `${what} identifier does not exist: ${name}`);

function idOf(name, isGroup) {
  const row = (isGroup ? groups() : users()).find(row => row[0] === name);
  if (row === undefined) throw unknown(isGroup ? "Group" : "User", name);
  return Number(row[2]);
}

exports.become = function (call, id) {
  if (typeof id !== "number" && typeof id !== "string") throw badType("id", "of type number or string", id);
  const result = binding[call](typeof id === "string" ? idOf(id, call.endsWith("gid")) : errors.expectInteger(id, "id", 0, 2 ** 31 - 1));
  if (result < 0) throw systemError(call, -result);
  return 0;
};

exports.setgroups = function (groups) {
  errors.expectArray(groups, "groups");
  if (require("internal/types").isProxy(groups)) throw badType("groups", "an instance of Array", groups);
  if (groups.length > 64) throw errors.ERR_OUT_OF_RANGE("groups.length", ">= 0 && <= 64", groups);
  const ids = Array.from({ length: groups.length }, (_, i) => {
    const each = groups[i];
    if (typeof each === "number") return errors.expectInteger(each, `groups[${i}]`, 0, 4294967295);
    if (typeof each === "string") return idOf(each, true);
    throw badType(`groups[${i}]`, "of type number or string", each);
  });
  const result = binding.setgroups(ids);
  if (result < 0) throw systemError("setgid", -result);
  return 0;
};

exports.initgroups = function (user, extraGroup) {
  for (const [name, v] of [["user", user], ["extraGroup", extraGroup]]) {
    if (typeof v === "number") errors.expectInteger(v, name, 0, 4294967295);
    else if (typeof v !== "string") throw badType(name, "one of type number or string", v);
  }
  const group = typeof extraGroup === "string" ? idOf(extraGroup, true) : extraGroup;
  const name = typeof user === "string" ? errors.fitting(user) : userWith(user)?.[0];
  if (name === undefined) throw unknown("User", user);
  const others = groups().filter(row => row[3]?.split(",").includes(name));
  const result = binding.setgroups([...new Set([group, ...others.map(row => Number(row[2]))])]);
  if (result < 0) throw systemError("initgroups", -result);
};

// -- other programs --

let hasWarnedOfExecve = false;
const WITHOUT_NULL = "must be a string without null bytes";

function textsIn(list, name) {
  return Array.from({ length: list.length }, (_, i) => {
    const each = list[i];
    if (typeof each !== "string" || each.includes("\0")) throw badValue(`${name}[${i}]`, each, WITHOUT_NULL);
    return each;
  });
}

exports.execve = function (execPath, args = [], env = process.env, warn) {
  if (binding.parentLine !== undefined)
    throw coded("ERR_WORKER_UNSUPPORTED_OPERATION", "Calling process.execve is not supported in workers", TypeError);
  if (!hasWarnedOfExecve) warn("process.execve is an experimental feature and might change at any time", "ExperimentalWarning");
  hasWarnedOfExecve = true;
  errors.expectString(execPath, "execPath");
  errors.expectArray(args, "args");
  if (execPath.includes("\0")) throw badValue("execPath", execPath, WITHOUT_NULL);
  let words = textsIn(args, "args");
  errors.expectObject(env, "env");
  let variables = [];
  for (const key of Object.keys(env)) {
    const value = env[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || (key + value).includes("\0"))
      throw badValue("env", env, "must be an object with string keys and values without null bytes");
    variables.push(key + "=" + value);
  }
  const publish = binding.diagnosticsHook("process.execve");
  if (publish !== undefined) {
    publish(execPath, words, variables);
    [words, variables] = [textsIn(words, "args"), textsIn(variables, "env")];
  }
  const errno = -binding.execve(execPath, words, variables);
  const [code, text] = errorMap().get(-errno) ?? ["UNKNOWN", "unknown error"];
  throw Object.assign(new Error(`${code}, ${capitalized(text)} '${execPath}'`), { errno, code, syscall: "execve", path: execPath });
};

const GLIBC = /^(libc\.so\.6|libpthread\.so\.0|libm\.so\.6|libdl\.so\.2|librt\.so\.1|libresolv\.so\.2|libutil\.so\.1|ld-linux.*)$/;
const ABOUT_MUSL =
  "but this Bun build uses musl. glibc-targeted native addons cannot be loaded on Alpine/musl even with gcompat. " +
  "Use a glibc-based image (e.g. oven/bun:debian) or install a musl build of this addon.";
const BETTER_SQLITE =
  "'better-sqlite3' is not yet supported in Bun.\nTrack the status in https://github.com/oven-sh/bun/issues/4290\n" +
  "In the meantime, you could try bun:sqlite which has a similar API.";

/** The system does not see the files in this executable. */
const extracted = (exports.extracted = function (name, extension) {
  if (!binding.isStandalone || !name.startsWith("/$bunfs/")) return name;
  const fs = require("fs");
  try {
    const bytes = fs.readFileSync(name);
    const user = binding.geteuid();
    const directory = binding.option(process.env, "BUN_TMPDIR") || require("os").tmpdir();
    const hash = binding.hash(bytes).toString(16);
    const path = require("internal/paths").resolve(directory, `.bun-${user}-${hash}.${extension}`);
    const there = fs.lstatSync(path, { __proto__: null, throwIfNoEntry: false });
    if (there?.size === bytes.length && there.uid === user && there.isFile() && directory.startsWith("/")) return path;
    const scratch = require("internal/paths").resolve(directory, `.${binding.uuid(4)}.${extension}`);
    fs.writeFileSync(scratch, bytes, { __proto__: null, mode: 0o600, flag: "wx" });
    try {
      return fs.renameSync(scratch, path), path;
    } catch {
      return scratch;
    }
  } catch {
    return name;
  }
});

function glibcNeededBy(path) {
  try {
    const elf = binding.fs().readFileSync(path);
    const word = at => Number(elf.readBigUInt64LE(at));
    if (elf.latin1Slice(0, 6) !== "\x7fELF\x02\x01") return;
    const headers = Array.from({ length: elf.readUInt16LE(56) }, (_, i) => word(32) + i * 56);
    const dynamic = headers.findLast(at => elf.readUInt32LE(at) === 2);
    const needed = [];
    let names;
    for (let at = word(dynamic + 8), end = at + word(dynamic + 32); at + 16 <= end && word(at) !== 0; at += 16) {
      if (word(at) === 1) needed.push(word(at + 8));
      if (word(at) === 5) names = word(at + 8);
    }
    const segment = headers.find(at => elf.readUInt32LE(at) === 1 && names >= word(at + 16) && names - word(at + 16) < word(at + 32));
    const first = word(segment + 8) + names - word(segment + 16);
    return needed.map(at => elf.latin1Slice(first + at, elf.indexOf(0, first + at))).find(name => GLIBC.test(name));
  } catch {}
}

exports.dlopen = function (args) {
  if (binding.forbid(0) & 1) throw coded("ERR_DLOPEN_DISABLED", "Cannot load native addon because loading addons is disabled.");
  if (args.length < 2) throw new TypeError("dlopen requires 2 arguments");
  if (Object(args[0]) !== args[0]) throw new TypeError("dlopen requires an object as first argument");
  if (!("exports" in args[0])) throw new TypeError("dlopen requires an object with an exports property");
  const { exports } = args[0];
  let path = `${args[1]}`;
  if (path === "") throw new TypeError("dlopen requires a non-empty string as the second argument");
  if (path.startsWith("file://") && !URL.canParse(path)) throw new TypeError("invalid file: URL passed to dlopen");
  if (path.startsWith("file://")) path = decodeURIComponent(new URL(path).pathname);
  path = extracted(path, "node");
  if (path.endsWith("better_sqlite3.node")) throw coded("ERR_DLOPEN_FAILED", BETTER_SQLITE);
  if (path.length >= 4096) throw coded("ERR_DLOPEN_FAILED", "dlopen failed: File name too long");
  const needed = /^(1|true)$/.test(binding.getenv("BUN_INTERNAL_NAPI_FORCE_MUSL_CHECK")) ? glibcNeededBy(path) : undefined;
  if (needed) throw coded("ERR_DLOPEN_FAILED", `${path} is linked against glibc (DT_NEEDED ${needed}), ${ABOUT_MUSL}`);
  return binding.loadAddon(args[0], exports, path);
};

// -- process.binding --

const ADVICE = "If that breaks something, please file an issue and include a reproducible code sample.";
const MISSING =
  "async_wrap cares_wrap contextify crypto fs_event_wrap icu inspector js_stream os pipe_wrap process_wrap signal_wrap spawn_sync " +
  "tcp_wrap tls_wrap udp_wrap url v8 zlib";
const OF_BUFFER =
  "asciiSlice asciiWriteStatic atob base64Slice base64Write base64urlSlice base64urlWrite btoa byteLengthUtf8 compare compareOffset copy " +
  "copyArrayBuffer detachArrayBuffer fill getZeroFillToggle hexSlice hexWrite indexOfBuffer indexOfNumber indexOfString isAscii isUtf8 " +
  "latin1Slice latin1WriteStatic swap16 swap32 swap64 ucs2Slice ucs2Write utf8Slice utf8WriteStatic";
const OF_FS =
  "access bigintStatFsValues bigintStatValues chmod chown close copyFile cpSyncCheckPaths existsSync fchmod fchown fdatasync fstat fsync " +
  "ftruncate futimes getFormatOfExtensionlessFile internalModuleStat kFsStatsFieldsNumber lchown legacyMainResolve link lstat lutimes " +
  "mkdir mkdtemp open openFileHandle read readBuffers readdir readFileUtf8 readlink realpath rename rmdir rmSync stat statfs " +
  "statFsValues statValues StatWatcher symlink unlink utimes writeBuffer writeBuffers writeFileUtf8 writeString";

function stubs(of, names) {
  const stub = name =>
    ({
      [name](_) {
        throw new Error(`process.binding('${of}').${name} is not implemented in Bun. ${ADVICE}`);
      },
    })[name];
  return Object.fromEntries(names.split(" ").map(name => [name, stub(name)]));
}

const once = make => {
  let made;
  return () => (made ??= make());
};

const httpParser = once(() => Object.setPrototypeOf(binding.net().httpParser(), null));
const countHttpParser = () => binding.noteUse("ProcessBindingHTTPParser");
const NATIVES =
  "_http_agent _http_client _http_common _http_incoming _http_outgoing _http_server _stream_duplex _stream_passthrough _stream_readable _stream_transform _stream_wrap " +
  "_stream_writable _tls_common _tls_wrap assert assert/strict async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns dns/promises " +
  "domain events fs fs/promises http http2 https inspector inspector/promises module net os path path/posix path/win32 perf_hooks process punycode querystring readline " +
  "readline/promises repl stream stream/consumers stream/promises stream/web string_decoder sys test test/reporters timers timers/promises tls trace_events tty url util " +
  "util/types v8 vm wasi worker_threads zlib configs internal/abort_listener internal/assert/assertion_error internal/assert/calltracker internal/assert/myers_diff " +
  "internal/assert/utils internal/buffer internal/cluster/child internal/cluster/isPrimary internal/cluster/primary internal/cluster/RoundRobinHandle internal/cluster/Worker " +
  "internal/debugger internal/errors internal/fifo internal/fixed_queue internal/freelist internal/fs/binding internal/fs/cp-sync internal/fs/cp internal/fs/glob " +
  "internal/fs/streams internal/fs/watch internal/fs/watchfile internal/html internal/http internal/http/FakeSocket internal/linkedlist internal/primordials.js " +
  "internal/promisify internal/shared internal/sql/errors internal/sql/mysql internal/sql/options internal/sql/pool internal/sql/postgres internal/sql/query " +
  "internal/sql/shared internal/sql/sqlite internal/stream.promises internal/stream internal/streams/add-abort-signal internal/streams/compose internal/streams/destroy " +
  "internal/streams/duplex internal/streams/duplexify internal/streams/duplexpair internal/streams/end-of-stream internal/streams/from internal/streams/lazy_transform " +
  "internal/streams/legacy internal/streams/native-readable internal/streams/operators internal/streams/passthrough internal/streams/pipeline internal/streams/readable " +
  "internal/streams/state internal/streams/transform internal/streams/utils internal/streams/writable internal/timers internal/tls internal/tty internal/url " +
  "internal/util/colors internal/util/deprecate internal/util/inspect internal/util/mime internal/validators internal/webstreams_adapters";

const bindings = {
  __proto__: null,
  buffer: once(() => ({ __proto__: null, ...stubs("buffer", OF_BUFFER), kMaxLength: 4294967296, kStringMaxLength: 2147483647 })),
  config: () => ({
    isDebugBuild: false,
    hasOpenSSL: true,
    fipsMode: true,
    hasIntl: true,
    hasTracing: true,
    hasNodeOptions: true,
    hasInspector: true,
    noBrowserGlobals: false,
    bits: 64,
  }),
  constants: once(() => ({ __proto__: null, ...require("constants")[binding.privateName("groups")] })),
  "crypto/x509": () => ({ isX509Certificate: Object.defineProperty(require("internal/certificates").isCertificate, "name", { __proto__: null, value: "isX509Certificate" }) }),
  fs: once(() => ({
    __proto__: null,
    ...stubs("fs", OF_FS),
    bigintStatFsValues: new BigInt64Array(7),
    bigintStatValues: new BigInt64Array(36),
    kFsStatsFieldsNumber: 18,
    statFsValues: new Float64Array(7),
    statValues: new Float64Array(36),
  })),
  http_parser: () => (binding.whenAskedFor(countHttpParser), httpParser()),
  natives: once(() => Object.setPrototypeOf(Object.fromEntries(NATIVES.split(" ").map(name => [name, name === "configs" ? undefined : "/* [native code] */"])), null)),
  tty_wrap() {
    const { isTTY, TTY } = require("internal/tty-wrap");
    return Object.defineProperty({ isTTY }, "TTY", { __proto__: null, value: TTY });
  },
  util: () => require("util/types"),
  uv: once(() => ({
    errname(n) {
      warnOfErrname?.();
      return !Object.is(n, typeof n === "number" ? n | 0 : 0) ? "Unknown system error" : (errorMap().get(n)?.[0] ?? `Unknown system error ${n}`);
    },
    ...Object.fromEntries(Array.from(errorMap(), ([n, [code]]) => ["UV_" + code, n])),
    getErrorMap: () => require("util").getSystemErrorMap(),
  })),
};

exports.bindingNamed = function (name) {
  const make = bindings[name];
  if (make !== undefined) return make();
  const missing = `process.binding("${name}") is not implemented in Bun. `;
  if (MISSING.split(" ").includes(name)) throw new Error(missing + ADVICE);
  if (name === "stream_wrap") throw new Error(missing + "Track the status & thumbs up the issue: https://github.com/oven-sh/bun/issues/4957");
  throw new Error("No such module: " + name);
};

const ERRNAME =
  "Directly calling process.binding('uv').errname(<val>) is being deprecated. Please make sure to use util.getSystemErrorName() instead.";
let hasWarnedOfBinding = false;
let warnOfErrname;

exports.deprecateBinding = function (warn) {
  if (hasWarnedOfBinding) return;
  hasWarnedOfBinding = true;
  warnOfErrname = () => (warnOfErrname = warn(ERRNAME, "DeprecationWarning", "DEP0119"));
  warn("process.binding() is deprecated. Please use public APIs instead.", "DeprecationWarning", "DEP0111");
};

// -- process.report --

const LIMITS = {
  core_file_size_blocks: 4,
  data_seg_size_kbytes: 2,
  file_size_blocks: 1,
  max_locked_memory_bytes: 8,
  max_memory_size_kbytes: 5,
  open_files: 7,
  stack_size_bytes: 3,
  cpu_time_seconds: 0,
  max_user_processes: 6,
  virtual_memory_kbytes: 9,
};
const SPACES =
  "read_only new old code shared new_large_object large_object code_large_object shared_large_object".split(" ").map(name => name + "_space");
const HEAP =
  "executableMemory totalCommittedMemory availableMemory totalGlobalHandlesMemory usedGlobalHandlesMemory usedMemory memoryLimit " +
  "mallocedMemory externalMemory peakMallocedMemory";

function userLimits() {
  const known = Object.entries(LIMITS).map(([name, resource]) => [name, binding.limitOf(resource)]);
  return Object.fromEntries(known.filter(([, limit]) => limit).map(([name, [soft, hard]]) => [name, { soft, hard }]));
}

function timesIn([user, system, , , , , , , , reads, writes]) {
  const [userCpuSeconds, kernelCpuSeconds] = [Math.trunc(user / 1e6), Math.trunc(system / 1e6)];
  const shares = { cpuConsumptionPercent: userCpuSeconds, userCpuConsumptionPercent: userCpuSeconds };
  return [{ userCpuSeconds, kernelCpuSeconds, ...shares, kernelCpuConsumptionPercent: kernelCpuSeconds }, { reads, writes }];
}

function getReport() {
  const os = require("internal/os");
  const now = binding.wallClock();
  const usage = Object.values(exports.resourceUsage());
  const [times, fsActivity] = timesIn(usage);
  const here = {};
  Error.captureStackTrace(here, getReport);
  return {
    header: {
      reportVersion: 3,
      event: "JavaScript API",
      trigger: "GetReport",
      filename: null,
      dumpEventTime: `${now}`,
      dumpEventTimeStamp: new Date(now).toISOString(),
      processId: binding.pid(),
      threadId: 0,
      cwd: binding.cwd(),
      commandLine: process.execArgv,
      nodejsVersion: process.version.slice(1),
      wordSize: 64,
      arch: binding.arch,
      platform: "linux",
      componentVersions: exports.versions(process.version.slice(1)),
      release: { ...process.release },
      osName: "Linux",
      osRelease: os.release(),
      osVersion: os.version(),
      osMachine: binding.arch === "x64" ? "x86_64" : "aarch64",
      host: os.hostname(),
      glibcVersionCompiler: "2.39",
      glibcVersionRuntime: "2.39",
      cpus: [],
      networkInterfaces: [],
    },
    javascriptStack: {
      message: "Error [ERR_SYNTHETIC]: JavaScript Callstack",
      stack: `${here.stack}`.split("\n").slice(1).map(line => line.trim()),
      errorProperties: { code: "ERR_SYNTHETIC" },
    },
    javascriptHeap: {
      totalMemory: os.totalmem(),
      ...Object.fromEntries(HEAP.split(" ").map(name => [name, 0])),
      nativeContextCount: 1,
      detachedContextCount: 0,
      doesZapGarbage: 0,
      heapSpaces: Object.fromEntries(SPACES.map(name => [name, {}])),
    },
    nativeStack: [],
    resourceUsage: {
      free_memory: usage[2],
      total_memory: usage[2],
      rss: usage[2] * 1024,
      available_memory: usage[2],
      ...times,
      maxRss: usage[2] * 1024,
      pageFaults: { IORequired: usage[7], IONotRequired: usage[6] },
      fsActivity,
    },
    uvthreadResourceUsage: { ...times, fsActivity: { ...fsActivity } },
    libuv: [],
    workers: [],
    environmentVariables: process.env,
    userLimits: userLimits(),
    sharedObjects: [],
    cpus: [],
    networkInterfaces: [],
  };
}

exports.report = reportOnUncaughtException => ({
  compact: false,
  directory: "",
  filename: "",
  getReport,
  reportOnFatalError: false,
  reportOnSignal: false,
  reportOnUncaughtException,
  excludeEnv: "SIGUSR2",
  writeReport: file => file,
});
