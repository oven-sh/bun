// On ARM64 a load-exclusive and its store fail whenever another core stores to their cache line, however often they are tried.
import { describe, expect, test } from "bun:test";
import { compiled, interpreted, run } from "./schedules";

const operations = [
  "append",
  "add to a field",
  "exchange a field",
  "add by a computed name",
  "add to a typed array",
  "compareExchange in a typed array",
];

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("%s", (title, way) => {
  const command = way("progress-fixture.js");

  async function nanosecondsOf(name: string, distance: string) {
    const result = await run([...command(), name, distance]);
    expect(result).toEqual({ stdout: expect.stringMatching(/^\d+\n$/), stderr: "", exitCode: 0 });
    return Number(result.stdout);
  }

  test.each(operations)("%s while another thread stores beside it", async name => {
    const [near, far] = [await nanosecondsOf(name, "near"), await nanosecondsOf(name, "far")];
    console.log(`${title}, ${name}: ${near} ns beside stores, ${far} ns away from them`);
  });
});
