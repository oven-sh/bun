import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { bunExe, isASAN, isDebug, isMacOS, tempDir } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, interpreted, run } from "./schedules";

const exits = [
  "no thread sees exit undo a transaction",
  "no thread sees exit undo a new table",
  "no thread sees exit close an iterator",
];
const cases = [
  "each call has its own values, result and error",
  "no statement gets into the transaction of another thread",
  "an iterator keeps the connection",
  "each thread has its own cached statements",
  "what another thread has left behind is refused",
  "a failed bind does not take over the values of another thread",
  "toString() does not show the values of another thread",
  "a transaction that waits for a waiter does not hang",
  "a transaction does not go on without its thread",
  "a transaction goes on after an await, but only on its thread",
  "a timeout does not replace the outcome of what is over",
  "what becomes of the iterator of an ended thread is told",
  "a statement that sets busy_timeout can run again",
  "each waiter gets the whole busy_timeout",
  "closing an iterator after a timeout does not wait again",
  "undoing a transaction after a timeout does not wait again",
  "an iterator that has refused a thread keeps its rows and the connection",
  "columnTypes counts as a run",
  "only a change of rows makes changes() a thread's own",
  "VACUUM INTO does not get past the check for a shared cache",
  "a thread that polls lets the others in",
  "a getter runs a long query",
  "close() and finalize() race with use",
  "statements are collected during use",
  "a connection that threads have used is closed when it is collected",
  "the process exits during use",
  ...exits,
  "what stays with one thread",
];
const passed = { stdout: "ok\n", stderr: "", exitCode: 0 };

async function expectToPassRepeatedly(cmd: string[]) {
  const results = await Promise.all(Array.from({ length: isASAN || isDebug ? 2 : 16 }, () => run(cmd)));
  expect(results).toEqual(results.map(() => passed));
}

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("threads share a Database of bun:sqlite, %s", (_, build) => {
  const command = build("sqlite-fixture.js");

  // These have to outlast a time limit, which is too slow to repeat for each schedule.
  test.concurrent.each([
    "the call that opens an iterator does not use up busy_timeout",
    "a callback that waits for a waiter does not hang",
    "a query has no time limit once the hooks are removed",
  ])("%s", async name => expect(await run([...command(), name])).toEqual(passed), 60_000);

  test.concurrent.each(exits)("%s, repeatedly", name => expectToPassRepeatedly([...command(), name]), 60_000);

  describe.each(["wal", "delete"])("journal_mode = %s", mode => {
    test.concurrent.each(["return", "exit", "close"])(
      "what threads have committed survives: %s",
      async ending => {
        using dir = tempDir("threads-sqlite", {});
        const file = join(String(dir), "written.db");
        expect(await run([...command(), "write and end", file, mode, ending])).toEqual(passed);
        using db = new Database(file);
        expect(db.query("select count(*) from t").values()).toEqual([[43]]);
      },
      60_000,
    );
  });

  describe.each(Object.entries({ default: {}, ...badSchedules }))("%s", (title, schedule) => {
    test.concurrent.each(cases.filter(name => title !== "collecting" || name.includes("collected")))(
      "%s",
      async name => expect(await run([...command(), name], schedule)).toEqual(passed),
      120_000,
    );
  });
});

test.concurrent.each([
  ["process.exit(7)", "7"],
  ["throw new Error('fatal')", "fatal,1"],
])(
  "no thread sees exit undo a transaction in a Worker: %s",
  async (ending, events) => {
    using dir = tempDir("threads-sqlite-worker", {
      "main.js": `
        import { Worker } from "node:worker_threads";
        const events = [];
        new Worker(new URL("./worker.js", import.meta.url))
          .on("error", error => events.push(error.message))
          .on("exit", code => {
            events.push(code);
            console.log(events.join() === "${events}" ? "ok" : events);
          });`,
      "worker.js": `
        import { Database } from "bun:sqlite";
        import { writeSync } from "node:fs";
        const WAITERS = 32;
        const db = new Database(":memory:");
        db.run("pragma busy_timeout = 600000; create table t (n)");
        const state = { arrived: 0 };
        function arrive() {
          Atomics.add(state, "arrived", 1);
          Atomics.notify(state, "arrived");
        }
        function waitFor(count) {
          for (let seen; (seen = Atomics.load(state, "arrived")) < count;) Atomics.wait(state, "arrived", seen);
        }
        new Thread(() => void setTimeout(() => {
          db.run("begin; insert into t values (1)");
          arrive();
          waitFor(WAITERS + 2);
          ${ending};
        }));
        waitFor(1);
        for (let i = 0; i < WAITERS; i++) {
          new Thread(() => {
            try {
              arrive();
              db.run("insert into t values (2)");
              writeSync(2, "got the connection\\n");
            } catch (error) {
              writeSync(2, error + "\\n");
            }
          });
        }
        waitFor(WAITERS + 1);
        arrive();
        // The exit would interrupt a wait for a condition, and this thread would then terminate the others itself.
        Bun.sleepSync(100);`,
    });
    await expectToPassRepeatedly([bunExe(), "--useJSThreads", join(String(dir), "main.js")]);
  },
  60_000,
);

describe.each(["terminate", "exit"])("%s() of a Worker does not wait for the busy handler of a Thread", ending => {
  const insert = `db.exec("select started(); insert into t values (1)")`;
  test.concurrent.each([
    ["in node:sqlite", "new DatabaseSync(file)", insert],
    ["in a connection that is closing", "new DatabaseSync(file)", `onStart = () => db.close(); ${insert}`],
    ["in its own Database", "new Database(file)", insert],
    ["in a shared Database", "shared", insert],
    [
      "that leaves a write unfinished in a shared Database",
      "shared",
      `(state.rows = db.prepare("insert into t values (started()) returning n").iterate()).next();
       Atomics.wait(state, "step", 1)`,
    ],
  ])(
    "%s",
    async (_, database, body) => {
      using dir = tempDir("threads-sqlite-busy", {
        "main.js": `
          import { Database } from "bun:sqlite";
          import { Worker } from "node:worker_threads";
          const file = import.meta.dir + "/busy.db", reader = new Database(file);
          reader.run("create table t (n); begin; select * from t");
          const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: file });
          worker.on("message", () => worker.terminate());
          worker.on("exit", () => {
            reader.run("commit");
            console.log(reader.query("select * from t").get() ?? "ok");
            reader.close();
          });`,
        "worker.js": `
          import { Database } from "bun:sqlite";
          import { DatabaseSync } from "node:sqlite";
          import { parentPort, workerData as file } from "node:worker_threads";
          const shared = new Database(file), state = { step: 0 };
          new Thread(() => {
            let db = ${database}, onStart;
            db.function("started", () => (onStart?.(), (state.step = 1)));
            db.exec("pragma busy_timeout = 2000000000");
            ${body};
          });
          while (!state.step) Bun.sleepSync(1);
          ${ending === "terminate" ? "parentPort.postMessage(0)" : "process.exit()"};`,
      });
      expect(await run([bunExe(), "--useJSThreads", join(String(dir), "main.js")])).toEqual(passed);
    },
    60_000,
  );
});

// The other platforms link SQLite statically.
test.concurrent.skipIf(!isMacOS).each([
  ["before", "", "/nonexistent"],
  ["after", "new Database().close()", "SQLite already loaded"],
])(
  "Database.setCustomSQLite() that fails %s SQLite is loaded does not hold up a collection",
  async (_, load, message) => {
    const script = `
      import { Database } from "bun:sqlite";
      const state = { started: 0 };
      ${load};
      function countErrors() {
        let errors = 0;
        for (Atomics.add(state, "started", 1); Atomics.load(state, "started") < 4; );
        for (let i = 0; i < 500; i++) try { Database.setCustomSQLite("/nonexistent"); } catch (error) { errors += error.message.includes("${message}"); }
        return errors;
      }
      console.log(Array.from({ length: 4 }, () => new Thread(countErrors)).reduce((sum, thread) => sum + thread.join(), 0));`;
    const env = { BUN_JSC_slowPathAllocsBetweenGCs: "5", BUN_JSC_numberOfGCMarkers: "1" };
    expect(await run([bunExe(), "--useJSThreads", "-e", script], { env })).toEqual({ ...passed, stdout: "2000\n" });
  },
  60_000,
);
