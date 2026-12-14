#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

static _Thread_local int own = 5;
static pthread_key_t key;
static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;
static long hot(long s) { for (int i = 0; i < 100000; i++) s += i & 7; return s; }
static long hot_in_child(long s) { for (int i = 0; i < 100000; i++) s += i & 3; return s; }
static void destroy(void *value) { printf("destructor %d\n", own); }
static void at_exit(void) { printf("exit %d\n", own); }
static void leave(void) { pthread_exit((void *)7); }
static void *first(void *unused) { own = 6; pthread_setspecific(key, &key); leave(); return 0; }
static void *last(void *unused) { pthread_mutex_lock(&gate); printf("last %ld\n", hot(1)); return 0; }
static int left;
static void *leaves_something(void *unused) { left = 42; pthread_exit(&left); }
static void *nothing(void *unused) { own++; return 0; }
// Ahead of LeakSanitizer, which misses the stack of the main thread.
static void end(void) { fflush(stdout); _exit(0); }
static void *forks(void *unused) {
  pthread_t thread; int status, child = fork();
  if (child) { waitpid(child, &status, 0); return (void *)(long)status; }
  if (getenv("LSAN_OPTIONS")) atexit(end);
  pthread_create(&thread, 0, nothing, 0);
  pthread_join(thread, 0);
  return 0;
}

int main(void) {
  pthread_t thread; void *result; int status;
  pthread_key_create(&key, destroy);
  pthread_create(&thread, 0, first, 0);
  pthread_join(thread, &result);
  printf("%ld %ld\n", (long)result, hot(0));
  pthread_create(&thread, 0, leaves_something, 0);
  pthread_join(thread, &result);
  status = left, ++*(int *)result;
  printf("%d %d\n", status, left);

#ifdef SYS_clone
  long child = syscall(SYS_clone, SIGCHLD, 0, 0, 0, 0);
#else
  long child = fork();
#endif
  if (!child) _exit(hot_in_child(0) % 251);
  waitpid(child, &status, 0);
  printf("%d\n", WEXITSTATUS(status));

  fflush(stdout);
  pthread_create(&thread, 0, forks, 0);
  pthread_join(thread, &result);
  printf("%ld\n", (long)result);

  if (getenv("LSAN_OPTIONS")) atexit(end);
  atexit(at_exit);
  pthread_mutex_lock(&gate);
  pthread_create(&thread, 0, last, 0);
  pthread_mutex_unlock(&gate);
  pthread_exit(0);
}
