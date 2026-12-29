// Once there is a file "slept", the wall clock is an hour further, as after a sleep of the machine.
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

int clock_gettime(clockid_t clock, struct timespec* time) {
  int result = syscall(SYS_clock_gettime, clock, time);
  if ((clock == CLOCK_REALTIME || clock == CLOCK_REALTIME_COARSE) && !access("slept", F_OK)) time->tv_sec += 3600;
  return result;
}
