import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMusl, tempDir } from "harness";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

// Writes a line for each FICLONE, and lets it fail with FICLONE_ERRNO if that's set.
const shim = `#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdlib.h>
#include <sys/syscall.h>
#include <unistd.h>
long syscall(long number, ...) {
  static long (*real)(long, ...);
  if (!real) real = dlsym(RTLD_NEXT, "syscall");
  long a[6];
  va_list list;
  va_start(list, number);
  for (int i = 0; i < 6; i++) a[i] = va_arg(list, long);
  va_end(list);
  if (number == SYS_ioctl && (unsigned long)a[1] == 0x40049409) {
    int log = open(getenv("FICLONE_LOG"), O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0644);
    if (log < 0 || write(log, "FICLONE\\n", 8) != 8) abort();
    close(log);
    const char *error = getenv("FICLONE_ERRNO");
    if (error) {
      errno = atoi(error);
      return -1;
    }
  }
  return real(number, a[0], a[1], a[2], a[3], a[4], a[5]);
}
`;

// musl's Bun is linked statically, so nothing can be put in front of its system calls.
describe.skipIf(!isLinux || isMusl || !cc)("FICLONE", () => {
  let dir: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dir = tempDir("copy-file-cloning", {
      "shim.c": shim,
      "source": Buffer.alloc(128 * 1024, "x").toString(),
      "copy.mjs": `
        import { copyFileSync, cpSync, promises } from "node:fs";
        const [first, ...targets] = process.argv.slice(2);
        copyFileSync(first, targets[0]);
        for (const target of targets) {
          copyFileSync("source", target + "1");
          await promises.copyFile("source", target + "2");
          cpSync("source", target + "3");
          await promises.cp("source", target + "4");
        }`,
    });
    await using compile = Bun.spawn({
      cmd: [cc!, "-shared", "-fPIC", "-o", "shim.so", "shim.c", "-ldl"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    expect({ stderr: await compile.stderr.text(), exitCode: await compile.exited }).toEqual({
      stderr: "",
      exitCode: 0,
    });
  }, 30_000);
  afterAll(() => dir?.[Symbol.dispose]());

  /** How often FICLONE is tried by one copy of `first`, and then by four others. */
  async function attempts(name: string, first: string, errno?: number) {
    const log = join(String(dir), name + ".log");
    await using child = Bun.spawn({
      cmd: [bunExe(), "copy.mjs", first, name],
      cwd: String(dir),
      env: {
        ...bunEnv,
        LD_PRELOAD: [join(String(dir), "shim.so"), bunEnv.LD_PRELOAD].filter(Boolean).join(":"),
        FICLONE_LOG: log,
        FICLONE_ERRNO: errno?.toString(),
      },
      stderr: "pipe",
    });
    expect({ stderr: await child.stderr.text(), exitCode: await child.exited }).toEqual({ stderr: "", exitCode: 0 });
    const source = readFileSync(join(String(dir), "source"));
    for (const copy of ["", "1", "2", "3", "4"])
      expect(readFileSync(join(String(dir), name + copy)).equals(source)).toBe(true);
    return readFileSync(log, "utf8").split("\n").length - 1;
  }

  // The numbers are the same on x64 and arm64.
  test.concurrent.each([
    ["EPERM", 1],
    ["EACCES", 13],
    ["EXDEV", 18],
    ["EINVAL", 22],
    ["ETXTBSY", 26],
  ])("is tried again for other files after %s", async (name, errno) => {
    expect(await attempts(name, "source", errno)).toBe(5);
  });

  test.concurrent.each([
    ["ENOTTY", 25],
    ["ENOSYS", 38],
    ["EOPNOTSUPP", 95],
  ])("is not tried again after %s", async (name, errno) => {
    expect(await attempts(name, "source", errno)).toBe(1);
  });

  const otherMount = "/dev/shm";
  const hasOtherMount = existsSync(otherMount) && statSync(otherMount).dev !== statSync(tmpdir()).dev;
  test.skipIf(!hasOtherMount)("is tried again after a copy from another mount", async () => {
    const other = mkdtempSync(join(otherMount, "copy-file-cloning-"));
    try {
      const first = join(other, "source");
      await Bun.write(first, readFileSync(join(String(dir), "source")));
      // The file system may have no FICLONE, and then the second one is the last.
      expect(await attempts("mount", first)).toBeGreaterThan(1);
    } finally {
      rmSync(other, { recursive: true });
    }
  });
});
