"use dough";
import { EventEmitter } from "node:events";
import { describe, failure } from "node:fs/raw";
import * as notices from "node:io/notices";
import * as raw from "node:io/raw";
import { basename, join, resolve } from "typed:path";
import { pathNamed, pathOf, readdirSync, realpathSync, statSync, statsOf } from "./fs-sync.ts";

const HANDLE = {};

const errors = require("internal/errors"), OF_FILE = 0xc06, OF_DIRECTORY = 0x1000fc6, RENAMES = 0xfc0, ARRIVES = 0x180, OVERFLOW = 0x4000, IGNORED = 0x8000, IS_DIRECTORY = 0x40000000;

class FSWatcher extends EventEmitter {
  _handle = Object.create(HANDLE);
  #fd;
  #root;
  #isFile;
  #goesDown;
  #encoding;
  #reading;
  #isHeld;
  #places = new Map();
  #last = ["", "", 0];

  constructor(path, { persistent = true, recursive = false, encoding, signal, ignore }, listener) {
    super();
    $$check(typeof persistent === "boolean" && typeof recursive === "boolean" && ignore === undefined && (!signal || signal instanceof AbortSignal));
    $$check(!encoding || encoding === "buffer" || Buffer.isEncoding(encoding));
    [this.#isHeld, this.#goesDown, this.#encoding] = [persistent, recursive, encoding || "utf8"];
    if (typeof listener === "function") this.on("change", listener);
    const fd = (this.#fd = notices.open()), stop = () => this.#fd >= 0 && (this.emit("error", signal.reason), this.close());
    let errno = fd;
    try {
      this.#isFile = !statSync(path).isDirectory();
      this.#root = realpathSync(path);
      if (fd >= 0) errno = this.#add("");
    } catch (e) {
      errno = e.errno;
    }
    if (errno < 0 && fd >= 0) raw.close(fd);
    if (errno < 0) throw Object.assign(failure(errno, "watch", path), { filename: path });
    if (recursive && !this.#isFile) this.#addBelow("", false);
    this.#listen();
    if (signal?.aborted) $$asTask(stop);
    else if (signal) signal.addEventListener("abort", stop, { once: true }), this.once("close", () => signal.removeEventListener("abort", stop));
  }

  #add(place) {
    const watch = notices.add(this.#fd, join(this.#root, place), this.#isFile ? OF_FILE : OF_DIRECTORY);
    if (watch >= 0) this.#places.set(watch, place);
    return watch;
  }

  #addBelow(place, isNew) {
    let found = [];
    try {
      found = readdirSync(join(this.#root, place), { withFileTypes: true });
    } catch {}
    for (const it of found) {
      const at = join(place, it.name), watch = it.isDirectory() ? this.#add(at) : 0;
      $$check(watch >= 0 || watch === -2 || watch === -20);
      if (isNew) this.#note("rename", at);
      if (it.isDirectory()) this.#addBelow(at, isNew);
    }
  }

  #tell(type, name) {
    const shown = name === "" ? undefined : this.#encoding === "buffer" ? Buffer.from(name) : Buffer.from(name).toString(this.#encoding);
    $$asTask(() => this.#fd >= 0 && this.emit("change", type, shown));
  }

  #note(type, name) {
    const now = Date.now(), [lastType, lastName, then] = this.#last;
    if (now - then <= 1 && type === lastType && name === lastName) return;
    this.#last = [type, name, now];
    this.#tell(type, name);
  }

  #notice(watch, events, name) {
    const place = this.#places.get(watch), isItself = this.#isFile || (place === "" && name === "" && !this.#goesDown);
    $$check((events & OVERFLOW) === 0 && !name.includes("\ufffd"));
    if (place === undefined) return;
    if (events & IGNORED) return this.#places.delete(watch), isItself && this.#tell("rename", basename(this.#root));
    const at = isItself ? basename(this.#root) : place && name ? place + "/" + name : place || name;
    this.#note(events & RENAMES ? "rename" : "change", at);
    if (this.#goesDown && events & IS_DIRECTORY && events & ARRIVES && name) this.#add(at), this.#addBelow(at, true);
  }

  #listen() {
    this.#reading = raw.watch(this.#fd, false, () => {
      const all = notices.read(this.#fd);
      for (let i = 0; i < all.length; i += 3) this.#notice(all[i], all[i + 1], all[i + 2].toString());
      this.#listen();
    });
    this.#reading.isWaitedFor = this.#isHeld;
  }

  close() {
    if (this.#fd < 0) return;
    this.#reading.stop();
    raw.close(this.#fd);
    this.#fd = -1;
    queueMicrotask(() => this.emit("close"));
  }

  ref() {
    this.#reading.isWaitedFor = this.#isHeld = true;
    return this;
  }

  unref() {
    this.#reading.isWaitedFor = this.#isHeld = false;
    return this;
  }
}

export function watch(path, options, listener) {
  if (typeof options === "function") [options, listener] = [undefined, options];
  $$check(typeof path === "string" || path instanceof URL || path instanceof Uint8Array);
  return new FSWatcher(pathOf(path, "filename"), typeof options === "string" ? { encoding: options } : (options ?? {}), listener);
}

export function watching(path, options) {
  const queue = [], { signal, ...rest } = typeof options === "string" ? { encoding: options } : (options ?? {});
  let wake = () => {};
  $$check(rest.maxQueue === undefined && rest.overflow === undefined);
  const watcher = watch(path, rest, (eventType, filename) => (queue.push({ __proto__: null, eventType, filename }), wake())), stop = () => wake();
  signal?.addEventListener("abort", stop, { once: true });
  return (async function* () {
    try {
      for (;;) {
        if (signal?.aborted) throw $$abortError(signal.reason);
        if (queue.length > 0) yield queue.shift();
        else await new Promise(go => (wake = go));
      }
    } finally {
      watcher.close();
      signal?.removeEventListener("abort", stop);
    }
  })();
}

const polled = new Map(), NOTHING = Array(18).fill(0), ACCESS = 10;

class StatWatcher extends EventEmitter {
  _handle = Object.create(HANDLE);
  #timer;

  constructor(path, { persistent = true, bigint = false, interval = 5007 }) {
    super();
    $$check(typeof persistent === "boolean" && typeof bigint === "boolean" && typeof interval === "number");
    const look = () => {
      try {
        return describe("stat", path, true);
      } catch {
        return NOTHING;
      }
    };
    let facts = look(), shown = statsOf(facts, { bigint });
    if (facts === NOTHING) $$asTask(() => this.#timer && this.emit("change", shown, shown));
    this.#timer = setInterval(() => {
      const now = look(), before = shown;
      if (now.every((it, i) => it === facts[i] || i === ACCESS || i === ACCESS + 1)) return;
      [facts, shown] = [now, statsOf(now, { bigint })];
      this.emit("change", shown, before);
    }, Math.max(interval | 0, 5));
    if (!persistent) this.#timer.unref();
  }

  stop() {
    if (!this.#timer) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
    process.nextTick(() => this.emit("stop"));
  }

  ref() {
    this.#timer?.ref();
    return this;
  }

  unref() {
    this.#timer?.unref();
    return this;
  }
}

export function watchFile(path, options, listener) {
  const place = resolve(pathNamed(path, "path", "of type string or URL"));
  if (typeof options === "function" || options == null) [options, listener] = [{}, options ?? listener];
  errors.expectFunction(listener, "listener");
  if (!polled.has(place)) polled.set(place, new StatWatcher(place, options));
  return polled.get(place).on("change", listener);
}

export function unwatchFile(path, listener) {
  const place = resolve(pathOf(path)), it = polled.get(place);
  if (!it) return;
  if (typeof listener === "function") it.off("change", listener);
  else it.removeAllListeners("change");
  if (it.listenerCount("change") === 0) it.stop(), polled.delete(place);
}

$$unlisted(HANDLE, "onchange close ref unref");
$$lacks(FSWatcher.prototype, "start");
$$lacks(StatWatcher.prototype, "start");
