// fs.watch as path_watcher.rs does it, and fs.watchFile as node_fs_stat_watcher.rs does.

const { OPERATIONS, request, pathOf, booleanOf, encodingOf, signalOf, unusual } = require("./files");
const { statsOf, exactStatsOf } = require("./stats");
const { basename, resolve } = require("node:path");

const [MODIFY, ATTRIB, MOVED_FROM, MOVED_TO, CREATE, DELETE, DELETE_SELF, MOVE_SELF] = [
  2, 4, 64, 128, 256, 512, 1024, 2048,
];
const [OVERFLOW, IGNORED, ONLY_DIRECTORY, MASK_ADD, IS_DIRECTORY] = [2 ** 14, 2 ** 15, 2 ** 24, 2 ** 29, 2 ** 30];
const RENAMES = MOVED_FROM | MOVED_TO | CREATE | DELETE | DELETE_SELF | MOVE_SELF;
const OF_FILE = MODIFY | ATTRIB | DELETE_SELF | MOVE_SELF | MASK_ADD;
const OF_DIRECTORY = OF_FILE | RENAMES | ONLY_DIRECTORY;
const [ENOENT, ENOTDIR] = [-2, -20];
const watchError = (errno, path) => require("./errors").systemError(errno, "watch", path);

// Below, a name has one character for each of its bytes.

const bytesOf = name => Buffer.from(name, "latin1");
const below = (directory, name) => (directory && name ? `${directory}/${name}` : directory + name);
let notifier = -1;
/** For each watch of the kernel: its watchers, with the name that each has for it. */
const owners = new Map();
function openNotifier() {
  if (notifier >= 0) return notifier;
  if ((notifier = $sys.notifierOpen()) < 0) return $prelude.mayOpenAgain(notifier, true) ? openNotifier() : notifier;
  const { Watch, READABLE } = require("./loop");
  const watch = new Watch(notifier, readEvents).inBackground();
  const error = ((watch.context = undefined), watch.want(READABLE));
  return error ? ($sys.closeDescriptor(notifier), (notifier = error)) : notifier;
}
function readEvents() {
  const bytes = $sys.readSome(notifier);
  for (let at = 0, end; at < bytes.length; at = end) {
    end = at + 16 + bytes.readUInt32LE(at + 12);
    const [id, mask, [name]] = [
      bytes.readInt32LE(at),
      bytes.readUInt32LE(at + 4),
      bytes.toString("latin1", at + 16, end).split("\0", 1),
    ];
    if (mask & OVERFLOW)
      for (const watcher of new Set([...owners.values()].flatMap(each => [...each.keys()])))
        watcher.send("change", null);
    for (const [watcher, place] of owners.get(id) ?? []) watcher.notice(id, mask, place, name);
    if (mask & IGNORED) owners.delete(id);
  }
}

class Watcher {
  #isOpen = false;
  #ids = new Set();
  #context = $sys.context();
  #isHeld = false;
  #last;
  #lastTime;
  constructor(listener, encoding, signal) {
    [this.listener, this.encoding, this.signal] = [listener, encoding, signal];
    this.abort = () => {
      try {
        this.listener?.("error", signal.reason, true);
      } catch (error) {
        $prelude.report(error);
      }
      this.close();
    };
  }
  /** Returns an errno. */
  start(path, isRecursive) {
    const [real, status] = [$sys.fileCall("realpathNative", path, "latin1"), $sys.fileCall("stat", path, "", true)];
    if ($prelude.mayOpenAgain(real.at(-1), true)) return this.start(path, isRecursive);
    [this.root, this.isFile, this.isRecursive] = [real[0], status[2] >> 12 !== 4, isRecursive];
    const errno = real.at(-1) || status.at(-1) || Math.min(openNotifier(), 0) || this.#add("");
    if (!errno && isRecursive && !this.isFile) this.#addTree("", false);
    if (!errno) $prelude.expectEvents(1);
    return ((this.#isOpen = !errno), errno);
  }
  #add(place) {
    const id = $sys.notifierAdd(notifier, bytesOf(below(this.root, place)), this.isFile ? OF_FILE : OF_DIRECTORY);
    if (id < 0) return id;
    if (!owners.has(id)) owners.set(id, new Map());
    if (owners.get(id).get(this) !== "") owners.get(id).set(this, place);
    return (this.#ids.add(id), 0);
  }
  #addTree(top, isNew) {
    let failure;
    const add = place => {
      const [path, errno] = [bytesOf(below(this.root, place)), place && this.#add(place)];
      if (errno && errno !== ENOENT && errno !== ENOTDIR) failure ??= watchError(errno, `${path}`);
      let entries;
      do entries = $sys.fileCall("readdir", path, "latin1", false, true);
      while ($prelude.mayOpenAgain(entries.at(-1), true));
      for (let n = entries.pop() ? Infinity : 0; n < entries.length; n += 3) {
        if (isNew) this.#emit("rename", below(place, entries[n]));
        if (entries[n + 1] === 2) add(below(place, entries[n]));
      }
    };
    add(top);
    if (failure) this.send("error", failure);
  }
  notice(id, mask, place, name) {
    const isItself = this.isFile || !(place || name || this.isRecursive);
    const shown = isItself ? basename(this.root) : below(place, name);
    if (mask & IGNORED) return (this.#ids.delete(id), isItself && this.send("rename", shown));
    this.#emit(mask & RENAMES ? "rename" : "change", shown);
    if (this.isRecursive && name && mask & IS_DIRECTORY && mask & (CREATE | MOVED_TO)) this.#addTree(shown, true);
  }
  #emit(type, name) {
    const now = performance.now();
    if (this.#last === type + name && now - this.#lastTime <= 1) return;
    [this.#last, this.#lastTime] = [type + name, now];
    this.send(type, name);
  }
  send(type, x) {
    const value =
      typeof x !== "string"
        ? x
        : !x
          ? undefined
          : this.encoding === "buffer"
            ? bytesOf(x)
            : bytesOf(x).toString(this.encoding);
    $prelude.soon(() => ($sys.setContext(this.#context), this.listener?.(type, value)));
  }
  close() {
    const { listener } = this;
    if (this.#isOpen) ((this.#isOpen = false), $prelude.expectEvents(-1));
    for (const id of this.#ids)
      if (owners.get(id).delete(this) && !owners.get(id).size) (owners.delete(id), $sys.notifierRemove(notifier, id));
    (this.#ids.clear(), this.unref(), this.signal?.removeEventListener("abort", this.abort));
    this.listener = undefined;
    listener?.("close", undefined);
  }
  ref() {
    if (!this.#isHeld && this.listener) ((this.#isHeld = true), $prelude.hold(1));
  }
  unref() {
    if (this.#isHeld) ((this.#isHeld = false), $prelude.hold(-1));
  }
}
function watch(given, options, listener) {
  const path = pathOf(given);
  if (typeof options !== "object" || options.verbose || `${path}`.startsWith("file:") || $isInModuleGraph()) unusual();
  const [isHeld, isRecursive, signal] = [
    booleanOf(options.persistent ?? true),
    booleanOf(options.recursive ?? false),
    signalOf(options.signal),
  ];
  const watcher = new Watcher(listener, encodingOf(options, "utf8"), signal);
  if (signal?.aborted) return ($prelude.soon(watcher.abort), watcher);
  const errno = watcher.start(
    typeof path === "string" ? resolve(path) + (path.endsWith("/") ? "/" : "") : path,
    isRecursive,
  );
  if (errno) throw watchError(errno, `${path}`);
  signal?.addEventListener("abort", watcher.abort, { $kFollows: true });
  return (isHeld && watcher.ref(), watcher);
}

const NO_FILE = Array(18).fill(0);
const ACCESS_TIME = 10;
function watchFile(path, options, listener) {
  const {
    persistent,
    bigint,
    interval = 5007,
  } = typeof options === "object" ? (options ?? {}) : options === undefined ? {} : unusual();
  const [call, convert, isHeld] = [
    OPERATIONS.stat(path),
    booleanOf(bigint) ? exactStatsOf : statsOf,
    booleanOf(persistent, true),
  ];
  let [isAsking, isClosed, last] = [false, false];
  function compare(reply) {
    const [now, before] = [reply.pop() ? NO_FILE : reply, last];
    isAsking = false;
    if (isClosed || before?.every((x, n) => x === now[n] || (n & ~1) === ACCESS_TIME)) return;
    last = now;
    if (before || now === NO_FILE) listener(convert(now), convert(before ?? now));
  }
  const look = () => isAsking || ((isAsking = true), request("stat", call, compare));
  const timer = setInterval(look, typeof interval === "number" ? Math.max(interval | 0, 5) : unusual());
  if ((look(), !isHeld)) timer.unref();
  return { close: () => ((isClosed = true), clearInterval(timer)), ref: () => timer.ref(), unref: () => timer.unref() };
}

module.exports = { watch, watchFile };
