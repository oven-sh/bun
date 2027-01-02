// Holds one thread's system calls on files with ".slow" in their path, one at a time, as a stalled disk would.
#include <limits.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <pthread.h>
#include <semaphore.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

enum { descriptor = -1 };
static const struct {
  const char *name;
  int number, indexOfPath;
} calls[] = {
#ifdef SYS_open
    {"open", SYS_open, 0},
    {"unlink", SYS_unlink, 0},
    {"stat", SYS_stat, 0},
    {"stat", SYS_lstat, 0},
    {"stat", SYS_access, 0},
#endif
    {"open", SYS_openat, 1},
    {"unlink", SYS_unlinkat, 1},
    {"stat", SYS_newfstatat, 1},
    {"stat", SYS_faccessat, 1},
    {"stat", SYS_fstat, descriptor},
    {"close", SYS_close, descriptor},
    {"fcntl", SYS_fcntl, descriptor},
    {"read", SYS_pread64, descriptor},
    {"write", SYS_write, descriptor},
    {"write", SYS_pwrite64, descriptor},
    {"write", SYS_pwritev2, descriptor},
    {"truncate", SYS_ftruncate, descriptor},
    {"sync", SYS_fsync, descriptor},
    {"sync", SYS_fdatasync, descriptor},
};
enum { numberOfCalls = sizeof calls / sizeof *calls };

static int listener, thread;
static sem_t installed;
static const char *_Atomic nameOfHeld;
static _Atomic __u64 idOfHeld;

static void resume(__u64 id) {
  struct seccomp_notif_resp response = {.id = id, .flags = SECCOMP_USER_NOTIF_FLAG_CONTINUE};
  ioctl(listener, SECCOMP_IOCTL_NOTIF_SEND, &response);
}

static const char *nameIfSlow(const struct seccomp_data *data) {
  int i = 0;
  while (calls[i].number != data->nr) i++;
  char link[32], target[PATH_MAX] = "";
  const char *path = calls[i].indexOfPath == descriptor ? NULL : (const char *)data->args[calls[i].indexOfPath];
  if (!path || !*path) {
    snprintf(link, sizeof link, "/proc/self/fd/%d", (int)data->args[0]);
    if (readlink(link, target, sizeof target - 1) < 0) return NULL;
    path = target;
  }
  return strstr(path, ".slow") ? calls[i].name : NULL;
}

static void *supervise(void *unused) {
  while (sem_wait(&installed)) {}
  for (;;) {
    struct seccomp_notif request = {0};
    if (ioctl(listener, SECCOMP_IOCTL_NOTIF_RECV, &request)) continue;
    // The threads that it starts inherit the filter.
    const char *name = (int)request.pid == thread ? nameIfSlow(&request.data) : NULL;
    if (name) {
      idOfHeld = request.id;
      nameOfHeld = name;
    } else
      resume(request.id);
  }
}

int holdCallsOfThisThread(const char *names) {
  struct sock_filter filter[2 * numberOfCalls + 2] = {BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr))};
  struct sock_fprog program = {1, filter};
  for (int i = 0; i < numberOfCalls; i++) {
    if (!strstr(names, calls[i].name)) continue;
    filter[program.len++] = (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, calls[i].number, 0, 1);
    filter[program.len++] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_USER_NOTIF);
  }
  filter[program.len++] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW);

  pthread_t supervisor;
  if (sem_init(&installed, 0, 0) || pthread_create(&supervisor, NULL, supervise, NULL) || prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) return -1;
  thread = syscall(SYS_gettid);
  listener = syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_NEW_LISTENER, &program);
  return listener < 0 ? -1 : sem_post(&installed);
}

const char *heldCall(void) { return nameOfHeld ?: ""; }

void releaseCall(void) {
  nameOfHeld = NULL;
  resume(idOfHeld);
}
