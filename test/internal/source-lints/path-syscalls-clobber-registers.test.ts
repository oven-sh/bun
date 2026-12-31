import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// PRoot leaves the registers of a syscall that takes a path changed, so its `asm!` has to give them up. Whether one
// that does not goes wrong is up to the register allocator: fs-stat-seccomp-linux.test.ts only fails for some.
const src = path.resolve(import.meta.dir, "..", "..", "..", "src");
const sources = [...new Glob("**/*.rs").scanSync({ cwd: src })]
  .map(file => ({ file: file.replaceAll("\\", "/"), code: readFileSync(path.join(src, file), "utf8") }))
  .filter(({ code }) => /asm!|syscall|system_call/.test(code))
  .map(({ file, code }) => ({ file, code: code.replaceAll(/\/\/.*/g, "") }));

const instructionsOf = (code: string) =>
  (code.match(/asm!\s*[({[].*?[)}\]]\s*[;}]/gs) ?? []).filter(asm => /(\b|\\[nt])(syscall|svc)\b/.test(asm));

test("which functions issue a syscall, and whether they give up its registers", () => {
  const registers = [
    ["rdi", "rsi", "rdx", "r10", "r8", "r9"],
    ["x1", "x2", "x3", "x4", "x5", "x8"],
  ];
  const givesUp = (asm: string) =>
    registers.some(all => all.every(it => new RegExp(String.raw`lateout\("${it}"\)[^,]*\b_,`).test(asm)));

  const found = sources.flatMap(({ file, code }) =>
    instructionsOf(code).map(asm => {
      const name = [...code.slice(0, code.indexOf(asm)).matchAll(/\bfn (\w+)/g)].at(-1)?.[1];
      return `${file} ${name} ${givesUp(asm) ? "gives up" : "keeps"}`;
    }),
  );
  // One for each architecture.
  expect(found.sort()).toEqual(
    [
      "malloc/os/unix.rs open_directly gives up",
      "malloc/os/unix.rs system_call keeps",
      "platform/linux.rs raw_syscall6 keeps",
      "sys/linux_syscall.rs syscall keeps",
      "sys/linux_syscall.rs syscall_at gives up",
    ].flatMap(it => [it, it]),
  );
});

test("those that keep them get no syscall that takes a path", () => {
  const calls = sources
    .filter(({ file }) => /^(malloc\/os|platform|sys)\//.test(file))
    .flatMap(({ code }) => [
      ...code.matchAll(/(?<!fn |libc::|\.)\b(?:raw_syscall6|syscall|system_call)\(\s*([\w:]+)/g),
    ]);
  expect([...new Set(calls.map(it => it[1].replace("libc::SYS_", "")))].sort()).toEqual([
    "clock_gettime",
    "close",
    "epoll_pwait2",
    "fstat",
    "futex",
    "getrandom",
    "gettid",
    "madvise",
    "mprotect",
    "pidfd_open",
    "pidfd_send_signal",
    "pread64",
    "pwrite64",
    "read",
    "write",
  ]);
});
