// Ported from Node.js v26.12.1 lib/internal/watch_mode/files_watcher.js
const {
  SafeMap,
  SafeSet,
  StringPrototypeEndsWith,
  StringPrototypeStartsWith,
} = require("internal/test_runner/primordials");

const { validateNumber, validateOneOf } = require("internal/test_runner/shims");
const { kEmptyObject } = require("internal/test_runner/shims");
const { TIMEOUT_MAX } = require("internal/test_runner/shims");

const EventEmitter = require("node:events");
const { addAbortListener } = require("internal/abort_listener");
const { readFileSync, statSync, watch } = require("node:fs");
const { resolve, dirname, sep } = require("node:path");
const { clearTimeout, setTimeout } = require("node:timers");

const supportsRecursiveWatching = process.platform === "win32" || process.platform === "darwin";

const supportsDirectoryWatching = supportsRecursiveWatching || process.platform === "linux";

const isParentPath = (parentCandidate, childCandidate) => {
  const parent = resolve(parentCandidate);
  const child = resolve(childCandidate);
  const normalizedParent = StringPrototypeEndsWith(parent, sep) ? parent : parent + sep;
  return StringPrototypeStartsWith(child, normalizedParent);
};

const hashOf = file => `${Bun.hash(readFileSync(file)) | 1n}`;

class FilesWatcher extends EventEmitter {
  #watchers = new SafeMap();
  #filteredFiles = new SafeSet();
  #dependencyOwners = new SafeMap();
  #ownerDependencies = new SafeMap();
  #debounceOwners = new SafeSet();
  #debounceTimer;
  #debounceTrigger;
  #debounce;
  #mode;
  #signal;

  constructor({ debounce = 200, mode = "filter", signal } = kEmptyObject) {
    super({ __proto__: null, captureRejections: true });

    validateNumber(debounce, "options.debounce", 0, TIMEOUT_MAX);
    validateOneOf(mode, "options.mode", ["filter", "all"]);
    this.#debounce = debounce;
    this.#mode = mode;
    this.#signal = signal;

    if (signal) {
      addAbortListener(signal, () => this.clear());
    }
  }

  #isPathWatched(path) {
    if (this.#watchers.has(path)) {
      return true;
    }

    for (const { 0: watchedPath, 1: watcher } of this.#watchers.entries()) {
      if (watcher.recursive && isParentPath(watchedPath, path)) {
        return true;
      }
    }

    return false;
  }

  #removeWatchedChildren(path) {
    for (const { 0: watchedPath, 1: watcher } of this.#watchers.entries()) {
      if (path !== watchedPath && isParentPath(path, watchedPath)) {
        this.#unwatch(watcher);
        this.#watchers.delete(watchedPath);
      }
    }
  }

  #unwatch(watcher) {
    watcher.handle.removeAllListeners();
    watcher.handle.close();
  }

  #onChange(trigger, eventType) {
    if (this.#mode === "filter" && !this.#filteredFiles.has(trigger)) {
      return;
    }
    const owners = this.#dependencyOwners.get(trigger);
    if (owners) {
      for (const owner of owners) {
        this.#debounceOwners.add(owner);
      }
    }
    this.#debounceTrigger = trigger;
    clearTimeout(this.#debounceTimer);
    this.#debounceTimer = setTimeout(() => {
      this.#debounceTimer = null;
      this.emit("changed", { owners: this.#debounceOwners, eventType, trigger: this.#debounceTrigger });
      this.#debounceOwners.clear();
      this.#debounceTrigger = undefined;
    }, this.#debounce).unref();
  }

  watchPath(path, recursive = true, options = kEmptyObject) {
    if (this.#isPathWatched(path)) {
      return;
    }
    // `watchEntries` tells that `path` is a directory whose entries are
    // reported by name, as opposed to a single watched file.
    const { allowMissing = false, watchEntries = recursive } = options;

    const watcher = watch(path, { recursive, signal: this.#signal, throwIfNoEntry: !allowMissing });
    watcher.on("change", (eventType, fileName) => {
      // `fileName` can be `null` if it cannot be determined. See
      // https://github.com/nodejs/node/pull/49891#issuecomment-1744673430.
      this.#onChange(watchEntries ? resolve(path, fileName ?? "") : path, eventType);
    });
    this.#watchers.set(path, { handle: watcher, recursive });
    if (recursive) {
      this.#removeWatchedChildren(path);
    }
  }

  filterFile(file, owner, options = kEmptyObject) {
    if (!file) return;
    if (supportsRecursiveWatching) {
      this.watchPath(dirname(file), true, options);
    } else if (supportsDirectoryWatching) {
      // Watch the parent directory non-recursively rather than the file
      // itself. A watch bound to the file's inode stops receiving events once
      // the file is replaced via unlink+create or rename (atomic saves, Docker
      // Compose watch, ...), so only the first replacement would be detected.
      // Watching the directory keeps working across replacements, and unrelated
      // siblings are discarded by the `filter` mode check in `#onChange`.
      this.watchPath(dirname(file), false, { __proto__: null, ...options, watchEntries: true });
    } else {
      this.watchPath(file, false, options);
    }
    this.#filteredFiles.add(file);
    if (owner) {
      const owners = this.#dependencyOwners.get(file) ?? new SafeSet();
      const dependencies = this.#ownerDependencies.get(file) ?? new SafeSet();
      owners.add(owner);
      dependencies.add(file);
      this.#dependencyOwners.set(file, owners);
      this.#ownerDependencies.set(owner, dependencies);
    }
  }

  // The records of src/watcher/dependencies.rs
  watchChildProcessModules(child, key = null) {
    let pending = "";
    child.stdio[3].setEncoding("utf8").on("data", chunk => {
      const records = (pending + chunk).split("\0");
      pending = records.pop();
      for (const record of records) {
        const { 0: changed, 1: size, 2: content } = record.split(":", 3);
        const file = record.slice(changed.length + size.length + content.length + 3);
        try {
          this.filterFile(file, key);
          const now = file && statSync(file, { bigint: true, throwIfNoEntry: false });
          if (now && (`${now.ctimeNs}` !== changed || (content !== "0" && hashOf(file) !== content))) {
            this.#onChange(file, "change");
          }
        } catch {
          // Failed watching file. ignore
        }
      }
    });
  }
  unfilterFilesOwnedBy(owners) {
    owners.forEach(owner => {
      this.#ownerDependencies.get(owner)?.forEach(dependency => {
        this.#filteredFiles.delete(dependency);
        this.#dependencyOwners.get(dependency)?.delete(owner);
        if (this.#dependencyOwners.get(dependency)?.size === 0) {
          this.#dependencyOwners.delete(dependency);
        }
      });
      this.#filteredFiles.delete(owner);
      this.#dependencyOwners.delete(owner);
      this.#ownerDependencies.delete(owner);
    });
  }
  clear() {
    clearTimeout(this.#debounceTimer);
    this.#debounceTimer = null;
    this.#debounceOwners.clear();
    this.#debounceTrigger = undefined;
    this.#watchers.forEach(this.#unwatch);
    this.#watchers.clear();
    this.#filteredFiles.clear();
    this.#dependencyOwners.clear();
    this.#ownerDependencies.clear();
  }
}

export default { FilesWatcher };
