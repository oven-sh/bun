// A callback that compares each element of a list of doubles with a captured number costs the same whatever is known of the number's range.
//
// The loop of find, some, findIndex, every and filter is built once for each kind of storage. In the build for whole numbers the way on to
// the next element says something of the captured number: it's at least the smallest int32. Where that was news, the number had a narrower
// name at the end of the turn than at its head; the builds were dropped for it, and a list of doubles was walked by the shared function,
// which took ten times as long.
//
// The twin asks beforehand that the number is above -5, so the way on says nothing new of it. The twin of filter takes a difference:
// a difference tells the turn nothing of either number.
// The program measures itself with process.cpuUsage(), around the calls alone, so the test needs no counters and runs on every platform.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { afterAll } from "./harness/default-timeout";
import { describe, test } from "./measures";

const program = (call: string, twin = call) => `
  let fuel = 0, seen = 0;
  const list: number[] = [1, 2.5, 3];
  for (let at = 0; at < 4000; at++) list.push(-0.5 * at - 0.5);
  function take(found: number | boolean | number[] | undefined) { if (found) seen++; }
  function wide(limit: number) { for (const _ of list) { if (++fuel > 100) break; limit++; take(${call}); } }
  function bounded(limit: number) { for (const _ of list) { if (++fuel > 100) break; limit++; if (limit > -5) take(${twin}); } }
  const measured: Record<string, number> = {};
  for (let round = 0; round < 3; round++) {
    let start = process.cpuUsage();
    for (let turn = 0; turn < 100; turn++) { fuel = 0; wide(-1); fuel = 0; wide(10); }
    let spent = process.cpuUsage(start);
    measured.wide = Math.min(measured.wide ?? Infinity, (spent.user + spent.system) / 1000);
    start = process.cpuUsage();
    for (let turn = 0; turn < 100; turn++) { fuel = 0; bounded(-1); fuel = 0; bounded(10); }
    spent = process.cpuUsage(start);
    measured.bounded = Math.min(measured.bounded ?? Infinity, (spent.user + spent.system) / 1000);
  }
  console.log(JSON.stringify({ seen, ...measured }));`;

const calls: Record<string, [call: string, twin?: string]> = {
  "find": ["list.find((x) => x > limit)"],
  "some": ["list.some((x) => x > limit)"],
  "findIndex": ["list.findIndex((x) => x > limit)"],
  "every": ["list.every((x) => !(x > limit))"],
  "filter": ["list.filter((x) => x > limit)", "list.filter((x) => x - limit > 0)"],
  "find, the number on the left": ["list.find((x) => limit < x)"],
};
const names = Object.keys(calls);
const fileOf = (call: string) => call.replaceAll(/\W+/g, "-");

const dir = tempDir(
  "aot-callbacks-over-doubles",
  Object.fromEntries(names.map(name => [`${fileOf(name)}.ts`, program(...calls[name])])),
);
afterAll(() => dir[Symbol.dispose]());
const folder = String(dir);
const pathOf = (name: string) => join(folder, isWindows ? `${fileOf(name)}.exe` : fileOf(name));

describe.concurrent("a callback that compares doubles with a captured number", () => {
  for (const name of names) {
    test(
      name,
      async () => {
        built(
          await spawned(
            [bunExe(), "build", "--compile", "--aot", `./${fileOf(name)}.ts`, "--outfile", pathOf(name)],
            folder,
            bunEnv,
          ),
        );
        const ran = await spawned([pathOf(name)], folder, bunEnv, 200_000);
        expect({ stderr: ran.stderr, exitCode: ran.exitCode }).toEqual({ stderr: "", exitCode: 0 });
        const { wide, bounded } = JSON.parse(ran.stdout);
        console.error(
          `CALLS ${name}: ${wide.toFixed(1)} ms for a number of any range | ${bounded.toFixed(1)} ms for one above -5`,
        );
        expect(wide).toBeLessThan(3 * bounded + 20);
      },
      480_000,
    );
  }
});
