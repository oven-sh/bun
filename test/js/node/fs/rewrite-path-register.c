// Usage: rewrite-path-register <log> <cmd> [args...]
//
// Does what PRoot does at the entry of a syscall that takes a path: writes another spelling of the path below the
// stack pointer and points the argument register at it. Nothing puts the register back.
// See translate_syscall() in https://github.com/proot-me/proot/blob/v5.4.0/src/syscall/syscall.c
//
// A call that the executable makes itself, without the C library, for a path in the working directory first fails with
// EINTR. The register then points at the name "overwritten", since the frame of a signal lands on the copy. These calls
// go to <log> as "<syscall> <path>".
//
// Exits with 77 if it may not trace, filter or call openat2.
#define _GNU_SOURCE
#include <elf.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/user.h>
#include <sys/wait.h>
#include <unistd.h>

#if defined(__x86_64__)
  #define ARCH AUDIT_ARCH_X86_64
  #define RED_ZONE 128
  #define STACK_POINTER rsp
  #define PROGRAM_COUNTER rip
  #define NUMBER orig_rax
  #define SECOND_ARGUMENT rsi
  #define RESULT rax
#elif defined(__aarch64__)
  #define ARCH AUDIT_ARCH_AARCH64
  #define RED_ZONE 0
  #define STACK_POINTER sp
  #define PROGRAM_COUNTER pc
  #define NUMBER regs[8] // PRoot leaves it changed too, when it cancels a call
  #define SECOND_ARGUMENT regs[1]
  #define RESULT regs[0]
#else
  #error unsupported arch
#endif

#ifndef __NR_openat2
  #define __NR_openat2 437
#endif

static const char *const names[] = {"openat", "openat2", "newfstatat", "faccessat"};

#define TRACE(index, number) \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, number, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_TRACE | index)

static int install_filter(void) {
  struct sock_filter filter[] = {
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH, 1, 0),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
      TRACE(0, __NR_openat),
      TRACE(1, __NR_openat2),
      TRACE(2, __NR_newfstatat),
      TRACE(3, __NR_faccessat),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog program = {.len = sizeof filter / sizeof filter[0], .filter = filter};
  return prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program);
}

static int is_in_executable(pid_t thread, unsigned long address) {
  char text[1024];
  snprintf(text, sizeof text, "/proc/%d/stat", (int)thread);
  FILE *stat = fopen(text, "re");
  if (stat == NULL) return 0;
  text[fread(text, 1, sizeof text - 1, stat)] = 0;
  fclose(stat);

  // startcode and endcode are fields 26 and 27. Field 2, the name, ends with the last parenthesis.
  char *field = strrchr(text, ')');
  for (int i = 2; i < 26 && field != NULL; i++) field = strchr(field + 1, ' ');
  unsigned long start, end;
  return field != NULL && sscanf(field, "%lu %lu", &start, &end) == 2 && start <= address && address < end;
}

// Gives up if the thread is gone, or if the register does not point at a path.
static void rewrite(pid_t thread, int memory, const char *cwd, FILE *log) {
  static char was_interrupted[1 << 22]; // PID_MAX_LIMIT

  unsigned long index;
  struct user_regs_struct regs;
  struct iovec io = {&regs, sizeof regs};
  if (ptrace(PTRACE_GETEVENTMSG, thread, 0, &index) != 0) return;
  if (ptrace(PTRACE_GETREGSET, thread, (void *)NT_PRSTATUS, &io) != 0) return;

  char path[PATH_MAX];
  ssize_t available = pread(memory, path, sizeof path, regs.SECOND_ARGUMENT);
  if (available <= 0 || memchr(path, 0, available) == NULL) return;
  if (path[0] == 0) return; // AT_EMPTY_PATH

  // The allocator and the sanitizers do not try again. Their files are elsewhere.
  int is_in_cwd = path[0] != '/' || strncmp(path, cwd, strlen(cwd)) == 0;
  int is_logged = is_in_cwd && is_in_executable(thread, regs.PROGRAM_COUNTER);
  int interrupts = is_logged && (was_interrupted[thread] = !was_interrupted[thread]);

  char copy[3 + PATH_MAX];
  const char *name = interrupts ? "overwritten" : path;
  size_t size = 1 + sprintf(copy, "%s%s", name[0] == '/' ? "/./" : "./", name);
  regs.SECOND_ARGUMENT = (regs.STACK_POINTER - RED_ZONE - size) & ~15ul;
  if (pwrite(memory, copy, size, regs.SECOND_ARGUMENT) != (ssize_t)size) return;

  if (interrupts) {
    regs.NUMBER = -1;
    regs.RESULT = -EINTR;
#if defined(__aarch64__)
    int no_syscall = -1;
    struct iovec number = {&no_syscall, sizeof no_syscall};
    if (ptrace(PTRACE_SETREGSET, thread, (void *)NT_ARM_SYSTEM_CALL, &number) != 0) return;
#endif
  }
  if (ptrace(PTRACE_SETREGSET, thread, (void *)NT_PRSTATUS, &io) != 0) return;
  if (is_logged) fprintf(log, "%s %s\n", names[index], path);
}

int main(int argc, char **argv) {
  if (argc < 3) return 2;
  char self[16] = {0}, cwd[PATH_MAX];
  // The /proc of another pid namespace has other processes under these numbers.
  if (readlink("/proc/self", self, sizeof self - 1) < 0 || atoi(self) != getpid()) return 77;
  // The errno of another filter comes before SECCOMP_RET_TRACE.
  unsigned long long open_how[3] = {O_PATH | O_CLOEXEC};
  if (syscall(__NR_openat2, AT_FDCWD, ".", open_how, sizeof open_how) < 0) return 77;
  if (getcwd(cwd, sizeof cwd) == NULL) return perror("getcwd"), 2;
  FILE *log = fopen(argv[1], "we");
  if (log == NULL) return perror("fopen"), 2;

  pid_t child = fork();
  if (child < 0) return perror("fork"), 2;
  if (child == 0) {
    if (ptrace(PTRACE_TRACEME, 0, 0, 0) != 0) _exit(77);
    raise(SIGSTOP);
    if (install_filter() != 0) _exit(77);
    execvp(argv[2], &argv[2]);
    perror("execvp");
    _exit(127);
  }

  // Threads and children inherit the filter, which is ENOSYS without a tracer.
  const long options = PTRACE_O_TRACESECCOMP | PTRACE_O_TRACECLONE | PTRACE_O_TRACEFORK | PTRACE_O_TRACEVFORK |
                       PTRACE_O_TRACEEXEC | PTRACE_O_EXITKILL;
  int has_options = 0;
  for (;;) {
    int status;
    pid_t thread = waitpid(-1, &status, __WALL);
    if (thread < 0) return perror("waitpid"), 2;
    if (!WIFSTOPPED(status)) {
      if (thread != child) continue;
      return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
    }
    if (!has_options && ptrace(PTRACE_SETOPTIONS, child, 0, options) != 0) return kill(child, SIGKILL), 77;
    has_options = 1;

    int event = status >> 16;
    if (event == PTRACE_EVENT_SECCOMP) {
      char name[32];
      snprintf(name, sizeof name, "/proc/%d/mem", (int)thread);
      int memory = open(name, O_RDWR | O_CLOEXEC);
      rewrite(thread, memory, cwd, log);
      close(memory);
    }
    // A new thread starts with SIGSTOP.
    long signal = event != 0 || WSTOPSIG(status) == SIGSTOP ? 0 : WSTOPSIG(status);
    ptrace(PTRACE_CONT, thread, 0, (void *)signal);
  }
}
