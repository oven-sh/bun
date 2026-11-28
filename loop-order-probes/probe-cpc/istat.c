// Minimal `perf stat -e instructions:u` replacement: counts user-space instructions of a child.
// usage: istat [-t] cmd args...   (-t: main thread only, no inherit)
#define _GNU_SOURCE
#include <linux/perf_event.h>
#include <sys/syscall.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <errno.h>
static long peo(struct perf_event_attr *a, pid_t pid, int cpu, int grp, unsigned long fl) { return syscall(SYS_perf_event_open, a, pid, cpu, grp, fl); }
int main(int argc, char **argv) {
  int inherit = 1; int ai = 1;
  if (argc > 1 && !strcmp(argv[1], "-t")) { inherit = 0; ai = 2; }
  int p[2]; if (pipe(p)) return 1;
  pid_t pid = fork();
  if (pid == 0) { char c; close(p[1]); read(p[0], &c, 1); execvp(argv[ai], argv + ai); perror("exec"); _exit(127); }
  struct perf_event_attr a; memset(&a, 0, sizeof a);
  a.type = PERF_TYPE_HARDWARE; a.size = sizeof a; a.config = PERF_COUNT_HW_INSTRUCTIONS;
  a.disabled = 1; a.enable_on_exec = 1; a.exclude_kernel = 1; a.exclude_hv = 1; a.inherit = inherit;
  int fd = peo(&a, pid, -1, -1, 0);
  if (fd < 0) { fprintf(stderr, "perf_event_open: %s\n", strerror(errno)); kill(pid, 9); return 2; }
  close(p[0]); write(p[1], "x", 1); close(p[1]);
  int st; waitpid(pid, &st, 0);
  uint64_t v = 0; if (read(fd, &v, sizeof v) != sizeof v) { perror("read"); return 3; }
  fprintf(stderr, "instructions:u%s = %llu\n", inherit ? "" : " (main thread only)", (unsigned long long)v);
  return WIFEXITED(st) ? WEXITSTATUS(st) : 1;
}
