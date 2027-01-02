// Each look at the clock puts it forward by 10 ms. So a collection seems to take as long as the work between two, on any machine.
#define _GNU_SOURCE
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

int clock_gettime(clockid_t clock, struct timespec *time) {
  static _Atomic long looks;
  if (syscall(SYS_clock_gettime, clock, time)) return -1;
  if (clock != CLOCK_MONOTONIC) return 0;
  time->tv_nsec += ++looks * 10000000;
  time->tv_sec += time->tv_nsec / 1000000000;
  time->tv_nsec %= 1000000000;
  return 0;
}
