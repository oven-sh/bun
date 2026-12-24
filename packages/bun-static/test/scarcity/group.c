// Shows a process the files below $ROOT in place of its control group. If they include its status, the machine has swap.
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <sys/sysinfo.h>
#include <unistd.h>

enum { AT_FDCWD = -100 };

static int open_below(const char *path) {
  char other[4096];
  snprintf(other, sizeof other, "%s%s", getenv("ROOT"), path);
  return syscall(SYS_openat, AT_FDCWD, other, 0);
}
int open(const char *path, int flags, int mode) {
  if (!strncmp(path, "/sys/fs/cgroup", 14)) return open_below(path);
  int fd = strncmp(path, "/proc/", 6) ? -1 : open_below(path);
  return fd >= 0 ? fd : syscall(SYS_openat, AT_FDCWD, path, flags, mode);
}
int open64(const char *, int, int) __attribute__((alias("open")));
int sysinfo(struct sysinfo *machine) {
  int result = syscall(SYS_sysinfo, machine);
  machine->totalswap = getenv("SWAP_MB") ? atol(getenv("SWAP_MB")) << 20 : !close(open_below("/proc/self/status"));
  if (getenv("MACHINE_MB")) machine->totalram = atol(getenv("MACHINE_MB")) << 20;
  return result;
}
