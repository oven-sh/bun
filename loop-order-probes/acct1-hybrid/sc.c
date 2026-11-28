// Minimal ptrace syscall counter: per-thread counts of epoll waits, split by timeout class.
// Usage: sc <program> [args...]   (prints to stderr at exit)
#define _GNU_SOURCE
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ptrace.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#include <linux/ptrace.h>

#ifndef SYS_epoll_pwait2
#define SYS_epoll_pwait2 441
#endif

struct th { pid_t tid; long zero, block, finite; long sys_total; long clock; long futex; long rd; long wr; long nready_zero_nonempty; int in_zero; };
static struct th ths[4096]; static int nths;
static struct th *get(pid_t tid) { for (int i = 0; i < nths; i++) if (ths[i].tid == tid) return &ths[i]; ths[nths].tid = tid; return &ths[nths++]; }

int main(int argc, char **argv) {
  if (argc < 2) return 2;
  pid_t child = fork();
  if (child == 0) { ptrace(PTRACE_TRACEME, 0, 0, 0); raise(SIGSTOP); execvp(argv[1], argv + 1); perror("exec"); _exit(127); }
  int status; waitpid(child, &status, 0);
  long opts = PTRACE_O_TRACESYSGOOD | PTRACE_O_TRACECLONE | PTRACE_O_TRACEFORK | PTRACE_O_TRACEVFORK | PTRACE_O_TRACEEXEC | PTRACE_O_EXITKILL;
  if (getenv("SC_NOFORK")) opts = PTRACE_O_TRACESYSGOOD | PTRACE_O_TRACECLONE | PTRACE_O_TRACEEXEC | PTRACE_O_EXITKILL;
  ptrace(PTRACE_SETOPTIONS, child, 0, opts);
  ptrace(PTRACE_SYSCALL, child, 0, 0);
  int exit_code = 0; pid_t main_pid = child;
  for (;;) {
    pid_t tid = waitpid(-1, &status, __WALL);
    if (tid < 0) { if (errno == ECHILD) break; if (errno == EINTR) continue; break; }
    if (WIFEXITED(status) || WIFSIGNALED(status)) { if (tid == main_pid) exit_code = WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status); continue; }
    if (!WIFSTOPPED(status)) continue;
    int sig = WSTOPSIG(status);
    if (sig == (SIGTRAP | 0x80)) {
      struct ptrace_syscall_info info; memset(&info, 0, sizeof info);
      if (ptrace(PTRACE_GET_SYSCALL_INFO, tid, sizeof info, &info) > 0) {
        struct th *t = get(tid);
        if (info.op == PTRACE_SYSCALL_INFO_ENTRY) {
          long nr = info.entry.nr; t->sys_total++;
          if (nr == SYS_clock_gettime) t->clock++;
          else if (nr == SYS_futex) t->futex++;
          else if (nr == SYS_read) t->rd++;
          else if (nr == SYS_write) t->wr++;
          t->in_zero = 0;
          if (nr == SYS_epoll_pwait2) {
            unsigned long p = info.entry.args[3];
            if (!p) t->block++;
            else { struct timespec ts; struct iovec l = { &ts, sizeof ts }, r = { (void *)p, sizeof ts };
              if (process_vm_readv(tid, &l, 1, &r, 1, 0) == sizeof ts) { if (ts.tv_sec == 0 && ts.tv_nsec == 0) { t->zero++; t->in_zero = 1; } else t->finite++; } else t->finite++; }
          } else if (nr == SYS_epoll_pwait || nr == SYS_epoll_wait) {
            int to = (int)info.entry.args[3];
            if (to == 0) { t->zero++; t->in_zero = 1; } else if (to < 0) t->block++; else t->finite++;
          }
        } else if (info.op == PTRACE_SYSCALL_INFO_EXIT) {
          if (t->in_zero && info.exit.rval > 0) t->nready_zero_nonempty++;
          t->in_zero = 0;
        }
      }
      ptrace(PTRACE_SYSCALL, tid, 0, 0);
    } else if (sig == SIGTRAP && (status >> 16) != 0) {
      ptrace(PTRACE_SYSCALL, tid, 0, 0);
    } else if (sig == SIGSTOP || sig == SIGTRAP) {
      ptrace(PTRACE_SYSCALL, tid, 0, 0);
    } else {
      ptrace(PTRACE_SYSCALL, tid, 0, sig);
    }
  }
  long Z = 0, B = 0, F = 0, S = 0, C = 0;
  for (int i = 0; i < nths; i++) {
    struct th *t = &ths[i]; Z += t->zero; B += t->block; F += t->finite; S += t->sys_total; C += t->clock;
    if (t->zero + t->block + t->finite > 0 || t->tid == main_pid || getenv("SC_ALL"))
      fprintf(stderr, "[sc] tid %d%s: epoll zero-timeout=%ld (returned events: %ld) finite-timeout=%ld no-timeout=%ld | syscalls=%ld clock_gettime=%ld futex=%ld read=%ld write=%ld\n", t->tid, t->tid == main_pid ? " (main)" : "", t->zero, t->nready_zero_nonempty, t->finite, t->block, t->sys_total, t->clock, t->futex, t->rd, t->wr);
  }
  fprintf(stderr, "[sc] ALL threads=%d: epoll total=%ld (zero=%ld finite=%ld none=%ld) syscalls=%ld clock_gettime=%ld exit=%d\n", nths, Z + B + F, Z, F, B, S, C, exit_code);
  return exit_code;
}
