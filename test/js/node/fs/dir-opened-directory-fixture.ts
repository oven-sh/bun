// dir.test.ts runs one case in a process of its own: a case changes the working directory, counts the
// descriptors of the process, or waits for the garbage collector. Each case prints one JSON value.
import fs from "node:fs";
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const [name, given] = isMainThread ? process.argv.slice(2) : workerData;
// /proc/self/fd names a descriptor by the path without symlinks.
const root = fs.realpathSync(given);

type Dir = fs.Dir;

const opens: Record<string, (target: string, options?: fs.OpenDirOptions) => Promise<Dir>> = {
  opendirSync: async (target, options) => fs.opendirSync(target, options),
  "opendir(cb)": (target, options) =>
    new Promise((resolve, reject) => fs.opendir(target, options!, (err, dir) => (err ? reject(err) : resolve(dir)))),
  "promises.opendir": (target, options) => fs.promises.opendir(target, options),
};

const reads: Record<string, (dir: Dir) => Promise<string | null>> = {
  readSync: async dir => dir.readSync()?.name ?? null,
  "read()": async dir => (await dir.read())?.name ?? null,
  "read(cb)": dir =>
    new Promise((resolve, reject) => dir.read((err, entry) => (err ? reject(err) : resolve(entry?.name ?? null)))),
  "for await": async dir => {
    for await (const entry of dir) return entry.name;
    return null;
  },
};

/** The descriptors of this process that are open on `directory` or on something below it. Linux only. */
function descriptorsBelow(directory: string) {
  let count = 0;
  for (const fd of fs.readdirSync("/proc/self/fd")) {
    let target: string;
    try {
      target = fs.readlinkSync(`/proc/self/fd/${fd}`);
    } catch {
      continue;
    }
    if (target === directory || target.startsWith(directory + path.sep)) count++;
  }
  return count;
}

const turn = () => new Promise<void>(resolve => setImmediate(resolve));

const cases: Record<string, () => Promise<unknown>> = {
  // `root` has a/sub/in-a.txt and b/sub/in-b.txt. Every Dir is opened as "sub" in `a` and read in `b`.
  async chdir() {
    const out: Record<string, string | null> = {};
    for (const [openName, open] of Object.entries(opens)) {
      for (const [readName, read] of Object.entries(reads)) {
        process.chdir(path.join(root, "a"));
        const dir = await open("sub");
        process.chdir(path.join(root, "b"));
        out[`${openName}, ${readName}`] = await read(dir).catch(err => `${err.code}: ${err.syscall}`);
        try {
          dir.closeSync();
        } catch {}
      }
    }
    return out;
  },

  // `root` has a/sub/in-a.txt, a/sub/deep/deep-a.txt and b/sub/in-b.txt.
  async "chdir-recursive"() {
    const out: Record<string, string[] | string> = {};
    const join = (entry: fs.Dirent) => path.join(entry.parentPath, entry.name).replaceAll("\\", "/");
    for (const [openName, open] of Object.entries(opens)) {
      process.chdir(path.join(root, "a"));
      const sync = await open("sub", { recursive: true });
      const async = await open("sub", { recursive: true });
      process.chdir(path.join(root, "b"));
      try {
        const names: string[] = [];
        for (let entry; (entry = sync.readSync()); ) names.push(join(entry));
        sync.closeSync();
        out[`${openName}, readSync`] = names.sort();
      } catch (err: any) {
        out[`${openName}, readSync`] = `${err.code}: ${err.syscall}`;
      }
      try {
        const names: string[] = [];
        for await (const entry of async) names.push(join(entry));
        out[`${openName}, for await`] = names.sort();
      } catch (err: any) {
        out[`${openName}, for await`] = `${err.code}: ${err.syscall}`;
      }
    }
    return out;
  },

  // `root` has three files and the folder `nested`, which has one file.
  async descriptors() {
    const out: Record<string, number> = {};
    const held = () => descriptorsBelow(root);

    const dir = fs.opendirSync(root, { bufferSize: 1 });
    out["opendirSync"] = held();
    dir.readSync();
    out["first readSync of bufferSize 1"] = held();
    while (dir.readSync() !== null);
    out["readSync that returned null"] = held();
    dir.closeSync();
    out["closeSync"] = held();

    const unread = fs.opendirSync(root);
    unread.closeSync();
    out["closeSync of a Dir that was never read"] = held();

    const partly = fs.opendirSync(root, { bufferSize: 1 });
    partly.readSync();
    await partly.close();
    out["close() of a Dir that was read in part"] = held();

    const iterated = await fs.promises.opendir(root);
    out["promises.opendir"] = held();
    for await (const _ of iterated);
    out["for await"] = held();

    const recursive = fs.opendirSync(root, { recursive: true });
    out["recursive opendirSync"] = held();
    while (recursive.readSync() !== null);
    out["recursive readSync that returned null"] = held();
    recursive.closeSync();
    out["recursive closeSync"] = held();
    return out;
  },

  // Run with --expose-internals. `root` has 100 files in `files` and 40 folders in `folders`.
  // How many times a `for await` over each asks the thread pool for entries.
  async "pool-reads"() {
    const binding = require("internal/fs/binding");
    const dirRead = binding.dirRead;
    let reads = 0;
    binding.dirRead = function (this: unknown, ...args: unknown[]) {
      reads++;
      return dirRead.apply(this, args);
    };
    const iterate = async (name: string, options?: fs.OpenDirOptions) => {
      reads = 0;
      let entries = 0;
      for await (const _ of await fs.promises.opendir(path.join(root, name), options)) entries++;
      return { entries, reads };
    };
    return {
      "files": await iterate("files"),
      "folders": await iterate("folders"),
      "files, bufferSize 25": await iterate("files", { bufferSize: 25 }),
      "folders, bufferSize 64": await iterate("folders", { bufferSize: 64 }),
    };
  },

  // Run with --expose-internals. `root` has 300 folders, and all of them are opened at once.
  async "opens-at-once"() {
    const binding = require("internal/fs/binding");
    const opendirCb = binding.opendirCb;
    let withThePool = 0;
    let most = 0;
    binding.opendirCb = function (this: unknown, callback: (...results: unknown[]) => unknown, ...args: unknown[]) {
      const result = opendirCb.call(
        this,
        function (this: unknown, ...results: unknown[]) {
          withThePool--;
          return callback.apply(this, results);
        },
        ...args,
      );
      most = Math.max(most, ++withThePool);
      return result;
    };
    const folders = fs.readdirSync(root).map(name => path.join(root, name));
    const opened = await Promise.all(folders.map(folder => fs.promises.opendir(folder)));
    const mostAtOnce = most;
    for (const dir of opened) dir.closeSync();

    // With more asked for than the pool takes at once, a path that is refused still throws at the call, and a
    // path that can change does not wait.
    const again = folders.slice(0, 100).map(folder => fs.promises.opendir(folder));
    let refused: string | undefined;
    try {
      fs.opendir(folders[0] + "\0", () => {});
    } catch (err: any) {
      refused = err.code;
    }
    const before = withThePool;
    const fromBuffer = fs.promises.opendir(Buffer.from(folders[0]));
    const withABuffer = withThePool - before;
    for (const dir of await Promise.all([...again, fromBuffer])) dir.closeSync();
    return { opened: opened.length, mostAtOnce, refused, withABuffer };
  },

  // `root` is a tree of folders, 12 wide and 3 deep. Each folder is opened when its entry is read and nothing waits
  // for it, as in `copy` of fs-extra.
  async "fan-out"() {
    let folders = 0;
    async function walk(folder: string): Promise<void> {
      const below: Promise<void>[] = [];
      for await (const entry of await fs.promises.opendir(folder)) {
        folders++;
        below.push(walk(path.join(folder, entry.name)));
      }
      await Promise.all(below);
    }
    await walk(root);
    return folders;
  },

  async "collected-while-open"() {
    const warnings: string[] = [];
    process.on("warning", warning => warnings.push(`${warning.name}: ${warning.message}`));
    (() => {
      for (let i = 0; i < 4; i++) fs.opendirSync(root);
      fs.opendirSync(root).closeSync();
      // The close is still on its way when the Dir is collected.
      fs.opendirSync(root).close();
    })();
    for (let i = 0; i < 100 && warnings.length < 4; i++) {
      Bun.gc(true);
      await turn();
    }
    // One more, for a warning that must not come.
    Bun.gc(true);
    await turn();
    return warnings;
  },

  // A worker opens 8 Dirs and keeps them. It is terminated with all of them open.
  async "worker-terminated"() {
    const worker = new Worker(import.meta.filename, { workerData: ["worker-holds-dirs", root] });
    await new Promise<void>((resolve, reject) => {
      worker.once("message", () => resolve());
      worker.once("error", reject);
    });
    const whileOpen = descriptorsBelow(root);
    await worker.terminate();
    let afterTerminate = descriptorsBelow(root);
    for (let i = 0; i < 100 && afterTerminate !== 0; i++) {
      await turn();
      afterTerminate = descriptorsBelow(root);
    }
    return { whileOpen, afterTerminate };
  },

  async "worker-holds-dirs"() {
    const dirs: Dir[] = [];
    for (let i = 0; i < 8; i++) dirs.push(fs.opendirSync(root));
    (globalThis as any).dirs = dirs;
    parentPort!.postMessage("open");
    setInterval(() => {}, 1 << 30);
    await new Promise(() => {});
  },
};

const result = await cases[name]();
if (isMainThread) console.log(JSON.stringify(result));
