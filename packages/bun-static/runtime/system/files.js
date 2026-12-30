// The native half of node:fs. The arguments are checked here, as node_fs.rs does, and the engine gets a call that has a wrong one.

const { Stats, BigIntStats, Dirent, statsOf, exactStatsOf, entriesOf, volumeOf, exactVolumeOf } = require("./stats");
const { holdViews, releaseViews } = require("./attached");
let real;
const realBinding = () => (real ??= $engineNative("node_fs_binding.bind.ts:binding"));

// Arguments

const UNUSUAL = {};
function unusual() {
  throw UNUSUAL;
}
function pathOf(x) {
  if (typeof x === "string") return x.includes("\0") ? unusual() : x;
  if (x instanceof String) return pathOf(`${x}`);
  if (x instanceof URL)
    return pathOf(x.href.startsWith("file:///") && !/%2f/i.test(x.pathname) ? Bun.fileURLToPath(x) : unusual());
  const bytes = x instanceof Uint8Array && $steadyBytes(x);
  return !bytes?.length || bytes.includes(0) ? unusual() : Buffer.from(bytes);
}
const integer = (x, least, most = Infinity) => (Number.isSafeInteger(x) && x >= least && x <= most ? x : unusual());
const fdOf = x => (typeof x === "number" && (x & 0x7fffffff) === x ? x : unusual());
const fileOf = x => (typeof x === "number" ? fdOf(x) : pathOf(x));
const idOf = x => integer(x, -1, 2 ** 32 - 1);
const modeOf = x => integer(typeof x === "string" && /^[0-7]+$/.test(x) ? parseInt(x, 8) : x, 0, 2 ** 32 - 1);
const lengthOf = (x = 0) => Math.max(integer(x, -(2 ** 50), 2 ** 50), 0);
const positionOf = x => (x == null || typeof x === "function" ? -1 : integer(x, -1, 2 ** 50));
/** A write ignores any other. */
const offsetOf = x => (Number.isSafeInteger(x) && x >= 0 ? positionOf(x) : -1);
const booleanOf = (x, otherwise = false) => (x === undefined ? otherwise : typeof x === "boolean" ? x : unusual());
// prettier-ignore
const FLAGS = { __proto__: null, "r": 0, "r+": 2, "rs": 0o4010000, "rs+": 0o4010002, "w": 0o1101, "w+": 0o1102, "wx": 0o1301, "wx+": 0o1302,
  "a": 0o2101, "a+": 0o2102, "ax": 0o2301, "ax+": 0o2302, "as": 0o4012101, "as+": 0o4012102 };
const flagsOf = x => (typeof x === "string" ? (FLAGS[x] ?? unusual()) : fdOf(x));
const NO_OPTIONS = { __proto__: null };
const optionsOf = x =>
  x == null || typeof x === "string" || typeof x === "function"
    ? NO_OPTIONS
    : typeof x === "object" && !(x instanceof String)
      ? $optionsIn(x)
      : unusual();
const ENCODINGS = /^(utf-?(8|16le)|ucs-?2|latin1|binary|ascii|base64(url)?|hex|buffer)$/i;
function encodingOf(options, otherwise) {
  const name = typeof options === "string" ? options : optionsOf(options).encoding;
  if (name == null || name === "") return otherwise;
  if (name === "utf8" || name === "utf-8") return "utf8";
  return typeof name === "string" && ENCODINGS.test(name) ? name.toLowerCase() : unusual();
}
const signalOf = x => (x == null ? undefined : x instanceof AbortSignal ? x : unusual());
/** Only the engine has room for the largest buffers, and native code cannot see those. */
const staticOnly = bytes => (!bytes || $prelude.isHost(bytes) ? unusual() : bytes);
const dataOf = (x, encoding) =>
  staticOnly(
    typeof x === "string"
      ? !$isHugeText(x, encoding) && Buffer.from(x, encoding === "buffer" ? "utf8" : encoding)
      : $readableBytes(x),
  );
function partOfHostView({ buffer, byteOffset, byteLength }, from, count) {
  return new Uint8Array(buffer, byteOffset + integer(from, 0), integer(count, 0, byteLength - from));
}
/** The bytes themselves, and never a copy. */
const targetOf = x => (!$prelude.isHost(x) && ArrayBuffer.isView(x) ? $readableBytes(x) : unusual());
const viewsOf = (list, convert) =>
  Array.isArray(list) ? Array.from(list).map(x => (ArrayBuffer.isView(x) && convert(x)) || unusual()) : unusual();
const UTIME_NOW = 2 ** 30 - 1;
/** Seconds and nanoseconds. */
function timeOf(given) {
  const [x, unit] = given instanceof Date ? [given.getTime(), 1e3] : [typeof given === "string" ? +given : given, 1];
  if (!Number.isFinite(x)) unusual();
  if (typeof given === "number" && x < 0) return [0, UTIME_NOW];
  const seconds = Math.floor(x / unit);
  return [seconds, Math.min((x - seconds * unit) * (1e9 / unit), 1e9 - 1)];
}

// Operations. Each returns a Call, with the operands that "run" in node_fs_static_tier.rs expects.

/** What a call does with its file, which decides whether it may wait. As in StaticFiles.cpp. */
const [NAME, TWO_NAMES, OPENING, PART, WHOLE, WAITING] = [0, 1, 2, 3, 4, 5];
const moving = count => (count > 2 ** 20 ? WAITING : PART);
const newCall = (use, convert, file, other, a, b, c, d) => ({
  use,
  convert,
  file,
  other,
  a,
  b,
  c,
  d,
  signal: undefined,
  views: undefined,
  place: 0,
});
/** Takes one or an array. As in Bun, a transfer only copies their buffers until the call has ended. */
const withViews = (call, views) => ((call.views = views), call);
const withData = (call, data) => (typeof data === "string" ? call : withViews(call, call.other));
const withSignal = (call, signal) => ((call.signal = signalOf(signal)), call);
const first = r => r[0];
const all = r => r;
const forFileHandle = r => ($sys.noteCollectible(r[0]), r[0]);
const toNull = () => null;
const isOne = r => r[0] === 1;
const foundStats = r => (r.length ? statsOf(r) : undefined);
const foundExactStats = r => (r.length ? exactStatsOf(r) : undefined);
/** Undefined if the engine has to read the file again, since only it has room. What a pipe had comes as the descriptor of a copy then. */
const contentsOf = r => (r.length > 1 ? readCopy(r[1]) : r[0]);
const readAgain = (file, encoding, flag) =>
  encoding === "buffer" ? realBinding().readFileSync(file, { __proto__: null, flag }) : fail(ENOMEM, ["read"]);
function readCopy(fd) {
  try {
    return realBinding().readFileSync(fd);
  } finally {
    $sys.closeDescriptor(fd);
  }
}
function stat(file, options) {
  const { throwIfNoEntry, bigint } = optionsOf(options);
  return newCall(
    NAME,
    booleanOf(bigint) ? foundExactStats : foundStats,
    file,
    undefined,
    booleanOf(throwIfNoEntry, true),
  );
}
/** As in Bun, a long ASCII text is not copied. Many calls may wait with the same one. See fileJob. */
const contentOf = (x, encoding) =>
  typeof x === "string" && x.length >= 2 ** 15 && encoding === "utf8" && Buffer.byteLength(x) === x.length
    ? x
    : dataOf(x, encoding);
function write(file, data, options, usualFlag) {
  const [encoding, { flag, mode, signal, flush }] = [encodingOf(options, "utf8"), optionsOf(options)];
  const bytes = contentOf(data, encoding);
  const use = booleanOf(flush ?? false) ? WAITING : moving(bytes.length);
  const call = newCall(use, first, fileOf(file), bytes, flagsOf(flag ?? usualFlag), modeOf(mode ?? 0o666), flush);
  return withSignal(withData(call, data), signal);
}
function remove(path, options = NO_OPTIONS) {
  if (typeof options !== "object" || !options) unusual();
  if (["recursive", "force", "maxRetries", "retryDelay"].some(key => key in options && options[key] === undefined))
    unusual();
  const { recursive, force, maxRetries = 0, retryDelay = 100 } = $optionsIn(options);
  const use = booleanOf(recursive) || maxRetries ? WAITING : NAME;
  return newCall(use, first, pathOf(path), undefined, recursive, booleanOf(force), fdOf(maxRetries), fdOf(retryDelay));
}
const chown = (file, uid, gid) => newCall(NAME, first, file, undefined, idOf(uid), idOf(gid));
const utimes = (file, a, m) => newCall(NAME, first, file, undefined, ...timeOf(a), ...timeOf(m));
const findName = (path, options) => newCall(NAME, first, pathOf(path), encodingOf(options, "utf8"));
const addName = (from, to) => newCall(TWO_NAMES, first, pathOf(from), pathOf(to));
const flush = fd => newCall(WAITING, first, fdOf(fd));
const transfer = (fd, bytes, from, count, position, convert = first) =>
  newCall(moving(count), convert, fdOf(fd), bytes, integer(from, 0), integer(count, 0, bytes.length - from), position);

const OPERATIONS = {
  access: (path, mode) => newCall(NAME, toNull, pathOf(path), undefined, integer(mode ?? 0, 0, 7)),
  appendFile: (file, data, options) => write(file, data, options, "a"),
  chmod: (path, mode) => newCall(NAME, first, pathOf(path), undefined, 0, modeOf(mode)),
  chown: (path, uid, gid) => chown(pathOf(path), uid, gid),
  close: fd => newCall(NAME, first, fdOf(fd)),
  copyFile: (from, to, mode) => newCall(WAITING, first, pathOf(from), pathOf(to), integer(mode ?? 0, 0, 7)),
  cp: (from, to, recursive, errorOnExist, force) =>
    newCall(WAITING, first, pathOf(from), pathOf(to), !!recursive, !!errorOnExist, !!force),
  exists: path => newCall(NAME, isOne, typeof path === "string" ? path : $isObject(path) ? pathOf(path) : ""),
  fchmod: (fd, mode) => newCall(NAME, first, fdOf(fd), undefined, 0, modeOf(mode)),
  fchown: (fd, uid, gid) => chown(fdOf(fd), uid, gid),
  fdatasync: flush,
  fstat: (fd, options = undefined) => stat(fdOf(fd), options),
  fsync: flush,
  ftruncate: (fd, length = 0) => newCall(NAME, first, fdOf(fd), undefined, lengthOf(length)),
  futimes: (fd, a, m) => utimes(fdOf(fd), a, m),
  lchown: (path, uid, gid) => chown(pathOf(path), uid, gid),
  link: addName,
  lstat: (path, options = undefined) => stat(pathOf(path), options),
  lutimes: (path, a, m) => utimes(pathOf(path), a, m),
  mkdir(path, options) {
    const { recursive, mode } = optionsOf(
      typeof options === "number" || typeof options === "string" ? { mode: options } : options,
    );
    return newCall(NAME, first, pathOf(path), undefined, booleanOf(recursive), modeOf(mode ?? 0o777));
  },
  mkdtemp: findName,
  open(path, given, mode) {
    const flags = flagsOf(given ?? 0);
    return newCall(
      flags & $data.promptFlags ? NAME : OPENING,
      first,
      pathOf(path),
      undefined,
      flags,
      modeOf(mode ?? 0o666),
    );
  },
  read(fd, view, from, count, position) {
    const at = integer(typeof position === "bigint" ? Number(position) : (position ?? -1), -1);
    return withData(transfer(fd, targetOf(view), from ?? 0, count, at), view);
  },
  readdir(path, options) {
    const [encoding, { recursive, withFileTypes }] = [encodingOf(options, "utf8"), optionsOf(options)];
    const convert = booleanOf(withFileTypes) && encoding !== "buffer" ? entriesOf : all;
    return newCall(booleanOf(recursive) ? WAITING : WHOLE, convert, pathOf(path), encoding, recursive, withFileTypes);
  },
  readFile(file, options) {
    const { flag, signal } = optionsOf(options);
    const [source, encoding] = [fileOf(file), encodingOf(options, "buffer")];
    const convert = r => contentsOf(r) ?? readAgain(source, encoding, flag);
    return withSignal(newCall(WHOLE, convert, source, encoding, flagsOf(flag ?? 0)), signal);
  },
  readlink: findName,
  readv(fd, list, position) {
    // As IOV_MAX.
    const views = viewsOf(list, targetOf).slice(0, 1024);
    const bytes = Buffer.allocUnsafe(
      integer(
        views.reduce((sum, view) => sum + view.length, 0),
        1,
        2 ** 28,
      ),
    );
    const places = views.map(view => [view.length, $prelude.followWasmBytes(view)]);
    const call = transfer(fd, bytes, 0, bytes.length, positionOf(position), ([count]) => {
      let at = 0;
      places.forEach(([length, follow], n) => {
        const piece = bytes.subarray(at, Math.min((at += length), count));
        const view = follow ? follow() : views[n];
        // It may have been detached meanwhile.
        if (view.length) view.set(piece);
      });
      return count;
    });
    return withViews(call, views);
  },
  realpath(path, options) {
    const call = findName(path, options);
    if (call.file[0] === "/" || call.file[0] === 47) return call;
    // Until the engine starts, Bun's own resolver does not know the directory.
    call.shown = `${call.file}`.toWellFormed();
    return ((call.file = Buffer.concat([Buffer.from(`${process.cwd()}/`), Buffer.from(call.file)])), call);
  },
  realpathNative: findName,
  rename: addName,
  rm: remove,
  rmdir: remove,
  stat: (path, options = undefined) => stat(pathOf(path), options),
  statfs: (path, options) =>
    newCall(NAME, booleanOf(optionsOf(options).bigint) ? exactVolumeOf : volumeOf, pathOf(path)),
  symlink: (target, path, type) =>
    type == null || type === "dir" || type === "file" || type === "junction"
      ? newCall(NAME, first, pathOf(path), pathOf(target))
      : unusual(),
  truncate: (file, length) => newCall(OPENING, first, fileOf(file), undefined, lengthOf(length)),
  unlink: path => newCall(NAME, first, pathOf(path)),
  utimes: (path, a, m) => utimes(pathOf(path), a, m),
  write(fd, data, from, count, position) {
    const isText = typeof data === "string";
    // The engine's bytes are copied, and may be a whole memory of WebAssembly.
    if (
      $prelude.isHost(data) &&
      typeof from === "number" &&
      typeof count === "number" &&
      count &&
      ArrayBuffer.isView(data) &&
      data.byteLength > count + 4096
    )
      [data, from] = [partOfHostView(data, from, count), 0];
    const bytes = dataOf(data, isText && typeof count === "string" ? encodingOf(count, "utf8") : "utf8");
    // Bun ignores what comes behind an argument that is left out.
    if (isText || from == null || typeof from === "function")
      return withData(transfer(fd, bytes, 0, bytes.length, offsetOf(from)), data);
    if (count == null || typeof count === "function")
      return withData(transfer(fd, bytes, integer(from, 0), bytes.length - from, -1), data);
    return withData(transfer(fd, bytes, from, integer(count, 0, 2 ** 31 - 1), offsetOf(position)), data);
  },
  writeFile: (file, data, options) => write(file, data, options, "w"),
  writev(fd, list, position) {
    const views = viewsOf(list, $readableBytes);
    // The engine makes no copy.
    if (views.reduce((sum, view) => sum + view.length, 0) > 2 ** 29) unusual();
    const bytes = staticOnly(Buffer.concat(views.filter(view => view.length)));
    const count = bytes.length || (list.length ? 0 : unusual());
    return withViews(transfer(fd, bytes, 0, count, positionOf(position)), views);
  },
};

// Calls

const [ENOMEM, ENAMETOOLONG] = [-12, -36];
function errorOf(errno, [syscall, path, dest], call, key) {
  if (key === "readv" || key === "writev") syscall = call.c < 0 ? key : `p${key}`;
  // The path may only be too long with the directory in front.
  if (key === "realpath" && errno === ENAMETOOLONG && Buffer.byteLength(call.shown ?? path) < 4096) syscall = "lstat";
  const showsFd =
    syscall === "close" || syscall === "fdatasync" || ((key === "read" || key === "write") && call.c >= 0);
  const fd = showsFd && typeof call?.file === "number" ? call.file : undefined;
  const error = require("./errors").systemError(errno, syscall, call?.shown ?? path, dest, fd);
  // No call was made.
  if (errno === ENAMETOOLONG && syscall === "open" && Buffer.byteLength(path) >= 4096)
    (delete error.syscall, (error.message = error.message.slice(0, 4096)));
  return error;
}
function fail(errno, reply) {
  throw errorOf(errno, reply);
}
const abortError = signal => $makeAbortError(undefined, { cause: signal.reason });
/** By file: how many changes threads are making. Later calls follow them there, or they would nearly always overtake. */
const changing = new Map();
const CHANGES = /^(write|append|f(data)?sync|f?truncate|close|rename|unlink)/;
let areInline;
/** How many calls have been answered at once since the loop last came round, and who gets the first reply. */
let answered = 0;
let firstCallback;
/** Whether fileTry has been called since then. A status may be answered without it. */
let hasTried = false;
/** How many are on threads, and how many have lately been made beside several others. */
let [pending, overlaps] = [0, 0];
/** If that goes on, threads have the next replies ready while the program deals with one. */
function isAmongMany() {
  if (answered + pending >= 4) return overlaps > 255 || ++overlaps > 128;
  return overlaps > 0 && --overlaps > 240;
}
const [FIRST, AMONG_MANY, BESIDE_OTHERS] = [32, 128, 256];
function deliverFirst(reply) {
  const callback = firstCallback;
  ((firstCallback = undefined), (answered = 0), (hasTried = false));
  $prelude.noteFileTask();
  callback(reply);
}
const deliver = (callback, reply) =>
  $prelude.soon(answered++ ? callback : ((firstCallback = callback), deliverFirst), reply);
const listOf = (name, reply) => (typeof reply === "number" ? [name, "", "", reply] : reply);
const ignore = () => {};
/** All that a call keeps while it is under way. Closures would take twice the room, and there may be a million. */
const newJob = (name, call, callback, receiver, key) => ({
  name,
  call,
  callback,
  /** A promise, or an object with "resolve" and "reject". */
  receiver,
  key,
  reliefs: $prelude.hooks.reliefs,
  directory: $sys.directoryChanges(),
  context: undefined,
  reply: undefined,
});
function endJob(job) {
  pending--;
  const { file } = job.call;
  const changes = changing.size && changing.get(file);
  if (changes && CHANGES.test(job.name) && !--changes.count) changing.delete(file);
  $prelude.noteFileTask();
  job.reply = listOf(job.name, job.reply);
  job.callback(job);
}
/** Calls back with the reply. That is in a later turn, unless the call is prompt. Such a one is made at once, however long it takes. */
const request = (name, call, callback) => submit(newJob(name, call, job => callback(job.reply)));
function submit(job) {
  const { name, call, callback } = job;
  // A thread would hardly get there before what a FileSink has kept.
  $flushFileSinks?.();
  const { use, file, other, a, b, c, d } = call;
  if (call.isPrompt) {
    job.reply = $sys.fileCall(name, file, other, a, b, c, d);
    return queueMicrotask(() => callback(job));
  }
  // A second try would come after whatever the program does next. The check takes a descriptor, which a thread could miss.
  if (!pending && typeof file !== "number") $prelude.hooks.makeRoomFor?.(name);
  areInline ??= $sys.filesAreInline();
  const follows =
    changing.size && changing.has(file) && (!areInline || CHANGES.test(name) || /^read(File|Part)/.test(name));
  const news =
    (answered && (areInline || hasTried) ? 0 : FIRST) |
    (answered + pending > 1 ? BESIDE_OTHERS : 0) |
    (!areInline && isAmongMany() ? AMONG_MANY : 0);
  hasTried ||= !follows;
  const reply = !follows && $sys.fileTry(use | news, name, file, other, a, b, c, d);
  // The task still ends the burst.
  if (reply && call.isPrompt) return (deliver(ignore), (job.reply = reply), queueMicrotask(() => callback(job)));
  if (reply) return ((job.reply = reply), deliver(callback, job));
  const place = follows || use >= WAITING || file === 0 || news & AMONG_MANY ? -1 : answered;
  const early = require("./loop").awaitFileJob(job, place, endJob);
  if (early) return ((job.reply = listOf(name, early)), deliver(callback, job));
  pending++;
  if (CHANGES.test(name)) changing.getOrInsert(file, { count: 0 }).count++;
}
const closeUnclaimed = fd => $sys.closeDescriptor(fd);
const EMFILE = -24;
/** Of many calls that fail together, the first makes room for others. */
const hasHadRelief = before => before !== $prelude.hooks.reliefs || $prelude.mayOpenAgain(EMFILE, true);
const onlyReads = (name, call) => name === "readPart" || ((name === "open" || name === "readFile") && !call.a);
function isOneFree() {
  const fd = $sys.fileDuplicate(2);
  return fd >= 0 && ($sys.closeDescriptor(fd), true);
}
/**
 * After a pause, a server takes the clients that have come before it closes those that have left. The reply of a thread comes after both.
 * A call gets one such try, since it may need more than one descriptor. A change gets none, since it might undo a later one.
 */
const hasRoomByNow = (name, call, syscall) =>
  syscall === "open" && onlyReads(name, call) && !call.hasHadRoom && (call.hasHadRoom = isOneFree());
/** Takes a text, bytes or a descriptor. */
const isRelative = path => path !== undefined && typeof path !== "number" && path[0] !== "/" && path[0] !== 47;
/** A glob has been given the directory. A copy of a Blob has no second path if it has a descriptor. */
const needsDirectory = (name, { file, other }) =>
  name !== "glob" && (isRelative(file) || ((name === "cp" || name.startsWith("copy")) && !!other && isRelative(other)));
function start(name, call, resolve, reject, key) {
  resolve = $unlessDisposed(resolve, key === "open" ? closeUnclaimed : undefined);
  reject = $unlessDisposed(reject);
  startJob(newJob(name, call, callHandler, { resolve, reject }, key));
}
function promiseOf(name, call, key) {
  if ($unlessDisposed(ignore) !== ignore)
    return new Promise((resolve, reject) => start(name, call, resolve, reject, key));
  const promise = $sys.pendingPromise();
  const job = newJob(name, call, settlePromise, promise, key);
  try {
    startJob(job);
  } catch (error) {
    // Its reply may still come.
    ((job.receiver = undefined), $prelude.rejectPromise(promise, error));
  }
  return promise;
}
function startJob(job) {
  const { call } = job;
  // Its error then has the name that was tried.
  if (job.key === "mkdtemp") call.a = true;
  submit(job);
  if (call.views) holdViews(call);
}
const callResolve = ({ resolve }, value) => resolve(value);
const callReject = ({ reject }, error) => reject(error);
const callHandler = job => settle(job, callResolve, callReject);
const resolvePromise = (promise, x) => promise && ($sys.tryFulfill(promise, x) || $prelude.resolvePromise(promise, x));
const rejectPromise = (promise, error) => promise && $prelude.rejectPromise(promise, error);
const settlePromise = job => settle(job, resolvePromise, rejectPromise);
function settle(job, resolve, reject) {
  const { name, call, receiver, key, reply } = job;
  job.reply = undefined;
  if (call.views) releaseViews(call);
  const errno = reply.pop();
  if (
    errno === EMFILE &&
    !call.signal?.aborted &&
    // Its path would name another file.
    !(job.directory !== $sys.directoryChanges() && needsDirectory(name, call)) &&
    (hasRoomByNow(name, call, reply[0]) || hasHadRelief(job.reliefs))
  ) {
    ((job.reliefs = $prelude.hooks.reliefs), submit(job));
    return void (call.views && holdViews(call));
  }
  if (call.signal?.aborted) {
    // See contentsOf.
    if (!errno && name === "readFile" && reply.length > 1) $sys.closeDescriptor(reply[1]);
    return reject(receiver, abortError(call.signal));
  }
  if (errno) return reject(receiver, errorOf(errno, reply, call, key));
  let value;
  try {
    value = call.convert(reply);
  } catch (error) {
    return reject(receiver, error);
  }
  resolve(receiver, value);
}
/** Whether reading it as options may call the program. */
function mayHaveGetters(o) {
  if (typeof o !== "object" || ArrayBuffer.isView(o)) return false;
  for (; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) if (!$prelude.hasOnlyData(o)) return true;
  return false;
}
/** Undefined if the arguments are for the engine. */
function parsed(parse, args) {
  // That keeps the bytes of a path which a getter detaches or resizes.
  if (
    typeof args[0] === "object" &&
    !(args[0] instanceof URL) &&
    args.some((x, n) => n && !(x instanceof URL || x instanceof Date) && mayHaveGetters(x))
  )
    return;
  try {
    return parse(...args);
  } catch (error) {
    if (error !== UNUSUAL) throw error;
  }
}

const binding = { Stats, Dirent };
for (const key of Object.keys(OPERATIONS)) {
  const [parse, name] = [OPERATIONS[key], key.endsWith("v") ? key.slice(0, -1) : key];
  binding[key] = (...args) => {
    const call = parsed(parse, args);
    // Packages tell by this whether a file system has promises.
    if (key === "readFile" && args[0] === undefined)
      return Promise.reject(
        require("./interfaces").codedTypeError("ERR_INVALID_ARG_TYPE", "path must be a string or a file descriptor"),
      );
    if (!call) return realBinding()[key](...args);
    if (key === "open") call.convert = forFileHandle;
    return call.signal?.aborted ? Promise.reject(abortError(call.signal)) : promiseOf(name, call, key);
  };
  binding[`${key}Cb`] = (callback, ...args) => {
    const call = parsed(parse, args);
    if (!call) return realBinding()[`${key}Cb`](callback, ...args);
    if (call.signal?.aborted) return process.nextTick(callback, abortError(call.signal));
    start(name, call, value => callback(null, value), callback, key);
  };
  const run = (...args) => {
    const call = parsed(parse, args);
    if (!call || call.signal?.aborted) return realBinding()[`${key}Sync`](...args);
    const isPlainRead = key === "readFile" && !call.a && (call.other === "utf8" || call.other === "buffer");
    const content = isPlainRead && $sys.fileContent(call.file, call.other === "utf8");
    if (typeof content !== "number" && content) return content;
    if (typeof content === "number" && !$prelude.mayOpenAgain(content)) return readOpened(content, call);
    let reply, errno;
    do reply = $sys.fileCall(name, call.file, call.other, call.a, call.b, call.c, call.d);
    while ((errno = reply.pop()) && $prelude.mayOpenAgain(errno));
    if (errno) throw errorOf(errno, reply, call, key);
    return call.convert(reply);
  };
  binding[`${key}Sync`] = Object.defineProperty(run, "length", { value: parse.length });
}

// files.h answers the commonest calls.

const ENOENT = -2;
const plainError = (errno, syscall, path) => require("./errors").systemError(errno, syscall, path);
/** Of a file that files.h has only opened, or failed to. */
function readOpened(fd, call) {
  if (fd < 0) throw errorOf(fd, ["open", call.file], call);
  try {
    const reply = $sys.fileCall("readFile", fd, call.other, 0, 0, 0, 0);
    const errno = reply.pop();
    if (errno) throw errorOf(errno, errno === ENOMEM ? ["read", call.file] : reply, call);
    return call.convert(reply);
  } finally {
    $sys.closeDescriptor(fd);
  }
}
const { statSync, lstatSync, readlinkSync, realpathSync, realpathNativeSync } = binding;
const isFlag = x => x === undefined || typeof x === "boolean";
const statusOf = (path, follows, isExact) =>
  $sys.fileStatus(path, follows, isExact, (isExact ? BigIntStats : Stats).prototype);
function status(path, options, follows) {
  const slowly = follows ? statSync : lstatSync;
  let throwIfNoEntry, bigint;
  if (typeof path === "string" && typeof options === "object" && options && !(options instanceof String))
    ({ throwIfNoEntry, bigint } = $optionsIn(options));
  else if (options != null) return slowly(path, options);
  const found = isFlag(bigint) && isFlag(throwIfNoEntry) ? statusOf(path, follows, bigint) : undefined;
  if (typeof found !== "number") return found ?? slowly(path, options && { throwIfNoEntry, bigint });
  if (found !== ENOENT || throwIfNoEntry !== false) throw plainError(found, follows ? "stat" : "lstat", path);
}
const wantsText = options => options === undefined || options === "utf8";
function foundName(found, syscall, path) {
  if (typeof found === "number") throw plainError(found, syscall, path);
  return found;
}
binding.statSync = (path, options = undefined) => status(path, options, true);
binding.lstatSync = (path, options = undefined) => status(path, options, false);
binding.readlinkSync = (path, options) =>
  (wantsText(options) && foundName($sys.fileLink(path), "readlink", path)) || readlinkSync(path, options);
binding.realpathSync = (path, options) =>
  (wantsText(options) && foundName($sys.fileRealPath(path), "lstat", path)) || realpathSync(path, options);
binding.realpathNativeSync = (path, options) =>
  (wantsText(options) && foundName($sys.fileRealPath(path), "realpath", path)) || realpathNativeSync(path, options);
const { readSync, writeSync } = binding;
function counted(count, key, file, position) {
  if (count < 0) throw errorOf(count, [key, "", ""], { __proto__: null, file, c: position ?? -1 }, key);
  return count;
}
binding.readSync = (fd, view, from, count, position) =>
  counted($sys.fileRead(fd, view, from, count, position), "read", fd, position) ??
  readSync(fd, view, from, count, position);
binding.writeSync = function (fd, data, from, count, position) {
  const isText = typeof data === "string";
  const written =
    from === undefined && count === undefined
      ? $sys.fileWrite(fd, data, 0, isText ? data.length : $prelude.sizeOfView(data), undefined)
      : isText
        ? undefined
        : $sys.fileWrite(fd, data, from, count, position);
  return (
    counted(written, "write", fd, from === undefined ? -1 : position) ??
    (arguments.length > 2 ? writeSync(fd, data, from, count, position) : writeSync(fd, data))
  );
};

const realPathOf = path => $sys.fileRealPath(path);
for (const [key, syscall, ask, askCache] of [
  ["stat", "stat", path => statusOf(path, true, false), path => statusOf(path, true, null)],
  ["lstat", "lstat", path => statusOf(path, false, false), path => statusOf(path, false, null)],
  ["readlink", "readlink", path => $sys.fileLink(path), () => false],
  ["realpathNative", "realpath", realPathOf, path => $sys.fileIsCached(path) && realPathOf(path)],
]) {
  const slowly = binding[key];
  binding[key] = (...args) => {
    const path = args[0];
    const isPlain = args[1] === undefined && typeof path === "string" && !$flushFileSinks;
    const found =
      isPlain &&
      ((areInline ??= $sys.filesAreInline())
        ? $sys.fileIsAtHand(path, !answered) && ask(path)
        : !isAmongMany() && !(changing.size && changing.has(path)) && askCache(path));
    if (!found) return slowly(...args);
    if (areInline) $sys.fileIsDone();
    return new Promise((resolve, reject) =>
      deliver(
        $unlessDisposed(typeof found === "number" ? () => reject(plainError(found, syscall, path)) : resolve),
        found,
      ),
    );
  };
}

for (const key of ["watch", "watchFile"])
  binding[key] = (...args) => parsed(require("./watchers")[key], args) ?? realBinding()[key](...args);
$provide("internal/fs/binding", binding);

// What the patches of files.build.ts use

/** With about so many, the engine would have collected too. */
const MAX_LOST_HANDLES = 8192;
/** For a FileHandle that was never closed. The engine's collector takes a while to notice one, and programs get by because of that. */
class HandleRegistry {
  #tokens = new WeakMap();
  constructor(onLost) {
    const timers = new Map();
    const report = held => (clearTimeout(timers.get(held)), timers.delete(held), onLost(held));
    const reportAll = () => timers.forEach((_, held) => report(held));
    this.releaser = held => () => {
      timers.set(
        held,
        $prelude.afterInBackground(() => report(held), 30e3, false),
      );
      if (timers.size === MAX_LOST_HANDLES) $prelude.soon(reportAll);
    };
    const { afterDemandedCollection: other } = $prelude.hooks;
    $prelude.hooks.afterDemandedCollection = () => (other?.(), timers.size && $prelude.soon(reportAll));
  }
  register(handle, held) {
    this.#tokens.set(handle, $prelude.whenUnused(this.releaser(held)));
  }
  unregister(handle) {
    const token = this.#tokens.get(handle);
    if (token) ((token.release = undefined), this.#tokens.delete(handle));
  }
}
/** Bun has not opened a URL or the bytes of a path. */
function appenderTo(fd) {
  const file = parsed(fileOf, [fd]);
  if (file === undefined) return Bun.file(fd).writer();
  const { FileSink, writerOf } = require("./sinks");
  const writer = writerOf(file);
  const sink = new FileSink(writer);
  // A small chunk is only written at the end of the turn.
  let failure;
  writer.onError = error => (failure ??= error);
  function checked(result) {
    if (failure) throw failure;
    return result;
  }
  return { write: chunk => checked(sink.write(chunk)), end: () => checked(sink.end()) };
}

module.exports = {
  OPERATIONS,
  WAITING,
  newCall,
  moving,
  contentsOf,
  binding,
  request,
  start,
  parsed,
  pathOf,
  fileOf,
  booleanOf,
  encodingOf,
  signalOf,
  unusual,
  HandleRegistry,
  appenderTo,
};
