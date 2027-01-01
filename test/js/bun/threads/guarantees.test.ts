import { describe, expect, test } from "bun:test";
import { isLinux, isMusl, isWindows } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compiled, interpreted, run, withJIT } from "./schedules";

const fixture = join(import.meta.dir, "guarantees-fixture.mjs");
const cases = Array.from(readFileSync(fixture, "utf8").matchAll(/^  async "(.+ .+)"\(\) \{/gm), ([, name]) => name);
const isUnsupported = {
  "servers share a port": !isLinux,
  "a thread keeps its errno": !isLinux || isMusl,
  "each thread gets the output of its child": isWindows,
  "signal listeners run on the main thread": isWindows,
};
const timeout = 120_000;
const range = (length: number) => Array.from({ length }, (_, i) => i);

test("every case of the fixture is run", async () => {
  const { stdout } = await run(interpreted(fixture)());
  expect(JSON.parse(stdout).sort()).toEqual([...cases, "console", "exit"].sort());
});

describe.each(Object.entries({ interpreted, withJIT, compiled }))("%s", (_, prepare) => {
  const command = prepare(fixture);

  for (const name of cases) {
    test.concurrent.skipIf(isUnsupported[name])(
      name,
      async () => {
        const env = { REDIS_URL: undefined, VALKEY_URL: undefined };
        expect(await run([...command(), name], { env })).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
      },
      timeout,
    );
  }

  test.concurrent(
    "console messages are whole and in the order of their thread",
    async () => {
      const { stdout, ...rest } = await run([...command(), "console"]);
      const lines = stdout
        .trimEnd()
        .split("\n")
        .map(line => line.split(" "));
      for (const [thread, letter] of [..."abcd"].entries()) {
        const own = lines.filter(([tag, from]) => tag === "L" && +from === thread);
        expect(own.map(([, , i, length, text]) => text === Buffer.alloc(+length, letter).toString() && +i)).toEqual(
          range(30),
        );
      }
      expect(lines.flatMap(([tag, count]) => (tag === "C:" ? [+count - 1] : [])).sort((a, b) => a - b)).toEqual(
        range(40),
      );
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
    },
    timeout,
  );

  test.concurrent(
    "the thread whose exit wins runs each listener once",
    async () => {
      const { stdout, stderr, exitCode } = await run([...command(), "exit"]);
      const winner = stdout.match(new RegExp(`^B ${exitCode} (\\d+)`, "m"))?.[1];
      expect(stderr).toBe("");
      expect([...(stdout.match(/^X.*/gm) ?? [])]).toEqual(range(3).map(i => `X ${i} ${exitCode} ${winner}`));
    },
    timeout,
  );
});
