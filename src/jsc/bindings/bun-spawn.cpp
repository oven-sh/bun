#include "root.h"

#if OS(LINUX) || OS(DARWIN) || OS(FREEBSD)

#include <fcntl.h>
#include <atomic>
#include <cstring>
#include <signal.h>
#include <unistd.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <sys/ioctl.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/resource.h>
#include <grp.h>

#if OS(LINUX)
#include <sys/syscall.h>
#include <sys/prctl.h>
#include <sched.h>
#endif

extern char** environ;

#if OS(DARWIN)
// BunAOTRuntime.cpp
namespace Bun {
void setCellCageIsInherited(bool);
}
#endif

#ifndef CLOSE_RANGE_CLOEXEC
#define CLOSE_RANGE_CLOEXEC (1U << 2)
#endif

#if OS(LINUX)
extern "C" ssize_t bun_close_range(unsigned int start, unsigned int end, unsigned int flags);
#endif

// Helper: get max fd from system, clamped to sane limits and optionally to 'end' parameter
static inline int getMaxFd(int start, int end)
{
#if OS(LINUX)
    int maxfd = static_cast<int>(sysconf(_SC_OPEN_MAX));
#elif OS(DARWIN) || OS(FREEBSD)
    int maxfd = getdtablesize();
#else
    int maxfd = 1024;
#endif
    if (maxfd < 0 || maxfd > 65536) maxfd = 65536;
    // Respect the end parameter if it's a valid bound (not INT_MAX sentinel)
    if (end >= start && end < INT_MAX) {
        maxfd = std::min(maxfd, end + 1); // +1 because end is inclusive
    }
    return maxfd;
}

// Loop-based fallback for closing/cloexec fds
static inline void closeRangeLoop(int start, int end, bool cloexec_only)
{
    int maxfd = getMaxFd(start, end);
    for (int fd = start; fd < maxfd; fd++) {
        if (cloexec_only) {
            int current_flags = fcntl(fd, F_GETFD);
            if (current_flags >= 0) {
                fcntl(fd, F_SETFD, current_flags | FD_CLOEXEC);
            }
        } else {
            close(fd);
        }
    }
}

// Platform-specific close range implementation
static inline void closeRangeOrLoop(int start, int end, bool cloexec_only)
{
#if OS(LINUX)
    unsigned int flags = cloexec_only ? CLOSE_RANGE_CLOEXEC : 0;
    if (bun_close_range(start, end, flags) == 0) {
        return;
    }
    // Fallback for older kernels or when close_range fails
#endif
    closeRangeLoop(start, end, cloexec_only);
}

enum FileActionType : uint8_t {
    None,
    Close,
    Dup2,
    Open,
};

typedef struct bun_spawn_request_file_action_t {
    FileActionType type;
    const char* path;
    int fds[2];
    int flags;
    int mode;
} bun_spawn_request_file_action_t;

typedef struct bun_spawn_file_action_list_t {
    const bun_spawn_request_file_action_t* ptr;
    size_t len;
} bun_spawn_file_action_list_t;

// The step of the spawn that failed, when that step has a name.
enum class SpawnStep : uint8_t {
    Unidentified,
    Open,
    Cgroup,
};

typedef struct bun_spawn_failure_t {
    SpawnStep step;
    int fd; // the target of the Open action that failed
} bun_spawn_failure_t;

typedef struct bun_spawn_request_t {
    const char* chdir;
    bool detached;
    bool new_process_group; // setpgid(0, 0) so kill(-pid, sig) reaches descendants
    bun_spawn_file_action_list_t actions;
    int pty_slave_fd; // -1 if not using PTY, otherwise the slave fd to set as controlling terminal
    int linux_pdeathsig; // 0 = unset; otherwise signal delivered to child when parent thread dies
    uint32_t uid; // setuid(uid) in the child before exec when set_uid is true
    uint32_t gid; // setgid(gid) in the child before exec when set_gid is true
    bool set_uid;
    bool set_gid;
    int cgroup_fd; // -1 = unset; Linux: directory fd of the cgroup the child starts in
    bun_spawn_failure_t* failure; // nullable; written when a step that has a name fails
} bun_spawn_request_t;

// `bun_core::spawn_ffi` in src/bun_core/util.rs has the same layout.
static_assert(sizeof(bun_spawn_failure_t) == 8);
static_assert(sizeof(bun_spawn_request_t) == 64 && offsetof(bun_spawn_request_t, failure) == 56);

typedef struct bun_pending_fork_t {
    const int* fds;
    size_t fd_count;
    std::atomic<bool> has_closed_fds;
} bun_pending_fork_t;

// Raw exit syscall that doesn't go through libc.
// This avoids potential deadlocks when forking from a multi-threaded process,
// as _exit() may try to acquire locks held by threads that don't exist in the child.
static inline void rawExit(int status)
{
#if OS(LINUX)
    syscall(__NR_exit_group, status);
#else
    _exit(status);
#endif
}

#if OS(LINUX)

#ifndef __NR_clone3
#define __NR_clone3 435
#endif
#ifndef CLONE_INTO_CGROUP
#define CLONE_INTO_CGROUP 0x200000000ULL
#endif

struct bun_clone_args {
    uint64_t flags;
    uint64_t pidfd;
    uint64_t child_tid;
    uint64_t parent_tid;
    uint64_t exit_signal;
    uint64_t stack;
    uint64_t stack_size;
    uint64_t tls;
    uint64_t set_tid;
    uint64_t set_tid_size;
    uint64_t cgroup;
};

// clone3() with vfork semantics: the child runs fn(arg) on the *parent's*
// stack (args->stack == 0, CLONE_VM|CLONE_VFORK) and must not return. This
// cannot go through syscall(2) — the child would pop the wrapper's frame and
// then scribble over the return address the suspended parent still needs — so,
// like every libc's vfork.S, the return path touches no stack.
// Returns the child pid, or -errno.
extern "C" long bun_clone3_vfork(bun_clone_args* args, size_t size, void (*fn)(void*), void* arg);

#if CPU(X86_64)
asm(".pushsection .text\n"
    ".globl bun_clone3_vfork\n"
    ".type bun_clone3_vfork,@function\n"
    "bun_clone3_vfork:\n"
    "    movq %rdx, %r8\n" // fn  (rdx/rcx are not preserved across syscall)
    "    movq %rcx, %r9\n" // arg
    "    movl $435, %eax\n"
    "    syscall\n"
    "    testq %rax, %rax\n"
    "    jz 1f\n"
    "    ret\n"
    "1:  xorl %ebp, %ebp\n"
    "    andq $-16, %rsp\n"
    "    movq %r9, %rdi\n"
    "    callq *%r8\n"
    "    movl $127, %edi\n"
    "    movl $231, %eax\n" // exit_group
    "    syscall\n"
    "    hlt\n"
    ".size bun_clone3_vfork, .-bun_clone3_vfork\n"
    ".popsection\n");
#elif CPU(ARM64)
asm(".pushsection .text\n"
    ".globl bun_clone3_vfork\n"
    ".type bun_clone3_vfork,%function\n"
    "bun_clone3_vfork:\n"
    "    mov x5, x2\n" // fn
    "    mov x6, x3\n" // arg
    "    mov x8, #435\n"
    "    svc #0\n"
    "    cbz x0, 1f\n"
    "    ret\n"
    "1:  mov x29, #0\n"
    "    mov x30, #0\n"
    "    mov x0, x6\n"
    "    blr x5\n"
    "    mov x0, #127\n"
    "    mov x8, #94\n" // exit_group
    "    svc #0\n"
    "    brk #0\n"
    ".size bun_clone3_vfork, .-bun_clone3_vfork\n"
    ".popsection\n");
#else
extern "C" long bun_clone3_vfork(bun_clone_args*, size_t, void (*)(void*), void*)
{
    return -ENOSYS;
}
#endif

template<typename Fn>
static void cloneTrampoline(void* ctx)
{
    (*static_cast<Fn*>(ctx))();
}

// Kernels < 5.3 and common container seccomp profiles return ENOSYS for
// clone3; don't keep asking.
static std::atomic<bool> clone3Unavailable { false };

#if __has_feature(address_sanitizer)
// What compiler-rt's vfork interceptor calls in the parent: the child ran
// instrumented code on our stack, so its frame poison is still in the shadow.
extern "C" __attribute__((weak)) void __asan_handle_vfork(void* sp);
#endif

#endif

extern "C" ssize_t posix_spawn_bun(
    int* pid,
    const char* path,
    const bun_spawn_request_t* request,
    bun_pending_fork_t* pending_fork,
    char* const argv[],
    char* const envp[])
{
    sigset_t blockall, oldmask;
    int res = 0, cs = 0;

#if OS(DARWIN) || OS(FREEBSD)
    // On macOS, we use fork() which requires a self-pipe trick to detect exec failures.
    // Create a pipe for child-to-parent error communication.
    // The write end has O_CLOEXEC so it's automatically closed on successful exec.
    // If exec fails, child writes errno to the pipe.
    int errpipe[2];
    if (pipe(errpipe) == -1) {
        return errno;
    }
    // With fd 0, 1 or 2 closed, the write end can get the number a file action targets, and that action would replace it in the child.
    int highestTarget = STDERR_FILENO;
    for (size_t i = 0; i < request->actions.len; i++) {
        const bun_spawn_request_file_action_t& action = request->actions.ptr[i];
        highestTarget = std::max(highestTarget, action.type == FileActionType::Dup2 ? action.fds[1] : action.fds[0]);
    }
    if (errpipe[1] <= highestTarget) {
        int above = fcntl(errpipe[1], F_DUPFD_CLOEXEC, highestTarget + 1);
        if (above != -1) {
            close(errpipe[1]);
            errpipe[1] = above;
        }
    }
    // Set cloexec on write end so it closes on successful exec
    fcntl(errpipe[1], F_SETFD, FD_CLOEXEC);
#endif

    sigfillset(&blockall);
#if OS(LINUX)
    // The kernel kills the process if a seccomp trap fires while SIGSYS is blocked.
    sigdelset(&blockall, SIGSYS);
#endif
    sigprocmask(SIG_SETMASK, &blockall, &oldmask);
#if !OS(ANDROID)
    pthread_setcancelstate(PTHREAD_CANCEL_DISABLE, &cs);
#endif

#if OS(LINUX)
    volatile int child_errno = 0;
    // The vfork child shares this mm, and set*id in the child resets the
    // mm-wide "dumpable" flag to /proc/sys/fs/suid_dumpable (commit_creds).
    // Save it so the parent can restore it once vfork returns, like Go's
    // forkAndExecInChild1 and systemd's safe_fork_full do.
    int saved_dumpable = (request->set_uid || request->set_gid) ? prctl(PR_GET_DUMPABLE, 0, 0, 0, 0) : -1;
    bool cgroup_failed = false;
    bool join_cgroup_in_child = false;
#endif
    pid_t child = -1;

#if OS(DARWIN) || OS(FREEBSD)
    // What the fork child writes to the pipe: the parent cannot see a store to `request->failure` in the child's memory.
    struct ChildError {
        int err;
        bun_spawn_failure_t failure;
    };
    const auto childFailed = [&]() -> ssize_t {
        ChildError child_error = {};
        child_error.err = errno;
        if (request->failure)
            child_error.failure = *request->failure;
        (void)write(errpipe[1], &child_error, sizeof(child_error));
        close(errpipe[1]);
        closeRangeOrLoop(0, INT_MAX, false);
        rawExit(127);

        // should never be reached
        return -1;
    };
#else
    const auto childFailed = [&]() -> ssize_t {
        // With vfork(), we share memory with the parent, so we can communicate
        // the error directly via a volatile variable. The parent will see this
        // value after we call _exit().
        child_errno = errno;
        rawExit(127);

        // should never be reached
        return -1;
    };
#endif

    const auto startChild = [&]() -> ssize_t {
        if (pending_fork) {
            for (size_t i = 0; i < pending_fork->fd_count; i++) {
                close(pending_fork->fds[i]);
            }
            pending_fork->has_closed_fds.store(true, std::memory_order_release);
        }

        sigset_t childmask = oldmask;

        // Reset signals
        struct sigaction sa = { 0 };
        sa.sa_handler = SIG_DFL;
        for (int i = 0; i < NSIG; i++) {
#if OS(LINUX)
            // close_range() below still needs the handler that turns a seccomp trap into ENOSYS.
            if (i == SIGSYS)
                continue;
#endif
            sigaction(i, &sa, 0);
        }

#if OS(LINUX)
        // cgroup v1 / pre-5.7 fallback. First, so every page the exec'd image
        // touches is charged to the cgroup. Writing "0" moves the writer.
        if (join_cgroup_in_child) {
            int members = openat(request->cgroup_fd, "cgroup.procs", O_WRONLY | O_CLOEXEC);
            if (members >= 0) {
                // v1's "tasks" moves only the calling thread, which is all this child
                // has. Newer kernels then skip the lock that writing cgroup.procs takes.
                int tasks = openat(request->cgroup_fd, "tasks", O_WRONLY | O_CLOEXEC);
                if (tasks >= 0) {
                    close(members);
                    members = tasks;
                }
            }
            if (members < 0 || write(members, "0", 1) != 1) {
                if (request->failure)
                    request->failure->step = SpawnStep::Cgroup;
                return childFailed();
            }
            close(members);
        }
#endif

        // Make "detached" work, or set up PTY as controlling terminal
        if (request->detached || request->pty_slave_fd >= 0) {
            setsid();
        } else if (request->new_process_group) {
            setpgid(0, 0);
        }

#if OS(LINUX)
        // PR_SET_PDEATHSIG persists across exec, so any executable inherits it.
        // Under vfork the parent is suspended, so there is no race between
        // vfork returning and this prctl taking effect.
        if (request->linux_pdeathsig != 0) {
            prctl(PR_SET_PDEATHSIG, request->linux_pdeathsig, 0, 0, 0);
        }
#endif

        // Set PTY slave as controlling terminal for proper job control.
        // TIOCSCTTY may fail if the terminal is already the controlling terminal
        // of another session. This is non-fatal - the process can still run,
        // just without proper job control.
        if (request->pty_slave_fd >= 0) {
            (void)ioctl(request->pty_slave_fd, TIOCSCTTY, 0);
        }

        int current_max_fd = 0;

        if (request->chdir) {
            if (chdir(request->chdir) != 0) {
                return childFailed();
            }
        }

        const auto& actions = request->actions;

        for (size_t i = 0; i < actions.len; i++) {
            const bun_spawn_request_file_action_t& action = actions.ptr[i];
            switch (action.type) {
            case FileActionType::Close: {
                close(action.fds[0]);
                break;
            }
            case FileActionType::Dup2: {
                // Note: If oldfd is a valid file descriptor, and newfd has the same
                // value as oldfd, then dup2() does nothing, and returns newfd.
                if (action.fds[0] == action.fds[1]) {
                    int prevErrno = errno;
                    errno = 0;

                    // Remove the O_CLOEXEC flag
                    // If we don't do this, then the process will have an already-closed file descriptor
                    int mask = fcntl(action.fds[0], F_GETFD, 0);
                    mask &= ~FD_CLOEXEC;
                    fcntl(action.fds[0], F_SETFD, mask);

                    if (errno != 0) {
                        return childFailed();
                    }

                    // Restore errno
                    errno = prevErrno;
                } else {
                    // dup2 creates a new file descriptor without O_CLOEXEC set
                    if (dup2(action.fds[0], action.fds[1]) == -1) {
                        return childFailed();
                    }
                }

                current_max_fd = std::max(current_max_fd, action.fds[1]);
                break;
            }
            case FileActionType::Open: {
                int opened = open(action.path, action.flags, action.mode);

                if (opened == -1) {
                    if (request->failure)
                        *request->failure = { SpawnStep::Open, action.fds[0] };
                    return childFailed();
                }

                // open() lands on the target itself when that slot is free.
                if (opened != action.fds[0]) {
                    if (dup2(opened, action.fds[0]) == -1) {
                        close(opened);
                        return childFailed();
                    }
                    if (close(opened)) {
                        return childFailed();
                    }
                }

                current_max_fd = std::max(current_max_fd, action.fds[0]);
                break;
            }
            default: {
                __builtin_unreachable();
                break;
            }
            }
        }

        // libuv order: setgroups (best-effort) -> setgid -> setuid, just before exec.
        // Linux MUST use raw syscalls here: this is a vfork child sharing the parent's
        // memory, and glibc's set*id wrappers broadcast SIGSETXID to every (parent) thread.
        if (request->set_uid || request->set_gid) {
            int savedErrno = errno;
#if OS(LINUX)
            (void)syscall(SYS_setgroups, 0, (const gid_t*)NULL);
#else
            (void)setgroups(0, NULL);
#endif
            errno = savedErrno;
        }

#if OS(LINUX)
        if (request->set_gid && syscall(SYS_setgid, (gid_t)request->gid) != 0) {
            return childFailed();
        }
        if (request->set_uid && syscall(SYS_setuid, (uid_t)request->uid) != 0) {
            return childFailed();
        }
        // The kernel clears PR_SET_PDEATHSIG when the effective uid/gid changes
        // (prctl(2)), so re-arm it after dropping credentials.
        if (request->linux_pdeathsig != 0 && (request->set_uid || request->set_gid)) {
            prctl(PR_SET_PDEATHSIG, request->linux_pdeathsig, 0, 0, 0);
        }
#else
        if (request->set_gid && setgid((gid_t)request->gid) != 0) {
            return childFailed();
        }
        if (request->set_uid && setuid((uid_t)request->uid) != 0) {
            return childFailed();
        }
#endif

        if (!envp)
            envp = environ;

        // Close all fds > current_max_fd, preferring cloexec if available
        closeRangeOrLoop(current_max_fd + 1, INT_MAX, true);

        // The caller's mask may block SIGSYS, so apply it after close_range().
        sigprocmask(SIG_SETMASK, &childmask, 0);
#if OS(LINUX)
        sigaction(SIGSYS, &sa, 0);
#endif
        if (execve(path, argv, envp) == -1) {
            return childFailed();
        }
        rawExit(127);

        // should never be reached.
        return -1;
    };

#if OS(LINUX)
    if (request->cgroup_fd >= 0 && clone3Unavailable.load(std::memory_order_relaxed)) {
        join_cgroup_in_child = true;
    } else if (request->cgroup_fd >= 0) {
        // cgroup v2: the child is created inside the cgroup. Migrating it after
        // the fact (writing cgroup.procs) takes cgroup_threadgroup_rwsem for
        // write — an RCU grace period on >= 6.0 kernels — with this thread
        // parked in vfork for the duration.
        bun_clone_args args = {};
        args.flags = CLONE_VM | CLONE_VFORK | CLONE_INTO_CGROUP;
        args.exit_signal = SIGCHLD;
        args.cgroup = static_cast<uint64_t>(request->cgroup_fd);
        long rc = bun_clone3_vfork(&args, sizeof(args), cloneTrampoline<decltype(startChild)>, (void*)&startChild);
        if (rc >= 0) {
#if __has_feature(address_sanitizer)
            if (__asan_handle_vfork) {
                void* sp;
#if CPU(X86_64)
                asm volatile("movq %%rsp, %0" : "=r"(sp));
#else
                asm volatile("mov %0, sp" : "=r"(sp));
#endif
                __asan_handle_vfork(sp);
            }
#endif
            child = static_cast<pid_t>(rc);
        } else if (rc == -ENOSYS || rc == -EBADF || rc == -EINVAL || rc == -E2BIG || rc == -EOPNOTSUPP || rc == -EPERM) {
            // No clone3 (old kernel / seccomp), or not a cgroup2 directory.
            if (rc == -ENOSYS) {
                clone3Unavailable.store(true, std::memory_order_relaxed);
            }
            join_cgroup_in_child = true;
        } else {
            // EBUSY (subtree_control set), EACCES (delegation), ENOENT
            // (rmdir'd), EAGAIN (pids.max) ... — all about the destination.
            errno = static_cast<int>(-rc);
            cgroup_failed = true;
            if (request->failure)
                request->failure->step = SpawnStep::Cgroup;
        }
    }
    // Otherwise vfork(): the parent is suspended until the child calls exec
    // or _exit, so exec failure is visible via child_errno without the
    // self-pipe trick. POSIX restricts vfork children to _exit()/exec*(), but
    // Linux permits the setup we need (setsid, ioctl, dup2, ...) before exec.
    if (child == -1 && !cgroup_failed) {
        child = vfork();
        if (child == 0) {
            return startChild();
        }
    }
#else
    // On macOS, we must use fork() because vfork() is more strictly enforced.
    // This code path should only be used for PTY spawns on macOS.
#if OS(DARWIN)
    // The child needs no JavaScript object, and macOS would take no page of a cage back that was part of a fork.
    Bun::setCellCageIsInherited(false);
#endif
    child = fork();
#if OS(DARWIN)
    if (child != 0)
        Bun::setCellCageIsInherited(true);
#endif
    if (child == 0) {
        // Close read end in child
        close(errpipe[0]);
        return startChild();
    }
#endif

#if OS(DARWIN) || OS(FREEBSD)
    // macOS fork() path: use self-pipe trick to detect exec failure
    // Parent: close write end
    close(errpipe[1]);

    if (child != -1) {
        // Try to read error from child. The pipe read end is blocking.
        // - If exec succeeds: write end closes due to O_CLOEXEC, read() returns 0
        // - If exec fails: child writes errno and the failed step, then exits, read() returns sizeof(ChildError)
        ChildError child_error = {};
        ssize_t n;

        // Retry read on EINTR - signals are blocked but some may still interrupt
        do {
            n = read(errpipe[0], &child_error, sizeof(child_error));
        } while (n == -1 && errno == EINTR);

        close(errpipe[0]);

        if (n == sizeof(child_error)) {
            // Child failed to exec - it wrote errno and exited
            // Reap the zombie child process
            waitpid(child, NULL, 0);
            res = child_error.err;
            if (request->failure)
                *request->failure = child_error.failure;
        } else if (n == 0) {
            // Exec succeeded (pipe closed with no data written)
            // Don't wait - the child is now running as a new process
            res = 0;
            if (pid) {
                *pid = child;
            }
        } else {
            // read() failed or partial read - something went wrong
            // Reap child and report error
            waitpid(child, NULL, 0);
            res = (n == -1) ? errno : EIO;
        }
    } else {
        // fork() failed
        close(errpipe[0]);
        res = errno;
    }
#else
    // Linux vfork() path: parent resumes after child calls exec or _exit
    // We can detect exec failure via the volatile child_errno variable
    if (child != -1) {
        if (child_errno != 0) {
            // Child failed to exec - it set child_errno and called _exit()
            // Reap the zombie child process
            wait4(child, NULL, 0, NULL);
            res = child_errno;
        } else {
            // Exec succeeded
            res = 0;
            if (pid) {
                *pid = child;
            }
        }
    } else {
        // vfork() failed
        res = errno;
    }

    // PR_SET_DUMPABLE only accepts SUID_DUMP_DISABLE (0) / SUID_DUMP_USER (1);
    // a saved value of 2 (suid_dumpable=2) means it was already the reset value.
    if (saved_dumpable == 0 || saved_dumpable == 1) {
        (void)prctl(PR_SET_DUMPABLE, saved_dumpable, 0, 0, 0);
    }
#endif

    sigprocmask(SIG_SETMASK, &oldmask, 0);
#if !OS(ANDROID)
    pthread_setcancelstate(cs, 0);
#else
    (void)cs;
#endif

    return res;
}

#endif
