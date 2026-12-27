// A worker is a process, since an image has its heap at a fixed address. The program clones itself before it has set anything up.
// That copy, the zygote, is cloned in turn for each worker, which then starts as the program did. All have one working directory.
// The zygote waits for the workers, tells their parents, and ends with the program.
#pragma once

#include "StaticMailboxes.h"

#include <sys/prctl.h>
#include <sys/wait.h>

extern "C" {
void Bun__atexit(void (*)(void));
extern int32_t bun_stdio_tty[3];
void bun_restore_stdio();
ssize_t bun_close_range(unsigned first, unsigned last, unsigned flags);
}

namespace Bun::StaticTier::Natives::Threads {

static pid_t ownPid() { return syscall(SYS_getpid); }
static bool isFirstThread() { return syscall(SYS_gettid) == self->pid; }

static void handle(int number, void (*handler)(int, siginfo_t*, void*), struct sigaction* earlier = nullptr)
{
    struct sigaction action {};
    action.sa_sigaction = handler, action.sa_flags = SA_SIGINFO | SA_ONSTACK | SA_RESTART;
    sigaction(number, &action, earlier);
}

// The number that follows the label in a file of /proc. This may run in a signal handler.
static std::optional<uint64_t> statusOf(pid_t pid, const char* label, int base = 10)
{
    char path[32] = "/proc/", text[4096];
    strcpy(std::to_chars(path + strlen(path), path + 20, pid).ptr, "/status");
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return std::nullopt;
    text[std::max<ssize_t>(read(fd, text, sizeof text - 1), 0)] = 0;
    close(fd);
    const char* found = strstr(text, label);
    return found ? std::optional<uint64_t>(strtoull(found + strlen(label), nullptr, base)) : std::nullopt;
}

// Cloning

// Where libc has the id of the thread. Only its fork() would renew that, and that shares nothing.
static volatile pid_t* findCachedId()
{
    auto clock = [] {
        clockid_t id = 0;
        return pthread_getcpuclockid(pthread_self(), &id), id;
    };
    const clockid_t before = clock();
    const pid_t id = ownPid();
    for (auto& word : std::span(reinterpret_cast<volatile pid_t*>(pthread_self()), 256)) {
        if (word != id)
            continue;
        word = id + 1;
        bool isThere = clock() != before;
        word = id;
        if (isThere)
            return &word;
    }
    return nullptr;
}

static pid_t cloneProcess(int flags)
{
    static auto* cachedId = findCachedId();
    pid_t parent = ownPid(), child = cachedId ? syscall(SYS_clone, CLONE_FS | flags, 0ul, 0ul, 0ul, 0ul) : -1;
    if (child)
        return child;
    *cachedId = ownPid();
    // Before 2.25, glibc has the id of the process next to it.
    if (cachedId[1] == parent)
        cachedId[1] = *cachedId;
    if (prctl(PR_SET_PDEATHSIG, SIGKILL) || getppid() != parent)
        _exit(70);
    return 0;
}

// The zygote

// Only the zygote removes one, so it needs the lock for no longer than a step.
static void eachWorker(auto visit)
{
    auto after = [](Thread* thread) {
        Locked locked(shared->workers.lock);
        return thread ? thread->next : shared->workers.first;
    };
    // A new worker leaves the loop.
    for (Thread *thread = after(nullptr), *next; thread && !self; thread = next)
        next = after(thread), visit(*thread);
}

[[noreturn]] static void endZygote()
{
    // A worker that has crashed may have any lock.
    for (auto* thread = shared->workers.first; thread; thread = thread->next) {
        if (thread->pid)
            kill(thread->pid, SIGKILL);
    }
    while (wait(nullptr) > 0) {
    }
    _exit(0);
}

static double microseconds(timeval time) { return time.tv_sec * 1e6 + time.tv_usec; }

static void reap(const siginfo_t& info)
{
    auto* thread = shared->workers.first;
    while (thread->pid != info.si_pid)
        thread = thread->next;
    if (!thread->hasFinished || info.si_code != CLD_EXITED) {
        shared->fatalStatus = info.si_code == CLD_EXITED ? W_EXITCODE(info.si_status, 0) : info.si_status;
        endZygote();
    }
    // Another process may get its number once it has been waited for.
    while (thread->ringers)
        usleep(50);
    thread->control->pipe->exitCode = info.si_status, thread->isGone = true;
    Locked locked(shared->workers.lock);
    rusage usage {};
    wait4(thread->pid.exchange(0), nullptr, 0, &usage);
    shared->pastTimes[0] += microseconds(usage.ru_utime), shared->pastTimes[1] += microseconds(usage.ru_stime);
}

// Its parent hears of its end once its own workers are gone too. Returns whether it is time for that.
static bool forget(Thread& thread)
{
    bool hasWorkers = false;
    eachWorker([&](Thread& other) { hasWorkers |= other.parent == &thread; });
    if (hasWorkers)
        return false;
    {
        Locked locked(shared->workers.lock);
        shared->workers.remove(&thread), shared->workerCount--;
    }
    if (thread.notices)
        deallocate(thread.notices);
    Busy busy;
    return discard(closeOnly(*thread.control, Closed::ByRequest)), deallocate(&thread), true;
}

// Only returns in a new worker.
static void runZygote()
{
    // That discards one that is pending.
    signal(SIGCHLD, SIG_DFL), kill(ownPid(), SIGCHLD);
    sigset_t news;
    sigemptyset(&news), sigaddset(&news, SIGCHLD);
    for (self = nullptr;;) {
        const timespec pause { 0, 500'000'000 };
        if (sigtimedwait(&news, nullptr, shared->isTrimDue ? &pause : nullptr) < 0 && shared->isTrimDue.exchange(false)) {
            shared->arena.trim();
            if (shared->arena.isWasteful())
                shared->isTrimDue = true;
        }
        if (shared->isEnding)
            endZygote();
        for (siginfo_t info; info.si_pid = 0, !waitid(P_ALL, 0, &info, WEXITED | WNOHANG | WNOWAIT) && info.si_pid;)
            reap(info);
        eachWorker([](Thread& thread) {
            auto& pipe = *thread.control->pipe;
            if (thread.isGone)
                return;
            if (thread.parent->isGone)
                pipe.shouldStop = true;
            if (std::exchange(thread.wasTried, true)) {
                if (pipe.shouldStop && !std::exchange(thread.wasSignalled, true))
                    syscall(SYS_tgkill, thread.pid.load(), thread.pid.load(), ownSignal);
            } else if (pipe.shouldStop)
                thread.isGone = true;
            else if (pid_t pid = cloneProcess(SIGCHLD); pid < 0)
                thread.isGone = true, pipe.ending = Pipe::FailedToStart;
            else if (thread.pid = pid ?: ownPid(); !pid)
                self = &thread;
        });
        if (self)
            return;
        for (bool goesOn = true; std::exchange(goesOn, false);)
            eachWorker([&](Thread& thread) { goesOn |= thread.isGone && forget(thread); });
    }
}

// Those that the program has inherited, by their inodes. It may have been told their paths in /dev/fd.
constexpr int firstOwnDescriptor = 128;
static std::array<uint32_t, firstOwnDescriptor> inherited;

static uint32_t fingerprintOf(int fd)
{
    // Not fstat, which old versions of glibc lack.
    struct stat info;
    return syscall(SYS_fstat, fd, &info) ? 0 : static_cast<uint32_t>(info.st_ino + 0x9e3779b1 * info.st_dev) << 1 | 1;
}

static void noteInherited()
{
    pollfd all[firstOwnDescriptor];
    for (int fd = 0; fd < firstOwnDescriptor; fd++)
        all[fd] = { fd > STDERR_FILENO ? fd : -1, 0, 0 };
    if (poll(all, firstOwnDescriptor, 0) < 0)
        return;
    for (auto& one : all) {
        if (one.fd >= 0 && !(one.revents & POLLNVAL))
            inherited[one.fd] = fingerprintOf(one.fd);
    }
}

// Leaves only its path, which does not keep a pipe open.
static bool keepPathOf(int fd)
{
    if (!inherited[fd] || inherited[fd] != fingerprintOf(fd))
        return false;
    char path[32] = "/proc/self/fd/";
    std::to_chars(path + strlen(path), std::end(path), fd);
    int other = open(path, O_PATH | O_CLOEXEC);
    return other >= 0 && (dup3(other, fd, O_CLOEXEC), close(other), true);
}

// A new worker only keeps stdio. Its own descriptors get high numbers, so that to use one of the main thread's by mistake is likely to fail.
static void dropDescriptors()
{
    int first = STDERR_FILENO + 1;
    for (int fd = first; fd < firstOwnDescriptor; fd++) {
        if (!keepPathOf(fd))
            continue;
        while (first++ < fd)
            close(first - 1);
    }
    if (rlimit limit; bun_close_range(first, ~0u, 0) && !getrlimit(RLIMIT_NOFILE, &limit)) {
        for (int fd = statusOf(ownPid(), "\nFDSize:").value_or(std::min<rlim_t>(limit.rlim_max, 1 << 16)); fd >= first; fd--)
            close(fd);
    }
    if (rlimit limit; !getrlimit(RLIMIT_NOFILE, &limit) && limit.rlim_max > 1024) {
        // A link cannot be opened again by way of /dev/fd.
        int link = open("/proc/self", O_PATH | O_NOFOLLOW | O_CLOEXEC);
        for (int fd = aboveStdio(link < 0 ? open("/dev/null", O_PATH | O_CLOEXEC) : link); fd >= 0 && fd < firstOwnDescriptor - 1;)
            fd = fcntl(fd, F_DUPFD_CLOEXEC, fd);
    }
}

// The main thread

static void dieOf(int number)
{
    sigset_t one;
    sigemptyset(&one), sigaddset(&one, number);
    Bun::setDefaultSignalAction(number), signal(number, SIG_DFL), pthread_sigmask(SIG_UNBLOCK, &one, nullptr), raise(number);
}

// Whatever kills a thread kills the process.
static void hearOfZygote(int, siginfo_t* info, void*)
{
    int status = SIGKILL;
    if (info->si_pid != shared->zygotePid)
        return dieOf(ownSignal);
    if (shared->isEnding)
        return;
    waitpid(shared->zygotePid, &status, __WALL);
    status = shared->fatalStatus.value_or(status);
    bun_restore_stdio();
    if (WIFSIGNALED(status))
        dieOf(WTERMSIG(status));
    _exit(WIFSIGNALED(status) ? 128 + WTERMSIG(status) : WEXITSTATUS(status));
}

// The engine runs the workers if this does not succeed. It comes before the initializers, and allocates nothing.
NEVER_INLINE void startZygote()
{
    if (const char* wanted = getenv("BUN_STATIC_WORKERS"); (wanted && !strcmp(wanted, "engine")) || static_cast<size_t>(getpagesize()) > unitSize)
        return;
    // The addresses are needed for other things.
    if (rlimit limit; getrlimit(RLIMIT_AS, &limit) || limit.rlim_cur < 16 * Arena::size)
        return;
    // Those signals stop a worker.
    if (rlimit limit; getrlimit(RLIMIT_SIGPENDING, &limit) || limit.rlim_cur < 256)
        return;
    if (int number; prctl(PR_GET_PDEATHSIG, &number))
        return;
    void* room = mmap(nullptr, Arena::size, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (room == MAP_FAILED)
        return;
    madvise(room, Arena::size, MADV_DONTDUMP), madvise(room, Arena::size, MADV_NOHUGEPAGE);
    // An emulator may be unable to map it twice.
    void* twice = mremap(room, 0, unitSize, MREMAP_MAYMOVE);
    if (twice == MAP_FAILED)
        return (void)munmap(room, Arena::size);
    munmap(twice, unitSize);
    shared = static_cast<Shared*>(room);
    self = new (&shared->main) Thread {};
    self->pid = shared->mainPid = ownPid();
    sigset_t all, before;
    sigfillset(&all), sigprocmask(SIG_SETMASK, &all, &before);
    // As bun_initialize_process() will. To enlarge a table that is shared takes milliseconds.
    if (int fd = fcntl(STDIN_FILENO, F_DUPFD_CLOEXEC, 1023); fd >= 0)
        close(fd);
    noteInherited();
    // With descriptors of its own, it would keep open what the program closes.
    pid_t zygote = cloneProcess(CLONE_FILES | ownSignal);
    hasZygote = zygote >= 0;
    if (!zygote) {
        runZygote();
        // That unit is the zygote's.
        forOthers = {};
        pidOfProgram = shared->mainPid, findParentOfProgram = parentOfProgram, Memory::workerCount = &shared->workerCount;
        // The channel to the parent process is the main thread's.
        unsetenv("NODE_CHANNEL_FD"), unsetenv("NODE_UNIQUE_ID");
        return dropDescriptors();
    }
    if (zygote < 0)
        munmap(std::exchange(shared, nullptr), Arena::size), self = nullptr;
    else {
        shared->zygotePid = zygote, endZygoteAndWorkers = finish;
        handle(ownSignal, hearOfZygote), handle(bellSignal, hearBell), sigdelset(&before, ownSignal), sigdelset(&before, bellSignal);
    }
    sigprocmask(SIG_SETMASK, &before, nullptr);
}

pid_t parentOfProgram() { return pidOfProgram ? statusOf(pidOfProgram, "\nPPid:").value_or(shared->firstParentPid) : getppid(); }

static bool isDefaultInProgram(int number)
{
    return !((statusOf(pidOfProgram, "\nSigCgt:", 16).value_or(0) | statusOf(pidOfProgram, "\nSigIgn:", 16).value_or(0)) >> (number - 1) & 1);
}

// Workers

// A thread would not get back from the call that kills its process.
void awaitSignalOfProgram(int number)
{
    bool isHarmless = number == SIGCHLD || number == SIGURG || number == SIGWINCH || (number >= SIGCONT && number <= SIGTTOU);
    if (pidOfProgram > 1 && !isHarmless && isDefaultInProgram(number))
        usleep(100'000);
}

static void stopWithProgram(int number, siginfo_t*, void*)
{
    int saved = errno;
    if (isDefaultInProgram(number))
        dieOf(number), handle(number, stopWithProgram);
    errno = saved;
}

// Between the start of its code and that of its end.
static std::atomic<bool> isStoppable;

void finish()
{
    if (!self || (pidOfProgram ? !isFirstThread() : ownPid() != self->pid) || self->hasFinished)
        return;
    isStoppable = false;
    if (pidOfProgram) {
        Loop::awaitFileJobs(), closeEverything();
        // The modes of the terminal are the main thread's to restore.
        std::ranges::fill(bun_stdio_tty, 0);
    } else {
        // The descriptors are open for as long as any of them lives, and their time only counts if they are waited for.
        shared->isEnding = true, wakeZygote(), kill(shared->zygotePid, SIGCONT);
        checked([] { return waitpid(shared->zygotePid, nullptr, __WALL); });
    }
    self->hasFinished = true;
}

[[noreturn]] static void endAtOnce(Pipe::Ending ending)
{
    isStoppable = false, self->control->pipe->ending = ending;
    closeEverything(), self->hasFinished = true;
    _exit(0);
}

void beforeDying(const char* message)
{
    if (!pidOfProgram)
        finish();
    else if (std::string_view(message).starts_with("out of memory") && isFirstThread() && !Busy::depth)
        endAtOnce(Pipe::OutOfMemory);
}

// As in Bun, a native call runs to its end. The worker stops with the next instruction of the image, which is no longer executable.
static std::span<uint8_t> code;
static struct sigaction earlierFaultAction;

static void stopAtFault(int number, siginfo_t* info, void* context)
{
    if (isStopping && info->si_code == SEGV_ACCERR && static_cast<size_t>(static_cast<uint8_t*>(info->si_addr) - code.data()) < code.size()) {
        isStoppable = false, self->control->pipe->ending = Pipe::Stopped;
        Processes::finish(), finish(), _exit(0);
    }
    if (earlierFaultAction.sa_flags & SA_RESETHAND || !(earlierFaultAction.sa_flags & SA_SIGINFO))
        signal(number, SIG_DFL);
    earlierFaultAction.sa_flags& SA_SIGINFO ? earlierFaultAction.sa_sigaction(number, info, context) : (void)raise(number);
}

static void stopSoon(int, siginfo_t* info, void*)
{
    if (!isStoppable || !self->control->pipe->shouldStop)
        return;
    // The engine, a pattern or WebAssembly may never get back to the image.
    if (info->si_code == SI_TIMER && !Busy::depth)
        endAtOnce(Pipe::Stopped);
    if (isStopping.exchange(true))
        return;
    int saved = errno, timer;
    mprotect(code.data(), code.size(), PROT_READ), hearBell(0, nullptr, nullptr);
    // It may be about to wait, and have seen that it is not stopping.
    if (blockingWaiter)
        blockingWaiter->wakes++;
    sigevent event {};
    event.sigev_notify = SIGEV_THREAD_ID, event.sigev_signo = ownSignal, event._sigev_un._tid = self->pid;
    // That of this thread in user mode.
    constexpr clockid_t clock = ~0 * 8 | 5;
    const itimerspec times { { 0, 10'000'000 }, { 0, 20'000'000 } };
    if (!syscall(SYS_timer_create, clock, &event, &timer))
        syscall(SYS_timer_settime, timer, 0, &times, nullptr);
    errno = saved;
}

void afterCodeWasReplaced()
{
    if (isStopping)
        mprotect(code.data(), code.size(), PROT_READ);
}

void start(std::span<uint8_t> codeOfImage)
{
    if (!self)
        return;
    // Either tier may end the process.
    Bun__atexit(finish);
    if (!pidOfProgram)
        return;
    code = codeOfImage;
    Processes::shareDirectory();
    // These are for the main thread, even if they are sent to its group, or to all that has its name.
    for (int number : { SIGHUP, SIGINT, SIGQUIT, SIGUSR1, SIGUSR2, SIGALRM, SIGTERM, SIGSTKFLT, SIGVTALRM, SIGPROF, SIGIO })
        signal(number, SIG_IGN);
    for (int number : { SIGTSTP, SIGTTIN, SIGTTOU })
        handle(number, stopWithProgram);
    handle(SIGSEGV, stopAtFault, &earlierFaultAction), handle(ownSignal, stopSoon), handle(bellSignal, hearBell);
    sigset_t none;
    sigemptyset(&none), pthread_sigmask(SIG_SETMASK, &none, nullptr);
}

// For JavaScript

// As "Role" in mailbox.js.
static int threadRole() { return !self ? 0 : !pidOfProgram ? 1
                                                           : 2; }

static uint32_t newThreadId() { return ++shared->lastThreadId; }

// Returns the handle of its control pipe, which has the draft as its first message and is closed when the worker is gone.
static uint32_t startWorker()
{
    auto* pipe = newPipe();
    uint32_t handle = newHandle({ Held::Port, &pipe->ends[0] });
    sendDraft(handle);
    Processes::shareDirectory();
    auto* thread = make<Thread>();
    thread->parent = self, thread->control = &pipe->ends[1];
    if (!pidOfProgram)
        shared->firstParentPid = getppid();
    {
        Locked locked(shared->workers.lock);
        shared->workers.append(thread), shared->workerCount++;
    }
    Memory::workerCount = &shared->workerCount;
    return wakeZygote(), handle;
}

static void stopWorker(uint32_t handle)
{
    if (auto* end = endOf(handle))
        end->pipe->shouldStop = true, wakeZygote();
}

static List endingOfWorker(uint32_t handle)
{
    auto* end = endOf(handle);
    return { end ? std::to_underlying(end->pipe->ending) : 0, end ? end->pipe->exitCode : 0 };
}

// Returns the handle of the control pipe.
static uint32_t beginWorker()
{
    if (!pidOfProgram)
        return 0;
    isStoppable = true;
    if (noticeDescriptor() < 0)
        endAtOnce(Pipe::FailedToStart);
    if (self->control->pipe->shouldStop)
        endAtOnce(Pipe::Exited);
    return newHandle({ Held::Control, self->control });
}

// It is ending by itself.
static void refuseToStop() { isStoppable = false; }

// What the kernel would say of a process with threads.
void addUsageOfOthers(double& user, double& system)
{
    if (!self || !shared->lastThreadId)
        return;
    Busy busy;
    Locked locked(shared->workers.lock);
    user += shared->pastTimes[0], system += shared->pastTimes[1];
    auto add = [&](Thread& thread) {
        // All of its ticks, those in user mode, and the exact time.
        double times[3] {};
        for (int kind = 0; kind < 3 && thread.pid && &thread != self; kind++) {
            if (timespec time; !clock_gettime(~thread.pid * 8 | kind, &time))
                times[kind] = time.tv_sec * 1e6 + time.tv_nsec / 1000;
        }
        double inUserMode = times[0] ? floor(times[2] * std::min(times[1] / times[0], 1.0)) : times[2];
        user += inUserMode, system += times[2] - inUserMode;
    };
    add(shared->main);
    for (auto* thread = shared->workers.first; thread; thread = thread->next)
        add(*thread);
    user = shared->toldTimes[0] = std::max(user, shared->toldTimes[0]);
    system = shared->toldTimes[1] = std::max(system, shared->toldTimes[1]);
}

size_t memoryOfOthers()
{
    if (!self)
        return 0;
    Vector<pid_t> pids { shared->mainPid };
    {
        Busy busy;
        Locked locked(shared->workers.lock);
        for (auto* thread = shared->workers.first; thread; thread = thread->next)
            pids.append(thread->pid);
    }
    size_t sum = 0;
    for (pid_t pid : pids)
        sum += pid && pid != self->pid ? statusOf(pid, "\nRssAnon:").value_or(0) << 10 : 0;
    return sum;
}

} // namespace Bun::StaticTier::Natives::Threads
