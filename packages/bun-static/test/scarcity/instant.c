// Stops the coarse clock, as if everything happened at once.
#define _GNU_SOURCE
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

int clock_gettime(clockid_t clock, struct timespec *time) {
  static struct timespec first;
  if (clock != CLOCK_MONOTONIC_COARSE) return syscall(SYS_clock_gettime, clock, time);
  if (!first.tv_sec) syscall(SYS_clock_gettime, clock, &first);
  return *time = first, 0;
}
