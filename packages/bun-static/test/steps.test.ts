// Promises, generators and iterator helpers, which the runtime steps itself as long as the program cannot tell.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FUNCTIONS } from "../src/runtime";
import { build, CLI, run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

async function linesOf(command: string[], env = {}) {
  const { out, errors, code } = await run(command, env, 600);
  expect({ errors, code }).toEqual({ errors: "", code: 0 });
  return out.split("\n");
}

describe.concurrent.skipIf(!hasTier).each([
  ["jobs", ["take_turn", "go_on_to_yield"]],
  ["iterators", ["relay_step"]],
  ["relays", ["relay_step"]],
  ["loops", ["inherits_steps", "inherits_return", "blank_frame"]],
  ["contexts", []],
  ["getters", []],
  ["others", []],
])("%s", (name, stubs) => {
  const source = join(import.meta.dir, "steps", `${name}.mjs`);
  test("behave as in Bun", async () => {
    using directory = scratch();
    const [exe, kept] = ["exe", "kept"].map(directory.file);
    expect(await build(source, exe, ["--keep", kept])).toBe("");
    const parts = readdirSync(kept).filter(name => /^part.*\.ir$/.test(name));
    const code = parts.map(name => readFileSync(join(kept, name), "utf8")).join("");
    const isCalled = (stub: string) =>
      new RegExp(`Invoke \\w+ ${FUNCTIONS.get(`part_${stub}`)!.index + 1} `).test(code);
    expect(stubs.filter(stub => !isCalled(stub))).toEqual([]);
    const expected = await linesOf([process.execPath, source]);
    expect(await linesOf([exe])).toEqual(expected);
    expect(await linesOf([exe], { BUN_STATIC_STRESS: "500" })).toEqual(expected);
  }, 900_000);

  test.each([
    ["--check", ""],
    ["--sealed", ""],
    ["--sealed", "CHAOS=3"],
    ["--sealed --check", "DANGLING=1"],
  ])(
    "behave as in Bun with a profile and %s %s",
    async (flags, checker) => {
      const env = flags.includes("--sealed") ? { SEALED: "1" } : {};
      const command = ["env", "BUN_STATIC_VERIFY=1", ...(checker ? [`BUN_STATIC_${checker}`] : []), ...CLI, source];
      using directory = scratch();
      const [exe, profile] = ["exe", "profile"].map(directory.file);
      const expected = await linesOf([process.execPath, source], env);
      for (const step of ["--record", "--profile"]) {
        const options = ["-o", exe, "--without", "inference", ...flags.split(" "), step, profile];
        expect(await run([...command, ...options], {}, 600)).toMatchObject({ code: 0 });
        expect(await linesOf([exe], { ...env, BUN_STATIC_STRESS: "500" })).toEqual(expected);
      }
    },
    900_000,
  );
});
