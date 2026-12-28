// Where memory is limited, what a program keeps takes little more for the way in which it has been built.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(env: object, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.split("\n");
}

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=closed,parts", "--without=inference"])(
  "kept rows have little to spare, %s",
  async flag => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/rows.mjs"), `${directory}/main`];
    await run({}, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", exe, flag);
    const wasteful: string[] = [];
    for (const kind of ["lists", "texts", "values", "patterns"]) {
      const [, expected] = await run({}, bunExe(), source, kind);
      const [least] = await run({ BUN_STATIC_MEMORY_MB: "200" }, exe, kind, "tight");
      const [megabytes, sum] = await run({ BUN_STATIC_MEMORY_MB: "200" }, exe, kind);
      expect(sum).toBe(expected);
      // Saving begins with the first collection that finds a sixteenth of the memory in use.
      if (+megabytes > +least + 35) wasteful.push(`${kind}: ${megabytes} MB instead of ${least}`);
    }
    expect(wasteful).toEqual([]);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "patterns that cannot be shared cost no more for the attempt",
  async () => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/patterns.mjs"), `${directory}/main`];
    await run({}, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=closed,parts");
    const [plenty, limit] = [{ BUN_STATIC_MEMORY_MB: "100000" }, { BUN_STATIC_MEMORY_MB: "400" }];
    const [[least], [megabytes]] = [await run(plenty, exe), await run(limit, exe)];
    expect(+megabytes).toBeLessThan(+least + 5);
    let ratio = Infinity;
    // A whole run takes several times as long while other processes need the caches.
    for (let tries = 0; tries < 6 && ratio >= 2; tries++) {
      const [[, shortest], [, time]] = await Promise.all([plenty, limit].map(env => run(env, exe, "repeats")));
      ratio = +time / +shortest;
    }
    expect(ratio).toBeLessThan(2);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "a string that JSON.parse shares keeps no other document alive",
  async () => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/documents.mjs"), `${directory}/main`];
    await run({}, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=parts");
    const [least, expected] = await run({ BUN_STATIC_MEMORY_MB: "200" }, exe);
    const [megabytes, row] = await run({ BUN_STATIC_MEMORY_MB: "200" }, exe, "twice");
    expect(row).toBe(expected);
    expect(+megabytes).toBeLessThan(1.15 * +least);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=inference"])(
  "a pattern that has died is not shared, %s",
  async flag => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/turnover.mjs"), `${directory}/main`];
    await run({ BUN_STATIC_INSPECT: "1" }, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", exe, flag);
    const expected = await run({}, bunExe(), source);
    // Without a limit, nothing would be shared.
    for (let seed = 1; seed <= 8; seed++)
      expect(await run({ BUN_STATIC_INSPECT: `${seed}x3`, BUN_STATIC_MEMORY_MB: "100" }, exe)).toEqual(expected);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "instances of a class without methods take no more than literals",
  async () => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/fields.mjs"), `${directory}/main`];
    await run({}, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=closed,parts");
    const [[literals], [instances]] = [await run({}, exe, "literals"), await run({}, exe)];
    expect(+instances).toBeLessThan(1.1 * +literals);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each([
  ["fills the holes of pages that are nearly full", "--without=parts", [["holes"]]],
  ["fills the holes of pages that are nearly full", "--without=closed,parts", [["holes"]]],
  ["gives back holes of a size that it no longer needs", "--without=inference", [["sizes"]]],
  [
    "finds a dead object of the image, whichever side notices the shortage",
    "--without=closed,parts",
    Array.from({ length: 12 }, (_, n) => ["generations", `${410_000 + 5000 * n}`]),
  ],
])(
  "before memory runs out, a server %s, %s",
  async (_, flag, runs) => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/full.mjs"), `${directory}/main`];
    await run({}, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", exe, flag);
    for (const args of runs) {
      const [megabytes, sum] = await run({ BUN_STATIC_MEMORY_MB: "200" }, exe, ...args);
      expect(+megabytes, `${args}`).toBeLessThan(200);
      expect(sum).toBe((await run({}, bunExe(), source, ...args))[1]);
    }
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=closed,parts"])(
  "replaced rows are freed even if only their elements need new memory, %s",
  async flag => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/replaced.mjs"), `${directory}/main`];
    const cli = [bunExe(), join(import.meta.dir, "../cli.ts"), source, flag, "-o"];
    await run({}, ...cli, exe);
    await run({}, ...cli, `${exe}-checked`, "--check");
    await run({ BUN_STATIC_INSPECT: "1" }, ...cli, `${exe}-inspected`);
    for (const kind of ["filled", "pushed", "typed"]) {
      // Up to 120 MB of them are alive.
      const [limited, sum] = await run({ BUN_STATIC_MEMORY_MB: "180" }, exe, kind, "30000");
      const [unlimited] = await run({}, exe, kind, "30000");
      expect(+limited, kind).toBeLessThan(180);
      expect(+unlimited, kind).toBeLessThan(250);
      expect(sum).toBe((await run({}, bunExe(), source, kind, "30000"))[1]);
      const [, expected] = await run({}, bunExe(), source, kind, "500");
      expect((await run({}, `${exe}-checked`, kind, "500"))[1]).toBe(expected);
      expect((await run({ BUN_STATIC_INSPECT: "1x3" }, `${exe}-inspected`, kind, "500"))[1]).toBe(expected);
    }
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=closed,parts", "--without=inference"])(
  "garbage is freed even if only the growth of older objects needs new memory, %s",
  async flag => {
    using directory = tempDir("bun-static-spare", {});
    const [source, exe] = [join(import.meta.dir, "spare/grown.mjs"), `${directory}/main`];
    const cli = [bunExe(), join(import.meta.dir, "../cli.ts"), source, flag, "-o"];
    await run({}, ...cli, exe);
    await run({}, ...cli, `${exe}-checked`, "--check");
    await run({ BUN_STATIC_INSPECT: "1" }, ...cli, `${exe}-inspected`);
    for (const kind of ["pushed", "indexed", "named", "large"]) {
      // Up to 120 MB are alive.
      const [limited, sum] = await run({ BUN_STATIC_MEMORY_MB: "180" }, exe, kind, "30000");
      expect(+limited, kind).toBeLessThan(180);
      expect(sum).toBe((await run({}, bunExe(), source, kind, "30000"))[1]);
      const [, expected] = await run({}, bunExe(), source, kind, "500");
      expect((await run({}, `${exe}-checked`, kind, "500"))[1]).toBe(expected);
      expect((await run({ BUN_STATIC_INSPECT: "1x3" }, `${exe}-inspected`, kind, "500"))[1]).toBe(expected);
    }
  },
  600_000,
);
