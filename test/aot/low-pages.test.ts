// A null reference in compiled code faults in the lowest 16 KB of the address space, so a program starts only where nothing is mapped there.
// Where everybody may map those pages, it reserves them. Linux before 4.17 ignores MAP_FIXED_NOREPLACE and WSL1 refuses it, and a compiled program exited with 1 there.
// It asks nothing that systemd's @system-service forbids, and nothing that SELinux writes to its audit log.
// No machine of CI has such a kernel, so a library in front of libc imitates them: ./low-pages.c.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { cCompiler, without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
  class Point { x = 1; }
  const read = (point: Point) => point.x;
  for (const point of [new Point(), null, undefined] as Point[]) {
    try { console.log(read(point)); } catch (error) { console.log((error as Error).name); }
  }
`;
const refusal =
  "it needs the lowest pages of the address space to be unmapped, and this system maps them or doesn't let a program ask";

const start = [
  "known",
  "known,free",
  "hint",
  "hint,free",
  // RHEL 7.
  "hint,min4096",
  "hint,selinux",
  // RHEL 8.
  "known,selinux",
  "known,selinux,killmincore",
  "known,killmincore",
  "known,killmincore,killmsync",
  "known,killmincore,free",
  "hint,killmincore",
  "known,killmincore,blindmadvise",
  "known,blindmadvise,blindmsync",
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
  "known,selinux,taken",
  "known,blindmadvise,blindmsync,taken",
  "eopnotsupp,taken,free",
  "einval,taken,free",
  "eopnotsupp,nomincore,taken,free",
];

test.skipIf(!isLinux || isASAN || !!without("a C compiler"))(
  "a compiled program starts on a kernel without MAP_FIXED_NOREPLACE, and never where the lowest pages are mapped",
  async () => {
    using dir = tempDir("aot-low-pages", { "main.ts": program });
    const folder = String(dir);
    const [executable, library] = [join(folder, "program"), join(folder, "low-pages.so")];
    const built = await Promise.all([
      run([bunExe(), "build", "--compile", "--aot", "./main.ts", "--outfile", executable], folder),
      run([cCompiler!, "-O1", "-shared", "-fPIC", "-o", library, join(import.meta.dir, "low-pages.c"), "-ldl"], folder),
    ]);
    expect(built.map(({ stderr, exitCode }) => ({ stderr: exitCode ? stderr : "", exitCode }))).toEqual([
      { stderr: "", exitCode: 0 },
      { stderr: "", exitCode: 0 },
    ]);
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
        // SELinux writes each of them to the audit log.
        denied: calls.filter(line => line.endsWith("EACCES")),
        reserved: calls.filter(line => line.endsWith(" mapped")).length,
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
        denied: [],
        reserved: kernel.includes("free") ? 4 : kernel.includes("min4096") ? 3 : 0,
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
        denied: [],
        reserved: kernel.includes("free") ? 2 : kernel.includes("min4096") ? 1 : 0,
        exitCode: 1,
      });
    }
  },
  120_000,
);
