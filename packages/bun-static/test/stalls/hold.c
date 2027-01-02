// hold <n> <command>: stands for a disk that hangs. After "/hold/start", the first n calls on files below "slow" wait for "/hold/end", and no signal interrupts them.
// The command says those by looking at such a path. "/hold/all" exists while they all wait. None of those files is in the kernel's cache of names.
// Unless BUN_STATIC_TRUST_SECCOMP is set, the calls that Bun does not need end the command. With WITHOUT_STATX, so does that.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <unistd.h>

#define OPENAT2 437
#define CACHESTAT 451
static const int unneeded[] = { OPENAT2, CACHESTAT, SYS_sched_setaffinity, SYS_statx };
static const int calls[] = {
#ifdef SYS_open
    SYS_open, SYS_stat, SYS_lstat, SYS_access, SYS_mkdir, SYS_rmdir, SYS_unlink, SYS_rename, SYS_readlink, SYS_chmod, SYS_symlink, SYS_link,
#endif
#ifdef SYS_faccessat2
    SYS_faccessat2,
#endif
    SYS_openat, SYS_statx, SYS_newfstatat, SYS_faccessat, SYS_mkdirat, SYS_unlinkat, SYS_renameat, SYS_renameat2, SYS_readlinkat, SYS_fchmodat, SYS_symlinkat,
    SYS_linkat, SYS_truncate, SYS_read, SYS_pread64, SYS_preadv, SYS_write, SYS_writev, SYS_pwrite64, SYS_getdents64, SYS_ftruncate, SYS_close, OPENAT2
};
static _Atomic int listener = -1, child, wanted;

static void answer(__u64 id, int error, int flags) { ioctl(listener, SECCOMP_IOCTL_NOTIF_SEND, &(struct seccomp_notif_resp) { id, 0, -error, flags }); }
static void* supervise(void* unused)
{
    while (listener < 0)
        usleep(100);
    __u64 held[64];
    for (int left = 0, count = 0;;) {
        struct seccomp_notif call = { 0 };
        if (ioctl(listener, SECCOMP_IOCTL_NOTIF_RECV, &call))
            continue;
        char path[512] = "", link[64];
        __u64 first = call.data.args[0];
        if (first < 4096) {
            sprintf(link, "/proc/%d/fd/%d", call.pid, (int)first);
            (void)!readlink(link, path, sizeof path - 1);
        } else
            process_vm_readv(call.pid, &(struct iovec) { path, sizeof path - 1 }, 1, &(struct iovec) { (void*)call.data.args[(int)first == -100], sizeof path - 1 }, 1, 0);

        if (!strcmp(path, "/hold/start"))
            left = wanted, alarm(20);
        if (!strcmp(path, "/hold/end")) {
            for (left = 0, alarm(0); count;)
                answer(held[--count], 0, SECCOMP_USER_NOTIF_FLAG_CONTINUE);
        }
        if (!strncmp(path, "/hold/", 6))
            answer(call.id, count == wanted ? 0 : ENOENT, 0);
        else if (call.data.nr == OPENAT2 && strstr(path, "slow/"))
            answer(call.id, EAGAIN, 0);
        else if (left && strstr(path, "slow/"))
            held[count++] = call.id, left--;
        else
            answer(call.id, 0, SECCOMP_USER_NOTIF_FLAG_CONTINUE);
    }
}
static void giveUp(int number) { kill(child, SIGKILL); }

int main(int count, char** arguments)
{
    enum { WAIT_KILLABLE_RECV = 32 };
    pthread_t thread;
    wanted = atoi(arguments[1]), signal(SIGALRM, giveUp);
    pthread_create(&thread, 0, supervise, 0);
    struct sock_filter code[128] = { BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0) };
    int length = 1, status;
    for (int n = getenv("BUN_STATIC_TRUST_SECCOMP") ? 0 : sizeof unneeded / sizeof *unneeded - !getenv("WITHOUT_STATX"); n; n--) {
        code[length++] = (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, unneeded[n - 1], 0, 1);
        code[length++] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS);
    }
    for (int n = sizeof calls / sizeof *calls; n; n--)
        code[length++] = (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, calls[n - 1], n, 0);
    code[length++] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW);
    code[length++] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_USER_NOTIF);
    prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
    listener = syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_NEW_LISTENER | WAIT_KILLABLE_RECV, &(struct sock_fprog) { length, code });
    if (listener < 0)
        return 126;
    if (!(child = fork()))
        prctl(PR_SET_PDEATHSIG, SIGKILL), execvp(arguments[2], arguments + 2), _exit(127);
    waitpid(child, &status, 0);
    _exit(WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status));
}
