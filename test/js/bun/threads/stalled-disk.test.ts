import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isDebug, isLinux, tempDir } from "harness";
import { release } from "node:os";
import { join } from "node:path";

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
// For SECCOMP_USER_NOTIF_FLAG_CONTINUE.
const hasKernel = isLinux && release().localeCompare("5.5", "en", { numeric: true }) >= 0;
const hasHeaders = () =>
  Bun.spawnSync([cc!, "-E", "-dM", "-include", "linux/seccomp.h", "-xc", "/dev/null"]).stdout.includes(
    "SECCOMP_USER_NOTIF_FLAG_CONTINUE",
  );
// Its thread outlives close().
const flags = ["-Wl,-z,nodelete"];
const library =
  hasKernel && cc && hasHeaders() && compileFixture(join(import.meta.dir, "stalled-disk-fixture.c"), { flags });
const load = /* js */ `
  import { dlopen } from "bun:ffi";
  const library = dlopen(${JSON.stringify(library)}, {
    holdCallsOfThisThread: { args: ["ptr"], returns: "int" },
    heldCall: { returns: "cstring" },
    releaseCall: {},
  });
  process.on("exit", () => library.close());
  const { holdCallsOfThisThread, heldCall, releaseCall } = library.symbols;`;

function sandboxRefusesFilter() {
  const probe = load + "console.log(holdCallsOfThisThread(Buffer.alloc(1)))";
  return Bun.spawnSync({ cmd: [bunExe(), "-e", probe], env: bunEnv }).stdout.toString() === "-1\n";
}

/** Runs `work` on a Thread, and collects during each of its system calls of the kinds in `calls`. */
async function expectCollections(calls: string[], work: string, result: unknown, prelude = "") {
  using dir = tempDir("threads-stalled-disk", {
    "disk.slow": {},
    "main.mjs": /* js */ `
      ${load}
      const state = { isDone: false };
      ${prelude}
      const result = new Thread(async () => {
        if (holdCallsOfThisThread(Buffer.from("${calls}\\0"))) throw new Error("The seccomp filter was refused");
        ${work}
      }).asyncJoin();

      const held = {};
      let gaveUpDuring;
      for (; Bun.peek.status(result) === "pending"; await Bun.sleep(1)) {
        const call = String(heldCall());
        if (!call) continue;
        held[call] = (held[call] ?? 0) + 1;
        if (!gaveUpDuring && held[call] <= ${isDebug ? 2 : Infinity}) {
          const refs = Array.from({ length: 100 }, () => new WeakRef({}));
          await new Promise(setImmediate);
          // It gives up on a thread that does not stop.
          Bun.gc(true);
          if (refs.every(ref => ref.deref())) gaveUpDuring = call;
        }
        releaseCall();
      }
      Atomics.store(state, "isDone", true);
      console.log(JSON.stringify({ held: Object.keys(held).sort(), gaveUpDuring, result: await result }));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ held: calls, result }) + "\n",
    stderr: "",
    exitCode: 0,
  });
}

describe.concurrent.skipIf(!library || sandboxRefusesFilter())("collects while a Thread waits for the disk", () => {
  test.each([
    [`Bun.write("disk.slow/a", "text")`, ["close", "open", "stat", "truncate", "write"]],
    [`Bun.write(Bun.file("disk.slow/a"), Buffer.from("text"))`, ["close", "open", "stat", "truncate", "write"]],
    [`Bun.write("disk.slow/a", new Blob(["text"]).stream().pipeThrough(new TransformStream()))`, ["open"]],
    [`(writer => (writer.write("text"), writer.end()))(Bun.file("disk.slow/a").writer())`, ["open", "stat"]],
    ["Bun.$`sh -c 'printf text' > disk.slow/a`", ["open", "stat"]],
    ["Bun.$`echo -n text > disk.slow/a`", ["open"]],
  ])("%s", async (write, calls) => {
    await expectCollections(calls, `await ${write}; return Bun.file("disk.slow/a").text();`, "text");
  });

  const bunSqlite = `import { Database } from "bun:sqlite";`;
  const nodeSqlite = `import { DatabaseSync as Database } from "node:sqlite";`;
  const open = `const db = new Database("disk.slow/a"); db.exec("PRAGMA auto_vacuum = FULL");`;
  const useWAL = `db.exec("PRAGMA journal_mode = WAL");`;
  const otherReader = /* js */ `
    await new Promise(didOpen => new Thread(() => {
      const db = new Database("other");
      ${useWAL}
      const query = db.prepare("SELECT * FROM sqlite_schema");
      for (; !Atomics.load(state, "isDone"); Bun.sleepSync(1)) didOpen(query.all());
    }));`;
  test.each([
    ["bun:sqlite", bunSqlite, open],
    ["bun:sqlite on the main thread's connection", bunSqlite + open, ""],
    ["node:sqlite", nodeSqlite, open],
    // The end of the Thread closes the connection, which copies the WAL into the database.
    ["bun:sqlite with a WAL", bunSqlite, open + useWAL],
    ["node:sqlite with a WAL", nodeSqlite, open + useWAL],
    ["bun:sqlite while another Thread reads another WAL", bunSqlite + otherReader, open + useWAL],
  ])("%s", async (_, prelude, start) => {
    const work = /* js */ `
      ${start}
      // With auto_vacuum, dropping a table truncates the file.
      db.exec("CREATE TABLE t (text, bytes); CREATE TABLE dropped (x); DROP TABLE dropped");
      // These die during the insert.
      for (let i = 0; i < 20; i++) db.prepare("SELECT " + i + " FROM t");
      db.prepare("INSERT INTO t VALUES (?, ?)").run(["te", "xt"].join(""), new Uint8Array([1, 2]));
      return db.prepare("SELECT text, hex(bytes) AS bytes FROM t").all();`;
    const calls = ["close", "fcntl", "open", "read", "stat", "sync", "truncate", "unlink", "write"];
    await expectCollections(calls, work, [{ text: "text", bytes: "0102" }], prelude);
  });
});

test.concurrent.skipIf(!isLinux)("an extension of SQLite can give a file a copy of its methods", async () => {
  using dir = tempDir("threads-sqlite-methods", {});
  const code = /* js */ `
    import { ptr, toArrayBuffer } from "bun:ffi";
    import { Database, constants } from "bun:sqlite";
    const words = (address, count) => new BigUint64Array(toArrayBuffer(Number(address), 0, 8 * count));
    function fileOf(db) {
      const address = new BigUint64Array(1);
      db.fileControl(constants.SQLITE_FCNTL_FILE_POINTER, address);
      return words(address[0], 1);
    }
    const db = new Database("a"), file = fileOf(db), wordsOfMethods = 19;
    using plain = new Database("file:b?vfs=unix-excl", constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE | constants.SQLITE_OPEN_URI);
    if (file[0] === fileOf(plain)[0]) throw new Error("The methods are not wrapped");
    globalThis.copy = new BigUint64Array(new ArrayBuffer(1024));
    copy.set(words(file[0], wordsOfMethods));
    file[0] = BigInt(ptr(copy));
    console.log(db.run("CREATE TABLE t (x); INSERT INTO t VALUES (1)").changes);
    db.close();`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", code],
    cwd: String(dir),
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
});
