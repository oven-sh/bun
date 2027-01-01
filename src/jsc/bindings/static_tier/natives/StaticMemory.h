// The part of StaticLoop.cpp that knows how much more memory the process may take. See "Little memory" in DESIGN.md.
#pragma once

namespace Memory {

constexpr int64_t plenty = 1ll << 56;

// Not explicit_bzero(), which needs glibc 2.25.
static void wipeBytes(void* bytes, size_t size)
{
    memset(bytes, 0, size);
    asm volatile("" : : "r"(bytes) : "memory");
}

extern "C" ssize_t bun_close_range(unsigned first, unsigned last, unsigned flags);
extern "C" bool mi_os_has_overcommit() noexcept;

// How many may have one of the program's descriptors, and whether one has given it back since "awaitReport" has last looked.
static std::atomic<unsigned> openReports;
static std::atomic<bool> hasClosedReport;
bool awaitReport(unsigned tries)
{
    // The call may need more than that one, and threads may go on measuring.
    if (tries >= 16 || !pthread_equal(pthread_self(), threadOfProgram))
        return false;
    SetForScope error(errno, errno);
    for (auto end = MonotonicTime::now() + 1_s; openReports && !hasClosedReport && MonotonicTime::now() < end;)
        usleep(50);
    return hasClosedReport.exchange(false);
}
// For what comes from the files of the cgroup the first time. That may be on a thread that reads a file.
template<auto lookUp> static auto lookedUpOnce()
{
    static auto value = [] {
        openReports++;
        auto value = lookUp();
        return hasClosedReport = true, openReports--, value;
    }();
    return value;
}
size_t ramSize() { return lookedUpOnce<WTF::ramSize>(); }

// WTF and malloc read these from files, once, and keep the answer even if there was no descriptor to read with.
// Bun asks when it starts, but that takes long for a short run. So it is done before there have been enough calls to take all descriptors.
static std::atomic<bool> isLookupPending;
// It is too high if the limit has been lowered since, or if descriptors were inherited behind a gap. A lookup may then get the last one.
static std::atomic<int64_t> surelyFree;
// Those that this thread has already taken off that number.
static thread_local int paidCalls;
void lookUpMachine() { ramSize(), Loop::processorCount(), lookedUpOnce<mi_os_has_overcommit>(), isLookupPending = false; }
NEVER_INLINE static void payForCalls()
{
    // A database keeps the most, which is three.
    constexpr int descriptorsOfCall = 4, calls = 16;
    paidCalls = calls - 1;
    if (!isLookupPending || (surelyFree -= calls * descriptorsOfCall) >= 0)
        return;
    openReports++;
    if (int fd = open("/", O_PATH | O_CLOEXEC); fd >= 0)
        close(fd), lookUpMachine(), hasClosedReport = true;
    openReports--;
}
void planLookup(int64_t freeDescriptors) { surelyFree = freeDescriptors, isLookupPending = true, payForCalls(); }
void countCall()
{
    if (--paidCalls < 0) [[unlikely]]
        payForCalls();
}

// A small file of the kernel's. It is empty if it cannot be read.
struct Report {
    char text[4096];
    explicit Report(const char* folder, const char* name = "")
    {
        *std::ranges::copy(std::string_view(name), std::ranges::copy(std::string_view(folder), text).out).out = 0;
        openReports++;
        int fd = open(text, O_RDONLY | O_CLOEXEC);
        // Even a missing file takes one while the kernel looks for it.
        bool hasNone = fd < 0 && errno == EMFILE;
        if (!hasNone)
            fill(fd), hasClosedReport = true;
        openReports--;
        if (hasNone && !fillApart())
            fill(fd);
    }
    void fill(int fd)
    {
        text[fd < 0 ? 0 : std::max<ssize_t>(read(fd, text, sizeof text - 1), 0)] = 0;
        if (fd >= 0)
            close(fd);
    }
    // Clients may hold all descriptors, and one that was kept for this would be one client less. Since Linux 5.9, a thread can get an empty table of its own.
    NEVER_INLINE bool fillApart()
    {
        static std::atomic<bool> isRefused;
        // Any thread may get here, from malloc. Each has to wait for its own helper, which writes to its stack.
        struct Task {
            Report& report;
            sem_t done;
        } task { *this, {} };
        sem_init(&task.done, 0, 0);
        auto run = [](void* argument) -> void* {
            constexpr unsigned unshare = 2;
            auto& [report, done] = *static_cast<Task*>(argument);
            if (bun_close_range(0, ~0u, unshare))
                isRefused = true;
            else
                report.fill(open(report.text, O_RDONLY | O_CLOEXEC));
            return sem_post(&done), nullptr;
        };
        // A filter may forbid that call. Bun's own start has made it, and has left a handler for this signal.
        if (struct sigaction action; Bun::setSignalAction(SIGSYS, nullptr, &action) || !(action.sa_flags & SA_SIGINFO))
            return false;
        if (isRefused || !Loop::startThread(run, &task, 512 << 10))
            return false;
        while (sem_wait(&task.done)) {
        }
        return !isRefused;
    }
    // The text is on the program's stack, where it could pass for references.
    ~Report() { wipeBytes(text, strlen(text)); }
    const char* after(const char* label) const
    {
        const char* found = strstr(text, label);
        return found ? found + strlen(label) : "";
    }
    static int64_t take(const char*& at, int64_t otherwise = 0)
    {
        while (*at == ' ')
            at++;
        int64_t value = isASCIIDigit(*at) ? 0 : otherwise;
        while (isASCIIDigit(*at))
            value = std::min(value * 10 + *at++ - '0', plenty);
        return value;
    }
    int64_t number(const char* label = "", int64_t otherwise = 0) const
    {
        const char* at = after(label);
        return take(at, otherwise);
    }
    // For a number of kilobytes. Some containers show the largest that there is.
    int64_t size(const char* label = "") const { return std::min(number(label), plenty >> 10) << 10; }
};

// WTF::ramSize() will not do: it takes a mere reservation for the limit, and does not say which group shares that.
static struct Limit {
    int64_t bytes;
    // Whether the process would be killed there, rather than slowed down.
    bool isFatal;
    bool isUnified, hasSwap;
    // The folder of the control group that has it, or else empty. The first call of malloc would cost a megabyte.
    char group[512];
    // With swap, and past a limit that only slows it down.
    int64_t utmost;
    // The machine or a wider group may be full first. The least that one of them leaves to this process, with swap, and what the others use there.
    std::pair<int64_t, int64_t> around;
} limit;
// That is the loop's. Another thread brings its own to "findLimit" and what that calls.
static thread_local Limit* limitOfThread;
static Limit& currentLimit() { return limitOfThread ? *limitOfThread : limit; }

// Without the pages of files, which the kernel can drop. It is 0 if unknown.
int64_t ownBytes()
{
    Report pages("/proc/self/statm");
    const char* at = pages.after(" ");
    int64_t resident = Report::take(at);
    return (resident - Report::take(at)) * pageSize() + sharedBytes;
}
std::pair<int64_t, int64_t> pagedBytes()
{
    Report status("/proc/self/status");
    return { status.number("\nRssFile:\t") << 10, status.number("\nVmSwap:\t") << 10 };
}
NEVER_INLINE static int64_t kernelBytes(const char* group) { return Report(group, "/memory.kmem.usage_in_bytes").number(); }
// What else counts against the limit: other processes, files in memory, and what the kernel has for sockets.
NEVER_INLINE static int64_t otherBytes(const char* group, int64_t own)
{
    if (!*group)
        return 0;
    auto& limit = currentLimit();
    Report use(group, "/memory.stat");
    // Each has pages that the kernel takes back when it needs them: the first the unmapped rest of huge pages, the second what has been given up with MADV_FREE.
    int64_t listed = limit.isUnified ? use.number("\nactive_anon ") + use.number("\ninactive_anon ") : use.number("\ntotal_active_anon ") + use.number("\ntotal_inactive_anon ");
    // "anon" comes before the other names that end so.
    int64_t mapped = limit.isUnified ? use.number("anon ", listed) + use.number("\nshmem ", listed) : use.number("\ntotal_rss ", listed) + use.number("\ntotal_shmem ", listed);
    // Only the sum, of Linux 5.18, has what waits in pipes and Unix sockets.
    int64_t kernel = std::max(use.number("\nslab_unreclaimable "), use.number("\nkernel ") - use.number("\nslab_reclaimable ") - use.number("\npagetables "));
    int64_t all = std::min(listed, mapped) + (limit.isUnified ? use.number("\nunevictable ") + kernel + use.number("\nsock ") : use.number("\ntotal_unevictable "));
    // What the kernel has for each connection is listed along with caches that it could drop.
    int64_t sockets = 0;
    if (int64_t count = limitOfThread ? 0 : Loop::connectionCount(); count > 256)
        sockets = limit.isUnified ? std::min(use.number("\nslab_reclaimable "), 1024 * count) : std::min(kernelBytes(group), 1600 * count);
    // The tables of pages are not listed everywhere.
    return std::max<int64_t>(all - own, 0) + sockets + all / 400;
}
// Without these, a process that has outgrown its limit would seem to stay just below it, and keep collecting.
NEVER_INLINE static int64_t swappedBytes() { return currentLimit().hasSwap ? Report("/proc/self/status").size("\nVmSwap:\t") : 0; }

// Returns the real sizes of its memory and its swap.
NEVER_INLINE static std::pair<int64_t, int64_t> findMachine(int64_t own)
{
    auto& limit = currentLimit();
    struct sysinfo machine {};
    int64_t total = sysinfo(&machine) ? plenty : machine.totalram * machine.mem_unit, swap = machine.totalswap * machine.mem_unit;
    int64_t keptFree = Report("/proc/sys/vm/min_free_kbytes").size();
    Report use("/proc/meminfo");
    auto size = [&](const char* label) { return use.size(label); };
    limit.hasSwap = swap, limit.isFatal = !swap;
    // Some containers show their limit here and nowhere else. The figures of the kernel are then still those of the host.
    limit.bytes = std::min(size("MemTotal:") ?: total, total), limit.utmost = limit.bytes + swap;
    // As for a group. MemAvailable lacks much that can be had: the cache of ZFS, a balloon, the free pages of each processor.
    int64_t all = std::min(size("\nActive(anon):") + size("\nInactive(anon):"), size("\nAnonPages:") + size("\nShmem:"));
    if (limit.bytes == total)
        all += size("\nUnevictable:") + size("\nSUnreclaim:") + size("\nKernelStack:") + size("\nPageTables:") + size("\nHugetlb:") + keptFree + size("\nSwapTotal:") - size("\nSwapFree:") - size("\nSwapCached:");
    // But that much is there in any case. A container may answer sysinfo() too.
    if (int64_t available = size("\nMemAvailable:"))
        all = std::min(all, limit.utmost - available);
    int64_t others = std::max<int64_t>(all - own - swappedBytes(), 0);
    limit.around = { limit.utmost - others, others };
    return { total, swap };
}
[[gnu::always_inline]] static void findLimit(int64_t own)
{
    auto& limit = currentLimit() = {};
    if (const char* given = limitOfThread ? givenLimit : getenv("BUN_STATIC_MEMORY_MB"); given && (limit.bytes = std::min(Report::take(given), plenty >> 20) << 20))
        return limit.around.first = plenty, void(limit.isFatal = true);
    auto [machine, allSwap] = findMachine(own);
    int64_t ownSwap = allSwap;
    Report groups("/proc/self/cgroup");
    const char* path = *groups.after(":memory:") ? groups.after(":memory:") : groups.after(",memory:");
    if ((limit.isUnified = !*path))
        path = groups.after("0::");
    char folder[sizeof limit.group] {};
    size_t root = std::string_view(limit.isUnified ? "/sys/fs/cgroup" : "/sys/fs/cgroup/memory").copy(folder, sizeof folder);
    // In a container, the path may be that of the host, and the root is the group itself.
    if (size_t length = strcspn(path, "\n"); length > 1 && root + length < sizeof folder)
        memcpy(folder + root, path, length);
    for (; strlen(folder) >= root; *strrchr(folder, '/') = 0) {
        auto setting = [&](const char* name, const char* label = "") { return Report(folder, name).number(label, plenty); };
        // The older kind also tells the limits of the groups that a container cannot see. Only the host's root has that first file.
        bool inherits = !limit.isUnified && !folder[root] && !*limit.group && setting("/cgroup.sane_behavior");
        auto older = [&](const char* name, const char* label) { return std::min(setting(name), inherits ? setting("/memory.stat", label) : plenty); };
        int64_t most = limit.isUnified ? setting("/memory.max") : older("/memory.limit_in_bytes", "\nhierarchical_memory_limit ");
        int64_t bytes = limit.isUnified ? std::min(most, setting("/memory.high")) : most;
        if (bytes >= machine)
            continue;
        int64_t swap = allSwap ? std::min(allSwap, limit.isUnified ? setting("/memory.swap.max") : older("/memory.memsw.limit_in_bytes", "\nhierarchical_memsw_limit ") - most) : 0;
        ownSwap = std::min(ownSwap, swap), limit.utmost = std::min(limit.utmost, most + ownSwap);
        // If the group poses as the machine, its own files tell more.
        if (bytes < limit.bytes || (bytes == limit.bytes && !*limit.group))
            limit.bytes = bytes, limit.isFatal = bytes == most && swap <= 0, memcpy(limit.group, folder, sizeof folder);
        else if (most < machine) {
            int64_t others = otherBytes(folder, own);
            limit.around = std::min(limit.around, { most + swap - others, others });
        }
    }
    wipeBytes(folder, sizeof folder);
}
// For a thread with a large stack, until the loop has looked. Whether that would be far from its reserve, and from "has_little_memory".
NEVER_INLINE static bool hasPlentyFor(int64_t own, int64_t coming)
{
    static std::atomic<int64_t> room;
    // Each thread that looks takes a descriptor, which the program may need meanwhile.
    if (own && !room && Network::hasFreeDescriptors(64)) {
        Limit found;
        SetForScope scope(limitOfThread, &found);
        findLimit(own), room = std::min(found.around.first, found.bytes - otherBytes(found.group, own));
    }
    return own && room - (own + coming) / 2 * 3 > 256 << 20;
}

static Level level;
// Until then, it cannot have fallen far. The first is of the coarse clock, and a little earlier.
static uint64_t surelyGoodUntil;
static MonotonicTime goodUntil;
static void trustFor(Seconds time)
{
    goodUntil = MonotonicTime::now() + time, surelyGoodUntil = us_internal_coarse_ms() + time.millisecondsAs<uint64_t>() - 10;
}
// A buffer grows in place until something is allocated behind it, as by a collection. Then there may be no room for a copy beside it.
static void adviseMalloc()
{
    constexpr int purgeMovedMinSize = 63;
    static long last;
    long kilobytes = level.room() > -level.reserve && level.room() < 8ll << 30 ? std::max<int64_t>(level.room() / 3, 8 << 20) >> 10 : 0;
    if (std::exchange(last, kilobytes) != kilobytes)
        mi_option_set(purgeMovedMinSize, kilobytes);
}

// How far its own memory has risen since a server's last turn, whatever was freed before or after. See "reviewTurn".
static struct Rise {
    int64_t from { 0 }, bytes { 0 };
    // Whether so much has been taken at once that it would not fit a second time.
    bool tookHalf { false };
} rise;
void noteComing(int64_t bytes)
{
    rise.from = std::min(rise.from, level.own), rise.bytes = std::max(rise.bytes, level.own + bytes - rise.from);
    rise.tookHalf |= level.reserve && bytes > limit.bytes / 16 && 2 * bytes > level.room() - level.reserve;
}
NEVER_INLINE Level measure(int64_t coming)
{
    static unsigned count;
    static int64_t others, swapped, mostConnections;
    static uint64_t limitFoundAt, othersAreDue;
    SetForScope error(errno, errno);
    int64_t own = ownBytes();
    // A short run of a small program does not look for the limit. A server is no such run, and may reach a small limit in fewer calls.
    if (!own || (!limit.bytes && !hasServed && own + coming < 16 << 20 && ++count < 8))
        return trustFor(own ? 4_ms : 50_ms), level = { 32 << 20, 0, false };
    uint64_t now = us_internal_coarse_ms();
    // A container may be resized.
    if (!limit.bytes || now >= limitFoundAt + (level.left < 2 * level.reserve ? 100 : 1000))
        findLimit(own), limitFoundAt = now;
    // Thousands of clients can connect before the time is up.
    if (int64_t connections = Loop::connectionCount(); now >= othersAreDue || connections > mostConnections) {
        others = otherBytes(limit.group, own), swapped = own > limit.bytes / 4 ? swappedBytes() : 0, othersAreDue = now + 50;
        mostConnections = connections + connections / 8 + 128;
    }
    own += swapped;
    auto [room, rivals] = std::min(limit.around, { limit.bytes - others, others });
    // A small process can do little about a group that others have filled. And an eighth of a busy machine may be all that it ever has.
    int64_t reserve = std::min({ limit.bytes / 8, (own + coming) / 2, std::max<int64_t>(limit.around.first / 8, 128 << 20) });
    level = { room - own, reserve, limit.isFatal && own > rivals, limit.bytes - room, own };
    level.crowding = level.others - others;
    level.beyond = std::max<int64_t>(std::min(limit.around.first, limit.utmost - others) - room, 0);
    noteComing(0);
    adviseMalloc();
    constexpr double bytesPerSecond = 4e9;
    trustFor(std::clamp(Seconds(std::max(level.left - limit.bytes / 8, level.distance() / 8) / bytesPerSecond), 250_us, 2_s));
    return level;
}
bool isStale()
{
    if (us_internal_coarse_ms() < surelyGoodUntil)
        return false;
    return goodUntil ? MonotonicTime::now() > goodUntil : (trustFor(10_ms), false);
}

}
