// LD_PRELOAD shim: prints `[access] <path>` to stderr before each access() that
// goes through libc. bun asks whether a path exists that way (bun_sys::exists).
// Compiled by `libcAccessCalls` in test/harness.ts.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>

static int (*real)(const char *, int);

int access(const char *path, int mode) {
  if (!real) real = (int (*)(const char *, int))dlsym(RTLD_NEXT, "access");
  fprintf(stderr, "[access] %s\n", path);
  return real(path, mode);
}
