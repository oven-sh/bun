// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/watcher.js
const {
  ArrayPrototypePush,
  ObjectAssign,
  Promise,
  PromiseResolve,
  SafeMap,
  SafeSet,
  SymbolAsyncIterator,
} = require("internal/node_primordials");

const { EventEmitter } = require("node:events");
const { basename, join } = require("node:path");
const { setInterval, clearInterval } = require("node:timers");
const { kEmptyObject } = require("internal/shared");

class VFSWatcher extends EventEmitter {
  #vfs;
  #path;
  #interval;
  #timer = null;
  #lastStats = null;
  #closed = false;
  #persistent;
  #recursive;
  #encoding;
  #trackedFiles;
  #signal;
  #abortHandler = null;

  constructor(provider, path, options = kEmptyObject) {
    super();

    this.#vfs = provider;
    this.#path = path;
    this.#interval = options.interval ?? 100;
    this.#persistent = options.persistent !== false;
    this.#recursive = options.recursive === true;
    this.#encoding = options.encoding;
    this.#trackedFiles = new SafeMap(); // path -> { stats, relativePath }
    this.#signal = options.signal;

    if (this.#signal) {
      if (this.#signal.aborted) {
        this.close();
        return;
      }
      this.#abortHandler = () => this.close();
      this.#signal.addEventListener("abort", this.#abortHandler, { once: true });
    }

    this.#lastStats = this.#getStatsFor(this.#path);

    if (this.#lastStats?.isDirectory()) this.#scan(this.#path, "", false);

    this.#startPolling();
  }

  #encodeFilename(filename) {
    if (this.#encoding === "buffer") {
      return Buffer.from(filename);
    }
    return filename;
  }

  #startPolling() {
    if (this.#closed) return;

    this.#timer = setInterval(() => this.#poll(), this.#interval);

    if (!this.#persistent && this.#timer.unref) {
      this.#timer.unref();
    }
  }

  #poll() {
    if (this.#closed) return;

    if (this.#lastStats?.isDirectory()) {
      this.#pollDirectory();
      return;
    }

    const newStats = this.#getStatsFor(this.#path);

    if (this.#statsChanged(this.#lastStats, newStats)) {
      const eventType = this.#determineEventType(this.#lastStats, newStats);
      const filename = this.#encodeFilename(basename(this.#path));
      this.emit("change", eventType, filename);
    }

    this.#lastStats = newStats;
  }

  #pollDirectory() {
    this.#scan(this.#path, "", true);

    for (const { 0: filePath, 1: info } of this.#trackedFiles) {
      const newStats = this.#getStatsFor(filePath);
      if (newStats === null && info.stats !== null) {
        this.emit("change", "rename", this.#encodeFilename(info.relativePath));
        this.#trackedFiles.delete(filePath);
      } else if (this.#statsChanged(info.stats, newStats)) {
        const eventType = this.#determineEventType(info.stats, newStats);
        this.emit("change", eventType, this.#encodeFilename(info.relativePath));
        info.stats = newStats;
      }
    }
  }

  #scan(dirPath, relativePath, reportNewEntries) {
    try {
      const recursive = this.#recursive;
      const entries = recursive
        ? this.#vfs.readdirSync(dirPath, { withFileTypes: true })
        : this.#vfs.readdirSync(dirPath);
      for (const entry of entries) {
        const name = recursive ? entry.name : entry;
        const fullPath = join(dirPath, name);
        const relPath = relativePath ? join(relativePath, name) : name;

        if (recursive && entry.isDirectory()) {
          this.#scan(fullPath, relPath, reportNewEntries);
        } else if (!this.#trackedFiles.has(fullPath)) {
          this.#trackedFiles.set(fullPath, { stats: this.#getStatsFor(fullPath), relativePath: relPath });
          if (reportNewEntries) this.emit("change", "rename", this.#encodeFilename(relPath));
        }
      }
    } catch {
      // Directory might not exist or be readable
    }
  }

  #getStatsFor(filePath) {
    try {
      return this.#vfs.statSync(filePath);
    } catch {
      return null;
    }
  }

  #statsChanged(oldStats, newStats) {
    if ((oldStats === null) !== (newStats === null)) {
      return true;
    }

    if (oldStats === null && newStats === null) {
      return false;
    }

    if (oldStats.mtimeMs !== newStats.mtimeMs) {
      return true;
    }
    if (oldStats.size !== newStats.size) {
      return true;
    }

    return false;
  }

  #determineEventType(oldStats, newStats) {
    if ((oldStats === null) !== (newStats === null)) {
      return "rename";
    }
    return "change";
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;

    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }

    this.#trackedFiles.clear();

    if (this.#signal && this.#abortHandler) {
      this.#signal.removeEventListener("abort", this.#abortHandler);
    }

    this.emit("close");
  }

  unref() {
    this.#timer?.unref?.();
    return this;
  }

  ref() {
    this.#timer?.ref?.();
    return this;
  }
}

class VFSStatWatcher extends EventEmitter {
  #vfs;
  #path;
  #interval;
  #persistent;
  #bigint;
  #closed = false;
  #timer = null;
  #lastStats;
  #listeners;

  constructor(provider, path, options = kEmptyObject) {
    super();

    this.#vfs = provider;
    this.#path = path;
    this.#interval = options.interval ?? 5007;
    this.#persistent = options.persistent !== false;
    this.#bigint = options.bigint === true;
    this.#listeners = new SafeSet();

    this.#lastStats = this.#getStats();

    this.#startPolling();
  }

  #getStats() {
    try {
      return this.#vfs.statSync(this.#path, { bigint: this.#bigint });
    } catch {
      return this.#createZeroStats();
    }
  }

  #createZeroStats() {
    const { createZeroStats } = require("internal/vfs/stats");
    return createZeroStats({ bigint: this.#bigint });
  }

  #startPolling() {
    if (this.#closed) return;

    this.#timer = setInterval(() => this.#poll(), this.#interval);

    if (!this.#persistent && this.#timer.unref) {
      this.#timer.unref();
    }
  }

  #poll() {
    if (this.#closed) return;

    const newStats = this.#getStats();

    if (this.#statsChanged(this.#lastStats, newStats)) {
      const prevStats = this.#lastStats;
      this.#lastStats = newStats;
      this.emit("change", newStats, prevStats);
    }
  }

  #statsChanged(oldStats, newStats) {
    if (oldStats.mtimeMs !== newStats.mtimeMs) {
      return true;
    }
    if (oldStats.ctimeMs !== newStats.ctimeMs) {
      return true;
    }
    if (oldStats.size !== newStats.size) {
      return true;
    }
    return false;
  }

  addListener(event, listener) {
    if (event === "change") {
      this.#listeners.add(listener);
    }
    super.addListener(event, listener);
    return this;
  }

  removeListener(event, listener) {
    if (event === "change") {
      this.#listeners.delete(listener);
    }
    super.removeListener(event, listener);
    return this;
  }

  removeAllListeners(eventName) {
    if (eventName === "change") {
      this.#listeners.clear();
    }
    super.removeAllListeners(eventName);
    return this;
  }

  hasNoListeners() {
    return this.#listeners.size === 0;
  }

  stop() {
    if (this.#closed) return;
    this.#closed = true;

    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }

    this.emit("stop");
  }

  unref() {
    this.#timer?.unref?.();
    return this;
  }

  ref() {
    this.#timer?.ref?.();
    return this;
  }
}

const kMaxPendingEvents = 1024;

class VFSWatchAsyncIterable {
  #watcher;
  #closed = false;
  #pendingEvents = [];
  #pendingResolvers = [];

  constructor(provider, path, options = kEmptyObject) {
    // Strip signal from options passed to VFSWatcher - we handle abort
    // at the iterable level to reject pending next() with AbortError
    // instead of resolving with done:true via the 'close' event.
    const signal = options.signal;
    const watcherOptions = ObjectAssign({ __proto__: null }, options);
    delete watcherOptions.signal;
    this.#watcher = new VFSWatcher(provider, path, watcherOptions);

    this.#watcher.on("change", (eventType, filename) => {
      const event = { eventType, filename };
      if (this.#pendingResolvers.length > 0) {
        const { resolve } = this.#pendingResolvers.shift();
        resolve({ done: false, value: event });
      } else if (this.#pendingEvents.length < kMaxPendingEvents) {
        ArrayPrototypePush(this.#pendingEvents, event);
      }
      // Drop events when queue is full to prevent unbounded memory growth
    });

    this.#watcher.on("close", () => {
      this.#closed = true;
      while (this.#pendingResolvers.length > 0) {
        const { resolve } = this.#pendingResolvers.shift();
        resolve({ done: true, value: undefined });
      }
    });

    if (signal) {
      const onAbort = () => {
        this.#closed = true;
        const err = $makeAbortError(undefined, { cause: signal.reason });
        while (this.#pendingResolvers.length > 0) {
          const { reject } = this.#pendingResolvers.shift();
          reject(err);
        }
        this.#watcher.close();
      };
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }
  }

  [SymbolAsyncIterator]() {
    return this;
  }

  next() {
    if (this.#closed) {
      return PromiseResolve({ done: true, value: undefined });
    }

    if (this.#pendingEvents.length > 0) {
      const event = this.#pendingEvents.shift();
      return PromiseResolve({ done: false, value: event });
    }

    return new Promise((resolve, reject) => {
      ArrayPrototypePush(this.#pendingResolvers, { resolve, reject });
    });
  }

  return() {
    this.#watcher.close();
    return PromiseResolve({ done: true, value: undefined });
  }

  throw(error) {
    this.#watcher.close();
    return PromiseResolve({ done: true, value: undefined });
  }
}

export default {
  VFSWatcher,
  VFSStatWatcher,
  VFSWatchAsyncIterable,
};
