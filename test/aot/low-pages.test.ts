// A null reference in compiled code faults in the lowest 16 KB of the address space, so a program starts only where nothing is mapped there.
// Where everybody may map those pages, it reserves them. Linux before 4.17 ignores MAP_FIXED_NOREPLACE and WSL1 refuses it, and a compiled program exited with 1 there.
// No machine of CI has such a kernel, so a library in front of libc imitates them: ./low-pages.c.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
const library = join(String(tempDir("aot-low-pages-library", {})), "low-pages.so");
const shim =
  isLinux && !isASAN && cc
    ? await run(
        [cc, "-O1", "-shared", "-fPIC", "-o", library, join(import.meta.dir, "low-pages.c"), "-ldl"],
        import.meta.dir,
      )
    : undefined;
const isShimBuilt = shim?.exitCode === 0;
if (shim && !isShimBuilt) console.error(`skipped: ${cc} can't build low-pages.c on this machine: ${shim.stderr}`);
const program = `
  class Point { x = 1; }
  const read = (point: Point) => point.x;
  for (const point of [new Point(), null, undefined] as Point[]) {
    try { console.log(read(point)); } catch (error) { console.log((error as Error).name); }
  }
`;
const refusal = "it needs the lowest pages of the address space to be unmapped, and this system maps them";

const start = [
  "known",
  "known,free",
  "hint",
  "hint,free",
  // RHEL 7.
  "hint,min4096",
  "hint,selinux",
  "eopnotsupp",
  "eopnotsupp,free",
  "einval",
  "einval,free",
  // WSL1.
  "eopnotsupp,nomincore,free",
];
const refuse = [
  "known,taken",
  "known,taken,free",
  "hint,taken",
  "hint,taken,free",
  "hint,min4096,taken",
  "hint,selinux,taken",
  "eopnotsupp,taken,free",
  "einval,taken,free",
  "eopnotsupp,nomincore,taken,free",
];

test.skipIf(!isShimBuilt)(
  "a compiled program starts on a kernel without MAP_FIXED_NOREPLACE, and never where the lowest pages are mapped",
  async () => {
    using dir = tempDir("aot-low-pages", { "main.ts": program });
    const folder = String(dir);
    const executable = join(folder, "program");
    const built = await run([bunExe(), "build", "--compile", "--aot", "./main.ts", "--outfile", executable], folder);
    expect(built.exitCode).toBe(0);
    const on = async (kernel: string) => {
      const { stdout, stderr, exitCode } = await run([executable], folder, {
        ...bunEnv,
        LD_PRELOAD: bunEnv.LD_PRELOAD ? `${library}:${bunEnv.LD_PRELOAD}` : library,
        LOW_PAGES: kernel,
        LOW_PAGES_LOG: "1",
      });
      const calls = stderr.split("\n").filter(line => line.startsWith("lowpages: "));
      return {
        kernel,
        stdout,
        isRefused: stderr.includes(refusal),
        looked: calls.length > 0,
        replaced: calls.filter(line => line.endsWith("REPLACED")),
        exitCode,
      };
    };
    for (const kernel of start) {
      expect(await on(kernel)).toEqual({
        kernel,
        stdout: "1\nTypeError\nTypeError\n",
        isRefused: false,
        looked: true,
        replaced: [],
        exitCode: 0,
      });
    }
    for (const kernel of refuse) {
      expect(await on(kernel)).toEqual({
        kernel,
        stdout: "",
        isRefused: true,
        looked: true,
        replaced: [],
        exitCode: 1,
      });
    }
  },
  120_000,
);
