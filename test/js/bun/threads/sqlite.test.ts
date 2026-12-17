import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { tempDir } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, interpreted, run } from "./schedules";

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
  "an iterator that is refused lets go of the connection",
  "columnTypes counts as a run",
  "only a change of rows makes changes() a thread's own",
  "VACUUM INTO does not get past the check for a shared cache",
  "a thread that polls lets the others in",
  "a getter runs a long query",
  "close() and finalize() race with use",
  "statements are collected during use",
  "a connection that threads have used is closed when it is collected",
  "the process exits during use",
  "what stays with one thread",
];
const passed = { stdout: "ok\n", stderr: "", exitCode: 0 };

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("threads share a Database of bun:sqlite, %s", (_, build) => {
  const command = build("sqlite-fixture.js");

  // These take the default time limit of five seconds.
  test.concurrent.each([
    "a callback that waits for a waiter does not hang",
    "a query has no time limit once the hooks are removed",
  ])("%s", async name => expect(await run([...command(), name])).toEqual(passed), 60_000);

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
