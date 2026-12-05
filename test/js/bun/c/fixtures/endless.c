// Loops that only a signal ends.
#include <signal.h>
#include <stdio.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <unistd.h>
#define APART __attribute__((noinline))

static volatile int ready, led;
static long *volatile nothing;

APART static void serves(long *events) { for (;;) if (ready) led = ++*events & 1; }
APART static void serves_until(long *events) { for (;;) if (ready && ++*events == 9) break; }
APART static void counts_if(long *events, int k) { while (1) if (k && ++*events == 9) break; }
APART static void halts_unless(int k) { while (1) if (k) break; }
APART static void repeats_unless(int k) { do if (k) return; while (1); }
APART static void jumps_back_unless(int k) { again: if (!k) goto again; }
APART static void repeats_for_a_text(int k) { do if (k) return; while ("ever"); }
APART static void waits_to_divide(int by) { for (int i = 0; i < 3; i++) { while (!ready); led += 1000 / by; } }
APART static void halts_ahead(long *events, int k) { for (int i = 0; i < 3; i++) { while (1) if (k) break; ++*events; } }
APART static void halts_ahead_of_reading(long *events, int k) { for (int i = 0; i < 3; i++) { while (1) if (k) break; led = *events; } }
static void leave(int signal) { _exit(3); }

#define IN_CHILD(call) \
  if (fork() == 0) { \
    setitimer(ITIMER_REAL, &(struct itimerval){ .it_value.tv_usec = 20000 }, NULL); \
    call; \
    _exit(4); \
  }
int main(void) {
  signal(SIGALRM, leave);
  IN_CHILD(serves(nothing)) IN_CHILD(serves_until(nothing)) IN_CHILD(counts_if(nothing, ready))
  IN_CHILD(halts_unless(ready)) IN_CHILD(repeats_unless(ready)) IN_CHILD(jumps_back_unless(ready))
  IN_CHILD(repeats_for_a_text(ready)) IN_CHILD(waits_to_divide(ready)) IN_CHILD(halts_ahead(nothing, ready))
  IN_CHILD(halts_ahead_of_reading(nothing, ready))
  for (int status; wait(&status) > 0;) printf("%d\n", status >> 8);
}
