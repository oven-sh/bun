// Speaks Fuzzilli's REPRL protocol. serve() only returns in a child, so that all programs start from the same state.
#define _GNU_SOURCE
#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <ftw.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <poll.h>
#include <sched.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { controlIn = 100, controlOut, dataIn, dataOut, channelSize = 16 << 20 };
enum { tooSlow = 250, blocked, tooBig };

static void call(const char* name)
{
    void (*function)(void) = dlsym(RTLD_DEFAULT, name);
    if (function)
        function();
}

static void limit(int resource, rlim_t value) { setrlimit(resource, &(struct rlimit) { value, value }); }

// No other processes, whose memory nobody would watch, and no signals to the server.
static void confine(void)
{
#define LOAD(field) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, field))
#define ALLOW BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)
#define FAIL(error) BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | error)
#define DENY(name, error) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##name, 0, 1), FAIL(error)
#define REQUIRE(name, test, value) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##name, 0, 4), LOAD(args[0]), BPF_JUMP(BPF_JMP | test | BPF_K, value, 0, 1), ALLOW, FAIL(EPERM)
    struct sock_filter filter[] = {
        LOAD(nr),
#ifdef SYS_fork
        DENY(fork, EPERM), DENY(vfork, EPERM),
#endif
        DENY(clone3, ENOSYS), DENY(execve, EPERM), DENY(execveat, EPERM), DENY(ptrace, EPERM), DENY(pidfd_open, EPERM), DENY(process_vm_writev, EPERM), DENY(unshare, EPERM),
        DENY(setpriority, EPERM), DENY(sched_setaffinity, EPERM), DENY(sched_setscheduler, EPERM), DENY(sethostname, EPERM),
        REQUIRE(clone, BPF_JSET, CLONE_THREAD), REQUIRE(kill, BPF_JEQ, getpid()), REQUIRE(tgkill, BPF_JEQ, getpid()), REQUIRE(prlimit64, BPF_JEQ, 0),
        ALLOW,
    };
    prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &(struct sock_fprog) { sizeof(filter) / sizeof(*filter), filter });
}

static long milliseconds(clockid_t clock)
{
    struct timespec time = { 0 };
    clock_gettime(clock, &time);
    return time.tv_sec * 1000 + time.tv_nsec / 1000000;
}

// Returns the state.
static char inspect(pid_t pid, long* megabytes)
{
    char text[600];
    snprintf(text, sizeof(text), "/proc/%d/stat", pid);
    int file = open(text, O_RDONLY);
    ssize_t size = read(file, text, sizeof(text) - 1);
    close(file);
    text[size > 0 ? size : 0] = 0;
    char *rest = strrchr(text, ')'), state = 'R';
    if (rest)
        sscanf(rest, ") %c %*d %*d %*d %*d %*d %*u %*u %*u %*u %*u %*u %*u %*d %*d %*d %*d %*d %*d %*u %*u %ld", &state, megabytes), *megabytes >>= 8;
    return state;
}

static int await(pid_t pid, long maxMilliseconds, long maxMegabytes, struct rusage* usage)
{
    struct pollfd ended = { syscall(SYS_pidfd_open, pid, 0), POLLIN };
    clockid_t clock;
    clock_getcpuclockid(pid, &clock);
    int verdict = 0, status, idle = 0;
    for (long last = -1, rounds = 0; !verdict && poll(&ended, 1, 10) < 1; ++rounds) {
        long used = milliseconds(clock), megabytes = 0;
        char state = inspect(pid, &megabytes);
        idle = used == last && state == 'S' ? idle + 1 : 0, last = used;
        verdict = used > maxMilliseconds ? tooSlow : megabytes > maxMegabytes ? tooBig : idle > 15 || rounds > maxMilliseconds ? blocked : 0;
    }
    close(ended.fd);
    kill(pid, SIGKILL);
    wait4(pid, &status, 0, usage);
    return verdict ? verdict << 8 : WIFEXITED(status) ? WEXITSTATUS(status) << 8 : WTERMSIG(status);
}

static int unlock(const char* path, const struct stat* status, int kind, struct FTW* place) { return kind == FTW_D || kind == FTW_DNR ? chmod(path, 0700) * 0 : 0; }
static int discard(const char* path, const struct stat* status, int kind, struct FTW* place) { return place->level ? remove(path) * 0 : 0; }

static void closeBitmap(void)
{
    DIR* files = opendir("/proc/self/fd");
    for (struct dirent* entry; (entry = readdir(files));) {
        char target[100] = { 0 };
        if (readlinkat(dirfd(files), entry->d_name, target, sizeof(target) - 1) > 0 && !strncmp(target, "/dev/shm/", 9))
            close(atoi(entry->d_name));
    }
    closedir(files);
}

const char* serve(long maxMilliseconds, long maxMegabytes, int limitsAddressSpace)
{
    if (getpid() != 1)
        fprintf(stderr, "Not in a jail\n"), _exit(99);
    char* script = mmap(0, channelSize, PROT_READ, MAP_SHARED, dataIn, 0);
    char command[4];
    closeBitmap();
    call("PyOS_BeforeFork");
    call("_Py_ResetCoverage");
    if (write(controlOut, "HELO", 4) != 4 || read(controlIn, command, 4) != 4)
        _exit(98);
    struct stat clean, now;
    stat("/tmp", &clean);
    for (uint64_t size; read(controlIn, command, 4) == 4 && read(controlIn, &size, 8) == 8;) {
        pid_t pid = fork();
        if (!pid) {
            close(controlIn), close(controlOut), close(dataIn);
            limit(RLIMIT_FSIZE, 1 << 20), limit(RLIMIT_NPROC, 200), limit(RLIMIT_NOFILE, 200);
            if (limitsAddressSpace)
                limit(RLIMIT_AS, maxMegabytes << 20);
            confine();
            call("PyOS_AfterFork_Child");
            return strndup(script, size);
        }
        struct rusage usage;
        int status = await(pid, maxMilliseconds, maxMegabytes, &usage);
        for (int file = 1; file <= dataOut; file = file == 2 ? dataOut : file + 1)
            ftruncate(file, channelSize), fcntl(file, F_SETFL, 0);
        dprintf(dataOut, "\n%ld", (usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) * 1000000 + usage.ru_utime.tv_usec + usage.ru_stime.tv_usec);
        if (stat("/tmp", &now), memcmp(&now.st_ctim, &clean.st_ctim, sizeof(now.st_ctim)))
            nftw("/tmp", unlock, 20, FTW_PHYS), nftw("/tmp", discard, 20, FTW_DEPTH | FTW_PHYS), stat("/tmp", &clean);
        if (write(controlOut, &status, 4) != 4)
            break;
    }
    _exit(0);
}
