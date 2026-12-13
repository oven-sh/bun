import { describe, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { compiled, interpreted, run } from "./schedules";

const ways = ["a field", "a computed name", "read-modify-write", "an element", "a typed array", "a Lock"];

describe.each([
  ["interpreted", interpreted, "1"],
  ["compiled", compiled, "16"],
])("%s", (_, way, repeats) => {
  const command = way("memory-order-fixture.js");
  // One at a time: a processor only reorders what threads do at the same moment.
  for (const name of ["store buffering", "message passing"]) {
    test.each(ways)(
      `${name} through %s`,
      async through => {
        expect(await run([...command(), name, through, repeats])).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
      },
      120_000,
    );
  }

  test("a frozen lastIndex keeps its value", async () => {
    const result = await run([...command(), "a frozen lastIndex", "a field", "4"]);
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  }, 120_000);
});

test("a namespace that another module exports is there for both threads that ask first", async () => {
  const numbers = Array.from({ length: 400 }, (_, i) => i + 1);
  using dir = tempDir("threads-order-of-namespaces", {
    ...Object.fromEntries(numbers.map(i => [`part${i}.mjs`, `export const number = ${i};`])),
    "all.mjs": numbers.map(i => `export * as part${i} from "./part${i}.mjs";`).join("\n"),
    "main.mjs": `
      import * as all from "./all.mjs";
      import { inLockstep } from ${JSON.stringify(join(import.meta.dir, "memory-order-lockstep.js"))};
      const read = i => { if (all["part" + i].number !== i) throw new Error("part" + i); };
      inLockstep(${numbers.length}, read, read);
      console.log("done");`,
  });
  const result = await run([bunExe(), "--useJSThreads", join(String(dir), "main.mjs")]);
  expect(result).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
});
