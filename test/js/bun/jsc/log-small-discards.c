// Usage: log-small-discards <log> <version> <cmd> [args...]
//
// uname() reports <version>. The length of each MADV_DONTNEED that is not of whole, aligned 2 MiB goes to <log>: gVisor
// splits a mapping on its host for such a call.
//
// Exits with 77 if it may not trace or filter.
#define _GNU_SOURCE
#include <elf.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/user.h>
#include <sys/utsname.h>
#include <sys/wait.h>
#include <unistd.h>

#if defined(__x86_64__)
  #define ARCH AUDIT_ARCH_X86_64
  #define STACK_POINTER rsp
  #define NUMBER orig_rax
  #define FIRST_ARGUMENT rdi
  #define SECOND_ARGUMENT rsi
  #define RESULT rax
#elif defined(__aarch64__)
  #define ARCH AUDIT_ARCH_AARCH64
  #define STACK_POINTER sp
  #define NUMBER regs[8]
  #define FIRST_ARGUMENT regs[0]
  #define SECOND_ARGUMENT regs[1]
  #define RESULT regs[0]
#else
  #error unsupported arch
#endif

#define LOAD(field) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, field))

static int install_filter(void) {
  struct sock_filter filter[] = {
      LOAD(arch),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH, 0, 10),
      LOAD(nr),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_uname, 7, 0),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_madvise, 0, 7),
      LOAD(args[2]),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, MADV_DONTNEED, 0, 5),
      LOAD(args[0]),
      BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, (2 << 20) - 1, 2, 0),
      LOAD(args[1]),
      BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, (2 << 20) - 1, 0, 1),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_TRACE),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog program = {.len = sizeof filter / sizeof filter[0], .filter = filter};
  return prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program);
}

// Gives up if the thread is gone.
static void answer(pid_t thread, const struct utsname *name, FILE *log) {
  struct user_regs_struct regs;
  struct iovec io = {&regs, sizeof regs};
  if (ptrace(PTRACE_GETREGSET, thread, (void *)NT_PRSTATUS, &io) != 0) return;
  if (regs.NUMBER == __NR_madvise) {
    // glibc discards the stack of a thread that ends, up to PTHREAD_STACK_MIN below the pointer.
    int is_stack = regs.STACK_POINTER - (regs.FIRST_ARGUMENT + regs.SECOND_ARGUMENT) <= 256 << 10;
    if (!is_stack) fprintf(log, "%llu\n", (unsigned long long)regs.SECOND_ARGUMENT);
    return;
  }

  char path[32];
  snprintf(path, sizeof path, "/proc/%d/mem", (int)thread);
  int memory = open(path, O_RDWR | O_CLOEXEC);
  ssize_t written = pwrite(memory, name, sizeof *name, regs.FIRST_ARGUMENT);
  close(memory);
  if (written != sizeof *name) return;

#if defined(__x86_64__)
  regs.NUMBER = -1;
#else
  int no_syscall = -1;
  struct iovec number = {&no_syscall, sizeof no_syscall};
  if (ptrace(PTRACE_SETREGSET, thread, (void *)NT_ARM_SYSTEM_CALL, &number) != 0) return;
#endif
  regs.RESULT = 0;
  ptrace(PTRACE_SETREGSET, thread, (void *)NT_PRSTATUS, &io);
}

int main(int argc, char **argv) {
  if (argc < 4) return 2;
  char self[16] = {0};
  // The /proc of another pid namespace has other processes under these numbers.
  if (readlink("/proc/self", self, sizeof self - 1) < 0 || atoi(self) != getpid()) return 77;
  FILE *log = fopen(argv[1], "we");
  if (log == NULL) return perror("fopen"), 2;
  struct utsname name;
  uname(&name);
  snprintf(name.version, sizeof name.version, "%s", argv[2]);

  pid_t child = fork();
  if (child < 0) return perror("fork"), 2;
  if (child == 0) {
    if (ptrace(PTRACE_TRACEME, 0, 0, 0) != 0) _exit(77);
    raise(SIGSTOP);
    if (install_filter() != 0) _exit(77);
    execvp(argv[3], &argv[3]);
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
    if (event == PTRACE_EVENT_SECCOMP) answer(thread, &name, log);
    // A new thread starts with SIGSTOP.
    long signal = event != 0 || WSTOPSIG(status) == SIGSTOP ? 0 : WSTOPSIG(status);
    ptrace(PTRACE_CONT, thread, 0, (void *)signal);
  }
}
