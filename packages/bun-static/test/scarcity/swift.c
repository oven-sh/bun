// Slows the clocks, as if the machine were a hundred times as fast.
#define _GNU_SOURCE
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

int clock_gettime(clockid_t clock, struct timespec *time) {
  if (syscall(SYS_clock_gettime, clock, time)) return -1;
  if (clock == CLOCK_REALTIME || clock == CLOCK_REALTIME_COARSE) return 0;
  time->tv_nsec = (time->tv_sec % 100 * 1000000000 + time->tv_nsec) / 100;
  time->tv_sec /= 100;
  return 0;
}
