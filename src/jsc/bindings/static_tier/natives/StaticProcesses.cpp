// For runtime/system/{process,facts,stdio,pipes,spawn}.js.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "BunProcess.h"
#include "BunSignalActions.h"
#include "BunTTYState.h"
#include "ZigGlobalObject.h"
#include <arpa/inet.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netpacket/packet.h>
#include <poll.h>
#include <pwd.h>
#include <sys/eventfd.h>
#include <termios.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysinfo.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <wtf/NumberOfCores.h>
#include <wtf/RAMSize.h>

namespace Bun::StaticTier::Natives::Processes {

static void (*flushSinks)();

struct SpawnRequest {
    const char *path, *cwd;
    const char *const *argv, *const *envp;
    int* stdio;
    size_t stdioCount;
    int64_t uid, gid;
    int cgroup;
    bool detached, cgroupFailed;
};
extern "C" {
int Bun__StaticTier__spawn(SpawnRequest*);
size_t Bun__StaticTier__which(const char* path, const char* cwd, const char* name, char* out);
const char* Bun__StaticTier__option(size_t);
uint64_t Bun__Os__getFreeMemory();
extern std::atomic<int> Bun__Process__directoryChanges;
void Bun__willSendSignalToSelf(int);
bool CrashHandler__isCrashSignal(int);
void bun_restore_stdio();
int uv_tty_reset_mode();
int getRSS(size_t*);
}

static char directory[PATH_MAX];
static bool mayEngineChangeDirectory, isDirectoryUnread;
static std::pair<dev_t, ino_t> notedIdentity;
static std::pair<dev_t, ino_t> identityOfDirectory()
{
    struct stat status {};
    fstatat(AT_FDCWD, "", &status, AT_EMPTY_PATH);
    return { status.st_dev, status.st_ino };
}
static void noteDirectory()
{
    if (mayEngineChangeDirectory)
        notedIdentity = identityOfDirectory();
    if (char found[PATH_MAX]; getcwd(found, sizeof found))
        memcpy(directory, found, strlen(found) + 1);
}
extern "C" const char* Bun__StaticTier__workingDirectory()
{
    if (mayEngineChangeDirectory && notedIdentity != identityOfDirectory())
        noteDirectory();
    return *directory ? directory : nullptr;
}

const char* directoryForProgram()
{
    if (char found[PATH_MAX]; isDirectoryUnread && !getcwd(found, sizeof found))
        return nullptr;
    if (std::exchange(isDirectoryUnread, false))
        noteDirectory();
    return Bun__StaticTier__workingDirectory();
}

// The engine cannot start without a few descriptors.
static int spareDescriptors[8];
// Those that the program has closed. Meanwhile they are taken, or the engine's event loop would get them.
static bool isStdioClosed[3];
void beforeEngine()
{
    mayEngineChangeDirectory = true;
    notedIdentity = identityOfDirectory();
    for (int fd : spareDescriptors)
        close(fd);
    for (int fd = 0; fd <= STDERR_FILENO; fd++)
        isStdioClosed[fd] = fcntl(fd, F_GETFD) < 0 && open("/dev/null", O_RDWR | O_CLOEXEC) == fd;
}
void afterEngineStarted()
{
    for (int fd = 0; fd <= STDERR_FILENO; fd++) {
        if (isStdioClosed[fd])
            close(fd);
    }
}

static int signalPipe();
void start()
{
    noteDirectory();
    // Away from the numbers that a parent passes.
    int model = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    for (int& fd : spareDescriptors) {
        if ((fd = fcntl(model, F_DUPFD_CLOEXEC, 56)) < 0)
            fd = fcntl(model, F_DUPFD_CLOEXEC, 24);
    }
    close(model);
    Loop::start();
    signalPipe();
    if (rlimit limit; !getrlimit(RLIMIT_NOFILE, &limit) && limit.rlim_cur < std::min<rlim_t>(limit.rlim_max, 1 << 20)) {
        limit.rlim_cur = std::min<rlim_t>(limit.rlim_max, 1 << 20);
        setrlimit(RLIMIT_NOFILE, &limit);
    }
}
void finish()
{
    if (flushSinks)
        flushSinks();
    if (closeDatabases)
        closeDatabases();
    uv_tty_reset_mode(), bun_restore_stdio();
}

// The process and the machine

static Value startupVariable(std::string name)
{
    for (char** it = startupEnvironment(); *it; it++) {
        if (**it == name[0] && !strncmp(*it, name.data(), name.size()) && (*it)[name.size()] == '=')
            return decode(*it + name.size() + 1);
    }
    return Value();
}
static List startupOptions()
{
    List words;
    while (const char* word = Bun__StaticTier__option(words.size()))
        words.push_back(decode(word));
    return words;
}

extern "C" void Bun__StaticTier__expectPreloads();
// The program promises to ask the engine about preloads before any of its own code runs.
static void expectPreloads()
{
    Bun__StaticTier__expectPreloads();
}
static String invokedName() { return decode(program_invocation_name); }
static String errnoDescription(int number) { return decode(strerror(number)); }
static int changeDirectory(std::string path)
{
    if (Argument call[] = { { 0, "chdir"_s, {} }, { 0, "."_s, {} }, {} }; Loop::readsMayWait())
        Loop::finishReadsBefore(call);
    return chdir(path.c_str()) ? -errno : (noteDirectory(), isDirectoryUnread = true, Bun__Process__directoryChanges++, 0);
}
static int directoryChanges() { return Bun__Process__directoryChanges; }
static int swapUmask(int mask) { return umask(mask); }
static int swapPriority(int pid, bool changes, int priority)
{
    // The kernel answers with 20 minus the priority.
    return checked([&] { return changes ? setpriority(PRIO_PROCESS, pid, priority) : syscall(SYS_getpriority, PRIO_PROCESS, pid); });
}
// As "Fact" in facts.js.
static double processFact(int which)
{
    size_t size = 0;
    struct sysinfo machine {};
    switch (which) {
    case 0:
        return geteuid();
    case 1:
        return getegid();
    case 2:
        return getRSS(&size), size;
    case 3:
        return heapSize();
    case 4:
        return WTF::ramSize();
    case 5:
        return Bun__Os__getFreeMemory();
    case 6:
        return WTF::numberOfProcessorCores();
    case 7:
        return sysconf(_SC_NPROCESSORS_ONLN);
    case 8:
        return sysinfo(&machine), static_cast<double>(machine.totalram) * machine.mem_unit;
    }
    return sysinfo(&machine), machine.uptime;
}
static List processGroups()
{
    std::vector<gid_t> groups(std::max(getgroups(0, nullptr), 1));
    groups.resize(std::max(getgroups(groups.size(), groups.data()), 0));
    return List(groups.begin(), groups.end());
}
static Value userEntry()
{
    passwd entry, *found = nullptr;
    std::vector<char> texts(4096);
    while (int error = getpwuid_r(geteuid(), &entry, texts.data(), texts.size(), &found)) {
        if (error == ERANGE)
            texts.resize(2 * texts.size());
        else if (error != EINTR)
            return {};
    }
    auto text = [](const char* field) { return decode(field ?: ""); };
    return found ? Value(List { text(entry.pw_dir), text(entry.pw_name), text(entry.pw_shell), entry.pw_uid, entry.pw_gid }) : Value();
}
static List fieldsOf(const rusage& u)
{
    return { u.ru_utime.tv_sec * 1e6 + u.ru_utime.tv_usec, u.ru_stime.tv_sec * 1e6 + u.ru_stime.tv_usec, u.ru_maxrss, u.ru_ixrss, u.ru_idrss, u.ru_isrss,
        u.ru_minflt, u.ru_majflt, u.ru_nswap, u.ru_inblock, u.ru_oublock, u.ru_msgsnd, u.ru_msgrcv, u.ru_nsignals, u.ru_nvcsw, u.ru_nivcsw };
}
static List processUsage(bool ofThread)
{
    rusage usage {};
    return getrusage(ofThread ? RUSAGE_THREAD : RUSAGE_SELF, &usage), fieldsOf(usage);
}
// The start of a file in /proc or /sys.
static Value kernelText(std::string path)
{
    char text[4096];
    int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return {};
    int64_t length = checked([&] { return read(fd, text, sizeof text); });
    return close(fd), length < 0 ? Value() : Value(decode({ text, static_cast<size_t>(length) }));
}
static int openPressureTrigger(std::string path)
{
    static constexpr char trigger[] = "some 150000 2000000";
    int fd = open(path.c_str(), O_RDWR | O_NONBLOCK | O_CLOEXEC);
    return fd >= 0 && write(fd, trigger, sizeof trigger) < 0 ? (close(fd), -1) : fd;
}
// Each is a name and a hardware address, or a name, an address, a mask, its bits, whether it is internal, and for IPv6 its scope.
static Value interfaceAddresses()
{
    ifaddrs* first;
    if (getifaddrs(&first))
        return {};
    List out;
    for (auto* it = first; it; it = it->ifa_next) {
        int family = it->ifa_addr && (it->ifa_flags & IFF_UP) && (it->ifa_flags & IFF_RUNNING) ? it->ifa_addr->sa_family : 0;
        if (family == AF_PACKET)
            out.push_back(List { decode(it->ifa_name), Buffer(std::span<const uint8_t>(reinterpret_cast<sockaddr_ll*>(it->ifa_addr)->sll_addr, 6)) });
        if ((family != AF_INET && family != AF_INET6) || !it->ifa_netmask)
            continue;
        auto bytes = [&](sockaddr* a) { return family == AF_INET ? asByteSpan(reinterpret_cast<sockaddr_in*>(a)->sin_addr) : std::span<const uint8_t>(reinterpret_cast<sockaddr_in6*>(a)->sin6_addr.s6_addr); };
        auto text = [&](sockaddr* a) {
            char buffer[INET6_ADDRSTRLEN];
            return decode(inet_ntop(family, bytes(a).data(), buffer, sizeof buffer));
        };
        int bits = 0;
        for (uint8_t byte : bytes(it->ifa_netmask))
            bits += std::popcount(byte);
        Value scope = family == AF_INET ? Value() : Value(reinterpret_cast<sockaddr_in6*>(it->ifa_addr)->sin6_scope_id);
        out.push_back(List { decode(it->ifa_name), text(it->ifa_addr), text(it->ifa_netmask), bits, !!(it->ifa_flags & IFF_LOOPBACK), scope });
    }
    freeifaddrs(first);
    return out;
}

// Signals

static int signalEnds[2] = { -1, -1 };
static std::atomic<bool> hasNotedSignal;
static struct sigaction earlierActions[32];
static void noteSignal(int number, siginfo_t* info, void* context)
{
    // A listener cannot make up for a fault, and Bun's own handler turns a system call that seccomp has trapped into an error.
    if (info->si_code > 0 && (number == SIGSEGV || number == SIGBUS || number == SIGILL || number == SIGFPE || number == SIGTRAP || number == SIGSYS)) {
        if (auto& earlier = earlierActions[number]; earlier.sa_flags & SA_SIGINFO)
            return earlier.sa_sigaction(number, info, context);
        return signal(number, SIG_DFL), (void)raise(number);
    }
    int saved = errno;
    uint8_t byte = number;
    [[maybe_unused]] auto written = write(signalEnds[1], &byte, 1);
    hasNotedSignal = true;
    errno = saved;
}
static bool isNoted(int number)
{
    struct sigaction current;
    return !Bun::setSignalAction(number, nullptr, &current) && current.sa_sigaction == noteSignal;
}
// It gets a byte for each signal.
static int signalPipe() { return signalEnds[0] < 0 && pipe2(signalEnds, O_CLOEXEC | O_NONBLOCK) ? -errno : signalEnds[0]; }
// Since the last call. This takes no call of the kernel.
static bool hasHadSignal() { return hasNotedSignal && hasNotedSignal.exchange(false); }
extern "C" bool Bun__AOT__isRecordingOrder();
static void listenToSignal(unsigned number, bool listens)
{
    // The engine suspends its threads with SIGPWR.
    if (number >= std::size(earlierActions) || number == SIGPWR || (number == SIGTRAP && Bun__AOT__isRecordingOrder()) || isNoted(number) == listens)
        return;
    struct sigaction action {};
    action.sa_sigaction = noteSignal;
    action.sa_flags = SA_RESTART | SA_SIGINFO | SA_ONSTACK;
    if (listens)
        Bun::setSignalAction(number, &action, &earlierActions[number]);
    else if (number == SIGSYS)
        Bun::setSignalAction(number, &earlierActions[number], nullptr);
    else
        Bun::setDefaultSignalAction(number);
}
// Returns a positive errno.
static int sendSignal(int pid, int number)
{
    if (number && (!pid || pid == getpid() || pid == -getpgrp())) {
        if (CrashHandler__isCrashSignal(number) && !isNoted(number)) {
            // The first process of a container goes on, and still needs what serves its faults.
            struct sigaction action {};
            action.sa_handler = SIG_DFL;
            action.sa_flags = SA_RESTART | SA_ONSTACK;
            Bun::setSignalAction(number, &action, nullptr);
        }
        Bun__willSendSignalToSelf(number);
    }
    return kill(pid, number) ? errno : 0;
}

// Terminals and pipes

enum StreamKind { File,
    Pipe,
    Socket,
    Terminal };
static int streamKind(int fd)
{
    struct stat status;
    if (fstat(fd, &status))
        return -errno;
    if (S_ISFIFO(status.st_mode) || S_ISSOCK(status.st_mode))
        return S_ISFIFO(status.st_mode) ? Pipe : Socket;
    return S_ISCHR(status.st_mode) && isatty(fd) ? Terminal : File;
}
static int duplicateStream(int fd)
{
    return checked([&] { return fcntl(fd, F_DUPFD_CLOEXEC, 3); });
}
static int setStreamBlocking(int fd, bool blocks)
{
    int value = !blocks;
    return ioctl(fd, FIONBIO, &value) ? -errno : 0;
}
// A pipe or a socket does not block, whatever other processes have done to its flags.
static int64_t writeStream(int fd, int kind, Bytes bytes, size_t from)
{
    if (from > bytes.size())
        return -EINVAL;
    iovec rest { bytes.data() + from, bytes.size() - from };
    return checked([&]() -> int64_t {
        if (kind == Socket)
            return send(fd, rest.iov_base, rest.iov_len, MSG_DONTWAIT | MSG_NOSIGNAL);
        if (int64_t count; kind == Pipe && ((count = syscall(SYS_pwritev2, fd, &rest, 1, -1l, -1l, RWF_NOWAIT)) >= 0 || errno == EAGAIN))
            return count;
        // A named pipe refuses that flag.
        if (pollfd room { fd, POLLOUT, 0 }; kind == Pipe && !poll(&room, 1, 0))
            return errno = EAGAIN, -1;
        return write(fd, rest.iov_base, rest.iov_len);
    });
}

// What each FileSink has yet to write, by its descriptor. It is here because the process can exit without running any more of the program.
struct Kept {
    int fd, kind;
    // Several may lead to the same file, so they are written in the order of their first writes in this turn.
    uint64_t place;
    Vector<uint8_t> bytes;
};
extern "C" void Bun__atexit(void (*)(void));
static std::vector<Kept>* keptIfAny;
static void writeKept()
{
    if (gettid() != getpid())
        return;
    auto all = std::exchange(*keptIfAny, {});
    std::ranges::sort(all, {}, &Kept::place);
    for (auto& kept : all) {
        if (!kept.bytes.isEmpty())
            writeStream(kept.fd, kept.kind, kept.bytes.mutableSpan(), 0);
    }
}
static Kept& keptFor(unsigned fd)
{
    if (!keptIfAny) {
        keptIfAny = new std::vector<Kept>;
        // Either tier may end the process.
        Bun__atexit(flushSinks = writeKept);
    }
    if (fd >= keptIfAny->size())
        keptIfAny->resize(fd + 1ul);
    return (*keptIfAny)[fd];
}
// Returns the number of bytes, or 0 if there would be no less than the limit in all.
static size_t streamKeep(int fd, int kind, const Argument& data, size_t limit, bool isFirstOfTurn)
{
    std::string encoded;
    std::span<const char> bytes = byteCast<char>(data.bytes);
    if (bytes.empty())
        bytes = data.text.is8Bit() && data.text.containsOnlyASCII() ? byteCast<char>(data.text.span8()) : std::span<const char>(encoded = data.utf8());
    if (bytes.size() >= limit || fd < 0)
        return 0;
    auto& kept = keptFor(fd);
    if (kept.bytes.size() + bytes.size() >= limit)
        return 0;
    static uint64_t places;
    if (isFirstOfTurn)
        kept.place = ++places;
    kept.fd = fd;
    kept.kind = kind;
    kept.bytes.append(byteCast<uint8_t>(bytes));
    return bytes.size();
}
// Forgets all of it, and copies as much as fits.
static void streamTakeKept(int fd, Bytes to)
{
    if (fd < 0)
        return;
    auto bytes = std::exchange(keptFor(fd).bytes, {});
    std::copy_n(bytes.begin(), std::min(bytes.size(), to.size()), to.begin());
}

static Value terminalSize(int fd)
{
    winsize size;
    return checked([&] { return ioctl(fd, TIOCGWINSZ, &size); }) ? Value() : Value(List { size.ws_col, size.ws_row });
}
static size_t terminalStateSize() { return Bun__ttyStateSize(); }
extern "C" bool Bun__StaticTier__openTerminal(uint16_t columns, uint16_t rows, int (&ends)[2]);
static Value openTerminal(uint16_t columns, uint16_t rows)
{
    int ends[2];
    return Bun__StaticTier__openTerminal(columns, rows, ends) ? Value(List { ends[0], ends[1] }) : Value();
}
static bool resizeTerminal(int fd, uint16_t columns, uint16_t rows)
{
    winsize size { rows, columns, 0, 0 };
    return !ioctl(fd, TIOCSWINSZ, &size);
}
// Sets them too, unless the value is negative.
static uint32_t terminalFlags(int fd, unsigned which, int64_t value)
{
    termios all;
    if (which > 3 || tcgetattr(fd, &all))
        return 0;
    tcflag_t& flags = *std::array { &all.c_iflag, &all.c_oflag, &all.c_cflag, &all.c_lflag }[which];
    if (value >= 0)
        flags = value, tcsetattr(fd, TCSANOW, &all);
    return flags;
}
static int setTerminalMode(int fd, int mode, Bytes state) { return state.size() < Bun__ttyStateSize() ? EINVAL : Bun__ttySetMode(fd, mode, state.data(), 1); }
static void sleepFor(double ms)
{
    timespec left { static_cast<time_t>(ms / 1e3), static_cast<long>(fmod(ms, 1e3) * 1e6) };
    checked([&] { return nanosleep(&left, &left); });
}

// Children

static Value findProgram(std::string path, std::string cwd, std::string name)
{
    char found[PATH_MAX];
    size_t length = Bun__StaticTier__which(path.c_str(), cwd.c_str(), name.c_str(), found);
    return length ? Value(decode({ found, length })) : Value();
}
static int inputFileOf(Bytes bytes)
{
    int fd = aboveStdio(checked([] { return syscall(SYS_memfd_create, "spawn_stdio_stdin", MFD_CLOEXEC); }));
    for (size_t at = 0; fd >= 0 && at < bytes.size();) {
        int64_t count = checked([&] { return pwrite(fd, bytes.data() + at, bytes.size() - at, at); });
        if (count < 0)
            return close(fd), count;
        at += count;
    }
    return fd;
}
static std::vector<const char*> piecesOf(const std::string& text)
{
    std::vector<const char*> pieces;
    for (size_t at = 0; at < text.size(); at += strlen(pieces.back()) + 1)
        pieces.push_back(text.c_str() + at);
    return pieces;
}
// Each argument and variable ends in a NUL. Returns a pid, or an errno and the call that the cgroup has failed in, if it has.
static Value startChild(std::string path, std::string cwd, std::string arguments, bool inherits, std::string variables, Bytes stdio, bool detached, int64_t uid, int64_t gid, std::string cgroup)
{
    auto argv = piecesOf(arguments), envp = piecesOf(variables);
    for (char** it = startupEnvironment(); inherits && *it; it++) {
        if (!std::string_view(*it).starts_with("NODE_CHANNEL_"))
            envp.push_back(*it);
    }
    if (argv.empty() || stdio.size() < 3 * sizeof(int))
        return List { -EINVAL };
    argv.push_back(nullptr), envp.push_back(nullptr);
    SpawnRequest request { path.c_str(), cwd.c_str(), argv.data(), envp.data(), reinterpret_cast<int*>(stdio.data()), stdio.size() / sizeof(int), uid, gid, -1, detached, false };
    if (!cgroup.empty() && (request.cgroup = open(cgroup.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC)) < 0)
        return List { -errno, decode("open") };
    // AddressSanitizer's vfork only knows the thread's own stack.
    int result;
    onThreadStack([&] { result = Bun__StaticTier__spawn(&request); });
    if (request.cgroup >= 0)
        close(request.cgroup);
    return result > 0 ? Value(result) : Value(List { result, request.cgroupFailed ? Value(decode("clone3")) : Value() });
}
static int childDescriptor(int pid)
{
    constexpr long pidfdOpen = 434;
    return aboveStdio(checked([&] { return syscall(pidfdOpen, pid, 0); }));
}
// Nothing while it runs. Then its status or an errno, and its usage.
static Value reapChild(int pid, bool waits)
{
    int status = 0;
    rusage usage {};
    int result = checked([&] { return wait4(pid, &status, waits ? 0 : WNOHANG, &usage); });
    return result ? Value(List { result < 0 ? result : status, fieldsOf(usage) }) : Value();
}
// A bit for each that can be read. Negative descriptors are left out.
static int awaitChild(int timeout, int process, int output, int errors)
{
    pollfd all[] = { { process, POLLIN, 0 }, { output, POLLIN, 0 }, { errors, POLLIN, 0 } };
    return poll(all, 3, timeout) <= 0 ? 0 : !!all[0].revents + 2 * !!all[1].revents + 4 * !!all[2].revents;
}

// How often the listeners of the engine's process have changed.
extern "C" size_t Bun__Process__listenerChanges;
static double listenerChanges() { return Bun__Process__listenerChanges; }
extern "C" std::atomic<bool> Bun__Process__addsQuietly;
static void addQuietly(bool isOn) { Bun__Process__addsQuietly.store(isOn, std::memory_order_relaxed); }

// Listeners for one event only that were handed to the engine. A static "emit" that is under way still has to remove them.
// The same function may be listed several times, so "off" could remove the wrong one.
static auto& keptListeners()
{
    static NeverDestroyed<Vector<std::pair<JSC::Identifier, RefPtr<WebCore::SimpleRegisteredEventListener>>>> listeners;
    return listeners.get();
}
static WebCore::EventEmitter& emitterOfProcess() { return defaultGlobalObject()->processObject()->wrapped(); }
// Keeps those that are last in their lists. Returns how many are kept in all.
static int keepLastListeners()
{
    static NeverDestroyed<HashSet<void*>> known;
    for (auto& [event, list] : emitterOfProcess().eventListenerMap().entries()) {
        if (!list.isEmpty() && list.last()->isOnce() && known->add(list.last().get()).isNewEntry)
            keptListeners().append({ event, list.last() });
    }
    return keptListeners().size();
}
static void removeKeptListener(int index)
{
    auto [event, listener] = keptListeners().at(index);
    auto& emitter = emitterOfProcess();
    if (emitter.eventListenerMap().remove(event, *listener))
        emitter.onDidChangeListener(emitter, event, false);
}
// Static code emits "exit", so the engine must not.
static void noteExiting()
{
    // The engine may allocate, which it cannot do on the program's stack.
    onThreadStack([] {
        auto* process = defaultGlobalObject()->processObject();
        auto& vm = process->vm();
        process->m_isExiting = true;
        process->putDirect(vm, JSC::Identifier::fromString(vm, "_exiting"_s), JSC::jsBoolean(true));
    });
}
extern "C" void Bun__setIsHandlingUncaughtException(void*, bool);
static void noteHandling(bool isHandling) { Bun__setIsHandlingUncaughtException(defaultGlobalObject()->bunVM(), isHandling); }

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(startupVariable), STATIC_NATIVE(startupOptions), STATIC_NATIVE(expectPreloads), STATIC_NATIVE(invokedName), STATIC_NATIVE(errnoDescription), STATIC_NATIVE(changeDirectory), STATIC_NATIVE(directoryChanges),
        STATIC_NATIVE(swapUmask), STATIC_NATIVE(swapPriority), STATIC_NATIVE(processFact), STATIC_NATIVE(processGroups), STATIC_NATIVE(userEntry), STATIC_NATIVE(processUsage),
        STATIC_NATIVE(kernelText), STATIC_NATIVE(openPressureTrigger), STATIC_NATIVE(interfaceAddresses), STATIC_NATIVE(signalPipe), STATIC_NATIVE(hasHadSignal), STATIC_NATIVE(listenToSignal),
        STATIC_NATIVE(sendSignal), STATIC_NATIVE(streamKind), STATIC_NATIVE(duplicateStream), STATIC_NATIVE(setStreamBlocking), STATIC_NATIVE(writeStream), STATIC_NATIVE(streamKeep), STATIC_NATIVE(streamTakeKept),
        STATIC_NATIVE(openTerminal), STATIC_NATIVE(resizeTerminal), STATIC_NATIVE(terminalFlags),
        STATIC_NATIVE(terminalSize), STATIC_NATIVE(terminalStateSize), STATIC_NATIVE(setTerminalMode), STATIC_NATIVE(sleepFor), STATIC_NATIVE(findProgram),
        STATIC_NATIVE(inputFileOf), STATIC_NATIVE(startChild), STATIC_NATIVE(childDescriptor), STATIC_NATIVE(reapChild), STATIC_NATIVE(awaitChild), STATIC_NATIVE(listenerChanges), STATIC_NATIVE(addQuietly),
        STATIC_NATIVE(keepLastListeners), STATIC_NATIVE(removeKeptListener), STATIC_NATIVE(noteExiting), STATIC_NATIVE(noteHandling) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Processes

#endif
