// The programs of test/calls must print what they print under Bun, whichever built-ins they change.

import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const CHECKERS = { BUN_STATIC_AUDIT: "1", BUN_STATIC_VERIFY: "1", BUN_STATIC_RECHECK: "1" };
const sourceOf = (name: string) => resolve(import.meta.dir, "calls", `${name}.js`);
async function build(name: string, exe: string, flags: string[], env = {}) {
  const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", exe];
  expect(await run([...cli, "--without", "inference", ...flags], env, 600)).toMatchObject({ code: 0 });
}

for (const name of ["iteration", "walks", "arguments"])
  for (const mode of ["plain", "stressed", "profiled"])
    test.concurrent.skipIf(!hasTier)(`${name}, ${mode}`, async () => {
      using directory = scratch();
      const [exe, profile] = ["exe", "profile"].map(directory.file);
      if (mode === "profiled") {
        await build(name, exe, ["--record", profile]);
        expect(await run([exe, "nothing"])).toMatchObject({ code: 0 });
      }
      const flags = mode === "profiled" ? ["--profile", profile] : mode === "stressed" ? ["--check"] : [];
      await build(name, exe, flags, mode === "plain" ? {} : CHECKERS);
      const { out: changes } = await run([process.execPath, sourceOf(name)]);
      for (const change of changes.trim().split(",")) {
        const expected = await run([process.execPath, sourceOf(name), change]);
        expect({ change, ...(await run([exe, change], {}, 300)) }).toEqual({ change, ...expected, code: 0 });
      }
    });

test.concurrent.skipIf(!hasTier)("callbacks, lists of arguments and results stay off the heap", async () => {
  using directory = scratch();
  await build("garbage", directory.file("exe"), []);
  const { errors, code } = await run([directory.file("exe")], { BUN_STATIC_STATS: "1", BUN_STATIC_STRESS: "" });
  expect({ errors, code }).toEqual({ errors: "collections: 0\n", code: 0 });
});

test.concurrent.skipIf(!hasTier)("a callback keeps nothing after its walk", async () => {
  using directory = scratch();
  await build("frames", directory.file("exe"), []);
  for (const name of (await run([directory.file("exe")])).out.trim().split(","))
    for (const kind of ["usual", "unusual"]) {
      const found = await run([directory.file("exe"), name, kind], { BUN_STATIC_STRESS: "" });
      expect({ name, kind, ...found }).toEqual({ name, kind, out: "true\n", errors: "", code: 0 });
    }
});

test.concurrent.skipIf(!hasTier)("a list of arguments lasts as long as its call", async () => {
  using directory = scratch();
  await build("lists", directory.file("exe"), ["--check"]);
  for (const seed of ["1", "2", "3"]) {
    const found = await run([directory.file("exe"), "read"], { BUN_STATIC_STRESS: seed }, 300);
    expect({ seed, ...found }).toEqual({ seed, out: "true\n", errors: "", code: 0 });
  }
});

test.concurrent.skipIf(!hasTier)("a list of arguments keeps nothing after its call", async () => {
  using directory = scratch();
  await build("lists", directory.file("exe"), []);
  const found = await run([directory.file("exe"), "dropped"], { BUN_STATIC_STRESS: "" });
  expect(found).toEqual({ out: "true\n", errors: "", code: 0 });
});

test.concurrent.skipIf(!hasTier)("walks take no room in the frame of their function", async () => {
  using directory = scratch();
  const callbacks = ["x => x + a", "x => visit(x, a, list) + n", "(...args) => visit(...args, a)"];
  const cases = Array.from({ length: 90 }, (_, n) => `case ${-n}: return list.map(${callbacks[n % 3]}).length;`);
  await Bun.write(
    directory.file("deep.js"),
    `function visit(n, a, list) {
      switch (n) { ${cases.join("\n")} }
      return visit(n - 1, a, list) + 1;
    }
    console.log(visit(+process.argv[2], 1, []));`,
  );
  await build(directory.file("deep"), directory.file("exe"), []);
  expect(await run([directory.file("exe"), "200000"])).toEqual({ out: "200000\n", errors: "", code: 0 });
});

test.concurrent.skipIf(!hasTier)("tail calls, and the lines of errors", async () => {
  using directory = scratch();
  await build("positions", directory.file("exe"), [], { BUN_STATIC_AUDIT: "1", BUN_STATIC_VERIFY: "1" });
  const expected = await run([process.execPath, sourceOf("positions")]);
  expect(await run([directory.file("exe")], { BUN_STATIC_STRESS: "" })).toEqual({ ...expected, code: 0 });
});
