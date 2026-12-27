// What test/fuzzers/builtins has found. Each program has to print what it does in plain Bun.

import { $ } from "bun";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasTier } from "./tier";

const directory = mkdtempSync(join(tmpdir(), "bun-static-found-"));
afterAll(() => rmSync(directory, { recursive: true }));
const pathOf = (name: string) => join(import.meta.dir, "found/builtins", name);
let count = 0;
async function agrees(file: string, flags: string[]) {
  const exe = join(directory, `program${count++}`);
  const report = await $`${process.execPath} ${import.meta.dir}/../cli.ts ${file} -o ${exe} ${flags}`.text();
  expect(await $`${exe}`.text()).toBe(await $`${process.execPath} ${file}`.text());
  return (rmSync(exe), report);
}

test.concurrent.skipIf(!hasTier)(
  "a closed program",
  async () => {
    expect(await agrees(pathOf("closed.js"), ["--check"])).not.toContain("dynamic");
  },
  600_000,
);
for (const flags of ["--without parts --check", "--without parts,layouts", "--without inference --check", "--sealed"])
  test.concurrent.skipIf(!hasTier)(
    `an open program with ${flags}`,
    async () => void (await agrees(pathOf("open.js"), flags.split(" "))),
    600_000,
  );
for (const flags of ["--without parts --check", "--without inference"])
  test.concurrent.skipIf(!hasTier)(
    `the fields of a descriptor on Object.prototype with ${flags}`,
    async () => void (await agrees(pathOf("descriptors.js"), flags.split(" "))),
    600_000,
  );
for (const flags of ["--without parts", "--without inference"])
  test.concurrent.skipIf(!hasTier)(
    `the library ignores those fields with ${flags}`,
    async () => void (await agrees(pathOf("library-descriptors.js"), flags.split(" "))),
    600_000,
  );
for (const without of ["parts", "closed,parts", "inference"])
  test.concurrent.skipIf(!hasTier)(
    `the hidden properties of an error without ${without}`,
    async () => {
      const report = await agrees(pathOf("hidden.js"), ["--without", without]);
      expect(report.includes("dynamic")).toBe(without !== "parts");
    },
    600_000,
  );
test.concurrent.skipIf(!hasTier)(
  "what was right as a closed program stays closed",
  async () => {
    expect(await agrees(pathOf("stays-closed.js"), ["--check"])).not.toContain("dynamic");
  },
  600_000,
);
for (const flags of ["--without parts --check", "--without inference"])
  test.concurrent.skipIf(!hasTier)(
    `jobs with ${flags}`,
    async () => void (await agrees(pathOf("jobs.js"), flags.split(" "))),
    600_000,
  );
for (const flags of [
  "--without parts --check",
  "--without inference --check",
  "--without inference,system",
  "--sealed",
])
  test.concurrent.skipIf(!hasTier)(
    `the context of an unhandled rejection with ${flags}`,
    async () => void (await agrees(pathOf("rejections.js"), flags.split(" "))),
    600_000,
  );
test.concurrent.skipIf(!hasTier)(
  "the exit after an unhandled rejection is not in its context",
  async () => {
    const file = join(directory, "exit.js");
    await Bun.write(
      file,
      `import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage();
      process.once("unhandledRejection", () => console.log(storage.getStore()));
      process.on("exit", () => (console.log(storage.getStore()), process.exit(0)));
      setTimeout(() => storage.run("own", () => [Promise.reject(1), Promise.reject(2)]));`,
    );
    await agrees(file, ["--without=inference"]);
  },
  600_000,
);
for (const flags of ["--without inference --check", "--sealed"])
  test.concurrent.skipIf(!hasTier)(
    `a store after a stack overflow with ${flags}`,
    async () => void (await agrees(pathOf("stores.js"), flags.split(" "))),
    600_000,
  );
for (const flags of ["--without parts --check", "--without inference"])
  test.concurrent.skipIf(!hasTier)(
    `replacing the keyed combinators of Promise with ${flags}`,
    async () => void (await agrees(pathOf("keyed.js"), flags.split(" "))),
    600_000,
  );
for (const flags of ["--without parts --check", "--without inference --check", "--sealed"])
  test.concurrent.skipIf(!hasTier)(
    `a species that changes during a method with ${flags}`,
    async () => void (await agrees(pathOf("species.js"), flags.split(" "))),
    600_000,
  );
test.concurrent.skipIf(!hasTier)(
  "cloning a pattern leaves the layout of the others",
  async () => {
    const report =
      await $`${process.execPath} ${import.meta.dir}/../cli.ts ${pathOf("clone.js")} -o ${directory}/clone --explain --without parts`.text();
    expect(report).toContain("RegExp is dynamic");
    expect(report).not.toMatch(/\bPattern is dynamic/);
  },
  600_000,
);
// Each of these needs a program of its own, since it may be what makes that open.
for (const [n, line] of readFileSync(pathOf("unusual.txt"), "utf8").trim().split("\n").entries())
  test.concurrent.skipIf(!hasTier)(
    line,
    async () => {
      const file = join(directory, `unusual${n}.js`);
      await Bun.write(
        file,
        `import { attempt, check, one, step, text } from ${JSON.stringify(pathOf("support.js"))}; check("", () => { ${line} });`,
      );
      await agrees(file, ["--check"]);
    },
    600_000,
  );
