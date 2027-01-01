// See static_tier/bales.h.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const sourceOf = (name: string) => join(import.meta.dir, "bales", name + ".mjs");
async function build(name: string, exe: string, ...flags: string[]) {
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", exe, ...flags];
  expect(await run([...command, "--without", "inference", "--with", "bales"], {}, 600)).toMatchObject({ code: 0 });
}
/** Returns the statistics. */
async function agrees(name: string, exe: string, args: string[], stress: string, env = {}) {
  const [expected, actual] = await Promise.all([
    run([process.execPath, "--no-install", sourceOf(name), ...args]),
    // Otherwise stress puts every other buffer outside of the heap.
    run(
      [exe, ...args],
      { BUN_STATIC_STRESS: stress, BUN_STATIC_STATS: "bales", BUN_STATIC_BYTES_INSIDE: "1", ...env },
      300,
    ),
  ]);
  expect({ args, ...actual }).toEqual({
    args,
    out: expected.out,
    errors: expect.stringMatching(/ [1-9]\d* opened|starting the engine/),
    code: 0,
  });
  return actual.errors;
}

describe.concurrent.skipIf(!hasTier)("compressed buffers", () => {
  for (const flags of [[], ["--sealed"]]) {
    test(
      ["can be given to anything", ...flags].join(" "),
      async () => {
        using directory = scratch();
        const exe = directory.file("exe");
        await build("uses", exe, "--check", ...flags);
        const ofEngine: string[] = [];
        for (const name of (await run([exe])).out.trim().split(","))
          for (const stress of ["0", "2"])
            if (/starting the engine/.test(await agrees("uses", exe, [directory.file("."), name], stress)))
              ofEngine.push(name);
        expect([...new Set(ofEngine)]).toEqual(["engine"]);
      },
      900_000,
    );
  }

  for (const flags of [[], ["--sealed"], ["--with", "berths,ebbs,stowing,attic"]]) {
    test(
      ["keep their bytes", ...flags].join(" "),
      async () => {
        using directory = scratch();
        const exe = directory.file("exe");
        await build("random", exe, "--check", ...flags);
        for (const seed of "023468") await agrees("random", exe, [seed], seed);
      },
      900_000,
    );
  }

  test.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET || !Bun.which("cc"))(
    "keep their bytes with pages of 64 KB",
    async () => {
      using directory = scratch();
      const [exe, library] = [directory.file("exe"), directory.file("large.so")];
      const { RUNTIME } = await import("../src/runtime");
      const flags = ["-shared", "-fPIC", "-DSIZE=65536ul", `-DFIRST=${RUNTIME.LARGE_TABLES}`, "-o", library];
      expect(await run(["cc", ...flags, join(import.meta.dir, "deployed/large-pages.c")])).toMatchObject({ code: 0 });
      await build("random", exe, "--check");
      for (const seed of "028") await agrees("random", exe, [seed], seed, { LD_PRELOAD: library });
    },
    900_000,
  );

  test.skipIf(isASAN)(
    "are few, and are opened while there is memory for them",
    async () => {
      using directory = scratch();
      const exe = directory.file("exe");
      await build("tables", exe, "--check");
      const env = { BUN_STATIC_STRESS: "0", BUN_STATIC_STATS: "bales", BUN_STATIC_MEMORY_MB: "400" };
      const megabytes: number[] = [];
      for (const args of ["2 4", "8 4", "1 12", "2 4 grow"])
        megabytes.push(
          +(await run([exe, ...args.split(" ")], env)).errors.match(/exit.* (\d+) in \d+ bales/)![1] >> 10,
        );
      expect(megabytes).toEqual([8, 16, 0, 0]);
    },
    900_000,
  );

  test.skipIf(!Bun.which("unshare") || !Bun.spawnSync(["unshare", "-Urpf", "true"]).success)(
    "outlast a signal that the first process of a container sends itself",
    async () => {
      using directory = scratch();
      const exe = directory.file("exe");
      await build("tables", exe, "--check");
      const [command, env] = [[exe, "1", "1", "signal"], { BUN_STATIC_STRESS: "0", BUN_STATIC_STATS: "bales" }];
      expect(await run(["unshare", "-Urpf", ...command], env)).toEqual({
        out: "1\n",
        errors: expect.stringMatching(/ [1-9]\d* opened/),
        code: 0,
      });
    },
    900_000,
  );

  test.skipIf(isASAN)(
    "take little memory each time that the program waits",
    async () => {
      using directory = scratch();
      const exe = directory.file("exe");
      await build("waits", exe);
      expect(await run([exe], {}, 300)).toMatchObject({ out: "true true\n49 true\ntrue 19999\n".repeat(2), code: 0 });
    },
    900_000,
  );
});
