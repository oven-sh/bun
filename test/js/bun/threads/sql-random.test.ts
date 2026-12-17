// For more: SQL_RANDOM_SEEDS=100. To narrow a failure down: LEAVE_OUT=long,manual or any other kinds of step.
import { describe, expect, test } from "bun:test";
import { bunExe, describeWithContainer } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, interpreted, run, type Schedule } from "./schedules";

const fixture = join(import.meta.dir, "sql-random-fixture.mjs");
const seeds = Array.from({ length: Number(process.env.SQL_RANDOM_SEEDS ?? 3) }, (_, index) => index + 1);
const schedules = [badSchedules["on one core"], undefined, badSchedules.preempted];

async function outputOf(command: string[], schedule?: Schedule) {
  const { stdout, stderr, exitCode } = await run(command, schedule);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(stdout).not.toContain("unexpected");
  return JSON.parse(stdout);
}

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("random SQL scripts give the same results on Threads as without threads, %s", (_, prepare) => {
  const command = prepare(fixture);

  for (const [adapter, user] of Object.entries({ postgres: "bun_sql_test", mysql: "root" })) {
    describeWithContainer(adapter, { image: `${adapter}_plain` }, container => {
      test.concurrent.each(
        seeds.flatMap(seed => [
          [seed, 1],
          [seed, 2],
        ]),
      )(
        "seed %d, max %d",
        async (seed, max) => {
          await container.ready;
          const url = `${adapter}://${user}@${container.host}:${container.port}/bun_sql_test`;
          const settings = [seed, max, 5].map(String);
          const expected = await outputOf([bunExe(), fixture, url, "alone", ...settings]);
          expect(await outputOf([...command(), url, "threads", ...settings], schedules[seed % 3])).toEqual(expected);
        },
        60_000,
      );
    });
  }
});
