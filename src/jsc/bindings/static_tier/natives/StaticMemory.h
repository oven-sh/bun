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

// A small file of the kernel's. It is empty if it cannot be read.
struct Report {
    char text[4096];
    explicit Report(const char* folder, const char* name = "")
    {
        *std::ranges::copy(std::string_view(name), std::ranges::copy(std::string_view(folder), text).out).out = 0;
        int fd = open(text, O_RDONLY | O_CLOEXEC);
        text[fd < 0 ? 0 : std::max<ssize_t>(read(fd, text, sizeof text - 1), 0)] = 0;
        if (fd >= 0)
            close(fd);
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
    int64_t limit() const { return number("", plenty); }
};

// WTF::ramSize() will not do: it takes a mere reservation for the limit, and does not say which group shares that.
static struct {
    int64_t bytes;
    // Whether the process would be killed there, rather than slowed down.
    bool isFatal;
    bool isUnified, hasSwap;
    // The folder of the control group that has it, or else empty. The first call of malloc would cost a megabyte.
    char group[512];
} limit;

static void findLimit()
{
    limit = {};
    if (const char* given = getenv("BUN_STATIC_MEMORY_MB"); given && (limit.bytes = std::min(Report::take(given), plenty >> 20) << 20))
        return void(limit.isFatal = true);
    struct sysinfo machine {};
    limit.bytes = sysinfo(&machine) ? plenty : machine.totalram * machine.mem_unit, limit.hasSwap = machine.totalswap, limit.isFatal = !limit.hasSwap;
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
        auto setting = [&](const char* name) { return Report(folder, name).limit(); };
        int64_t most = setting(limit.isUnified ? "/memory.max" : "/memory.limit_in_bytes");
        int64_t bytes = limit.isUnified ? std::min(most, setting("/memory.high")) : most;
        if (bytes >= limit.bytes)
            continue;
        bool canSwap = machine.totalswap && (limit.isUnified ? setting("/memory.swap.max") > 0 : setting("/memory.memsw.limit_in_bytes") > most);
        limit.bytes = bytes, limit.isFatal = bytes == most && !canSwap, memcpy(limit.group, folder, sizeof folder);
    }
    wipeBytes(folder, sizeof folder);
}

// Without the pages of files, which the kernel can drop. It is 0 if unknown.
static int64_t ownBytes()
{
    Report pages("/proc/self/statm");
    const char* at = pages.after(" ");
    int64_t resident = Report::take(at);
    return (resident - Report::take(at)) * pageSize() + sharedBytes;
}
NEVER_INLINE static int64_t kernelBytes() { return Report(limit.group, "/memory.kmem.usage_in_bytes").number(); }
// What else counts against the limit: other processes, files in memory, and what the kernel has for sockets. The second is that last part.
static std::pair<int64_t, int64_t> otherBytes(int64_t own)
{
    if (!*limit.group)
        return {};
    Report use(limit.group, "/memory.stat");
    // Each has pages that the kernel takes back when it needs them: the first the unmapped rest of huge pages, the second what has been given up with MADV_FREE.
    int64_t listed = limit.isUnified ? use.number("\nactive_anon ") + use.number("\ninactive_anon ") : use.number("\ntotal_active_anon ") + use.number("\ntotal_inactive_anon ");
    // "anon" comes before the other names that end so.
    int64_t mapped = limit.isUnified ? use.number("anon ", listed) + use.number("\nshmem ", listed) : use.number("\ntotal_rss ", listed) + use.number("\ntotal_shmem ", listed);
    int64_t queued = use.number("\nsock ");
    int64_t all = std::min(listed, mapped) + (limit.isUnified ? use.number("\nunevictable ") + use.number("\nslab_unreclaimable ") + queued : use.number("\ntotal_unevictable "));
    // What the kernel has for each connection is listed along with caches that it could drop.
    int64_t sockets = 0;
    if (int64_t count = Loop::connectionCount(); count > 256)
        sockets = limit.isUnified ? std::min(use.number("\nslab_reclaimable "), 1024 * count) : std::min(kernelBytes(), 1600 * count);
    // The tables of pages are not listed everywhere.
    return { std::max<int64_t>(all - own, 0) + sockets + all / 400, queued };
}
// Without these, a process that has outgrown its limit would seem to stay just below it, and keep collecting.
static int64_t swappedBytes() { return limit.hasSwap ? Report("/proc/self/status").number("\nVmSwap:\t") << 10 : 0; }

static Level level;
// Until then, it cannot have fallen far. The first is of the coarse clock, and a little earlier.
static uint64_t surelyGoodUntil;
static MonotonicTime goodUntil;
static void trustFor(Seconds time)
{
    goodUntil = MonotonicTime::now() + time, surelyGoodUntil = us_internal_coarse_ms() + time.millisecondsAs<uint64_t>() - 10;
}

NEVER_INLINE Level measure(int64_t coming)
{
    static unsigned count;
    static int64_t others, queued, swapped;
    static uint64_t limitIsDue, othersAreDue;
    SetForScope error(errno, errno);
    int64_t own = ownBytes();
    // A short run of a small program does not look for the limit.
    if (!own || (!limit.bytes && own + coming < 16 << 20 && ++count < 8))
        return trustFor(own ? 4_ms : 50_ms), level = { 32 << 20, 0, false };
    uint64_t now = us_internal_coarse_ms();
    // A container may be resized.
    if (now >= limitIsDue)
        findLimit(), limitIsDue = now + (level.left < level.reserve ? 1000 : 30000);
    if (now >= othersAreDue)
        std::tie(others, queued) = otherBytes(own), swapped = own > limit.bytes / 4 ? swappedBytes() : 0, othersAreDue = now + 50;
    own += swapped;
    // A small process can do little about a group that others have filled.
    level = { limit.bytes - own - others, std::min(limit.bytes / 8, (own + coming) / 2), limit.isFatal && own > others, others, queued };
    constexpr double bytesPerSecond = 4e9;
    trustFor(std::clamp(Seconds(std::max(level.left - limit.bytes / 8, std::abs(level.left) / 8) / bytesPerSecond), 250_us, 2_s));
    return level;
}
bool isStale()
{
    if (us_internal_coarse_ms() < surelyGoodUntil)
        return false;
    return goodUntil ? MonotonicTime::now() > goodUntil : (trustFor(10_ms), false);
}

}
