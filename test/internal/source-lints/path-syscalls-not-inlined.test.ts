import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const src = path.resolve(import.meta.dir, "..", "..", "..", "src");
const read = (file: string) => readFileSync(path.join(src, file), "utf8").replaceAll(/\/\/.*/g, "");

// PRoot leaves the argument registers of a syscall that takes a path changed. Whether an inlined one goes wrong is up to
// the register allocator, so the tests in fs-stat-seccomp-linux.test.ts only fail for some of them.
test("rustix gets a path only inside retry_with_path", () => {
  const withoutPath = ["fstat"];
  // All of `rustix::fs` but its types, and whatever could import it under another name.
  const use = /(?:(\w+)\((?:move )?\|\|\s*\{?\s*)?rustix(?:::fs\b(?!::[A-Z])(?:::(\w+))?|::[{*]|\s+as\b)/g;
  const calls = [...new Glob("sys/**/*.rs").scanSync({ cwd: src })]
    .flatMap(file => [...read(file).matchAll(use)])
    .filter(([, , callee]) => !withoutPath.includes(callee));

  expect(calls.length).toBeGreaterThanOrEqual(6);
  expect(calls.filter(([, wrapper]) => wrapper !== "retry_with_path").map(([call]) => call)).toEqual([]);
});

test.each([
  ["sys/linux_syscall.rs", "call"],
  ["malloc/os/unix.rs", "with_flags"],
])("%s: %s is not inlined", (file, name) => {
  expect(new RegExp(String.raw`(#\[[^\n]*\])\s*fn ${name}\b`).exec(read(file))?.[1]).toBe("#[inline(never)]");
});
