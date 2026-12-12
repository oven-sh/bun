import { describe, expect, test } from "bun:test";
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
});
