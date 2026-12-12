import { pathToFileURL } from "bun";
import { dlopen } from "bun:ffi";
import {
  bunEnv,
  bunExe,
  bunRun,
  bunRunAsScript,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isRoot,
  isWindows,
  substDrive,
  tempDir,
  tempDirWithFiles,
} from "harness";
import { mkfifo } from "mkfifo";
import { EventEmitter, once } from "node:events";
import fs, { FSWatcher } from "node:fs";
import { Worker } from "node:worker_threads";
import path from "path";

import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
// Because macOS (and possibly other operating systems) can return a watcher
// before it is actually watching, we need to repeat the operation to avoid
// a race condition.
function repeat(fn: any) {
  const interval = setInterval(fn, 20);
  return interval;
}
const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
const encodingFileName = `新建文夹件.txt`;
const testDir = tempDirWithFiles("watch", {
  "watch.txt": "hello",
  "relative.txt": "hello",
  "abort.txt": "hello",
  "url.txt": "hello",
  "close.txt": "hello",
  "close-close.txt": "hello",
  "sym-sync.txt": "hello",
  "sym.txt": "hello",
  [encodingFileName]: "hello",
  "sub dir with spaces": {
    "file.txt": "hello",
  },
});

describe("fs.watch", () => {
  test.concurrent("non-persistent watcher should not block the event loop", async () => {
    // https://github.com/joyent/node/issues/2293 - non-persistent watcher should not block the event loop
    expect(await bunRun(path.join(import.meta.dir, "fixtures", "persistent.js"))).toSpawn();
  });

  test.concurrent("watcher should close and not block the event loop", async () => {
    expect(await bunRun(path.join(import.meta.dir, "fixtures", "close.js"))).toSpawn();
  });

  test.concurrent("unref watcher should not block the event loop", async () => {
    expect(await bunRun(path.join(import.meta.dir, "fixtures", "unref.js"))).toSpawn();
  });

  test("should work with relative files", done => {
    try {
      bunRunAsScript(testDir, path.join(import.meta.dir, "fixtures", "relative.js"));
      done();
    } catch (e: any) {
      done(e);
    }
  });

  test.skipIf(!isWindows)("should work with a namespaced file path", async () => {
    using dir = tempDir("watch-namespaced", { "file.txt": "a" });
    const file = path.join(String(dir), "file.txt");
    const { promise, resolve, reject } = Promise.withResolvers();
    const watcher = fs.watch(path.toNamespacedPath(file), (...event) => resolve(event)).on("error", reject);
    try {
      fs.writeFileSync(file, "b");
      expect(await promise).toEqual(["change", "file.txt"]);
    } finally {
      watcher.close();
    }
  });

  test("should work with relative dirs", done => {
    try {
      const myrelativedir = path.join(testDir, "myrelativedir");
      try {
        fs.mkdirSync(myrelativedir);
      } catch {}
      fs.writeFileSync(path.join(myrelativedir, "relative.txt"), "hello");
      bunRunAsScript(testDir, path.join(import.meta.dir, "fixtures", "relative_dir.js"));
      done();
    } catch (e: any) {
      done(e);
    }
  });
  test("a separator after the directory is not part of the reported name", async () => {
    using dir = tempDir("watch-trailing-separator", { "a.txt": "" });
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const watcher = fs.watch(String(dir) + path.sep, (_, name) => name?.endsWith("a.txt") && resolve(name));
    watcher.on("error", reject);
    const interval = repeat(() => fs.writeFileSync(path.join(String(dir), "a.txt"), "x"));
    try {
      expect(await promise).toBe("a.txt");
    } finally {
      clearInterval(interval);
      watcher.close();
    }
  });
  test("add file/folder to folder", done => {
    let count = 0;
    const root = path.join(testDir, "add-directory");
    try {
      fs.mkdirSync(root);
    } catch {}
    let err: Error | undefined = undefined;
    const watcher = fs.watch(root, { signal: AbortSignal.timeout(3000) });
    watcher.on("change", (event, filename) => {
      count++;
      try {
        expect(["rename", "change"]).toContain(event);
        expect(["new-file.txt", "new-folder.txt"]).toContain(filename as string);
        if (count >= 2) {
          watcher.close();
        }
      } catch (e: any) {
        err = e;
        watcher.close();
      }
    });

    watcher.on("error", e => (err = e));
    watcher.on("close", () => {
      clearInterval(interval);
      done(err);
    });

    const interval = repeat(() => {
      fs.writeFileSync(path.join(root, "new-file.txt"), "hello");
      fs.mkdirSync(path.join(root, "new-folder.txt"));
      fs.rmdirSync(path.join(root, "new-folder.txt"));
    });
  });

  test("custom signal", async () => {
    const root = path.join(testDir, "custom-signal");
    try {
      fs.mkdirSync(root);
    } catch {}
    const controller = new AbortController();
    const watcher = fs.watch(root, { recursive: true, signal: controller.signal });
    let err: Error | undefined = undefined;
    const fn = mock();
    watcher.on("error", fn);
    watcher.on("close", fn);
    controller.abort(new Error("potato"));

    await Bun.sleep(10);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[0][0].message).toBe("potato");
  });

  test("add file/folder to subfolder", done => {
    let count = 0;
    const root = path.join(testDir, "add-subdirectory");
    try {
      fs.mkdirSync(root);
    } catch {}
    const subfolder = path.join(root, "subfolder");
    fs.mkdirSync(subfolder);
    const watcher = fs.watch(root, { recursive: true, signal: AbortSignal.timeout(3000) });
    let err: Error | undefined = undefined;
    watcher.on("change", (event, filename) => {
      const basename = path.basename(filename as string);

      if (basename === "subfolder") return;
      count++;
      try {
        expect(["rename", "change"]).toContain(event);
        expect(["new-file.txt", "new-folder.txt"]).toContain(basename);
        if (count >= 2) {
          watcher.close();
        }
      } catch (e: any) {
        err = e;
        watcher.close();
      }
    });
    watcher.on("error", e => (err = e));
    watcher.on("close", () => {
      clearInterval(interval);
      done(err);
    });

    const interval = repeat(() => {
      fs.writeFileSync(path.join(subfolder, "new-file.txt"), "hello");
      fs.mkdirSync(path.join(subfolder, "new-folder.txt"));
      fs.rmdirSync(path.join(subfolder, "new-folder.txt"));
    });
  });

  test("a recursive watcher sees subfolders of a folder that is already watched", async () => {
    using dir = tempDir("watch-flat-then-recursive", { "nested/.keep": "" });
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const flat = fs.watch(String(dir), () => {});
    const recursive = fs.watch(String(dir), { recursive: true }, (_, filename) => {
      if (filename === path.join("nested", "file.txt")) resolve();
    });
    recursive.on("error", reject);
    const interval = repeat(() => fs.writeFileSync(path.join(String(dir), "nested", "file.txt"), "hello"));
    try {
      await promise;
    } finally {
      clearInterval(interval);
      flat.close();
      recursive.close();
    }
  });

  test("should emit event when file is deleted", done => {
    const testsubdir = tempDirWithFiles("subdir", {
      "deleted.txt": "hello",
    });
    const filepath = path.join(testsubdir, "deleted.txt");
    let err: Error | undefined = undefined;
    const watcher = fs.watch(testsubdir, function (event, filename) {
      try {
        expect(["rename", "change"]).toContain(event);
        expect(filename).toBe("deleted.txt");
      } catch (e: any) {
        err = e;
      } finally {
        clearInterval(interval);
        watcher.close();
      }
    });

    watcher.once("close", () => {
      done(err);
    });

    const interval = repeat(() => {
      fs.rmSync(filepath, { force: true });
      const fd = fs.openSync(filepath, "w");
      fs.closeSync(fd);
    });
  });

  // https://github.com/oven-sh/bun/issues/5442
  test("should work with paths with trailing slashes", done => {
    const testsubdir = tempDirWithFiles("subdir", {
      "trailing.txt": "hello",
    });
    const filepath = path.join(testsubdir, "trailing.txt");
    let err: Error | undefined = undefined;
    const watcher = fs.watch(testsubdir + "/", function (event, filename) {
      try {
        expect(event).toBe("rename");
        expect(filename).toBe("trailing.txt");
      } catch (e: any) {
        err = e;
      } finally {
        clearInterval(interval);
        watcher.close();
      }
    });

    watcher.once("close", () => {
      done(err);
    });

    const interval = repeat(() => {
      fs.rmSync(filepath, { force: true });
      const fd = fs.openSync(filepath, "w");
      fs.closeSync(fd);
    });
  });

  // macOS hands one FSEvents stream to every watcher in the process, and each
  // watcher keeps the events under its own path. The watcher on the parent puts
  // the siblings into that stream: "views2/a.txt" and "views.bak" must not reach
  // a watcher on "views" as "2/a.txt" and ".bak".
  test("does not report siblings whose names start with the watched name", async () => {
    using dir = tempDir("fs-watch-sibling-prefix", { "views": {}, "views2": {} });
    const root = String(dir);
    const views = path.join(root, "views");

    const seen = { recursive: new Set<string>(), flat: new Set<string>() };
    const errors: unknown[] = [];
    const watchers = [
      fs.watch(root, { recursive: true }, () => {}),
      fs.watch(views, { recursive: true }, (_, filename) => void seen.recursive.add(String(filename))),
      fs.watch(views, (_, filename) => void seen.flat.add(String(filename))),
    ];
    for (const watcher of watchers) watcher.on("error", error => void errors.push(error));
    const sawBoth = (name: string) => seen.recursive.has(name) && seen.flat.has(name);
    // Writes the siblings and then `name`, until both watchers on "views" report `name`.
    // The siblings come first, so a watcher that matches them reports them before `name`.
    const writeUntilSeen = async (name: string) => {
      for (let round = 0; round < 100 && errors.length === 0 && !sawBoth(name); round++) {
        fs.writeFileSync(path.join(root, "views2", "a.txt"), "x");
        fs.writeFileSync(path.join(root, "views.bak"), "x");
        fs.writeFileSync(path.join(views, name), "x");
        await Bun.sleep(20);
      }
    };

    try {
      await writeUntilSeen("b.txt");
      // Both watchers are live now, so they observe every write of this round.
      await writeUntilSeen("c.txt");
    } finally {
      for (const watcher of watchers) watcher.close();
    }

    expect({ errors, recursive: [...seen.recursive], flat: [...seen.flat] }).toEqual({
      errors: [],
      recursive: ["b.txt", "c.txt"],
      flat: ["b.txt", "c.txt"],
    });
  });

  // The boundary check exempts a watched path that ends in "/". Without the exemption a
  // watcher on "/" reports nothing. Linux and Windows have no prefix filter to exempt from,
  // and a recursive watch of the root walks the whole tree there.
  test.skipIf(!isMacOS)("a recursive watcher on / reports a file below it", async () => {
    using dir = tempDir("fs-watch-root", {});
    const file = path.join(String(dir), "a.txt");
    const suffix = path.join(path.basename(String(dir)), "a.txt");

    let reported = false;
    const errors: unknown[] = [];
    const watcher = fs.watch("/", { recursive: true }, (_, filename) => {
      if (String(filename).endsWith(suffix)) reported = true;
    });
    watcher.on("error", error => void errors.push(error));

    try {
      for (let round = 0; round < 100 && errors.length === 0 && !reported; round++) {
        fs.writeFileSync(file, "x");
        await Bun.sleep(20);
      }
    } finally {
      watcher.close();
    }

    expect({ errors, reported }).toEqual({ errors: [], reported: true });
  });

  test("should emit 'change' event when file is modified", done => {
    const filepath = path.join(testDir, "watch.txt");

    const watcher = fs.watch(filepath);
    let err: Error | undefined = undefined;
    watcher.on("change", function (event, filename) {
      try {
        expect(event).toBe("change");
        expect(filename).toBe("watch.txt");
      } catch (e: any) {
        err = e;
      } finally {
        clearInterval(interval);
        watcher.close();
      }
    });

    watcher.once("close", () => {
      done(err);
    });

    const interval = repeat(() => {
      fs.writeFileSync(filepath, "world");
    });
  }, 10000);

  // Linux only. inotify queues a record for each call as it happens, and one thread handles the
  // records of every watch in the order of the calls. FSEvents reports later and keeps no order
  // between two watches, so these counts say nothing there.
  describe.skipIf(!isLinux)("events for one file that follow each other closely", () => {
    // A Worker with a watcher of its own counts the sentinels: once it has counted a sentinel,
    // the watcher thread has handled every record written before it. Each sentinel is a new
    // file, so its event never repeats an earlier one.
    const touch = (file: string) => fs.closeSync(fs.openSync(file, "w"));
    const orderFiles = {
      "worker.js": `
        const fs = require("node:fs");
        const { parentPort, workerData } = require("node:worker_threads");
        const seen = new Int32Array(workerData.seen);
        fs.watch(workerData.dir, (_event, filename) => {
          if (!filename.startsWith("sentinel-")) return;
          Atomics.add(seen, 0, 1);
          Atomics.notify(seen, 0);
        });
        parentPort.postMessage("watching");
      `,
    };

    async function watchOrder(dir: string) {
      const seen = new Int32Array(new SharedArrayBuffer(4));
      const worker = new Worker(path.join(dir, "worker.js"), { workerData: { dir, seen: seen.buffer } });
      let files = 0;
      let awaited: string | undefined;
      let onAwaited = () => {};
      // `settle` runs inside listeners, where a throw reaches no test: `delivered` rejects instead.
      const failed = Promise.withResolvers<never>();
      failed.promise.catch(() => {});
      const watcher = fs.watch(dir, (_event, filename) => {
        if (filename === awaited) onAwaited();
      });
      await once(worker, "message");
      return {
        /** Blocks this thread until the watcher thread has handled every record written so far. */
        settle() {
          const before = Atomics.load(seen, 0);
          touch(path.join(dir, `sentinel-${files++}`));
          if (Atomics.wait(seen, 0, before, 30_000) === "timed-out") {
            failed.reject(new Error("the worker did not get the event for the sentinel"));
          }
        },
        /** Resolves once the listeners of this thread got every event for the records written so far. */
        delivered() {
          const { promise, resolve } = Promise.withResolvers<void>();
          awaited = `end-${files++}`;
          onAwaited = resolve;
          touch(path.join(dir, awaited));
          return Promise.race([promise, failed.promise]);
        },
        async close() {
          watcher.close();
          await worker.terminate();
        },
      };
    }

    let orderDir: ReturnType<typeof tempDir> | undefined;
    let order: Awaited<ReturnType<typeof watchOrder>>;
    beforeAll(async () => {
      orderDir = tempDir("fs-watch-order", orderFiles);
      order = await watchOrder(String(orderDir));
    });
    afterAll(async () => {
      await order?.close();
      orderDir?.[Symbol.dispose]();
    });

    // Watches a directory with `files`, does `first`, and has the listener do `again` on its
    // first event. Returns the events.
    async function eventsWhenListenerDoesItAgain(
      files: object,
      first: (watched: string) => void,
      again: (watched: string) => void,
    ) {
      using dir = tempDir("fs-watch-after-delivery", files);
      const watched = String(dir);

      const events: string[] = [];
      const watcher = fs.watch(watched, (event, filename) => {
        events.push(`${event} ${filename}`);
        if (events.length === 1) {
          again(watched);
          // Still inside the first listener call of the batch: the watcher thread decides
          // about the record for `again` while the listener has the event before it.
          order.settle();
        }
      });
      try {
        first(watched);
        // Once for `first`, once for what the listener did.
        await order.delivered();
        await order.delivered();
      } finally {
        watcher.close();
      }
      return events;
    }

    test("a write made after the listener got the previous event gets its own event", async () => {
      const append = (watched: string) => fs.appendFileSync(path.join(watched, "t.jsonl"), "line\n");
      expect(await eventsWhenListenerDoesItAgain({ "t.jsonl": "" }, append, append)).toEqual([
        "change t.jsonl",
        "change t.jsonl",
      ]);
    });

    test("a directory made again after the listener got its removal gets its own event", async () => {
      expect(
        await eventsWhenListenerDoesItAgain(
          { "d": {} },
          watched => fs.rmdirSync(path.join(watched, "d")),
          watched => fs.mkdirSync(path.join(watched, "d")),
        ),
      ).toEqual(["rename d", "rename d"]);
    });

    // Longer than the 1 ms a rule that goes by the clock waits for a repeat.
    const pause = () => {
      const start = performance.now();
      while (performance.now() - start < 5) {}
    };
    type Row = {
      files?: object;
      target?: "file" | "recursive";
      act: (p: (name: string) => string) => void;
      events: string[];
    };
    // One block of synchronous calls each: the listener cannot run before the block ends.
    // Node.js v26 reads inotify on the loop thread, so it gets what the kernel merged: identical
    // records that follow each other. The rows with a Node.js count get fewer events here, because
    // a repeat is the same path and the same 'change' or 'rename', not the same inotify record.
    const rows: [string, Row][] = [
      [
        // Node.js: one 'change' too.
        "append, pause, append",
        {
          act: p => {
            fs.appendFileSync(p("t"), "a");
            pause();
            fs.appendFileSync(p("t"), "b");
          },
          events: ["change t"],
        },
      ],
      ["writeFileSync", { act: p => fs.writeFileSync(p("t"), Buffer.alloc(1024, "x")), events: ["change t"] }],
      [
        "appends to two files in turn",
        {
          files: { "t": "", "u": "" },
          act: p => {
            fs.appendFileSync(p("t"), "a");
            fs.appendFileSync(p("u"), "a");
            fs.appendFileSync(p("t"), "b");
          },
          events: ["change t", "change u", "change t"],
        },
      ],
      [
        // Node.js: two 'change'. IN_ATTRIB and IN_MODIFY are different records for the kernel.
        "chmod, pause, append",
        {
          act: p => {
            fs.chmodSync(p("t"), 0o600);
            pause();
            fs.appendFileSync(p("t"), "a");
          },
          events: ["change t"],
        },
      ],
      [
        // Node.js: two 'rename', for IN_CREATE and IN_DELETE.
        "create, pause, unlink",
        {
          act: p => {
            touch(p("n"));
            pause();
            fs.unlinkSync(p("n"));
          },
          events: ["rename n"],
        },
      ],
      [
        // Node.js: 'rename' a, b, b, a.
        "rename a to b, rename b to a",
        {
          files: { "a": "" },
          act: p => {
            fs.renameSync(p("a"), p("b"));
            fs.renameSync(p("b"), p("a"));
          },
          events: ["rename a", "rename b", "rename a"],
        },
      ],
      [
        // Node.js: 'change' for the appends, 'change' for the link count, then the two 'rename'.
        "a watched file: append, append, unlink",
        {
          target: "file",
          act: p => {
            fs.appendFileSync(p("t"), "a");
            fs.appendFileSync(p("t"), "b");
            fs.unlinkSync(p("t"));
          },
          events: ["change t", "rename t", "rename t"],
        },
      ],
      [
        "recursive: a new directory and a file in it",
        {
          target: "recursive",
          act: p => {
            fs.mkdirSync(p("sub"));
            touch(p("sub/f"));
          },
          events: ["rename sub", "rename sub/f"],
        },
      ],
      [
        // The watch of the parent reports the subdirectory by name. Its own watch reports
        // IN_DELETE_SELF or IN_MOVE_SELF too, which is not another event.
        "recursive: rmdir of a subdirectory",
        { files: { "sub": {} }, target: "recursive", act: p => fs.rmdirSync(p("sub")), events: ["rename sub"] },
      ],
      [
        "recursive: a subdirectory with a file gets a new name",
        {
          files: { "sub": { "f": "" } },
          target: "recursive",
          act: p => fs.renameSync(p("sub"), p("sub2")),
          events: ["rename sub", "rename sub2", "rename sub2/f"],
        },
      ],
      [
        "recursive: chmod of a subdirectory",
        { files: { "sub": {} }, target: "recursive", act: p => fs.chmodSync(p("sub"), 0o700), events: ["change sub"] },
      ],
    ];

    test.each(rows)("before the listener can run: %s", async (_name, row) => {
      using dir = tempDir("fs-watch-before-delivery", row.files ?? { "t": "" });
      const p = (name: string) => path.join(String(dir), name);

      const events: string[] = [];
      const watcher = fs.watch(
        row.target === "file" ? p("t") : p(""),
        { recursive: row.target === "recursive" },
        (event, filename) => events.push(`${event} ${filename}`),
      );
      try {
        row.act(p);
        order.settle();
        await order.delivered();
      } finally {
        watcher.close();
      }

      expect(events).toEqual(row.events);
    });

    test("an event folds a repeat until its own batch starts, not an earlier one", async () => {
      using dir = tempDir("fs-watch-own-batch", { "a": "", "b": "" });
      const p = (name: string) => path.join(String(dir), name);

      const names: (string | null)[] = [];
      const watcher = fs.watch(p(""), (_event, filename) => {
        names.push(filename);
        if (names.length === 1) {
          // The batch with the event for "a" has started. The one with the event for "b" has
          // not, so the listener call for "b" is still to come and covers this write.
          fs.appendFileSync(p("b"), "x");
          order.settle();
        }
      });
      try {
        // Two batches: the watcher thread posts the first before it sees the second write.
        fs.appendFileSync(p("a"), "x");
        order.settle();
        fs.appendFileSync(p("b"), "x");
        order.settle();
        // Once for the two batches, once for what the listener wrote in the first of them.
        await order.delivered();
        await order.delivered();
      } finally {
        watcher.close();
      }

      expect(names).toEqual(["a", "b"]);
    });
  });

  test.skipIf(!isLinux)(
    "a recursive watch reports a removed subdirectory once when its inode outlives it",
    async () => {
      using dir = tempDir("fs-watch-pinned-subdirectory", { "sub": { "inner": { "f": "" } }, "sentinels": {} });
      const p = (name: string) => path.join(String(dir), name);

      const events: string[] = [];
      let onSentinel = (_name: string) => {};
      const watcher = fs.watch(p(""), { recursive: true }, (event, filename) => {
        if (filename!.startsWith("sentinels")) onSentinel(path.basename(filename!));
        else events.push(`${event} ${filename}`);
      });
      // One thread handles the records in the order of the calls, so the event for a new file
      // comes after the events for every record written before it.
      const delivered = async (name: string) => {
        const seen = new Promise<void>(resolve => (onSentinel = got => got === name && resolve()));
        fs.closeSync(fs.openSync(p(`sentinels/${name}`), "w"));
        await seen;
      };
      try {
        // While a descriptor is open the inode stays, and IN_DELETE_SELF waits for the close.
        const pinned = ["sub", "sub/inner"].map(name =>
          fs.openSync(p(name), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY),
        );
        fs.rmSync(p("sub"), { recursive: true });
        await delivered("removed");
        pinned.forEach(fd => fs.closeSync(fd));
        await delivered("closed");
      } finally {
        watcher.close();
      }

      expect(events).toEqual(["rename sub/inner/f", "rename sub/inner", "rename sub"]);
    },
  );

  // Only a user namespace of its own can lower the watch limit, and not every CI container allows one.
  const canLimitInotifyWatches =
    isLinux &&
    !!Bun.which("unshare") &&
    Bun.spawnSync({
      cmd: ["unshare", "-Ur", "sh", "-c", "echo 2 > /proc/sys/user/max_inotify_watches"],
      stderr: "ignore",
    }).exitCode === 0;

  test.skipIf(!canLimitInotifyWatches)(
    "a recursive watch without the watch of the parent still reports a removed subdirectory",
    async () => {
      using dir = tempDir("fs-watch-partial-coverage", {
        "a": { "b": {} },
        "fixture.js": /* js */ `
          const fs = require("node:fs");
          // The limit is two watches: this one and the root. "a" gets none, and "a/b" has one already.
          fs.watch("a/b", () => {});
          const events = [];
          const watcher = fs.watch(".", { recursive: true }, (event, filename) => {
            events.push(event + " " + filename);
            if (filename === "done") {
              console.log(JSON.stringify(events));
              process.exit(0);
            }
          });
          watcher.on("error", error => events.push("error " + error.code));
          fs.rmdirSync("a/b");
          fs.writeFileSync("done", "");
        `,
      });
      await using proc = Bun.spawn({
        cmd: [
          "unshare",
          "-Ur",
          "sh",
          "-c",
          'echo 2 > /proc/sys/user/max_inotify_watches && exec "$0" fixture.js',
          bunExe(),
        ],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual(["error ENOSPC", "rename a/b", "rename done"]);
      expect(exitCode).toBe(0);
    },
  );

  // Each append follows the listener call for the previous one, so its event is not a repeat.
  test.skipIf(isWindows).each(["directory", "file", "recursive"])(
    "reports a write right after the event for the previous one (%s)",
    async target => {
      using dir = tempDir("fs-watch-write-after-event", { "sub": { "t": "" } });
      const file = path.join(String(dir), "sub", "t");
      const watched = { directory: path.dirname(file), file, recursive: String(dir) }[target]!;

      let onEvent = () => {};
      const nextEvent = () => new Promise<void>(resolve => (onEvent = resolve));
      const watcher = fs.watch(watched, { recursive: target === "recursive" }, () => onEvent());
      const watching = nextEvent();
      const interval = repeat(() => fs.appendFileSync(file, "x"));
      try {
        await watching;
        clearInterval(interval);

        // FSEvents holds an event that follows another one for 50 ms, so fewer writes there.
        for (let i = 0; i < (isLinux ? 50 : 5); i++) {
          const event = nextEvent();
          fs.appendFileSync(file, "x");
          await event;
        }
      } finally {
        clearInterval(interval);
        watcher.close();
      }
    },
  );

  // An LD_PRELOAD shim steps CLOCK_REALTIME of the child only. The monotonic clock keeps its pace.
  test.skipIf(!isLinux || !cc)("reports every write across steps of the wall clock", async () => {
    using dir = tempDir("fs-watch-clock-step", {
      "shim.c": /* c */ `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <time.h>

        static long long offset_ns;

        void step_realtime_ms(int ms) {
          __atomic_store_n(&offset_ns, ms * 1000000LL, __ATOMIC_SEQ_CST);
        }

        int clock_gettime(clockid_t id, struct timespec *ts) {
          static int (*next)(clockid_t, struct timespec *);
          if (!next) next = dlsym(RTLD_NEXT, "clock_gettime");
          int rc = next(id, ts);
          if (rc == 0 && id == CLOCK_REALTIME) {
            long long ns = ts->tv_sec * 1000000000LL + ts->tv_nsec + __atomic_load_n(&offset_ns, __ATOMIC_SEQ_CST);
            ts->tv_sec = ns / 1000000000LL;
            ts->tv_nsec = ns % 1000000000LL;
          }
          return rc;
        }
      `,
      "fixture.js": /* js */ `
        const fs = require("node:fs");
        const path = require("node:path");
        const { dlopen } = require("bun:ffi");
        const clock = dlopen(process.env.CLOCK_SHIM, { step_realtime_ms: { args: ["i32"], returns: "void" } }).symbols;

        const wallStart = Date.now() - performance.now();
        const stepped = () => Math.round((Date.now() - performance.now() - wallStart) / 1000) * 1000 + 0;

        // One thread handles the records of every watch in the order of the calls, and posts the
        // events of one read before it reads again. So every event for a record written before
        // settled() has reached its listener once the second sentinel has reached this one.
        let sentinels = 0;
        let onSentinel = () => {};
        fs.watch("sentinels", (_event, filename) => onSentinel(filename));
        async function settled() {
          for (let round = 0; round < 2; round++) {
            const name = "sentinel-" + sentinels++;
            const seen = new Promise(resolve => (onSentinel = filename => filename === name && resolve()));
            fs.closeSync(fs.openSync(path.join("sentinels", name), "w"));
            await seen;
          }
          // The loop over fs.promises.watch takes what its listener queued.
          await new Promise(resolve => setImmediate(resolve));
        }

        async function run(target) {
          const dir = target.replaceAll(" ", "-");
          const file = path.join(dir, target === "recursive" ? "sub/t" : "t");
          fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
          fs.writeFileSync(file, "");

          const events = [];
          const listener = (event, filename) => events.push(event + " " + filename);
          const abort = new AbortController();
          if (target === "fs.promises.watch") {
            (async () => {
              try {
                for await (const { eventType, filename } of fs.promises.watch(dir, { signal: abort.signal })) {
                  listener(eventType, filename);
                }
              } catch {}
            })();
          } else {
            const options = { recursive: target === "recursive", signal: abort.signal };
            fs.watch(target === "file" ? file : dir, options, listener);
            if (target === "two watchers") fs.watch(dir, options, listener);
          }

          const steps = [];
          for (const offset of [0, -5000, 0, 5000, 0]) {
            clock.step_realtime_ms(offset);
            events.length = 0;
            fs.appendFileSync(file, "x");
            await settled();
            steps.push({ stepped: stepped(), events: [...events] });
          }
          abort.abort();
          return steps;
        }

        const result = {};
        for (const target of ["directory", "file", "recursive", "two watchers", "fs.promises.watch"]) {
          result[target] = await run(target);
        }
        console.log(JSON.stringify(result));
        process.exit(0);
      `,
      "sentinels": {},
    });
    const shimPath = path.join(String(dir), "shim.so");
    await using compile = Bun.spawn({
      cmd: [cc!, "-shared", "-fPIC", "-o", shimPath, path.join(String(dir), "shim.c"), "-ldl"],
      env: bunEnv,
      stderr: "inherit",
    });
    expect(await compile.exited).toBe(0);

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      cwd: String(dir),
      env: {
        ...bunEnv,
        CLOCK_SHIM: shimPath,
        LD_PRELOAD: [shimPath, bunEnv.LD_PRELOAD].filter(Boolean).join(":"),
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    const steps = (...events: string[]) => [0, -5000, 0, 5000, 0].map(stepped => ({ stepped, events }));
    expect(JSON.parse(stdout)).toEqual({
      "directory": steps("change t"),
      "file": steps("change t"),
      "recursive": steps("change sub/t"),
      "two watchers": steps("change t", "change t"),
      "fs.promises.watch": steps("change t"),
    });
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("a backslash is part of the file name", async () => {
    using dir = tempDir("watch-backslash", { "a\\b": "real", "a/b": "decoy" });
    const real = path.join(String(dir), "a\\b");
    const decoy = path.join(String(dir), "a", "b");

    const { promise, resolve } = Promise.withResolvers<string | null>();
    const watcher = fs.watch(real, (_event, filename) => resolve(filename));
    const interval = repeat(() => {
      fs.writeFileSync(decoy, "decoy");
      fs.writeFileSync(real, "real");
    });
    try {
      expect(await promise).toBe("a\\b");
    } finally {
      clearInterval(interval);
      watcher.close();
    }
  });

  test("should error on invalid path", done => {
    try {
      fs.watch(path.join(testDir, "404.txt"));
      done(new Error("should not reach here"));
    } catch (err: any) {
      expect(err).toBeInstanceOf(Error);
      expect(err.code).toBe("ENOENT");
      expect(err.syscall).toBe("watch");
      done();
    }
  });

  test("returns an FSWatcher that inherits from EventEmitter", () => {
    const watcher = fs.watch(path.join(testDir, "watch.txt"));
    try {
      expect(watcher).toBeInstanceOf(EventEmitter);
      expect(watcher.constructor.name).toBe("FSWatcher");
      expect(typeof watcher.ref).toBe("function");
      expect(typeof watcher.unref).toBe("function");
      expect(typeof (watcher as any).start).toBe("function");
    } finally {
      watcher.close();
    }
  });

  test("errors from watching a missing path keep path and filename properties", () => {
    const missing = path.join(testDir, "missing-subdir", "404.txt");
    try {
      fs.watch(missing);
      expect.unreachable();
    } catch (err: any) {
      expect(err.code).toBe("ENOENT");
      expect(err.path).toBe(missing);
      expect(err.filename).toBe(missing);
    }
  });

  const encodings = ["utf8", "buffer", "hex", "ascii", "base64", "utf16le", "ucs2", "latin1", "binary"] as const;

  test(`should work with encodings ${encodings.join(", ")}`, async () => {
    const watchers: FSWatcher[] = [];
    const filepath = path.join(testDir, encodingFileName);

    const promises: Promise<any>[] = [];
    encodings.forEach(encoding => {
      const encoded_filename =
        encoding !== "buffer"
          ? Buffer.from(encodingFileName, "utf8").toString(encoding)
          : Buffer.from(encodingFileName);

      promises.push(
        new Promise((resolve, reject) => {
          watchers.push(
            fs.watch(filepath, { encoding: encoding }, (event, filename) => {
              try {
                expect(event).toBe("change");

                if (encoding !== "buffer") {
                  expect(filename).toBe(encoded_filename);
                } else {
                  expect(filename).toBeInstanceOf(Buffer);
                  expect((filename as any as Buffer)!.toString("utf8")).toBe(encodingFileName);
                }

                resolve(undefined);
              } catch (e: any) {
                reject(e);
              }
            }),
          );
        }),
      );
    });

    const interval = repeat(() => {
      fs.writeFileSync(filepath, "world");
    });

    try {
      await Promise.all(promises);
    } finally {
      clearInterval(interval);
      watchers.forEach(watcher => watcher.close());
    }
  }, 10000);

  test("should work with url", done => {
    const filepath = path.join(testDir, "url.txt");
    try {
      const watcher = fs.watch(pathToFileURL(filepath));
      let err: Error | undefined = undefined;
      watcher.on("change", function (event, filename) {
        try {
          expect(event).toBe("change");
          expect(filename).toBe("url.txt");
        } catch (e: any) {
          err = e;
        } finally {
          clearInterval(interval);
          watcher.close();
        }
      });

      watcher.once("close", () => {
        done(err);
      });

      const interval = repeat(() => {
        fs.writeFileSync(filepath, "world");
      });
    } catch (e: any) {
      done(e);
    }
  });

  test("should work with file: URL string containing percent-encoded spaces", done => {
    const filepath = path.join(testDir, "sub dir with spaces", "file.txt");
    const fileUrl = pathToFileURL(filepath).href; // e.g. file:///tmp/.../sub%20dir%20with%20spaces/file.txt
    expect(fileUrl).toContain("%20");
    try {
      const watcher = fs.watch(fileUrl);
      let err: Error | undefined = undefined;
      watcher.on("change", function (event, filename) {
        try {
          expect(event).toBe("change");
          expect(filename).toBe("file.txt");
        } catch (e: any) {
          err = e;
        } finally {
          clearInterval(interval);
          watcher.close();
        }
      });

      watcher.once("close", () => {
        done(err);
      });

      const interval = repeat(() => {
        fs.writeFileSync(filepath, "world");
      });
    } catch (e: any) {
      done(e);
    }
  });

  test("calling close from error event should not throw", done => {
    const filepath = path.join(testDir, "close.txt");
    try {
      const ac = new AbortController();
      const watcher = fs.watch(pathToFileURL(filepath), { signal: ac.signal });
      watcher.once("error", err => {
        try {
          watcher.close();
          done();
        } catch (e: any) {
          done("Should not error when calling close from error event");
        }
      });
      ac.abort();
    } catch (e: any) {
      done(e);
    }
  });

  test("calling close from close event should not throw", done => {
    const filepath = path.join(testDir, "close-close.txt");
    try {
      const ac = new AbortController();
      const watcher = fs.watch(pathToFileURL(filepath), { signal: ac.signal });

      watcher.once("close", () => {
        try {
          watcher.close();
          done();
        } catch (e: any) {
          done("Should not error when calling close from close event");
        }
      });

      ac.abort();
    } catch (e: any) {
      done(e);
    }
  });

  test("Signal aborted after creating the watcher", async () => {
    const filepath = path.join(testDir, "abort.txt");

    const ac = new AbortController();
    const promise = new Promise((resolve, reject) => {
      const watcher = fs.watch(filepath, { signal: ac.signal });
      watcher.once("error", err => (err.message === "The operation was aborted." ? resolve(undefined) : reject(err)));
      watcher.once("close", () => reject());
    });
    await Bun.sleep(10);
    ac.abort();
    await promise;
  });

  test("Signal aborted before creating the watcher", async () => {
    const filepath = path.join(testDir, "abort.txt");

    const signal = AbortSignal.abort();
    await new Promise((resolve, reject) => {
      const watcher = fs.watch(filepath, { signal });
      watcher.once("error", err => (err.message === "The operation was aborted." ? resolve(undefined) : reject(err)));
      watcher.once("close", () => reject());
    });
  });

  test("an abort with no 'error' listener only closes; an 'error' listener that throws is an uncaught exception", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const fs = require("fs");
        process.on("uncaughtException", err => console.log("uncaught:", err.message));
        {
          const ac = new AbortController();
          const watcher = fs.watch(${JSON.stringify(import.meta.path)}, { signal: ac.signal });
          watcher.on("close", () => console.log("closed 1"));
          ac.abort();
        }
        {
          const ac = new AbortController();
          const watcher = fs.watch(${JSON.stringify(import.meta.path)}, { signal: ac.signal });
          watcher.on("error", err => { throw new Error("listener threw on " + err.name); });
          watcher.on("close", () => console.log("closed 2"));
          ac.abort();
        }
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.split("\n").filter(Boolean).sort()).toEqual([
      "closed 1",
      "closed 2",
      "uncaught: listener threw on AbortError",
    ]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("should work with symlink", async () => {
    const filepath = path.join(testDir, "sym-symlink2.txt");
    await fs.promises.symlink(path.join(testDir, "sym-sync.txt"), filepath);

    const interval = repeat(() => {
      fs.writeFileSync(filepath, "hello");
    });

    const promise = new Promise((resolve, reject) => {
      let timeout: any = null;
      const watcher = fs.watch(filepath, event => {
        clearTimeout(timeout);
        clearInterval(interval);
        try {
          resolve(event);
        } catch (e: any) {
          reject(e);
        } finally {
          watcher.close();
        }
      });
      setTimeout(() => {
        clearInterval(interval);
        watcher?.close();
        reject("timeout");
      }, 3000);
    });
    expect(promise).resolves.toBe("change");
  });

  // on windows 0o200 will be readable (match nodejs behavior)
  // Root has CAP_DAC_OVERRIDE, so the chmod 0o200 below never yields the
  // EACCES these two tests expect; they only make sense as a non-root user.
  test.skipIf(isWindows || isRoot)("should throw if no permission to watch the directory", async () => {
    const filepath = path.join(testDir, "permission-dir");
    fs.mkdirSync(filepath, { recursive: true });
    fs.chmodSync(filepath, 0o200);
    try {
      const watcher = fs.watch(filepath);
      watcher.close();
      expect.unreachable();
    } catch (err: any) {
      expect(err.message).toBe(`EACCES: permission denied, watch '${filepath}'`);
      expect(err.path).toBe(filepath);
      expect(err.code).toBe("EACCES");
      expect(err.syscall).toBe("watch");
    }
  });

  test.skipIf(isWindows || isRoot)("should throw if no permission to watch the file", async () => {
    const filepath = path.join(testDir, "permission-file.txt");

    fs.writeFileSync(filepath, "hello.txt");
    fs.chmodSync(filepath, 0o200);
    try {
      const watcher = fs.watch(filepath);
      watcher.close();
      expect.unreachable();
    } catch (err: any) {
      expect(err.message).toBe(`EACCES: permission denied, watch '${filepath}'`);
      expect(err.path).toBe(filepath);
      expect(err.code).toBe("EACCES");
      expect(err.syscall).toBe("watch");
    }
  });

  // Self-events (the watched path itself is deleted or renamed) carry no name,
  // and node (libuv) reports basename(watched path) for them. Deleting the
  // watched path also retires its inotify watch: the kernel queues
  // IN_DELETE_SELF followed by IN_IGNORED and node reports both as "rename".
  // The exact sequences are inotify-specific, so Linux only.
  // https://github.com/oven-sh/bun/issues/23306
  async function collectWatchEvents(target: string, renames: number, act: () => void) {
    const events: [string, string | null][] = [];
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const watcher = fs.watch(target, (eventType, filename) => {
      events.push([eventType, filename]);
      if (events.filter(([type]) => type === "rename").length === renames) resolve();
    });
    watcher.once("error", reject);
    try {
      act();
      await promise;
    } finally {
      watcher.close();
    }
    return events;
  }

  test.skipIf(!isLinux)("unlinking the watched file delivers both rename self-events", async () => {
    using dir = tempDir("fs-watch-unlink-self", { "f.txt": "x" });
    const target = path.join(String(dir), "f.txt");
    // unlink(2) emits IN_ATTRIB (link count drop), IN_DELETE_SELF, IN_IGNORED.
    expect(await collectWatchEvents(target, 2, () => fs.unlinkSync(target))).toEqual([
      ["change", "f.txt"],
      ["rename", "f.txt"],
      ["rename", "f.txt"],
    ]);
  });

  test.skipIf(!isLinux)("removing the watched directory delivers both rename self-events named after it", async () => {
    using dir = tempDir("fs-watch-rmdir-self", { "sub": {} });
    const target = path.join(String(dir), "sub");
    expect(await collectWatchEvents(target, 2, () => fs.rmdirSync(target))).toEqual([
      ["rename", "sub"],
      ["rename", "sub"],
    ]);
  });

  test.skipIf(!isLinux)("renaming the watched directory away reports its basename", async () => {
    using dir = tempDir("fs-watch-mv-self", { "sub": {} });
    const target = path.join(String(dir), "sub");
    expect(await collectWatchEvents(target, 1, () => fs.renameSync(target, path.join(String(dir), "moved")))).toEqual([
      ["rename", "sub"],
    ]);
  });

  // inotify follows the inode.
  // A path can come to name another inode while the old inode stays alive: a
  // second hard link or an open descriptor keeps it, or an ancestor directory
  // moved. The kernel then reports no deletion of the old inode. A call in the
  // same tick as the replace also runs before any report of it is read. In
  // each case the new watcher must follow what the path names now and must
  // report nothing of the old inode, as in node.
  describe.skipIf(!isLinux)("fs.watch on a path that no longer names an open watcher's root", () => {
    function observe(target: string, recursive = false) {
      const events: [string, string | null][] = [];
      let next = Promise.withResolvers<void>();
      const watcher = fs.watch(target, { recursive }, (eventType, filename) => {
        events.push([eventType, filename]);
        next.resolve();
        next = Promise.withResolvers<void>();
      });
      watcher.once("error", err => next.reject(err));
      return {
        events,
        // Resolves once `count` events (of `type`, if given) have arrived.
        async saw(type?: string, count = 1) {
          while (events.filter(([t]) => !type || t === type).length < count) await next.promise;
        },
        [Symbol.dispose]: () => watcher.close(),
      };
    }

    function replace(target: string, how: "rename-over" | "unlink+create" | "unlink+mkdir") {
      if (how === "rename-over") {
        fs.writeFileSync(target + ".tmp", "2");
        fs.renameSync(target + ".tmp", target);
      } else {
        fs.unlinkSync(target);
        if (how === "unlink+mkdir") fs.mkdirSync(target);
        else fs.writeFileSync(target, "2");
      }
    }

    describe("a file", () => {
      describe.each(["hard link", "open descriptor"] as const)("kept by a second %s", keep => {
        test.each(["rename-over", "unlink+create", "unlink+mkdir"] as const)("replaced by %s", async how => {
          using dir = tempDir("fs-watch-rebound-file", { "f.txt": "1" });
          const target = path.join(String(dir), "f.txt");
          const link = path.join(String(dir), "link.txt");
          let fd = keep === "open descriptor" ? fs.openSync(target, "r") : -1;
          if (keep === "hard link") fs.linkSync(target, link);
          try {
            using stale = observe(target);
            replace(target, how);
            // The old inode lost a name. Once its watcher has reported that, no
            // event of the replace is on its way to a watcher that joins it.
            await stale.saw();
            using fresh = observe(target);
            // Only the old inode reports this: its other name moves, or it dies.
            if (keep === "hard link") fs.renameSync(link, link + ".moved");
            else (fs.closeSync(fd), (fd = -1));
            await stale.saw("rename");
            if (how === "unlink+mkdir") fs.writeFileSync(path.join(target, "new.txt"), "x");
            else fs.appendFileSync(target, "x");
            await fresh.saw();
            expect(fresh.events[0]).toEqual(how === "unlink+mkdir" ? ["rename", "new.txt"] : ["change", "f.txt"]);
          } finally {
            if (fd !== -1) fs.closeSync(fd);
          }
        });
      });

      test("kept by a second hard link, replaced by rename-over, watched with fs.promises.watch", async () => {
        using dir = tempDir("fs-watch-rebound-promises", { "f.txt": "1" });
        const target = path.join(String(dir), "f.txt");
        const link = path.join(String(dir), "link.txt");
        fs.linkSync(target, link);
        using stale = observe(target);
        replace(target, "rename-over");
        await stale.saw();
        const ac = new AbortController();
        const fresh = fs.promises.watch(target, { signal: ac.signal })[Symbol.asyncIterator]();
        try {
          const first = fresh.next();
          fs.renameSync(link, link + ".moved");
          await stale.saw("rename");
          fs.appendFileSync(target, "x");
          expect(await first).toEqual({ done: false, value: { eventType: "change", filename: "f.txt" } });
        } finally {
          ac.abort();
        }
      });
    });

    describe("a directory or an ancestor", () => {
      test.each(["directory", "recursive directory", "file"] as const)(
        "a directory kept by an open descriptor, removed and replaced by a %s",
        async kind => {
          using dir = tempDir("fs-watch-rebound-dir", { "d": {} });
          const target = path.join(String(dir), "d");
          const recursive = kind === "recursive directory";
          let fd = fs.openSync(target, "r");
          try {
            using stale = observe(target, recursive);
            // The descriptor keeps the removed directory, so its watcher hears nothing yet.
            fs.rmdirSync(target);
            if (kind === "file") fs.writeFileSync(target, "1");
            else fs.mkdirSync(target);
            using fresh = observe(target, recursive);
            (fs.closeSync(fd), (fd = -1));
            await stale.saw("rename");
            if (kind === "file") fs.appendFileSync(target, "x");
            else fs.writeFileSync(path.join(target, "new.txt"), "x");
            await fresh.saw();
            expect(fresh.events[0]).toEqual(kind === "file" ? ["change", "d"] : ["rename", "new.txt"]);
          } finally {
            if (fd !== -1) fs.closeSync(fd);
          }
        },
      );

      describe.each(["the path itself", "its parent directory"] as const)(
        "%s renamed aside, the path recreated",
        moved => {
          test.each(["file", "directory", "recursive directory"] as const)("a %s", async kind => {
            using dir = tempDir("fs-watch-rebound-moved", { "parent": { "x": kind === "file" ? "1" : {} } });
            const parent = path.join(String(dir), "parent");
            const aside = path.join(String(dir), "aside");
            const target = path.join(parent, "x");
            const recursive = kind === "recursive directory";
            using stale = observe(target, recursive);
            // Where the old inode is after the move. A move of the parent tells
            // the old inode's watcher nothing.
            let old = aside;
            if (moved === "the path itself") {
              fs.renameSync(target, aside);
            } else {
              fs.renameSync(parent, aside);
              fs.mkdirSync(parent);
              old = path.join(aside, "x");
            }
            if (kind === "file") fs.writeFileSync(target, "2");
            else fs.mkdirSync(target);
            using fresh = observe(target, recursive);
            // Only the old inode reports this move.
            fs.renameSync(old, old + ".again");
            await stale.saw("rename");
            if (kind === "file") fs.appendFileSync(target, "x");
            else fs.writeFileSync(path.join(target, "new.txt"), "x");
            await fresh.saw();
            expect(fresh.events[0]).toEqual(kind === "file" ? ["change", "x"] : ["rename", "new.txt"]);
          });
        },
      );

      // Nothing keeps the old inode here. It dies at the replace, but the
      // reader thread has not read that yet when fs.watch() runs again, and
      // ext4 gives the new file the old inode number. A watcher that joined
      // the old one gets the old inode's last events (IN_DELETE_SELF and
      // IN_IGNORED, each a "rename") and never an event of the new one.
      test.each([
        ["file", "rename-over"],
        ["file", "unlink+create"],
        ["directory", "rmdir+mkdir"],
        ["recursive directory", "rmdir+mkdir"],
      ] as const)("a %s watched again in the same tick as the %s", async (kind, how) => {
        using dir = tempDir("fs-watch-rebound-same-tick", {});
        const recursive = kind === "recursive directory";
        for (let i = 0; i < 10; i++) {
          const name = `t${i}`;
          const target = path.join(String(dir), name);
          if (kind === "file") fs.writeFileSync(target, "1");
          else fs.mkdirSync(target);
          using stale = observe(target, recursive);
          if (how === "rmdir+mkdir") {
            fs.rmdirSync(target);
            fs.mkdirSync(target);
          } else {
            replace(target, how);
          }
          using fresh = observe(target, recursive);
          // A recursive root reports no "rename" for IN_IGNORED.
          await stale.saw("rename", recursive ? 1 : 2);
          // The old inode's events are all delivered. This watcher joins
          // `fresh`, after it, so its first event comes after any of `fresh`.
          using later = observe(target, recursive);
          if (kind === "file") fs.appendFileSync(target, "x");
          else fs.mkdirSync(path.join(target, "new"));
          await later.saw();
          const expected: typeof fresh.events = [kind === "file" ? ["change", name] : ["rename", "new"]];
          expect({ fresh: fresh.events, later: later.events }).toEqual({ fresh: expected, later: expected });
        }
      });
    });
  });

  // Each call reaches the kernel watch that the first watcher shares.
  test.skipIf(!isLinux)("a watcher misses nothing while others join it", async () => {
    using dir = tempDir("fs-watch-join", {});
    const count = 10_000;
    const missing = new Set(Array.from({ length: count }, (_, i) => "f" + i));
    const all = Promise.withResolvers<void>();
    const watcher = fs.watch(String(dir), (_, filename) => {
      missing.delete(filename!);
      if (missing.size === 0 || filename === "last") all.resolve();
    });
    watcher.once("error", all.reject);
    try {
      // In small steps, so that the kernel's queue does not overflow.
      await using writer = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const { closeSync, openSync } = require("fs");
           for (let i = 0; i < ${count}; i++) {
             closeSync(openSync("f" + i, "w")); // One event each.
             if (i % 50 === 0) Bun.sleepSync(1);
           }`,
        ],
        cwd: String(dir),
        env: bunEnv,
        stderr: "inherit",
      });
      let exited = false;
      const exit = writer.exited.finally(() => (exited = true));
      while (!exited) {
        for (let i = 0; i < 100; i++) fs.watch(String(dir), () => {}).close();
        await new Promise(setImmediate);
      }
      expect(await exit).toBe(0);
      // Its event comes after those of the files before it.
      fs.writeFileSync(path.join(String(dir), "last"), "");
      await all.promise;
      expect([...missing]).toEqual([]);
    } finally {
      watcher.close();
    }
  });

  // Past fs.inotify.max_queued_events the kernel drops events and queues one
  // IN_Q_OVERFLOW; Bun reports it as ('change', null) on every watcher sharing
  // the inotify fd, the same shape node uses for overflow on Windows.
  const inotifySysctl = (name: string) => {
    try {
      return Number(fs.readFileSync(`/proc/sys/fs/inotify/${name}`, "utf8").trim());
    } catch {
      return 0;
    }
  };
  const maxQueuedEvents = isLinux ? inotifySysctl("max_queued_events") : 0;
  // Enough directories that unregistering one watch per directory overflows
  // the queue even if the reader thread drains a full 64KB read (4096 events).
  const overflowDirCount = maxQueuedEvents + 6144;
  // 16384 is the kernel default; a host tuned above that would need an
  // impractically large directory tree, so skip there.
  const canOverflowInotify =
    isLinux &&
    maxQueuedEvents > 0 &&
    maxQueuedEvents <= 16384 &&
    inotifySysctl("max_user_watches") >= overflowDirCount + 1024;

  // The directory count is fixed by the kernel (the overflow needs more watch
  // removals than max_queued_events=16384 plus one 64KB read the reader may
  // drain), so setup is ~22k syscalls: well past the 5s default under ASAN.
  test.skipIf(!canOverflowInotify)(
    "inotify queue overflow is delivered as ('change', null)",
    async () => {
      using dir = tempDir("fs-watch-overflow", { "observed": {}, "moved": {} });
      const root = String(dir);
      const observedDir = path.join(root, "observed");
      const movedDir = path.join(root, "moved");
      const treeDir = path.join(root, "tree");
      fs.mkdirSync(treeDir);
      for (let i = 0; i < overflowDirCount; i++) fs.mkdirSync(path.join(treeDir, "d" + i));

      const overflow = Promise.withResolvers<[string, string | null]>();
      const bufferOverflow = Promise.withResolvers<[string, Buffer | null]>();
      const survived = Promise.withResolvers<[string, string | null]>();
      const movedAway = Promise.withResolvers<void>();
      const movedOverflow = Promise.withResolvers<[string, string | null]>();
      const rewatchedOverflow = Promise.withResolvers<[string, string | null]>();
      // An error or unexpected close on any watcher must reject every pending
      // promise so the test reports the failure instead of hanging to the
      // timeout. The no-op catch keeps the not-yet-awaited ones handled.
      const pending = [overflow, bufferOverflow, survived, movedAway, movedOverflow, rewatchedOverflow];
      for (const p of pending) p.promise.catch(() => {});
      const fail = (err: unknown) => pending.forEach(p => p.reject(err));
      const watcher = fs.watch(observedDir, (eventType, filename) => {
        if (filename === null) overflow.resolve([eventType, filename]);
        else if (filename === "f.txt") survived.resolve([eventType, filename]);
      });
      // The overflow event carries no name to encode, so every encoding gets null.
      const bufferWatcher = fs.watch(observedDir, { encoding: "buffer" }, (eventType, filename) => {
        if (filename === null) bufferOverflow.resolve([eventType, filename]);
      });
      // A watcher whose directory was renamed away still watches that
      // directory, also after a new watch took over the old path. It loses
      // events like any other watcher, so it gets the same notice.
      const movedWatcher = fs.watch(movedDir, (eventType, filename) => {
        if (filename === null) movedOverflow.resolve([eventType, filename]);
        else movedAway.resolve();
      });
      let rewatched: fs.FSWatcher | undefined;
      let closing = false;
      const guard = (w: fs.FSWatcher) => {
        w.once("error", fail);
        w.once("close", () => {
          if (!closing) fail(new Error("watcher closed unexpectedly"));
        });
        return w;
      };
      for (const w of [watcher, bufferWatcher, movedWatcher]) guard(w);
      try {
        fs.renameSync(movedDir, path.join(root, "moved-away"));
        await movedAway.promise;
        fs.mkdirSync(movedDir);
        rewatched = guard(
          fs.watch(movedDir, (eventType, filename) => {
            if (filename === null) rewatchedOverflow.resolve([eventType, filename]);
          }),
        );
        // Closing the recursive watcher unregisters one inotify watch per
        // directory in a single critical section; each unregister queues an
        // IN_IGNORED the blocked reader can't drain, overflowing the queue.
        fs.watch(treeDir, { recursive: true }, () => {}).close();
        expect(await overflow.promise).toEqual(["change", null]);
        expect(await bufferOverflow.promise).toEqual(["change", null]);
        expect(await movedOverflow.promise).toEqual(["change", null]);
        expect(await rewatchedOverflow.promise).toEqual(["change", null]);
        // Overflow signals lost events; the watcher itself must keep working.
        fs.writeFileSync(path.join(observedDir, "f.txt"), "x");
        expect(await survived.promise).toEqual(["rename", "f.txt"]);
      } finally {
        closing = true;
        watcher.close();
        bufferWatcher.close();
        movedWatcher.close();
        rewatched?.close();
      }
    },
    90_000,
  );

  // When inotify_add_watch fails for a subdirectory during the recursive walk
  // (ENOSPC at the watch limit, EACCES on an unreadable subdir), bun used to
  // swallow the failure so the watcher looked healthy while whole subtrees
  // were silently unwatched. Now the first such failure is delivered as an
  // `'error'` event and the watcher keeps covering whatever did register,
  // matching node's recursive watcher.
  //
  // ENOSPC (the motivating case) needs the per-user inotify limit lowered,
  // which requires a private user namespace; CI containers disallow that via
  // seccomp. The same `add_one` error branch is reachable with EACCES by
  // watching a tree that contains one unreadable subdirectory as an
  // unprivileged user, so this test drops privileges to trigger it.
  test.skipIf(!isLinux || !isRoot)(
    "recursive watch surfaces inotify_add_watch failure on a subdirectory as an 'error' event",
    async () => {
      const NOBODY = 65534;
      using dir = tempDir("fs-watch-subtree-error", {
        "open/.keep": "",
        "locked/.keep": "",
      });
      const root = fs.realpathSync(String(dir));
      // The de-privileged child must be able to traverse into `root`, read it,
      // and write inside `open/`, while `locked/` denies read so
      // inotify_add_watch on it returns EACCES. CI's runner.node.ts points
      // TMPDIR at a mode-0700 mkdtemp dir, so every ancestor of `root` needs
      // +x for uid 65534 or the child fails at path resolution on the root
      // itself before the recursive walk ever reaches `locked/`.
      const ancestors: [string, number][] = [];
      for (let p = path.dirname(root); p !== path.dirname(p); p = path.dirname(p)) {
        const mode = fs.statSync(p).mode;
        if ((mode & 0o011) !== 0o011) {
          ancestors.push([p, mode & 0o7777]);
          fs.chmodSync(p, (mode & 0o7777) | 0o011);
        }
      }
      fs.chownSync(root, NOBODY, NOBODY);
      fs.chownSync(path.join(root, "open"), NOBODY, NOBODY);
      fs.chmodSync(root, 0o755);
      fs.chmodSync(path.join(root, "open"), 0o755);
      fs.chmodSync(path.join(root, "locked"), 0o000);

      const fixture = `
        const fs = require("fs"), path = require("path");
        const root = process.env.WATCH_ROOT;
        const seen = new Set();
        let errorEvent = null, closed = false;
        const w = fs.watch(root, { recursive: true }, (t, f) => seen.add(String(f)));
        w.on("error", e => {
          errorEvent = { code: e.code, syscall: e.syscall, path: e.path };
          // Prove the watcher survives the error: a change under the readable
          // subtree must still arrive.
          fs.writeFileSync(path.join(root, "open", "p.txt"), "x");
        });
        w.on("close", () => { closed = true; });
        const done = () => {
          console.log(JSON.stringify({
            errorEvent,
            closed,
            openDelivered: seen.has("open/p.txt") || seen.has(path.join("open", "p.txt")),
          }));
          try { w.close(); } catch {}
          clearInterval(poll);
          clearTimeout(deadline);
        };
        const poll = setInterval(() => {
          if (errorEvent && (seen.has("open/p.txt") || seen.has(path.join("open", "p.txt")))) done();
        }, 20);
        const deadline = setTimeout(done, 4000);
      `;
      try {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", fixture],
          env: { ...bunEnv, WATCH_ROOT: root },
          cwd: "/",
          uid: NOBODY,
          gid: NOBODY,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(stderr).toBe("");
        const result = JSON.parse(stdout.trim());
        expect(result.errorEvent).not.toBeNull();
        // internal/fs/watch.ts rewrites EACCES to EPERM for watchpack compat.
        expect(result.errorEvent.code).toBe("EPERM");
        expect(result.errorEvent.syscall).toBe("watch");
        expect(result.errorEvent.path).toContain("locked");
        expect(result.closed).toBe(false);
        expect(result.openDelivered).toBe(true);
        expect(exitCode).toBe(0);

        // fs.promises.watch wraps the native watcher in an async iterator with
        // no user-accessible handle. A subtree-registration error that keeps
        // the native watcher open must not leave it refing the event loop
        // after the iterator throws, or the process hangs at exit.
        const promisesFixture = `
          const fs = require("fs");
          const root = process.env.WATCH_ROOT;
          (async () => {
            let caught = null;
            try {
              for await (const e of fs.promises.watch(root, { recursive: true })) break;
            } catch (e) {
              caught = { code: e.code, syscall: e.syscall, path: e.path };
            }
            console.log(JSON.stringify({ caught }));
          })();
          setTimeout(() => { console.log(JSON.stringify({ hung: true })); process.exit(1); }, 4000).unref();
        `;
        await using proc2 = Bun.spawn({
          cmd: [bunExe(), "-e", promisesFixture],
          env: { ...bunEnv, WATCH_ROOT: root },
          cwd: "/",
          uid: NOBODY,
          gid: NOBODY,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout2, stderr2, exitCode2] = await Promise.all([
          proc2.stdout.text(),
          proc2.stderr.text(),
          proc2.exited,
        ]);
        expect(stderr2).toBe("");
        const result2 = JSON.parse(stdout2.trim());
        expect(result2.hung).toBeUndefined();
        expect(result2.caught).toEqual({
          code: "EACCES",
          syscall: "watch",
          path: path.join(root, "locked"),
        });
        expect(exitCode2).toBe(0);
      } finally {
        fs.chmodSync(path.join(root, "locked"), 0o755);
        for (const [p, mode] of ancestors) fs.chmodSync(p, mode);
      }
    },
  );

  // A directory can sit deeper than PATH_MAX: every component is legal, it just
  // has to be created relative to a cwd that is itself below the limit. The
  // recursive walk used to join such an entry's path into a fixed PATH_MAX
  // buffer and abort the process with a bounds panic, both during the initial
  // walk inside fs.watch() and later on the inotify reader thread when an entry
  // appeared under a watched directory that is close to the limit. inotify
  // cannot watch a path that long (ENAMETOOLONG), so that subtree is reported
  // through the 'error' event like any other registration failure; events whose
  // relative path exceeds PATH_MAX are still delivered and the rest of the tree
  // stays watched. Runs in a subprocess because the unfixed behavior is an abort.
  test.skipIf(!isLinux)("recursive watch survives directories deeper than PATH_MAX", async () => {
    const PATH_MAX = 4096;
    // Absolute length of the deepest directory inotify can still watch. Any
    // entry inside it (names below are NAME_MAX bytes) ends up beyond PATH_MAX.
    const deepLength = PATH_MAX - 16;
    const existingDir = Buffer.alloc(255, "e").toString();
    const createdDir = Buffer.alloc(255, "d").toString();
    const createdFile = Buffer.alloc(255, "f").toString();
    // Only there to dump what did arrive when an event goes missing; the whole
    // scenario takes about a second under ASAN, and CI's per-test timeout is
    // well above this.
    const deadlineMs = isASAN || isDebug ? 30_000 : 10_000;

    using dir = tempDir("fs-watch-deeper-than-path-max", {});

    const fixture = /* js */ `
      const fs = require("fs"), path = require("path");
      const deepLength = ${deepLength};
      const existingDir = ${JSON.stringify(existingDir)};
      const createdDir = ${JSON.stringify(createdDir)};
      const createdFile = ${JSON.stringify(createdFile)};
      const root = fs.realpathSync(process.env.WATCH_ROOT);

      // root/ccc…/ccc…/ppp… with an absolute length of exactly deepLength.
      process.chdir(root);
      const segment = Buffer.alloc(200, "c").toString();
      let length = root.length;
      while (deepLength - length > 1 + 255) {
        fs.mkdirSync(segment);
        process.chdir(segment);
        length += 1 + segment.length;
      }
      const last = Buffer.alloc(deepLength - length - 1, "p").toString();
      fs.mkdirSync(last);
      process.chdir(last);
      const deep = process.cwd();
      const deepRel = path.relative(root, deep);
      // Exists before the watch starts, so the initial walk meets it.
      fs.mkdirSync(existingDir);
      process.chdir(root);

      const events = [], errors = [], waiters = [];
      const settle = () => {
        for (const waiter of waiters.splice(0)) {
          if (waiter.ready()) waiter.resolve();
          else waiters.push(waiter);
        }
      };
      const until = ready => new Promise(resolve => { waiters.push({ ready, resolve }); settle(); });
      const delivered = name => () => events.some(event => event.name === name);

      const watcher = fs.watch(root, { recursive: true }, (type, name) => {
        events.push({ type, name });
        settle();
      });
      watcher.on("error", error => {
        errors.push({ code: error.code, syscall: error.syscall, path: error.path });
        settle();
      });

      const deadline = setTimeout(() => {
        console.log(JSON.stringify({
          timedOut: true,
          errors,
          events: events.map(event => [event.type, String(event.name).length]),
        }));
        process.exit(1);
      }, ${deadlineMs});

      (async () => {
        await until(() => errors.length === 1);

        // Created under a running watch: the absolute path is beyond PATH_MAX
        // (reported), and so is the relative path (delivered).
        process.chdir(deep);
        fs.mkdirSync(createdDir);
        process.chdir(root);
        await until(() => errors.length === 2);
        await until(delivered(path.join(deepRel, createdDir)));

        // Nothing to register for a file; only its relative path is over the limit.
        process.chdir(deep);
        fs.writeFileSync(createdFile, "x");
        process.chdir(root);
        await until(delivered(path.join(deepRel, createdFile)));

        fs.writeFileSync(path.join(root, "shallow.txt"), "x");
        await until(delivered("shallow.txt"));

        clearTimeout(deadline);
        watcher.close();
        console.log(JSON.stringify({ deep, relativeLength: path.join(deepRel, createdFile).length, errors }));
      })();
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, WATCH_ROOT: String(dir) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const result = JSON.parse(stdout.trim());
    expect(result.deep).toHaveLength(deepLength);
    expect(result.relativeLength).toBeGreaterThan(PATH_MAX);
    expect(result.errors).toEqual([
      { code: "ENAMETOOLONG", syscall: "watch", path: `${result.deep}/${existingDir}` },
      { code: "ENAMETOOLONG", syscall: "watch", path: `${result.deep}/${createdDir}` },
    ]);
    expect(exitCode).toBe(0);
  });

  // The inotify reader thread walks a directory that's moved into a recursive watch.
  test.concurrent.skipIf(!isLinux).each([
    { title: "deeper than the open-file limit", limit: "ulimit -n 64; ", levels: 100 },
    { title: "300 levels deep", limit: "", levels: 300 },
  ])("recursive watch covers a moved-in tree that's $title", async ({ limit, levels }) => {
    using dir = tempDir("fs-watch-deep-move", { "watched": {} });
    const root = String(dir);
    fs.mkdirSync(path.join(root, "src", ...Array(levels).fill("a")), { recursive: true });

    // inotify delivers events in order, so an event for a later action means the earlier step is done.
    const fixture = /* js */ `
      const fs = require("fs"), path = require("path");
      const root = process.env.WATCH_ROOT;
      const watched = path.join(root, "watched");
      const seen = new Set(), errors = [], dirs = [];
      for (let dir = "moved"; dirs.length < ${levels}; ) dirs.push((dir = path.join(dir, "a")));
      const bottomFile = path.join(dirs.at(-1), "f.txt");
      const watcher = fs.watch(watched, { recursive: true }, (type, name) => {
        seen.add(name);
        if (type !== "rename") return;
        if (name === "walked.txt") {
          fs.writeFileSync(path.join(watched, bottomFile), "x");
          fs.writeFileSync(path.join(watched, "last.txt"), "x");
        } else if (name === "last.txt") {
          watcher.close();
          console.log(JSON.stringify({
            unreported: dirs.flatMap((dir, i) => (seen.has(dir) ? [] : [i + 1])),
            bottomFile: seen.has(bottomFile),
            errors,
          }));
        }
      });
      watcher.on("error", error => errors.push(error.code));
      fs.renameSync(path.join(root, "src"), path.join(watched, "moved"));
      fs.writeFileSync(path.join(watched, "walked.txt"), "x");
    `;

    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", limit + 'exec "$0" "$@"', bunExe(), "-e", fixture],
      env: { ...bunEnv, WATCH_ROOT: root },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ unreported: [], bottomFile: true, errors: [] }),
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.skipIf(!isLinux)(
    "recursive watch reports a moved-in tree's files and directories in walk order",
    async () => {
      using dir = tempDir("fs-watch-mixed-tree", { "watched": {} });
      const root = String(dir);

      // Creates three levels that each mix files and directories.
      function makeTree(top: string, depth: number) {
        fs.mkdirSync(top, { recursive: true });
        for (const name of ["f0.txt", "f1.txt", "f2.txt"]) fs.writeFileSync(path.join(top, name), "");
        fs.mkdirSync(path.join(top, "empty"));
        if (depth < 2) for (const name of ["sub0", "sub1"]) makeTree(path.join(top, name), depth + 1);
        for (const name of ["g0.txt", "g1.txt"]) fs.writeFileSync(path.join(top, name), "");
      }
      // Returns the entries under `top` in readdir order, each directory before its contents.
      function listTree(top: string, rel: string): string[] {
        return fs.readdirSync(top, { withFileTypes: true }).flatMap(entry => {
          const name = path.join(rel, entry.name);
          return entry.isDirectory() ? [name, ...listTree(path.join(top, entry.name), name)] : [name];
        });
      }
      makeTree(path.join(root, "mixed"), 0);
      const expected = ["mixed", ...listTree(path.join(root, "mixed"), "mixed")];

      const events: string[] = [];
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const watcher = fs.watch(path.join(root, "watched"), { recursive: true }, (_type, name) => {
        if (name === "last.txt") resolve();
        else events.push(name!);
      });
      watcher.on("error", reject);
      try {
        fs.renameSync(path.join(root, "mixed"), path.join(root, "watched", "mixed"));
        fs.writeFileSync(path.join(root, "watched", "last.txt"), "x");
        await promise;
      } finally {
        watcher.close();
      }
      expect(events).toEqual(expected);
    },
  );
});

describe("fs.promises.watch", () => {
  test("add file/folder to folder", async () => {
    let count = 0;
    const root = path.join(testDir, "add-promise-directory");
    try {
      fs.mkdirSync(root);
    } catch {}
    let success = false;
    let err: Error | undefined = undefined;
    try {
      const ac = new AbortController();
      const watcher = fs.promises.watch(root, { signal: ac.signal });

      const interval = repeat(() => {
        fs.writeFileSync(path.join(root, "new-file.txt"), "hello");
        fs.mkdirSync(path.join(root, "new-folder.txt"));
        fs.rmdirSync(path.join(root, "new-folder.txt"));
      });

      for await (const event of watcher) {
        count++;
        try {
          expect(["rename", "change"]).toContain(event.eventType);
          expect(["new-file.txt", "new-folder.txt"]).toContain(event.filename!);

          if (count >= 2) {
            success = true;
            clearInterval(interval);
            ac.abort();
          }
        } catch (e: any) {
          err = e;
          clearInterval(interval);
          ac.abort();
        }
      }
    } catch (e: any) {
      if (!success) {
        throw err || e;
      }
    }
  });

  test("add file/folder to subfolder", async () => {
    let count = 0;
    const root = path.join(testDir, "add-promise-subdirectory");
    try {
      fs.mkdirSync(root);
    } catch {}
    const subfolder = path.join(root, "subfolder");
    fs.mkdirSync(subfolder);
    let success = false;
    let err: Error | undefined = undefined;

    try {
      const ac = new AbortController();
      const watcher = fs.promises.watch(root, { recursive: true, signal: ac.signal });

      const interval = repeat(() => {
        fs.writeFileSync(path.join(subfolder, "new-file.txt"), "hello");
        fs.mkdirSync(path.join(subfolder, "new-folder.txt"));
        fs.rmdirSync(path.join(subfolder, "new-folder.txt"));
      });
      for await (const event of watcher) {
        const basename = path.basename(event.filename!);
        if (basename === "subfolder") continue;

        count++;
        try {
          expect(["rename", "change"]).toContain(event.eventType);
          expect(["new-file.txt", "new-folder.txt"]).toContain(basename);

          if (count >= 2) {
            success = true;
            clearInterval(interval);
            ac.abort();
          }
        } catch (e: any) {
          err = e;
          clearInterval(interval);
          ac.abort();
        }
      }
    } catch (e: any) {
      if (!success) {
        throw err || e;
      }
    }
  });

  test("Signal aborted after creating the watcher", async () => {
    const filepath = path.join(testDir, "abort.txt");

    const ac = new AbortController();
    const watcher = fs.promises.watch(filepath, { signal: ac.signal });

    const promise = (async () => {
      for await (const _ of watcher);
    })();
    await Bun.sleep(10);
    ac.abort();
    await expect(promise).rejects.toThrow(
      expect.objectContaining({
        name: "AbortError",
        code: "ABORT_ERR",
        message: "The operation was aborted",
        cause: ac.signal.reason,
      }),
    );
  });

  test("Signal aborted before creating the watcher", async () => {
    const filepath = path.join(testDir, "abort.txt");

    const signal = AbortSignal.abort();
    const watcher = fs.promises.watch(filepath, { signal });
    await expect(
      (async () => {
        for await (const _ of watcher);
      })(),
    ).rejects.toThrow(
      expect.objectContaining({
        name: "AbortError",
        code: "ABORT_ERR",
        message: "The operation was aborted",
        cause: signal.reason,
      }),
    );
  });

  test("Signal aborted before creating the watcher does not keep the process alive", async () => {
    const filepath = path.join(testDir, "abort.txt");
    // If a native watcher were created for a pre-aborted signal, nothing
    // would ever close it and the process would never exit.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const fs = require("node:fs");
        const signal = AbortSignal.abort();
        (async () => {
          try {
            for await (const _ of fs.promises.watch(${JSON.stringify(filepath)}, { signal }));
            throw new Error("expected AbortError");
          } catch (e) {
            if (e.name !== "AbortError") throw e;
          }
        })();`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("should work with symlink -> symlink -> dir", async () => {
    const filepath = path.join(testDir, "sym-symlink-indirect");
    const dest = path.join(testDir, "sym-symlink-dest");

    fs.rmSync(filepath, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    await fs.promises.symlink(dest, filepath);
    const indirect_sym = path.join(testDir, "sym-symlink-to-symlink-dir");
    await fs.promises.symlink(filepath, indirect_sym);

    const watcher = fs.promises.watch(indirect_sym);
    const interval = setInterval(() => {
      fs.writeFileSync(path.join(indirect_sym, "hello.txt"), "hello");
    }, 10);

    const promise = (async () => {
      try {
        for await (const event of watcher) {
          return event.eventType;
        }
      } catch {
        expect.unreachable();
      } finally {
        clearInterval(interval);
      }
    })();
    expect(promise).resolves.toBe("rename");
  });

  test("should work with symlink dir", async () => {
    const filepath = path.join(testDir, "sym-symlink-dir");
    const dest = path.join(testDir, "sym-symlink-dest");

    fs.rmSync(filepath, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    await fs.promises.symlink(dest, filepath);

    const watcher = fs.promises.watch(filepath);
    const interval = setInterval(() => {
      fs.writeFileSync(path.join(filepath, "hello.txt"), "hello");
    }, 10);

    const promise = (async () => {
      try {
        for await (const event of watcher) {
          return event.eventType;
        }
      } catch {
        expect.unreachable();
      } finally {
        clearInterval(interval);
      }
    })();
    expect(promise).resolves.toBe("rename");
  });

  test("should work with symlink", async () => {
    const filepath = path.join(testDir, "sym-symlink.txt");
    await fs.promises.symlink(path.join(testDir, "sym.txt"), filepath);

    const watcher = fs.promises.watch(filepath);
    const interval = repeat(() => {
      fs.writeFileSync(filepath, "hello");
    });

    const promise = (async () => {
      try {
        for await (const event of watcher) {
          return event.eventType;
        }
      } catch (e: any) {
        expect.unreachable();
      } finally {
        clearInterval(interval);
      }
    })();
    expect(promise).resolves.toBe("change");
  });

  test.each(["URL", "URL of another implementation"])("should work with a %s", async kind => {
    const filepath = path.join(testDir, "url.txt");
    let url = pathToFileURL(filepath);
    if (kind !== "URL") {
      const { href, protocol, hostname, pathname } = url;
      url = { href, protocol, hostname, pathname } as URL;
    }
    const interval = repeat(() => {
      fs.writeFileSync(filepath, "hello");
    });
    try {
      for await (const event of fs.promises.watch(url)) {
        expect(event.filename).toBe("url.txt");
        break;
      }
      const watcher = fs.watch(url);
      try {
        expect(await EventEmitter.once(watcher, "change")).toEqual(["change", "url.txt"]);
      } finally {
        watcher.close();
      }
    } finally {
      clearInterval(interval);
    }
  });

  test("yields events with a null prototype", async () => {
    const root = path.join(testDir, "null-proto-dir");
    fs.mkdirSync(root, { recursive: true });
    const ac = new AbortController();
    const watcher = fs.promises.watch(root, { signal: ac.signal });

    const interval = repeat(() => {
      fs.writeFileSync(path.join(root, "null-proto.txt"), "hello");
    });

    let event;
    try {
      for await (const e of watcher) {
        event = e;
        break;
      }
    } finally {
      clearInterval(interval);
      ac.abort();
    }

    expect(event).toBeDefined();
    expect(Object.getPrototypeOf(event)).toBe(null);
    expect(event.hasOwnProperty).toBeUndefined();
    expect(() => String(event)).toThrow(TypeError);
    expect(Object.keys(event!).sort()).toEqual(["eventType", "filename"]);
  });

  // The expected values are what Node.js v26.3.0 gives.
  describe("maxQueue and overflow", () => {
    test.each([
      [{ maxQueue: "silly" }, "ERR_INVALID_ARG_TYPE"],
      [{ maxQueue: 1.5 }, "ERR_OUT_OF_RANGE"],
      [{ maxQueue: null }, "ERR_INVALID_ARG_TYPE"],
      [{ overflow: null }, "ERR_INVALID_ARG_VALUE"],
      [{ overflow: "barf" }, "ERR_INVALID_ARG_VALUE"],
    ])("rejects %p", async (options, code) => {
      using dir = tempDir("fs-promises-watch-options", {});
      const iterate = async () => {
        for await (const _ of fs.promises.watch(String(dir), options as any)) break;
      };
      await expect(iterate()).rejects.toMatchObject({ code });
    });

    // The `ignore` function sees every event, also one that the queue has no room for.
    const untilSeen = `
      let seen = 0;
      const ignore = () => (seen++, false);
      async function untilSeen(count) {
        while (seen < count) await new Promise(resolve => setImmediate(resolve));
      }
    `;

    test("overflow: 'error' rejects next() with ERR_FS_WATCH_QUEUE_OVERFLOW and ends the iterator", async () => {
      using dir = tempDir("fs-promises-watch-overflow-error", {});
      const p = (name: string) => path.join(String(dir), name);
      let seen = 0;
      const ignore = () => (seen++, false);
      const iterator = fs.promises
        .watch(p(""), { maxQueue: 16, overflow: "error", ignore } as any)
        [Symbol.asyncIterator]();
      let made = 0;
      const interval = repeat(() => {
        for (let i = 0; i < 8; i++) fs.mkdirSync(p(`d${made++}`));
      });
      try {
        // Takes the first event. After it nothing reads: the queue has room for 16, and one more is too many.
        expect((await iterator.next()).done).toBe(false);
        while (seen < 1 + 16 + 1) await new Promise(resolve => setImmediate(resolve));
        clearInterval(interval);

        await expect(iterator.next()).rejects.toMatchObject({
          name: "Error",
          code: "ERR_FS_WATCH_QUEUE_OVERFLOW",
          message: "fs.watch() queued more than 16 events",
        });
        expect(await iterator.next()).toEqual({ value: undefined, done: true });
      } finally {
        clearInterval(interval);
        await iterator.return?.();
      }
    });

    // Linux only: it needs exactly one event for each mkdir.
    test.skipIf(!isLinux)("by default the queue keeps 2048 unread events and warns for each later one", async () => {
      using dir = tempDir("fs-promises-watch-max-queue", {
        "watched": {},
        "fixture.mjs": /* js */ `
          import { watch } from "node:fs/promises";
          import { mkdirSync } from "node:fs";
          ${untilSeen}
          let warnings = 0;
          process.on("warning", warning => warning.message === "fs.watch maxQueue exceeded" && warnings++);

          const iterator = watch("watched", { ignore })[Symbol.asyncIterator]();
          // The first next() takes d0. After it nothing reads: the queue keeps d1 to d2048.
          const names = [];
          const first = iterator.next().then(result => names.push(result.value.filename));
          const made = 1 + 2048 + 50;
          for (let i = 0; i < made; i++) mkdirSync("watched/d" + i);
          await untilSeen(made);
          await first;
          for (let i = 0; i < 2048; i++) names.push((await iterator.next()).value.filename);

          // The queue has room again.
          mkdirSync("watched/last");
          names.push((await iterator.next()).value.filename);
          const inOrder = names.slice(0, 2049).every((name, i) => name === "d" + i);
          console.log(JSON.stringify({ read: names.length, inOrder, last: names.at(-1), warnings }));
          process.exit(0);
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.mjs"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("fs.watch maxQueue exceeded");
      expect(JSON.parse(stdout)).toEqual({ read: 2050, inOrder: true, last: "last", warnings: 50 });
      expect(exitCode).toBe(0);
    });
  });
});

describe("immediately closing", () => {
  test("works correctly with files", async () => {
    const filepath = path.join(testDir, "close.txt");
    for (let i = 0; i < 100; i++) fs.watch(filepath, { persistent: true }).close();
    for (let i = 0; i < 100; i++) fs.watch(filepath, { persistent: false }).close();
  });
  test("works correctly with directories", async () => {
    for (let i = 0; i < 100; i++) fs.watch(testDir, { persistent: true }).close();
    for (let i = 0; i < 100; i++) fs.watch(testDir, { persistent: false }).close();
  });
  test("works correctly with recursive directories", async () => {
    for (let i = 0; i < 100; i++) fs.watch(testDir, { persistent: true, recursive: true }).close();
    for (let i = 0; i < 100; i++) fs.watch(testDir, { persistent: false, recursive: false }).close();
  });
});

// FSWatcher.close() set `closed = true` before calling refTask(), so refTask() returned
// false without incrementing pending_activity_count and the paired unrefTask() ran anyway.
// For { persistent: false } watchers (count starts at 1), close() did a net -2, wrapping the
// u32 to MAX. hasPendingActivity() then returned true forever, pinning the native FSWatcher
// (and via its cached listener closure, the JS FSWatcher) as a GC root — a permanent leak
// per watcher. Persistent watchers only landed at 0 by accident (start=2, -2).
describe("closed FSWatcher is collectable", () => {
  for (const persistent of [false, true]) {
    test(`persistent: ${persistent}`, async () => {
      using dir = tempDir("fswatch-gc", { "f.txt": "x" });
      const watchDir = String(dir);

      const fixture = /* js */ `
        const fs = require("fs");

        let collected = 0;
        const registry = new FinalizationRegistry(() => { collected++; });

        const ITERS = 64;
        (function create() {
          for (let i = 0; i < ITERS; i++) {
            const w = fs.watch(${JSON.stringify(watchDir)}, { persistent: ${persistent} }, () => {});
            registry.register(w);
            w.close();
          }
        })();

        (async () => {
          for (let i = 0; i < 30 && collected < ITERS; i++) {
            Bun.gc(true);
            await Bun.sleep(10);
          }
          console.log(JSON.stringify({ collected, iters: ITERS }));
        })();
      `;

      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr).toBe("");
      const { collected, iters } = JSON.parse(stdout.trim());
      // Before the fix, `collected` is 0 for persistent:false — every watcher leaks.
      // After the fix, all of them are collectable; allow a little slack for GC timing.
      expect(collected).toBeGreaterThanOrEqual(Math.floor(iters / 2));
      expect(exitCode).toBe(0);
    });
  }
});

// A failed fs.watch() (a dangling junction, an ACL-protected dir, a directory deleted
// mid-watch) must leave nothing behind for the next one on the same path.
//
// https://github.com/oven-sh/bun/issues/26254
// https://github.com/oven-sh/bun/issues/20203
// https://github.com/oven-sh/bun/issues/19635
//
// Must run in a subprocess: on an unpatched build this segfaults the whole runtime.
test.skipIf(!isWindows)("retrying a failed fs.watch does not crash (windows)", async () => {
  using dir = tempDir("fswatch-retry-failed", { "index.js": "" });
  const base = String(dir);

  const fixture = /* js */ `
    const { mkdirSync, rmdirSync, symlinkSync, watch } = require("node:fs");
    const { join } = require("node:path");

    const base   = ${JSON.stringify(base)};
    const target = join(base, "target");
    const link   = join(base, "link");

    mkdirSync(target);
    symlinkSync(target, link, "junction"); // junctions need no admin rights on Windows
    rmdirSync(target);                     // junction now dangles

    // Call 1: readlink(link) SUCCEEDS, then opening the target fails ENOENT.
    try { watch(link); throw new Error("expected first watch to fail"); }
    catch (e) { if (e.code !== "ENOENT") throw e; }

    // Call 2: throws ENOENT again.
    try { watch(link); throw new Error("expected second watch to fail"); }
    catch (e) { if (e.code !== "ENOENT") throw e; }

    // Call 3: a valid watch must still work.
    watch(base).close();

    console.log("OK");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    cwd: base,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("OK");
  expect(exitCode).toBe(0); // unpatched: exitCode is 3 (Windows segfault)
});

test.skipIf(!isWindows)("a recursive watcher reports a burst of changes as one null filename, like node", async () => {
  using dir = tempDir("fswatch-overflow-recursive", {});
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const watcher = fs.watch(String(dir), { recursive: true }, (_, filename) => {
    if (filename === null || filename === "last") resolve(filename);
  });
  try {
    for (let i = 0; i < 100; i++) fs.writeFileSync(path.join(String(dir), String(i).padStart(90, "x")), "");
    fs.writeFileSync(path.join(String(dir), "last"), "");
    expect(await promise).toBe(null);
  } finally {
    watcher.close();
  }
});

// node surfaces a ReadDirectoryChangesW buffer overflow (events were lost) as a
// 'change' event with a null filename, for every encoding, so callers can rescan.
test.skipIf(!isWindows)(
  "fs.watch delivers a null-filename 'change' event when ReadDirectoryChangesW overflows (windows)",
  async () => {
    using dir = tempDir("fswatch-overflow-win", {});
    const watchDir = String(dir);
    // ~100-char names make ~210-byte FILE_NOTIFY_INFORMATION entries, so ~19
    // fill the 4KB buffer; 100 blocked-loop writes overflow it ~5x over.
    const N = 100;

    const fixture = /* js */ `
      const fs = require("node:fs");
      const path = require("node:path");

      const dir = ${JSON.stringify(watchDir)};
      const N = ${N};

      const stats = {
        utf8: { names: new Set(), nulls: 0, nullEventTypes: new Set() },
        buffer: { names: new Set(), nulls: 0, nullEventTypes: new Set() },
      };
      const { promise, resolve, reject } = Promise.withResolvers();
      let settled = false;
      const settle = fn => { if (!settled) { settled = true; fn(); } };

      // Per watcher, the contract is: every created file is observed, or the
      // overflow notification (strictly-null filename) arrives.
      const done = s => s.nulls > 0 || s.names.size >= N;
      const seen = (slot, eventType, filename) => {
        if (filename === null) {
          slot.nulls++;
          slot.nullEventTypes.add(eventType);
        } else {
          slot.names.add(String(filename));
        }
        if (done(stats.utf8) && done(stats.buffer)) settle(resolve);
      };

      const watchers = [
        fs.watch(dir, { encoding: "utf8" }, (e, f) => seen(stats.utf8, e, f)),
        fs.watch(dir, { encoding: "buffer" }, (e, f) => seen(stats.buffer, e, f)),
      ];
      for (const w of watchers) {
        w.on("error", err => settle(() => reject(err)));
        w.on("close", () => settle(() => reject(new Error("watcher closed before overflow or full delivery"))));
      }

      // The watch is armed synchronously, so sync-writing N files now blocks
      // the event loop while the 4KB ReadDirectoryChangesW buffer fills
      // and overflows, forcing the lost-events notification.
      const pad = Buffer.alloc(90, "x").toString();
      for (let i = 0; i < N; i++) {
        fs.writeFileSync(path.join(dir, "f" + pad + String(i).padStart(3, "0") + ".txt"), "");
      }

      // Bounded window: on a build that drops the overflow notification the
      // condition never becomes true, so give up and report what arrived.
      const giveUp = setTimeout(() => settle(resolve), 3_000);

      promise
        .finally(() => {
          clearTimeout(giveUp);
          for (const w of watchers) w.close();
          console.log(JSON.stringify({
            utf8: { names: stats.utf8.names.size, nulls: stats.utf8.nulls, nullEventTypes: [...stats.utf8.nullEventTypes] },
            buffer: { names: stats.buffer.names.size, nulls: stats.buffer.nulls, nullEventTypes: [...stats.buffer.nullEventTypes] },
          }));
        })
        .catch(err => {
          console.error(err);
          process.exitCode = 1;
        });
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    type Slot = { names: number; nulls: number; nullEventTypes: string[] };
    let result: { utf8: Slot; buffer: Slot };
    try {
      result = JSON.parse(stdout.trim());
    } catch {
      throw new Error(`fixture produced no JSON\nstdout: ${stdout}\nstderr: ${stderr}`);
    }

    const summarize = (s: Slot) =>
      s.names >= N
        ? "all events delivered"
        : s.nulls > 0
          ? `overflow signaled via ${JSON.stringify(s.nullEventTypes)}`
          : `silent loss: ${JSON.stringify(s)}`;

    const okDelivery = expect.stringMatching(/^(all events delivered|overflow signaled via \["change"\])$/);
    expect({
      utf8: summarize(result.utf8),
      buffer: summarize(result.buffer),
      signalCode: proc.signalCode, // the fixture must exit on its own
      exitCode,
    }).toEqual({
      utf8: okDelivery,
      buffer: okDelivery,
      signalCode: null,
      exitCode: 0,
    });
  },
);

// The FSEvents path in PathWatcher.init() dupeZ's the resolved directory path
// into `resolved_path`, but then immediately overwrote `this.*` with a struct
// literal that did not include `.resolved_path`, resetting it to its default
// `null`. PathWatcher.deinit()'s `if (this.resolved_path) |p| free(p)` was
// therefore a no-op, and FSEventsWatcher.deinit() does not own the buffer
// either. Every fs.watch(<directory>) on macOS leaked ~path-length bytes.
test.skipIf(!isMacOS)("fs.watch(dir) on macOS does not leak the resolved FSEvents path", async () => {
  // Use long nested directory names so the resolved absolute path (and thus
  // the per-watch leak) is large enough to show up in RSS within a reasonable
  // number of iterations.
  const seg = Buffer.alloc(200, "p").toString();
  using dir = tempDir("fs-watch-fsevents-leak", {
    [`${seg}/${seg}/${seg}/.keep`]: "x",
  });
  const watchDir = path.join(String(dir), seg, seg, seg);

  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "--smol",
      "-e",
      /* ts */ `
        const fs = require("fs");
        const dir = process.argv[1];
        const rss = process.memoryUsage.rss;

        async function cycle(count) {
          for (let i = 0; i < count; i++) fs.watch(dir, () => {}).close();
          // close() delivers the 'close' event via queueMicrotask; without a
          // drain, every iteration's pending microtask graph (~6 objects)
          // survives the GC below and reads as growth.
          await 1;
          Bun.gc(true);
        }

        // Warm up: let the FSEvents loop thread, mimalloc pools, JSC heap
        // sizing, and the PathWatcherManager caches reach steady state
        // (one-time growth tapers off only after ~10k cycles).
        for (let i = 0; i < 3; i++) await cycle(5000);
        const before = rss();

        // With a ~700-byte resolved path, 5000 leaked dupeZ buffers is
        // ~3.5 MB of growth on unpatched builds. Keep the iteration count
        // low enough that rapid FSEventStream recreate doesn't exhaust the
        // kernel queue (FSEventStreamCreate -> NULL).
        await cycle(5000);
        const after = rss();

        const growthMB = (after - before) / 1024 / 1024;
        console.log("RSS growth: " + growthMB.toFixed(2) + " MB");
        if (growthMB > 3) {
          throw new Error("fs.watch(dir) leaked " + growthMB.toFixed(2) + " MB");
        }
      `,
      watchDir,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // stderr first so a leak regression surfaces the thrown growth message.
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  expect(stdout).toContain("RSS growth:");
});

// A watcher belongs to the event loop of the thread that created it.
test.skipIf(!isWindows)(
  "fs.watch works from both the main thread and a Worker (windows)",
  async () => {
    using dir = tempDir("fswatch-worker", {
      "main-watched/.keep": "",
      "worker-watched/.keep": "",
      "worker.js": /* js */ `
        import fs from "node:fs";
        import path from "node:path";
        import { parentPort } from "node:worker_threads";

        const dir = path.join(import.meta.dir, "worker-watched");
        // Before the fix this call registered into the main thread's manager.
        const watcher = fs.watch(dir, () => {
          clearInterval(interval);
          watcher.close();
          parentPort.postMessage("worker-saw-change");
        });
        const interval = setInterval(() => {
          fs.writeFileSync(path.join(dir, "touch.txt"), String(Date.now()));
        }, 20);
      `,
      "main.js": /* js */ `
        import fs from "node:fs";
        import path from "node:path";
        import { Worker } from "node:worker_threads";

        const mainDir = path.join(import.meta.dir, "main-watched");

        function watchForOneChange(dir) {
          return new Promise((resolve, reject) => {
            const watcher = fs.watch(dir, () => {
              clearInterval(interval);
              watcher.close();
              resolve();
            });
            watcher.on("error", err => {
              clearInterval(interval);
              reject(err);
            });
            const interval = setInterval(() => {
              fs.writeFileSync(path.join(dir, "touch.txt"), String(Date.now()));
            }, 20);
          });
        }

        // 1. The main thread registers the first watcher, creating the watcher
        //    manager bound to the main VM.
        await watchForOneChange(mainDir);

        // 2. A Worker registers its own watcher and must observe a change.
        const worker = new Worker(path.join(import.meta.dir, "worker.js"));
        const msg = await new Promise((resolve, reject) => {
          worker.on("message", resolve);
          worker.on("error", reject);
        });
        if (msg !== "worker-saw-change") throw new Error("unexpected worker message: " + msg);
        await worker.terminate();

        // 3. The main thread's watching must keep working after the Worker
        //    registered (and tore down) its own watcher.
        await watchForOneChange(mainDir);

        console.log("OK");
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("OK");
    expect(exitCode).toBe(0); // unpatched debug builds abort in the Worker's fs.watch()
  },
  30000,
);

// FSWatcher::init joins the user-supplied watch path with the process cwd into a
// fixed pooled path buffer. The raw-path length validator only bounds the path
// itself, so a relative path just under the platform path limit used to overflow
// the buffer during the join and abort the whole process (panic=abort) instead of
// surfacing an error to JavaScript. Must run in a subprocess: on an unfixed build
// the abort would take down the test runner itself.
test("fs.watch reports an error for relative paths that no longer fit in the path buffer once joined with the cwd", async () => {
  using dir = tempDir("fswatch-long-relative", {
    "watch-me.txt": "hello",
  });
  const base = String(dir);

  const fixture = /* js */ `
    const fs = require("node:fs");

    // Longest relative path that still passes the per-platform raw-path length
    // validation (MAX_PATH_BYTES); once joined with the cwd the normalized result
    // no longer fits in the destination path buffer.
    const maxPathBytes = { linux: 4096, darwin: 1024, win32: 32767 * 3 + 1 }[process.platform] ?? 1024;
    const segment = "a/";
    const longRelativePath = segment.repeat(Math.floor((maxPathBytes - 2) / segment.length));

    try {
      const watcher = fs.watch(longRelativePath, () => {});
      watcher.close();
      throw new Error("expected watching the overlong relative path to fail");
    } catch (err) {
      if (err.code !== "ENAMETOOLONG") throw err;
      if (err.syscall !== "watch") throw new Error("unexpected syscall: " + err.syscall);
    }

    // A normal relative path must still work after the rejected one.
    const ok = fs.watch("watch-me.txt", () => {});
    ok.close();

    console.log("OK");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    cwd: base,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("OK");
  // Unfixed builds overflow the pooled path buffer during the cwd join and abort
  // the subprocess instead of throwing a catchable error.
  expect(exitCode).toBe(0);
});

// The native FSWatcher holds a weak reference to its JS wrapper (rooted by
// hasPendingActivity while open). Exercise every emit path (change, error,
// abort, close) with forced GC between steps; a rooting/clearing mistake
// crashes the subprocess or drops the awaited events.
test("fs.watch wrapper reference survives GC across event, abort and close paths", async () => {
  using dir = tempDir("fswatch-jsref-gc", { "target.txt": "x" });
  const watchDir = String(dir);

  const fixture = /* js */ `
    const fs = require("fs");
    const path = require("path");
    const dir = ${JSON.stringify(watchDir)};
    const file = path.join(dir, "target.txt");

    // Write-and-poll until \`done()\` reports true; bounded so a missed event
    // becomes a crisp error instead of a hang with no diagnostics.
    async function pokeUntil(done, label) {
      for (let attempt = 0; attempt < 500; attempt++) {
        if (done()) return;
        fs.writeFileSync(file, label + " " + attempt + " " + Math.random());
        Bun.gc(true);
        await Bun.sleep(10);
      }
      throw new Error("event never delivered: " + label);
    }

    async function main() {
      // Phase 1: event delivery + close event, with GC forced between steps.
      for (let round = 0; round < 3; round++) {
        let sawEvent;
        const gotEvent = new Promise(resolve => (sawEvent = resolve));
        const watcher = fs.watch(dir, () => sawEvent());
        Bun.gc(true);

        // Keep touching the file until the event lands (watch registration
        // can race the first write on some platforms).
        let delivered = false;
        gotEvent.then(() => (delivered = true));
        await pokeUntil(() => delivered, "round " + round);
        await gotEvent;

        const gotClose = new Promise(resolve => watcher.once("close", resolve));
        Bun.gc(true);
        watcher.close();
        Bun.gc(true);
        await gotClose;
      }

      // Phase 2: abort path under GC pressure.
      for (let i = 0; i < 3; i++) {
        const ac = new AbortController();
        const watcher = fs.watch(dir, { signal: ac.signal }, () => {});
        const gotAbort = new Promise((resolve, reject) => {
          watcher.once("error", err =>
            err.message === "The operation was aborted." ? resolve() : reject(err),
          );
        });
        Bun.gc(true);
        ac.abort();
        Bun.gc(true);
        await gotAbort;
      }

      // Phase 3: double-close and close-from-inside-listener under GC.
      {
        let closeFromListener;
        const closedFromListener = new Promise(resolve => (closeFromListener = resolve));
        const watcher = fs.watch(dir, () => {
          Bun.gc(true);
          watcher.close(); // re-entrant close from inside the native emit
          watcher.close(); // second close must be a no-op
          closeFromListener();
        });
        let done = false;
        closedFromListener.then(() => (done = true));
        await pokeUntil(() => done, "phase3");
        await closedFromListener;
        Bun.gc(true);
      }

      Bun.gc(true);
      console.log("OK");
    }

    main().catch(err => {
      console.error(err);
      process.exit(1);
    });
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("OK");
  expect(exitCode).toBe(0);
}, 30_000);

// The crash did not reproduce in every process, so this runs several children.
test.skipIf(!isWindows)("closing a watcher on a symlink with a relative target does not crash (windows)", async () => {
  using dir = tempDir("fswatch-relative-symlink", { "target.txt": "hello" });
  const base = String(dir);
  // The target must be relative. File symlinks need the symlink privilege,
  // which the Windows CI agents have (fs.test.ts creates them too).
  fs.symlinkSync("target.txt", path.join(base, "link.txt"), "file");
  expect(fs.readlinkSync(path.join(base, "link.txt"))).toBe("target.txt");

  const fixture = /* js */ `
    const { watch } = require("node:fs");
    const watcher = watch("link.txt", () => {});
    watcher.once("close", () => console.log("OK"));
    watcher.close();
  `;

  const runs = await Promise.all(
    Array.from({ length: 6 }, async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        cwd: base,
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.trim(), stderr, exitCode };
    }),
  );

  expect(runs).toEqual(runs.map(() => ({ stdout: "OK", stderr: "", exitCode: 0 })));
});

test.skipIf(!isMacOS && !isLinux)("watching a named pipe does not wait for a writer", async () => {
  using dir = tempDir("fswatch-fifo", {});
  mkfifo(path.join(String(dir), "pipe"));
  const fixture = /* js */ `
    const fs = require("fs");
    const names = new Set();
    const pipe = fs.watch("pipe", (event, name) => names.add(name));
    fs.mkdirSync("other");
    const other = fs.watch("other", (event, name) => {
      if (name !== "file" || !names.has("pipe")) return;
      clearInterval(changes);
      pipe.close();
      other.close();
      console.log([...names].join());
    });
    let mode = 0o600;
    const changes = setInterval(() => {
      fs.writeFileSync("pipe2", "x");
      fs.chmodSync("pipe", (mode ^= 0o40));
      fs.writeFileSync("other/file", "x");
    }, 20);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "pipe\n", stderr: "", exitCode: 0 });
});

test.skipIf(!isMacOS)("more than 4096 watched paths all get events", async () => {
  using dir = tempDir("fswatch-many", {});
  const fixture = /* js */ `
    const fs = require("fs");
    const waiting = new Set(["d0", "d4095", "d4096"]);
    for (let i = 0; i < 4097; i++) fs.mkdirSync("d" + i);
    for (let i = 0; i < 4097; i++) {
      fs.watch("d" + i, (event, name) => {
        if (name === "file" && waiting.delete("d" + i) && waiting.size === 0) {
          console.log("OK");
          process.exit(0);
        }
      });
    }
    setInterval(() => waiting.forEach(d => fs.writeFileSync(d + "/file", "x")), 50);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "OK\n", exitCode: 0 });
});

// A watch is active once fs.watch() returns and reports in order, so a sentinel file marks the end of a batch.
describe.concurrent.skipIf(!isWindows)("fs.watch on Windows", () => {
  function watchPath(target: string, options: fs.WatchOptions = {}) {
    const events: string[] = [];
    let wake = () => {};
    let watcherError: unknown;
    const watcher = fs.watch(target, options as any, (type, name) => {
      events.push(`${type} ${name}`);
      wake();
    });
    watcher.on("error", error => {
      watcherError = error;
      wake();
    });
    return {
      watcher,
      events,
      /** Waits for an event for any of `names`, clears `events` and returns those that preceded it. */
      async waitForEvent(...names: string[]) {
        for (;;) {
          const index = events.findIndex(event => names.some(name => event.endsWith(` ${name}`)));
          if (index >= 0) return dedupeConsecutive(events.splice(0).slice(0, index));
          if (watcherError) throw watcherError;
          await new Promise<void>(resolve => (wake = resolve));
        }
      },
      [Symbol.dispose]: () => watcher.close(),
    };
  }
  const dedupeConsecutive = (events: string[]) => events.filter((event, i) => event !== events[i - 1]);
  const filterRenames = (events: string[]) => dedupeConsecutive(events.filter(event => event.startsWith("rename ")));
  const settleEventLoop = async () => {
    for (let i = 0; i < 30; i++) await Bun.sleep(1);
  };

  test("reports create, rename and delete in order", async () => {
    using dir = tempDir("watch-order", {});
    const tmpPath = (name: string) => path.join(String(dir), name);
    using watch = watchPath(String(dir));
    fs.writeFileSync(tmpPath("a"), "");
    fs.renameSync(tmpPath("a"), tmpPath("b"));
    fs.mkdirSync(tmpPath("c"));
    fs.unlinkSync(tmpPath("b"));
    fs.rmdirSync(tmpPath("c"));
    fs.writeFileSync(tmpPath("sentinel"), "");
    expect(filterRenames(await watch.waitForEvent("sentinel"))).toEqual([
      "rename a",
      "rename b",
      "rename c",
      "rename b",
      "rename c",
    ]);
  });

  test("reports both names when a rename replaces a file", async () => {
    using dir = tempDir("watch-replace", { source: "new", target: "old" });
    using dirWatch = watchPath(String(dir));
    using fileWatch = watchPath(path.join(String(dir), "target"));
    fs.renameSync(path.join(String(dir), "source"), path.join(String(dir), "target"));
    fs.writeFileSync(path.join(String(dir), "sentinel"), "");
    expect(new Set((await dirWatch.waitForEvent("sentinel")).map(event => event.split(" ")[1]))).toEqual(
      new Set(["source", "target"]),
    );
    await fileWatch.waitForEvent("target");
  });

  test("reports a write through an open fd by the time it is closed", async () => {
    using dir = tempDir("watch-open", { f: "" });
    const fd = fs.openSync(path.join(String(dir), "f"), "r+");
    using watch = watchPath(String(dir));
    fs.writeSync(fd, "x");
    fs.closeSync(fd);
    fs.writeFileSync(path.join(String(dir), "sentinel"), "");
    expect(await watch.waitForEvent("sentinel")).toEqual(["change f"]);
  });

  // Serial: the write has to follow the previous event within a millisecond.
  test.serial.each(["directory", "file"])("reports a write right after an event of a watched %s", async target => {
    using dir = tempDir("watch-rewrite", { "longer-than-8.3": "" });
    const file = path.join(String(dir), "longer-than-8.3");
    using watch = watchPath(target === "file" ? file : String(dir));
    for (let i = 0; i < 50; i++) {
      fs.appendFileSync(file, "x");
      expect(await watch.waitForEvent("longer-than-8.3")).toEqual([]);
    }
  });

  test("merges the changes that pile up while the thread is busy", async () => {
    using dir = tempDir("watch-merge", { f: "", sibling: "" });
    const tmpPath = (name: string) => path.join(String(dir), name);
    using watch = watchPath(tmpPath("f"));
    const { promise, resolve } = Promise.withResolvers<void>();
    watch.watcher.on("change", type => type === "rename" && resolve());
    // The first change completes the pending read on its own.
    fs.appendFileSync(tmpPath("sibling"), "x");
    for (let i = 0; i < 20; i++) {
      fs.appendFileSync(tmpPath("f"), "x");
      fs.appendFileSync(tmpPath("sibling"), "x");
    }
    fs.unlinkSync(tmpPath("f"));
    await promise;
    expect(watch.events).toEqual(["change f", "rename f"]);
  });

  test("reports write, truncate, utimes and chmod as 'change'", async () => {
    using dir = tempDir("watch-changes", { write: "x", truncate: "xx", utimes: "x", chmod: "x" });
    const tmpPath = (name: string) => path.join(String(dir), name);
    using watch = watchPath(String(dir));
    fs.appendFileSync(tmpPath("write"), "y");
    fs.truncateSync(tmpPath("truncate"), 1);
    fs.utimesSync(tmpPath("utimes"), 1, 1);
    fs.chmodSync(tmpPath("chmod"), 0o444);
    fs.writeFileSync(tmpPath("sentinel"), "");
    expect(await watch.waitForEvent("sentinel")).toEqual([
      "change write",
      "change truncate",
      "change utimes",
      "change chmod",
    ]);
  });

  test.each([
    ["file.js", ["file.jsx", "file", "afile.js", "other"]],
    ["file.jsx", ["file.js", "file.jsxx"]],
  ])("a watch on %s ignores sibling files", async (name, siblings) => {
    using dir = tempDir("watch-file", Object.fromEntries([name, ...siblings].map(file => [file, ""])));
    using fileWatch = watchPath(path.join(String(dir), name));
    using dirWatch = watchPath(String(dir));
    for (const sibling of siblings) fs.writeFileSync(path.join(String(dir), sibling), "changed");
    await dirWatch.waitForEvent(siblings.at(-1)!);
    await settleEventLoop();
    expect(fileWatch.events).toEqual([]);
    fs.writeFileSync(path.join(String(dir), name), "changed");
    expect(await fileWatch.waitForEvent(name)).toEqual([]);
  });

  test("a file watch matches its name case-insensitively after the file is replaced", async () => {
    using dir = tempDir("watch-file", { "name.txt": "", "new.txt": "new" });
    using fileWatch = watchPath(path.join(String(dir), "NAME.TXT"));
    fs.renameSync(path.join(String(dir), "new.txt"), path.join(String(dir), "name.txt"));
    await fileWatch.waitForEvent("NAME.TXT");
    await settleEventLoop();
    fileWatch.events.length = 0;
    fs.appendFileSync(path.join(String(dir), "name.txt"), "more");
    await fileWatch.waitForEvent("NAME.TXT");
  });

  test.each(["d/", "d///", "d/sub/..", "d//sub//..//", "./d/."])("watches a directory given as %s", async suffix => {
    using dir = tempDir("watch-path-forms", { "d/sub/x": "" });
    using watch = watchPath(`${dir}/${suffix}`);
    fs.writeFileSync(path.join(String(dir), "d", "new"), "");
    expect(await watch.waitForEvent("new")).toEqual([]);
  });

  test("watches namespaced and UNC paths", async () => {
    using dir = tempDir("watch-path-forms", { "d/f": "" });
    const base = String(dir);
    for (const root of [`\\\\?\\${base}`, `\\\\localhost\\${base[0]}$${base.slice(2)}`]) {
      using dirWatch = watchPath(`${root}\\d`);
      using fileWatch = watchPath(`${root}\\d\\f`);
      // The SMB server registers the watch after fs.watch() returns.
      const interval = setInterval(() => fs.appendFileSync(path.join(base, "d", "f"), "x"), 5);
      try {
        expect([await dirWatch.waitForEvent("f"), await fileWatch.waitForEvent("f")]).toEqual([[], []]);
      } finally {
        clearInterval(interval);
      }
    }
  });

  test.each(["beforeExit", "exit"])("close() releases a directory on a UNC path before '%s'", async event => {
    using dir = tempDir("watch-unc", { "parent/d": {} });
    const base = String(dir);
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const parent = process.argv[1];
         const watcher = fs.watch(parent + "/d");
         setImmediate(() => watcher.close());
         process.once(${JSON.stringify(event)}, () => {
           fs.rmdirSync(parent + "/d");
           fs.rmdirSync(parent);
         });`,
        `\\\\localhost\\${base[0]}$${base.slice(2)}\\parent`,
      ],
      env: bunEnv,
      stdout: "inherit",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, remaining: fs.readdirSync(base) }).toEqual({ stderr: "", remaining: [] });
    expect(exitCode).toBe(0);
  });

  test("closing a watcher in 'beforeExit' emits 'beforeExit' again", async () => {
    using dir = tempDir("watch-before-exit", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const watcher = fs.watch(".", { persistent: false });
         process.on("beforeExit", () => {
           console.log("beforeExit");
           watcher.close();
         });`,
      ],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("beforeExit\nbeforeExit\n");
    expect(exitCode).toBe(0);
  });

  test.serial("watches a file in a drive root", async () => {
    using dir = tempDir("watch-root", { f: "" });
    using drive = substDrive(String(dir));
    using watch = watchPath(path.join(drive.root, "f"));
    fs.appendFileSync(path.join(drive.root, "f"), "x");
    expect(await watch.waitForEvent("f")).toEqual([]);
  });

  test.serial("watches a drive root and a directory with a trailing backslash", async () => {
    using dir = tempDir("watch-root", { "sub/x": "" });
    using drive = substDrive(String(dir));
    using rootWatch = watchPath(drive.root, { recursive: true });
    using subdirWatch = watchPath(`${dir}\\sub\\`);
    fs.mkdirSync(path.join(drive.root, "sub", "new"));
    fs.rmdirSync(path.join(drive.root, "sub", "new"));
    fs.mkdirSync(path.join(drive.root, "sub", "kept"));
    fs.unlinkSync(path.join(drive.root, "sub", "x"));
    expect([
      filterRenames(await rootWatch.waitForEvent("sub\\x")),
      filterRenames(await subdirWatch.waitForEvent("x")),
    ]).toEqual([
      ["rename sub\\new", "rename sub\\kept"],
      ["rename new", "rename kept"],
    ]);
  });

  test("reports non-ASCII and long names intact", async () => {
    using dir = tempDir("watch-names", {});
    const names = ["é", "世界", "\u{1F600}.txt", "a b", Buffer.alloc(200, "n").toString()];
    using utf8Watch = watchPath(String(dir));
    using hexWatch = watchPath(String(dir), { encoding: "hex" });
    for (const name of [...names, "sentinel"]) fs.mkdirSync(path.join(String(dir), name));
    expect(filterRenames(await utf8Watch.waitForEvent("sentinel"))).toEqual(names.map(name => `rename ${name}`));
    expect(filterRenames(await hexWatch.waitForEvent(Buffer.from("sentinel").toString("hex")))).toEqual(
      names.map(name => `rename ${Buffer.from(name).toString("hex")}`),
    );
  });

  test("a recursive watch reports changes inside a renamed directory", async () => {
    using dir = tempDir("watch-tree", { "old/deep/x": "" });
    using watch = watchPath(String(dir), { recursive: true });
    fs.renameSync(path.join(String(dir), "old"), path.join(String(dir), "moved"));
    fs.writeFileSync(path.join(String(dir), "moved", "deep", "y"), "");
    fs.unlinkSync(path.join(String(dir), "moved", "deep", "x"));
    fs.writeFileSync(path.join(String(dir), "sentinel"), "");
    expect(filterRenames(await watch.waitForEvent("sentinel"))).toEqual([
      "rename old",
      "rename moved",
      "rename moved\\deep\\y",
      "rename moved\\deep\\x",
    ]);
  });

  test("a non-recursive watch ignores nested files", async () => {
    using dir = tempDir("watch-flat", { "sub/x": "" });
    using watch = watchPath(String(dir));
    fs.appendFileSync(path.join(String(dir), "sub", "x"), "x");
    fs.writeFileSync(path.join(String(dir), "sentinel"), "");
    expect((await watch.waitForEvent("sentinel")).filter(event => event !== "change sub")).toEqual([]);
  });

  test("reports long names for 8.3 short paths", async () => {
    using dir = tempDir("watch-short", { "a long folder name/a long file name.txt": "" });
    const { symbols, close } = dlopen("kernel32.dll", {
      GetShortPathNameW: { args: ["ptr", "ptr", "u32"], returns: "u32" },
    });
    const file = path.join(String(dir), "a long folder name", "a long file name.txt");
    const buffer = Buffer.alloc(2048);
    const length = symbols.GetShortPathNameW(Buffer.from(file + "\0", "utf16le"), buffer, 1024);
    close();
    // Equal to the long path on volumes without 8.3 names.
    const shortPath = buffer.toString("utf16le", 0, length * 2);
    using dirWatch = watchPath(path.dirname(shortPath));
    using fileWatch = watchPath(file);
    fs.appendFileSync(shortPath, "x");
    expect([
      await dirWatch.waitForEvent("a long file name.txt"),
      await fileWatch.waitForEvent("a long file name.txt"),
    ]).toEqual([[], []]);
  });

  /** Fails without admin rights or on a volume without 8.3 names. */
  function setShortName(file: string, name: string) {
    return Bun.spawnSync(["fsutil.exe", "file", "setshortname", file, name]).success;
  }
  function canSetShortName() {
    using dir = tempDir("watch-short-alias", { "a long file name.txt": "" });
    return setShortName(path.join(String(dir), "a long file name.txt"), "ALIAS.TXT");
  }

  test.skipIf(!isWindows || !canSetShortName())("reports long names for 8.3 names without a tilde", async () => {
    using dir = tempDir("watch-short-alias", { "a long file name.txt": "" });
    expect(setShortName(path.join(String(dir), "a long file name.txt"), "ALIAS.TXT")).toBe(true);
    using watch = watchPath(String(dir));
    fs.appendFileSync(path.join(String(dir), "ALIAS.TXT"), "x");
    fs.mkdirSync(path.join(String(dir), "sentinel"));
    expect(await watch.waitForEvent("sentinel")).toEqual(["change a long file name.txt"]);
  });

  test.each([
    ["written", (file: string) => fs.writeFileSync(file, "x")],
    ["deleted", (file: string) => fs.unlinkSync(file)],
  ])("close() drops the pending event for a %s file", async (_, changeFile) => {
    using dir = tempDir("watch-close", { "d/f": "" });
    using closedWatch = watchPath(path.join(String(dir), "d"));
    using parentWatch = watchPath(String(dir), { recursive: true });
    changeFile(path.join(String(dir), "d", "f"));
    closedWatch.watcher.close();
    await parentWatch.waitForEvent("d\\f");
    await settleEventLoop();
    expect(closedWatch.events).toEqual([]);
  });

  test("close() in the listener drops the rest of the batch", async () => {
    using dir = tempDir("watch-close", { "d/x": "" });
    const names: string[] = [];
    const watcher = fs.watch(path.join(String(dir), "d"), (_, name) => names.push(name!) === 3 && watcher.close());
    try {
      for (let i = 0; i < 10; i++) fs.mkdirSync(path.join(String(dir), "d", String(i)));
      await new Promise(resolve => watcher.once("close", resolve));
      await settleEventLoop();
      expect(names).toEqual(["0", "1", "2"]);
    } finally {
      watcher.close();
    }
  });

  test("repeated once() calls receive every event", async () => {
    using dir = tempDir("watch-once", {});
    using watch = watchPath(String(dir));
    const names: string[] = [];
    (async () => {
      for (;;) names.push((await once(watch.watcher, "change"))[1]);
    })().catch(() => {});
    const dirNames = Array.from({ length: 10 }, (_, i) => String(i));
    for (const name of [...dirNames, "sentinel"]) fs.mkdirSync(path.join(String(dir), name));
    await watch.waitForEvent("sentinel");
    expect(names.slice(0, 10)).toEqual(dirNames);
  });

  test("keeps reporting after events are lost", async () => {
    using dir = tempDir("watch-lost-events", {});
    using watch = watchPath(String(dir));
    for (let i = 0; i < 1000; i++) fs.mkdirSync(path.join(String(dir), Buffer.alloc(100, "x") + String(i)));
    await watch.waitForEvent("null", Buffer.alloc(100, "x") + "999");
    await settleEventLoop();
    fs.mkdirSync(path.join(String(dir), "sentinel"));
    await watch.waitForEvent("sentinel");
  });

  test("watched paths can be renamed and deleted", async () => {
    using dir = tempDir("watch-unlocked", { "d/f": "", "file": "" });
    using dirWatch = watchPath(path.join(String(dir), "d"));
    using _ = watchPath(path.join(String(dir), "file"));
    fs.renameSync(path.join(String(dir), "d"), path.join(String(dir), "e"));
    fs.unlinkSync(path.join(String(dir), "file"));
    fs.writeFileSync(path.join(String(dir), "e", "new"), "");
    await dirWatch.waitForEvent("new");
    expect(fs.readdirSync(String(dir))).toEqual(["e"]);
  });

  describe.each([false, true])("when the watched directory is deleted (recursive: %p)", recursive => {
    async function run(script: string) {
      using dir = tempDir("watch-deleted", { d: {} });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const fs = require("fs");
           const events = [];
           const options = { recursive: ${recursive} };
           const onError = error => events.push(error.code + " " + error.syscall);
           process.on("exit", () => console.log(events.slice(0, 4).join()));
           ${script}
           fs.rmSync("d", { recursive: true });`,
        ],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }

    test.each([
      ["emits one 'rename', then ENOENT and 'close'", "", "rename true,ENOENT watch,close"],
      ["close() in the listener suppresses the error", "watcher.close()", "rename true,close"],
    ])("%s", async (_, listenerScript, expectedEvents) => {
      const script = `
        const target = fs.realpathSync.native("d");
        const watcher = fs.watch(target, options, (type, name) => {
          events.push(type + " " + (name === target));
          ${listenerScript}
        });
        watcher.on("error", onError).on("close", () => events.push("close"));`;
      expect(await run(script)).toEqual({ stdout: expectedEvents + "\n", stderr: "", exitCode: 0 });
    });

    test("reports a contained file before the directory", async () => {
      const script = `
        fs.writeFileSync("d/f", "");
        fs.watch("d", options, (type, name) => type === "rename" && events.push(require("path").basename(name)))
          .on("error", onError);`;
      expect(await run(script)).toEqual({ stdout: "f,d,ENOENT watch\n", stderr: "", exitCode: 0 });
    });

    test("exits cleanly when closed after once() resolves", async () => {
      const script = `
        const watcher = fs.watch("d", options);
        require("events").once(watcher, "change").then(([type]) => {
          events.push(type);
          watcher.close();
        });`;
      expect(await run(script)).toEqual({ stdout: "rename\n", stderr: "", exitCode: 0 });
    });

    test("fs.promises.watch() rejects with ENOENT", async () => {
      const script = `(async () => {
        for await (const { eventType } of fs.promises.watch("d", options)) events.push(eventType);
      })().catch(onError);`;
      expect(await run(script)).toEqual({ stdout: "rename,ENOENT watch\n", stderr: "", exitCode: 0 });
    });

    test("does not throw without an 'error' listener", async () => {
      const script = `fs.watch("d", options, type => events.push(type)).on("close", () => events.push("close"));`;
      expect(await run(script)).toEqual({ stdout: "rename,close\n", stderr: "", exitCode: 0 });
    });

    test("the 'error' listener can recreate and watch the directory", async () => {
      const script = `fs.watch("d", options, () => {}).on("error", () => {
        fs.mkdirSync("d");
        const watcher = fs.watch("d", options, (type, name) => {
          events.push(type + " " + name);
          watcher.close();
        });
        fs.writeFileSync("d/new", "");
      });`;
      expect(await run(script)).toEqual({ stdout: "rename new\n", stderr: "", exitCode: 0 });
    });
  });

  test("emits ENOENT when fs.promises.rmdir() deletes the directory", async () => {
    using dir = tempDir("watch-deleted-async", {});
    const codes = new Set();
    for (let i = 0; i < 30; i++) {
      const target = path.join(String(dir), String(i));
      fs.mkdirSync(target);
      const errorEvent = once(fs.watch(target), "error");
      await fs.promises.rmdir(target);
      codes.add((await errorEvent)[0].code);
    }
    expect([...codes]).toEqual(["ENOENT"]);
  });

  test("a cancelled delete disposition ends the watch with EPERM", async () => {
    using dir = tempDir("watch-delete-cancelled", { d: {} });
    const target = path.join(String(dir), "d");
    const { symbols, close } = dlopen("kernel32.dll", {
      CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
      SetFileInformationByHandle: { args: ["i64", "i32", "ptr", "u32"], returns: "i32" },
      CloseHandle: { args: ["i64"], returns: "i32" },
    });
    const DELETE = 0x10000;
    const FILE_SHARE_READ = 1;
    const FILE_SHARE_WRITE = 2;
    const FILE_SHARE_DELETE = 4;
    const OPEN_EXISTING = 3;
    const FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
    const FileDispositionInfo = 4;
    using watch = watchPath(target);
    const closed = new Promise(resolve => watch.watcher.once("close", resolve));
    const handle = symbols.CreateFileW(
      Buffer.from(target + "\0", "utf16le"),
      DELETE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      null,
      OPEN_EXISTING,
      FILE_FLAG_BACKUP_SEMANTICS,
      null,
    );
    try {
      for (const deleteFile of [1, 0])
        expect(symbols.SetFileInformationByHandle(handle, FileDispositionInfo, Buffer.from([deleteFile]), 1)).toBe(1);
    } finally {
      symbols.CloseHandle(handle);
      close();
    }
    await closed;
    expect(watch.events).toEqual([]);
    expect(await watch.waitForEvent("never-created").catch(error => error.code)).toBe("EPERM");
    expect(fs.existsSync(target)).toBe(true);
  });

  test("many watchers each receive only their own events", async () => {
    const names = Array.from({ length: 100 }, (_, i) => String(i));
    using dir = tempDir("watch-many", Object.fromEntries(names.map(name => [`${name}/x`, ""])));
    const watches = names.map(name => watchPath(path.join(String(dir), name)));
    try {
      for (const name of names) fs.mkdirSync(path.join(String(dir), name, `in-${name}`));
      expect(await Promise.all(watches.map((watch, i) => watch.waitForEvent(`in-${i}`)))).toEqual(names.map(() => []));
    } finally {
      for (const watch of watches) watch[Symbol.dispose]();
    }
  });
});
