import { describe, expect, test } from "bun:test";
import { describeWithContainer, isASAN, isDebug } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { badSchedules, compiled, interpreted, run } from "./schedules";

const fixture = join(import.meta.dir, "sql-client-fixture.mjs");
const names = Array.from(readFileSync(fixture, "utf8").matchAll(/^  async "(.+?)"/gm), ([, name]) => name);
const races = names.filter(name => /stay apart|runs once|that blocks|races|can be ended/.test(name));
const done = { stdout: "done\n", stderr: "", exitCode: 0 };
const isSlow = isDebug || isASAN;

const needsServer = (name: string) => name.startsWith("real server:");
// These start many threads, or wait for a timer of seconds in the client.
const timeoutOf = (name: string) =>
  /many threads|warns|connectionTimeout|long turn|idle reservation/.test(name) ? 30_000 : undefined;

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("an SQL client on several threads, %s", (_, prepare) => {
  const command = prepare(fixture);

  for (const [adapter, user] of Object.entries({ postgres: "bun_sql_test", mysql: "root" })) {
    const supported = names.filter(name => adapter === "postgres" || !name.includes("listen()"));

    for (const name of supported.filter(name => !needsServer(name))) {
      test.concurrent(
        `${adapter}: ${name}`,
        async () => {
          expect(await run([...command(), adapter, name], {}, { THREADS: isSlow ? "100" : "1000" })).toEqual(done);
        },
        timeoutOf(name),
      );
    }

    describeWithContainer(adapter, { image: `${adapter}_plain` }, container => {
      test.concurrent.each(supported.filter(needsServer))("%s", async name => {
        await container.ready;
        const SERVER_URL = `${adapter}://${user}@${container.host}:${container.port}/bun_sql_test`;
        expect(await run([...command(), adapter, name], {}, { SERVER_URL, BUN_DESTRUCT_VM_ON_EXIT: "1" })).toEqual(
          done,
        );
      });
    });
  }

  for (const [label, schedule] of Object.entries(badSchedules)) {
    // Each would take over a minute.
    describe.skipIf(label === "collecting" && isSlow)(label, () => {
      test.concurrent.each(races)(
        "%s",
        async name => {
          expect(await run([...command(), "postgres", name], schedule, { THREADS: "12" })).toEqual(done);
        },
        30_000,
      );
    });
  }
});
