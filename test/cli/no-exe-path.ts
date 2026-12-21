import { afterAll } from "bun:test";
import { bunEnv, tempDir } from "harness";
import { join } from "node:path";

// The kernel gives a process no path for its executable when /proc is not mounted. This LD_PRELOAD library fails that
// read in the child, and disables core files, which CI's runner takes for a crash. Linux only.
const source = /* c */ `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>

__attribute__((constructor)) static void no_core(void) {
  struct rlimit rl = {0, 0};
  setrlimit(RLIMIT_CORE, &rl);
}

ssize_t readlink(const char *path, char *buf, size_t len) {
  static ssize_t (*real)(const char *, char *, size_t);
  if (!real) real = dlsym(RTLD_NEXT, "readlink");
  if (strcmp(path, "/proc/self/exe") == 0) {
    errno = ENOENT;
    return -1;
  }
  return real(path, buf, len);
}
`;

export const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

let dir: ReturnType<typeof tempDir> | undefined;
let library: Promise<string> | undefined;

async function compile(): Promise<string> {
  dir = tempDir("no-exe-path", { "no-exe-path.c": source });
  const library = join(String(dir), "no-exe-path.so");
  await using compiler = Bun.spawn({
    cmd: [cc!, "-shared", "-fPIC", "-o", library, join(String(dir), "no-exe-path.c"), "-ldl"],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    compiler.stdout.text(),
    compiler.stderr.text(),
    compiler.exited,
  ]);
  if (exitCode !== 0) throw new Error(`cc failed: ${stderr || stdout}`);
  return library;
}

// The library has to outlive every child that preloads it.
afterAll(() => {
  dir?.[Symbol.dispose]();
  dir = library = undefined;
});

/**
 * Returns the environment of a child that cannot read the path of its executable. Compiles the library the first time
 * it is called: call it from `beforeAll`, because the compiler can take seconds on a loaded machine.
 */
export async function envWithoutExePath(): Promise<Record<string, string | undefined>> {
  const path = await (library ??= compile());
  const existing = bunEnv.LD_PRELOAD;
  return { ...bunEnv, LD_PRELOAD: existing ? `${path}:${existing}` : path };
}
