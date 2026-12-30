// For runtime/system/files.js and watchers.js. The operations are those of node:fs, in src/runtime/node/node_fs_static_tier.rs.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/StrongInlines.h>
#include <fcntl.h>
#include <sys/inotify.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>
#include <sys/uio.h>
#include <wtf/SIMDUTF.h>
#include <wtf/SetForScope.h>
#if CPU(X86_64)
#include <cpuid.h>
#endif

namespace Bun::StaticTier::Natives::Files {

struct Request {
    struct {
        const void* data;
        size_t count;
    } name, path, other;
    double numbers[4];
    int fd;
};
// The static heap has no longer view, so nothing stands in its place.
constexpr size_t maxLength = 1 << 29;
struct Reply {
    List* list;
    void (*addNumber)(List*, double) = [](List* to, double x) { to->emplace_back(x); };
    void (*addText)(List*, const BunString&) = [](List* to, const BunString& given) {
        to->push_back(Value(given.toWTFString()));
    };
    void (*addBytes)(List*, const uint8_t*, size_t) = [](List* to, const uint8_t* bytes, size_t count) {
        to->push_back(count < maxLength ? Value(Buffer(std::span(bytes, count))) : Value());
    };
    void (*adoptBytes)(List*, uint8_t*, size_t, void (*)(uint8_t*)) = [](List* to, uint8_t* bytes, size_t count, void (*release)(uint8_t*)) {
        Block block { { bytes, release }, count };
        to->push_back(count < maxLength ? Value(std::move(block)) : Value());
    };
    void (*adoptDescriptor)(List*, int) = [](List* to, int fd) { to->emplace_back(static_cast<double>(fd)); };
};
extern "C" int Bun__StaticFiles__call(Request&, const Reply&);
extern "C" void** Bun__StaticLoop__suspended();

static bool isDescriptor(const Argument& file) { return file.text.isNull() && !file.bytes.data(); }
static void prepare(const Argument& file)
{
    constexpr auto root = "/$bunfs"_s;
    Bun__StaticFiles__prepare(file.text.startsWith(root) || spanHasPrefix(file.bytes, byteCast<uint8_t>(root.span())));
}

extern "C" bool Bun__StaticFiles__worksForServer() { return worksForServer; }

// AMD's cores are in groups with a last cache each, and it takes ten times as long to overwrite what another group has read.
// A thread of a server gets just the memory that the loop has used last. So it may read into a room of its own, and copy past the cache.
// Within a group that takes twice as long, and a virtual machine is not told of the groups. So both ways are timed.
struct Detour {
    static constexpr size_t least = 16 << 10, most = 64 << 10;
    // In nanoseconds for each byte, without one and with one.
    static inline std::atomic<double> costs[] { 0.1, 0.1 };
    // Empty if this read takes none.
    Bytes room;
    MonotonicTime start;

    explicit Detour([[maybe_unused]] size_t size)
    {
#if CPU(X86_64)
        if (size < least || !worksForServer || sharesCore)
            return;
        static const bool isAMD = [] {
            unsigned vendor = 0;
            return __get_cpuid_max(0, &vendor), vendor == signature_AMD_ebx;
        }();
        if (!isAMD)
            return;
        static thread_local unsigned reads;
        // The threads never end. It is aligned for O_DIRECT.
        static thread_local void* own;
        bool pays = costs[false] > 1.25 * costs[true], triesOther = !(++reads % 31);
        if (pays != triesOther && (own || (own = aligned_alloc(4096, most))))
            room = { static_cast<uint8_t*>(own), std::min(size, most) };
        start = MonotonicTime::now();
#endif
    }
    // In small steps, since a read may have waited.
    void finish(size_t count) const
    {
        if (!start || count < least)
            return;
        double before = costs[!room.empty()];
        costs[!room.empty()] = std::clamp((MonotonicTime::now() - start).nanoseconds() / count + 0.001, before * 0.9, before * 1.1);
    }
};
static void copyPastCache(uint8_t* to, const uint8_t* from, size_t count)
{
    size_t at = 0;
#if CPU(X86_64)
    using Line = uint64_t __attribute__((vector_size(64), may_alias));
    memcpy(to, from, at = std::min(count, -reinterpret_cast<uintptr_t>(to) % sizeof(Line)));
    for (Line line; at + sizeof line <= count; at += sizeof line)
        memcpy(&line, from + at, sizeof line), __builtin_nontemporal_store(line, reinterpret_cast<Line*>(to + at));
    __builtin_ia32_sfence();
#endif
    memcpy(to + at, from + at, count - at);
}

// The results and 0. Or the name of a call, two paths and an errno.
static Value fileJob(std::string name, Argument file, Argument other, double a, double b, double c, double d)
{
    // A long text is only given to be written.
    if (other.text.length() >= 32 << 10 && other.text.is8Bit() && charactersAreAllASCII(other.text.span8()))
        other = { 0, {}, spanConstCast<uint8_t>(byteCast<uint8_t>(other.text.span8())) };
    std::string path = file.utf8(), text = other.text.isNull() ? "" : other.utf8();
    Bytes bytes = other.text.isNull() ? other.bytes : Bytes(reinterpret_cast<uint8_t*>(text.data()), text.size());
    Detour detour(name == "read" && !a && bytes.size() <= Detour::most ? bytes.size() : 0);
    Request request { { name.data(), name.size() }, { path.data(), path.size() }, { (detour.room.empty() ? bytes : detour.room).data(), bytes.size() }, { a, b, c, d }, isDescriptor(file) ? file.as<int>() : -1 };
    List list;
    list.reserve(20);
    // One that goes on after a wait has moved bytes, and must not start over.
    void** suspended = Bun__StaticLoop__suspended();
    bool hasBegun = suspended && *suspended;
    int error = Bun__StaticFiles__call(request, { &list });
    // Bun raises the limit when the engine starts. Another thread may just have done so.
    if (rlimit limit; error == -EMFILE && !hasBegun && !getrlimit(RLIMIT_NOFILE, &limit)) {
        bool isRaised = std::exchange(limit.rlim_cur, limit.rlim_max) < limit.rlim_max && !setrlimit(RLIMIT_NOFILE, &limit);
        // A copy of a tree would find its own files.
        bool triesAgain = isRaised || name != "cp";
        for (auto start = MonotonicTime::now(), now = start; triesAgain; now = MonotonicTime::now()) {
            error = (list.clear(), Bun__StaticFiles__call(request, { &list }));
            triesAgain = error == -EMFILE && name != "cp" && now < start + 1_s && Loop::awaitDescriptor(now);
        }
    }
    if (!detour.room.empty() && !error)
        copyPastCache(bytes.data(), detour.room.data(), std::get<double>(list[0].held));
    if (detour.start && !error)
        detour.finish(std::get<double>(list[0].held));
    return list.emplace_back(error), std::move(list);
}
static Value fileCall(Arguments given)
{
    if (given.size() > 1)
        prepare(given[1]);
    if (Loop::readsMayWait() && given.size() > 2)
        Loop::finishReadsBefore(given);
    return callNative(fileJob, given);
}

// When the file that fileTry has just looked at was modified.
static std::optional<statx_timestamp> timeSeen;
// Since Linux 6.13, the next write to a file whose time was asked for has to update its inode.
static bool wantsTime;
// A Blob remembers that when it is read. It goes in front of the errno, as to_js_time makes it.
static void addTime(Value& reply)
{
    if (auto* list = std::get_if<List>(&reply.held); list && !std::get<double>(list->back().held)) {
        uint64_t time = timeSeen ? static_cast<uint64_t>(timeSeen->tv_sec) * 1000 + timeSeen->tv_nsec / 1000000 : -1;
        list->back() = static_cast<double>(time % (1ull << 52));
        list->emplace_back(0);
    }
}

// Empty if there is no memory for it. The usual way to read reports that.
static String textOf(Bytes bytes, StringView encoding)
{
    return std::get<String>(std::get<List>(fileJob("decode", { 0, encoding, {} }, { 0, {}, bytes }, 0, 0, 0, 0).held)[0].held);
}

// Of the last that was read. To fetch a larger one from another core takes the loop as long as to read it.
static std::atomic<bool> wasFileSmall;
static void noteSize(size_t size)
{
    if (bool isSmall = size < 32 << 10; wasFileSmall.load(std::memory_order_relaxed) != isSmall)
        wasFileSmall.store(isSmall, std::memory_order_relaxed);
}
// Whether the loop can decode a room, which saves a copy of the text.
static thread_local bool leavesDecoding;
// Replies with all of a regular file, if it has just that size. That is its text if ASCII or UTF-8 will do, and otherwise its bytes.
extern "C" bool Bun__StaticFiles__readExactly(List* reply, int fd, size_t size, bool takesASCII, bool takesUTF8)
{
    std::span<Latin1Character> characters;
    bool isForText = takesASCII, leavesUTF8 = takesUTF8 && leavesDecoding && (sharesCore || size > 4 << 20);
    // Any other text would be copied all the same.
    static std::atomic<bool> wasASCII = true;
    bool isLarge = size > 256 << 10;
    if (noteSize(size); size >= 64 << 10)
        Loop::noteRead(size);
    // With room to find out that there is more.
    auto lent = isLarge && (!isForText || leavesUTF8 || wasASCII || size > 16 << 20) ? Loop::askForRoom(size + 1, isForText) : nullptr;
    RefPtr<StringImpl> storage;
    if (lent)
        characters = { byteCast<Latin1Character>(lent.get()), size + 1 };
    else if (size > 16 << 20 || !(storage = StringImpl::tryCreateUninitialized(size + 1, characters)))
        return false;
    takesUTF8 &= !(lent && leavesUTF8);
    Detour detour(characters.size());
    Bytes bytes = byteCast<uint8_t>(characters), piece = detour.room;
    for (bool isShort = false; bytes.size() > 1 || !isShort;) {
        Bytes room = piece.empty() ? bytes : piece;
        int64_t count = checked([&] { return read(fd, room.data(), room.size()); });
        if (count < 0 || count >= std::ssize(bytes) || (!count && bytes.size() > 1))
            return false;
        takesASCII = takesASCII && !simdutf::validate_ascii_with_errors(byteCast<char>(room.data()), count).error;
        // This thread goes on with what it has to decode.
        if (takesUTF8 && !takesASCII && !piece.empty())
            memcpy(bytes.data(), room.data(), count), piece = {};
        if (!piece.empty())
            copyPastCache(bytes.data(), room.data(), count);
        bytes = bytes.subspan(count), isShort = count < std::ssize(room);
    }
    detour.finish(size);
    bytes = byteCast<uint8_t>(characters).first(size);
    if (isLarge && isForText)
        wasASCII = takesASCII;
    if (lent && (takesASCII || leavesUTF8))
        reply->emplace_back(Block { std::move(lent), size, takesASCII ? Block::ASCII : Block::UTF8 });
    else if (lent && !takesUTF8)
        reply->emplace_back(Block { std::move(lent), size, isForText ? Block::Foreign : Block::Room });
    else if (takesASCII)
        reply->emplace_back(String(StringImpl::createSubstringSharingImpl(*storage, 0, size)));
    else if (!takesUTF8)
        reply->emplace_back(Block { { bytes.data(), [storage = std::move(storage)](uint8_t*) {} }, size });
    else if (String text = textOf(bytes, "utf8"_s); !text.isEmpty())
        reply->emplace_back(std::move(text));
    else
        return false;
    return true;
}

// A server that is not in parts reads on the threads of the engine, like its other calls. But the bytes stay out of the engine's heap.

struct Contents {
    // Undefined if the engine has to read the file.
    Value value;
    int error = 0;
    size_t size() const
    {
        if (auto* text = std::get_if<String>(&value.held))
            return text->sizeInBytes();
        return value.bytes() ? value.bytes()->size() : 0;
    }
};
// The loop copies each file, which that of Bun need not do, and the threads would read on meanwhile. So while they are far ahead, they pause.
// That is only for twice as long as it has been copying and collecting, and never for a slow program: reads that waited for one would see later changes.
class Lead {
public:
    void add(size_t size) { m_bytes += size; }
    void pause()
    {
        for (Seconds time; isFar() && (time = m_patience.spend());)
            usleep(time.microsecondsAs<unsigned>());
    }
    // These are for the loop.
    void beginCopy(size_t size) { m_bytes -= size, m_hasCopied = true, m_copyStart = isFar() ? MonotonicTime::now() : MonotonicTime(); }
    void endCopy()
    {
        if (auto start = std::exchange(m_copyStart, {}))
            noteDelay(start);
    }
    // Only the first after a copy counts. Any further ones are for the program's own garbage.
    void noteCollection(MonotonicTime start)
    {
        if (std::exchange(m_hasCopied, false))
            noteDelay(start);
    }

private:
    // A collection may be part of a copy.
    void noteDelay(MonotonicTime start)
    {
        if (!isFar())
            return;
        auto now = MonotonicTime::now();
        m_patience.earn(2 * (now - std::max(start, std::exchange(m_countedUntil, now))));
    }
    bool isFar() const { return m_bytes > 8 << 20; }
    Loop::Patience m_patience { 500_us, 10_ms };
    // Of the files that the loop has yet to copy.
    std::atomic<size_t> m_bytes;
    MonotonicTime m_copyStart, m_countedUntil;
    bool m_hasCopied = false;
};
static constinit Lead lead;
void noteCollection(MonotonicTime start) { lead.noteCollection(start); }
static Contents contentsOf(std::string path, const String& encoding)
{
    struct stat s;
    if (syscall(SYS_newfstatat, AT_FDCWD, path.c_str(), &s, 0))
        return { {}, -errno };
    if (!S_ISREG(s.st_mode) || static_cast<size_t>(s.st_size) > maxLength / 2)
        return {};
    SetForScope scope(worksForServer, true);
    List reply = std::get<List>(fileJob(encoding == "text"_s ? "readPart" : "readFile", { 0, {}, byteCast<uint8_t>(std::span(path)) }, { 0, encoding, {} }, 0, -1, 0, 0).held);
    return { reply.size() == 2 ? std::move(reply[0]) : Value() };
}
static auto& finishedReads()
{
    static NeverDestroyed<std::map<uint64_t, Contents>> all;
    return all.get();
}
struct PendingRead {
    uint64_t id;
    std::string path;
    String encoding;
    JSC::Strong<JSC::JSPromise> promise;
    Contents contents;

    static void run(PendingRead* read) { lead.pause(), read->contents = contentsOf(read->path, read->encoding), lead.add(read->contents.size()); }
    static void finish(PendingRead* given)
    {
        std::unique_ptr<PendingRead> read(given);
        finishedReads().emplace(read->id, std::move(read->contents));
        read->promise->fulfill(read->promise->vm(), JSC::jsNumber(read->id));
    }
};
extern "C" void Bun__StaticFiles__readInPool(JSC::JSGlobalObject*, PendingRead*, void (*run)(PendingRead*), void (*finish)(PendingRead*));
// Offers a promise of the id, which is for fileTakeRead. Returns 0 if the engine has to read the file.
static uint64_t fileOfferRead(std::string path, StringView encoding, uint64_t id)
{
    if (path.empty() || path.size() >= 1024 || path.contains('\0') || !Bun__StaticFiles__isOnlyOnDisk({ path.data(), path.size() }))
        return 0;
    // The loop would only notice once it has taken all the files of a first request.
    if (!Memory::hasServed && Loop::isServing())
        Memory::hasServed = true;
    return offer([id, path = std::move(path), encoding = encoding.toString()](JSC::JSGlobalObject* realm) mutable -> JSC::JSValue {
        auto* promise = JSC::JSPromise::create(realm->vm(), realm->promiseStructure());
        auto* read = new PendingRead { id, std::move(path), std::move(encoding), { realm->vm(), promise }, {} };
        return Bun__StaticFiles__readInPool(realm, read, PendingRead::run, PendingRead::finish), promise;
    });
}
// The text or the bytes, and the room that they take. Only the error if the file is missing, and nothing if the engine has to read it.
// It gets 0 once a large one has been copied.
static List fileTakeRead(uint64_t id)
{
    List reply;
    if (auto found = finishedReads().extract(id); !found)
        lead.endCopy();
    else if (auto& contents = found.mapped(); contents.value.held.index()) {
        size_t size = contents.size();
        reply.emplace_back(std::move(contents.value)), reply.emplace_back(size), Loop::noteCopyOfResult(size), lead.beginCopy(size);
    } else if (contents.error == -ENOENT)
        reply.emplace_back(contents.error);
    return reply;
}
static int fileBurstFits(uint64_t bytes) { return Loop::hasRoomForBurst(bytes); }

// A thread costs more than most calls, so the loop makes those that the kernel answers from its caches.

// It ends with a zero, which is all on a failure. A small program may never need malloc, which takes a megabyte to start.
static Vector<char, 8192> textOfKernel(const char* path)
{
    Vector<char, 8192> text;
    char chunk[4096];
    if (int fd = open(path, O_RDONLY | O_CLOEXEC); fd >= 0) {
        for (ssize_t count; (count = read(fd, chunk, sizeof chunk)) > 0;)
            text.append(std::span(chunk, count));
        close(fd);
    }
    text.append(0);
    return text;
}

// A filter cannot be asked what it kills for. That may include the question for a filter, and a child that would try the calls.
bool mayBeFiltered()
{
    static const bool isTrusted = !strcmp(getenv("BUN_STATIC_TRUST_SECCOMP") ?: "", "1");
    if (isTrusted)
        return false;
    static bool hasFilter = !strstr(textOfKernel("/proc/self/status").begin(), "\nSeccomp:\t0");
    // Native code may add one at any time, but takes the engine.
    return hasFilter || (g_jscConfig.initializeHasBeenCalled && (hasFilter = prctl(PR_GET_SECCOMP)));
}

struct Mounts {
    // Any call on the first can wait, and a read or a write on the second.
    Vector<dev_t, 32> remote, generated;
    time_t expiry = 0;
    bool isKnown = false;
    // Those that open a file without a wait, and take RWF_NOWAIT. On the second, a read sometimes stores its time.
    Vector<uint64_t, 16> withoutAtime {}, withRelatime {};
    // Those that have the status of a file along with its name.
    Vector<uint64_t, 32> local {};
    // Whether one of the others might ask a server for it, even with AT_STATX_DONT_SYNC.
    bool mayAskServer = false;
};
static const Mounts& mounts()
{
    static NeverDestroyed<Mounts> found;
    timespec now;
    clock_gettime(CLOCK_MONOTONIC_COARSE, &now);
    if (now.tv_sec < found->expiry)
        return found;
    auto table = textOfKernel("/proc/self/mountinfo");
    found.get() = { {}, {}, now.tv_sec + 5, table.size() > 1 };
    for (char *rest = table.begin(), *line; (line = strsep(&rest, "\n"));) {
        const char *type = strstr(line, " - "), *device = strchr(line, ':');
        if (!type || !device)
            continue;
        while (device > line && *device != ' ')
            device--;
        char* colon;
        unsigned high = strtoul(device, &colon, 10);
        auto isOneOf = [&](std::string_view names) { return names.contains(std::string_view(type + 2, strcspn(type + 3, " ") + 2)); };
        if (isOneOf(" ext2 ext3 ext4 xfs btrfs f2fs overlay tmpfs ramfs rootfs squashfs erofs "))
            found->local.append(strtoul(line, nullptr, 10));
        if (isOneOf(" ext4 xfs btrfs f2fs ")) {
            // A space in a path is escaped.
            std::string_view options(line, type);
            for (int field = 0; field < 5; field++)
                options.remove_prefix(options.find(' ') + 1);
            if (bool never = options.starts_with("ro") || options.contains(",noatime"); never || options.contains(",relatime"))
                (never ? found->withoutAtime : found->withRelatime).append(strtoul(line, nullptr, 10));
        }
        if (isOneOf(" ext2 ext3 ext4 xfs btrfs f2fs zfs bcachefs overlay tmpfs ramfs rootfs devtmpfs devpts squashfs erofs vfat "))
            continue;
        // Nearly every machine with systemd has this one, which only leads to binfmt_misc.
        bool isGenerated = (isOneOf(" autofs ") && strstr(line, " / /proc/sys/fs/binfmt_misc ")) || isOneOf(" proc sysfs cgroup cgroup2 debugfs tracefs securityfs selinuxfs configfs pstore efivarfs bpf mqueue hugetlbfs nsfs fusectl binfmt_misc ");
        found->mayAskServer |= !isGenerated && !isOneOf(" nfs nfs4 autofs virtiofs rpc_pipefs ") && strncmp(type + 3, "fuse", 4);
        (isGenerated ? found->generated : found->remote).append(makedev(high, strtoul(colon + 1, nullptr, 10)));
    }
    return found;
}

constexpr uint64_t onSameMount = 1, inCache = 0x20;
static int find(int from, const char* name, uint64_t where, uint64_t flags = O_PATH | O_NOFOLLOW)
{
    constexpr long openat2 = 437;
    uint64_t how[] = { flags | O_CLOEXEC, 0, where };
    return checked([&] { return syscall(openat2, from, name, how, sizeof how); });
}

// That may wait for the journal, even with RWF_NOWAIT.
static bool needsNewAtime(const struct statx& s)
{
    auto exact = [](statx_timestamp t) { return std::pair(t.tv_sec, t.tv_nsec); };
    return exact(s.stx_atime) <= std::max(exact(s.stx_mtime), exact(s.stx_ctime)) || s.stx_atime.tv_sec < time(nullptr) - 24 * 3600 + 2;
}
// Kernels that have this call may start to read what is missing even with RWF_NOWAIT. Some refuse it unless the user owns or may write the file.
static bool mayLackPages(int fd, uint64_t size)
{
    constexpr long cachestat = 451;
    uint64_t range[] = { 0, size }, counts[5];
    return syscall(cachestat, fd, range, counts, 0) ? errno != ENOSYS : counts[0] * getpagesize() < size;
}
// Older headers have no stx_mnt_id.
static uint64_t mountOf(const struct statx& s) { return std::bit_cast<std::array<uint64_t, 32>>(s)[18]; }
// Without a call of its file system.
static uint64_t mountOf(int fd)
{
    auto facts = textOfKernel(("/proc/self/fdinfo/" + std::to_string(fd)).c_str());
    const char* line = strstr(facts.begin(), "mnt_id:");
    return line ? strtoul(line + strlen("mnt_id:"), nullptr, 10) : -1;
}
int cachedStatus(const char* path, bool follows, struct statx& s)
{
    static bool isUnknownCall;
    if (isUnknownCall || !*path || mayBeFiltered() || !Bun__StaticFiles__isOnlyOnDisk({ path, strlen(path) }))
        return -EAGAIN;
    // Really opening a FIFO, a device or a remote file would have effects, or wait.
    int fd = find(AT_FDCWD, path, inCache, O_PATH | (follows ? 0 : O_NOFOLLOW));
    if (isUnknownCall = fd == -ENOSYS || fd == -EINVAL; fd < 0)
        return fd == -ENOENT ? fd : -EAGAIN;
    constexpr unsigned withMount = 0x1000;
    auto& table = mounts();
    bool isLocal = table.isKnown && (!table.mayAskServer || std::ranges::count(table.local, mountOf(fd)))
        && !syscall(SYS_statx, fd, "", AT_EMPTY_PATH | AT_STATX_DONT_SYNC, STATX_BASIC_STATS | STATX_BTIME | withMount, &s)
        && std::ranges::count(table.local, mountOf(s));
    return syscall(SYS_close, fd), isLocal ? 0 : -EAGAIN;
}
int openCached(const char* path, size_t& size)
{
    // Where hardly any file fits, most attempts are left out.
    static unsigned misses;
    if (++misses > 32 && misses % 7)
        return -EAGAIN;
    struct statx s;
    if (int error = cachedStatus(path, true, s))
        return misses = error == -ENOENT ? 0 : misses, error;
    auto& table = mounts();
    if (size = S_ISREG(s.stx_mode) ? s.stx_size : 0; size > 1 << 20)
        return misses = 0, -EAGAIN;
    bool fits = size && (std::ranges::count(table.withoutAtime, mountOf(s)) || (std::ranges::count(table.withRelatime, mountOf(s)) && !needsNewAtime(s)));
    // With O_NONBLOCK, it does not wait for the holder of a lease.
    int fd = fits ? find(AT_FDCWD, path, inCache, O_RDONLY | O_NONBLOCK | O_NOCTTY) : -1;
    if (fd < 0)
        return -EAGAIN;
    timeSeen = s.stx_mtime;
    return mayLackPages(fd, size) ? (close(fd), -EAGAIN) : (misses = 0, fd);
}
bool readCached(int fd, Bytes bytes)
{
    char more;
    iovec pieces[] = { { bytes.data(), bytes.size() }, { &more, 1 } };
    bool isWhole = syscall(SYS_preadv2, fd, pieces, 2, 0l, 0l, RWF_NOWAIT) == std::ssize(bytes);
    return syscall(SYS_close, fd), isWhole;
}
static Value failure(StringView call, std::string_view path, int error) { return List { call.toString(), decode(path), String(""_s), error }; }
static Value success(Value&& result)
{
    List reply;
    return reply.reserve(3), reply.push_back(std::move(result)), reply.emplace_back(0), std::move(reply);
}
// Read from the caches since the loop last came round. All that is in the heap at once.
static size_t bytesOfBurst;
// These two reply as fileJob, or with nothing.
static Value cachedContent(const Argument& file, StringView encoding)
{
    std::string path = file.utf8();
    size_t size = 0;
    int fd = path.contains('\0') ? -1 : openCached(path.c_str(), size);
    if (fd < 0)
        return fd == -ENOENT ? failure("open"_s, path, fd) : Value();
    noteSize(size), bytesOfBurst += size;
    std::span<Latin1Character> characters;
    RefPtr storage = StringImpl::tryCreateUninitialized(size, characters);
    if (!storage)
        return close(fd), Value();
    Bytes bytes = byteCast<uint8_t>(characters);
    if (!readCached(fd, bytes))
        return {};
    if ((encoding == "utf8"_s || encoding == "text"_s) && !simdutf::validate_ascii_with_errors(byteCast<char>(bytes.data()), size).error)
        return success(String(std::move(storage)));
    if (encoding == "buffer"_s || encoding == "text"_s)
        return success(Block { { bytes.data(), [storage = std::move(storage)](uint8_t*) {} }, size });
    String text = textOf(bytes, encoding);
    return text.isEmpty() ? Value() : success(std::move(text));
}
static Value cachedAnswer(Arguments call)
{
    auto name = call[0].text;
    // Other modes may need a list of access from the disk. And this asks for the real user.
    bool asksForName = ((name == "access"_s && !call[3].number) || name == "exists"_s) && !mayBeFiltered() && getuid() == geteuid();
    if (!asksForName && name != "stat"_s && name != "lstat"_s)
        return {};
    std::string path = call[1].utf8();
    struct statx s;
    int error = path.contains('\0') ? -EAGAIN : cachedStatus(path.c_str(), name != "lstat"_s, s);
    if (error != -ENOENT)
        return error ? Value() : callNative(fileJob, call);
    return name == "exists"_s ? success(0) : asksForName || call[3].number ? failure(name, path, error)
                                                                           : Value();
}

// With "areInline", a thread only gets the calls that can wait for something other than a local disk.

// As in files.js.
enum Use { Name,
    TwoNames,
    Opening,
    Part,
    Whole,
    Waiting };
// With one of those: the call may free the blocks of its file, always or if that has no name left. That takes time for each.
constexpr int Freeing = 8, Closing = 16;
// Of the last file that was looked at in order to be read whole, or 0. Those of the kernel have no blocks.
static size_t knownSize;
static bool mayWaitAt(int fd, const char* path, int use)
{
    struct statx s;
    if (syscall(SYS_statx, fd, path, AT_EMPTY_PATH | AT_STATX_DONT_SYNC, STATX_TYPE | STATX_SIZE | STATX_NLINK | STATX_BLOCKS | (wantsTime ? STATX_MTIME : 0), &s))
        return errno != ENOENT && errno != ENOTDIR;
    knownSize = use == Whole && S_ISREG(s.stx_mode) && s.stx_blocks ? s.stx_size : 0;
    if (s.stx_size > 4 << 20 && (use & Freeing || (use & Closing && !s.stx_nlink)))
        return true;
    use %= Freeing;
    auto isOn = [&](auto& devices) { return std::ranges::count(devices, makedev(s.stx_dev_major, s.stx_dev_minor)); };
    if (S_ISLNK(s.stx_mode) || isOn(mounts().remote))
        return true;
    if (use < Opening)
        return false;
    timeSeen = s.stx_mtime;
    return !(S_ISREG(s.stx_mode) || S_ISDIR(s.stx_mode)) || (use > Opening && isOn(mounts().generated)) || (use == Whole && s.stx_size > 1 << 20);
}
static bool mayWait(const Argument& file, int use, bool onlyReads = false)
{
    if (use % Freeing == Waiting || !mounts().isKnown)
        return true;
    if (use < Opening && mounts().remote.isEmpty())
        return false;
    if (isDescriptor(file))
        return mayWaitAt(file.as<int>(), "", use);
    std::string path = file.utf8();
    if (mounts().remote.isEmpty())
        return mayWaitAt(AT_FDCWD, path.c_str(), use);
    // A link can lead anywhere, so this asks the kernel's cache of names, which never waits. Nor does a search that stays on a local mount.
    int fd = find(AT_FDCWD, path.c_str(), inCache);
    if (fd == -ENOENT && onlyReads)
        return false;
    // What does not exist is where its directory is.
    for (size_t end = path.size(); end && (fd == -ENOENT || fd == -EAGAIN);) {
        size_t rest = path.rfind('/', end - 1) + 1;
        end = rest ? rest - 1 : 0;
        int directory = fd = find(AT_FDCWD, rest ? path.substr(0, rest).c_str() : ".", inCache);
        if (directory < 0)
            continue;
        fd = mayWaitAt(directory, "", Name) ? -EXDEV : find(directory, ("./" + path.substr(rest)).c_str(), onSameMount);
        if (close(directory); fd < 0)
            return fd != -ENOENT;
    }
    if (fd < 0)
        return true;
    bool result = mayWaitAt(fd, "", use);
    return close(fd), result;
}

// With its size, a file takes one read and no spare room. Returns nothing if it has to be read in the usual way.
static ALWAYS_INLINE Value knownContent(const Argument& file, StringView encoding, size_t size)
{
    bool isText = encoding == "utf8"_s || encoding == "utf-8"_s;
    if (file.text.isNull() || !(isText || encoding == "buffer"_s || encoding == "text"_s))
        return {};
    std::string path = file.utf8();
    int fd = path.contains('\0') || path.starts_with("/$") ? -1 : syscall(SYS_openat, AT_FDCWD, path.c_str(), O_RDONLY | O_NOCTTY | O_CLOEXEC);
    if (fd < 0)
        return {};
    List reply;
    reply.reserve(2);
    bool isRead = Bun__StaticFiles__readExactly(&reply, fd, size, encoding != "buffer"_s, isText);
    if (syscall(SYS_close, fd); !isRead)
        return {};
    return reply.emplace_back(0), std::move(reply);
}

// Nor may the calls add up, or go on once the disk has turned out to be slow.
static struct InlineTime {
    static constexpr Seconds burst = 10_ms, slow = 10_ms, maxPause = 5_s;
    // To give a call to a thread would take this one about as long, and less among many.
    static constexpr Seconds handOver = 50_us, busyHandOver = 10_us;
    MonotonicTime began, pausedUntil;
    Seconds spent;
    // Not so for a program that makes one small call at a time.
    bool gainsFromThread = false;
    // How long such calls have slept, less what threads would have cost.
    Seconds waited;
    Seconds pause;
    // To tell sleep from work takes a system call, so only the calls after a long one are watched.
    unsigned callsToWatch = 0;
    long sleepsBefore = 0;

    static long sleeps()
    {
        rusage usage;
        return getrusage(RUSAGE_THREAD, &usage) ? 0 : usage.ru_nvcsw;
    }
    // A burst lasts until the loop delivers the reply to its first call.
    bool begin(bool isFirst, bool evenInServers = false)
    {
        // Even a local disk can stall, and all the clients of a server would wait for that one call.
        if (!evenInServers && Loop::isServing())
            return false;
        began = MonotonicTime::now();
        if (isFirst)
            spent = {};
        if (spent >= burst || began < pausedUntil)
            return false;
        gainsFromThread = !isFirst;
        if (callsToWatch)
            sleepsBefore = sleeps();
        return true;
    }
    void end()
    {
        auto now = MonotonicTime::now();
        Seconds took = now - began;
        long sleepsNow = took > handOver * 2 ? sleeps() : sleepsBefore;
        bool mayHaveSlept = std::exchange(sleepsBefore, sleepsNow) != sleepsNow, hasSlept = mayHaveSlept && callsToWatch;
        callsToWatch = mayHaveSlept ? 512 : callsToWatch - !!callsToWatch;
        spent += std::max(took - handOver, 0_s);
        waited = std::max(waited + (hasSlept && gainsFromThread ? took : 0_s) - busyHandOver, 0_s);
        if (took <= slow && waited <= slow)
            return;
        // Each new try of a disk that stays slow blocks the loop again.
        bool staysSlow = hasSlept && began < pausedUntil + pause;
        pause = std::min(std::max({ took * 10, waited * 10, staysSlow ? pause * 2 : 0_s }), maxPause);
        pausedUntil = now + pause;
        waited = {};
    }
} inlineTime;

// If so, fileIsDone has to follow the call.
static bool fileIsAtHand(Argument path, bool isFirst) { return inlineTime.begin(isFirst) && !mayWait(path, Name, true); }
static void fileIsDone() { inlineTime.end(); }
static bool filesAreInline() { return areInline; }
static bool fileIsCached(std::string path)
{
    struct statx s;
    return !cachedStatus(path.c_str(), true, s);
}
extern "C" unsigned Bun__StaticTier__threadCount();
// As in files.js and bunfile.js. They come with the use.
constexpr int First = 32, EvenInServers = 64, AmongMany = 128, BesideOthers = 256;
// Takes the use in front of the arguments of fileJob, and returns nothing if that has to be given to a thread.
static Value fileTry(Arguments given)
{
    RELEASE_ASSERT(given.size() > 4);
    int use = given[0].as<int>() & ~(First | EvenInServers | AmongMany | BesideOthers);
    prepare(given[2]);
    auto name = given[1].text;
    bool readsAll = name == "readFile"_s || (name == "readPart"_s && given.size() > 5 && given[5].number < 0);
    bool triesCache = readsAll && !given[4].as<int64_t>() && !isDescriptor(given[2]);
    if (given[0].as<int>() & First)
        bytesOfBurst = 0;
    bool isFarAhead = triesCache && bytesOfBurst > 4 << 20;
    if (!(triesCache && Loop::isServing())) {
        if (!areInline && !(given[0].as<int>() & EvenInServers)) {
            if (given[0].as<int>() & AmongMany || isFarAhead)
                return {};
            Value reply = triesCache ? cachedContent(given[2], given[3].text) : cachedAnswer(given.subspan(1));
            if (name == "readPart"_s)
                addTime(reply);
            return reply;
        }
        triesCache = false;
    } else if (isFarAhead && !(given[0].as<int>() & EvenInServers) && !Loop::hasRoomForBurst(bytesOfBurst)) {
        return {};
    } else if (static int crowding; !areInline && !(given[0].as<int>() & EvenInServers)) {
        // The loop is what limits a busy server.
        crowding = std::clamp(crowding + (given[0].as<int>() & BesideOthers ? 1 : -1), 0, 256);
        if (crowding > 128 && wasFileSmall.load(std::memory_order_relaxed) && Bun__StaticTier__threadCount() > 2)
            return {};
    }
    int flags = name == "readFile"_s || name == "open"_s || name == "writeFile"_s || name == "appendFile"_s ? given[4].as<int>() : 0;
    bool onlyReads = name == "stat"_s || name == "lstat"_s || name == "access"_s || name == "readdir"_s || name == "readlink"_s
        || ((name == "readFile"_s || name == "open"_s) && !(flags & O_CREAT));
    bool frees = flags & O_TRUNC || name == "unlink"_s || name == "rm"_s || name == "writeBlob"_s || name.endsWith("truncate"_s);
    if (!inlineTime.begin(given[0].as<int>() & First, triesCache || given[0].as<int>() & EvenInServers))
        return {};
    SetForScope scope(wantsTime, name == "readPart"_s);
    timeSeen.reset();
    if (triesCache) {
        Value reply = cachedContent(given[2], given[3].text);
        inlineTime.end();
        if (wantsTime)
            addTime(reply);
        return reply;
    }
    knownSize = 0;
    // This can wait for the disk too, so its time counts either way.
    bool needsThread = mayWait(given[2], use | (frees ? Freeing : 0) | (name == "close"_s ? Closing : 0), onlyReads)
        || (use == TwoNames && mayWait(given[3], use | Freeing));
    inlineTime.gainsFromThread |= needsThread;
    if (!needsThread && Loop::hasHeldReads)
        Loop::finishReadsBefore(given.subspan(1));
    Value reply = !needsThread && knownSize && !flags && name == "readFile"_s ? knownContent(given[2], given[3].text, knownSize) : Value();
    if (!needsThread && !reply.held.index())
        reply = callNative(fileJob, given.subspan(1));
    inlineTime.end();
    if (wantsTime)
        addTime(reply);
    return reply;
}

// As fileJob, with a few more operations, for runtime/files.js. A text in the place of bytes is ASCII, or is to be filled.
static Value filePlainJob(std::string name, Argument file, Argument other, double a, double b)
{
    std::string path = file.utf8();
    bool hasData = name == "fill" || name == "appendFile" || name.starts_with("write");
    if (hasData && !other.text.isNull() && other.text.is8Bit())
        other = { 0, {}, spanConstCast<uint8_t>(byteCast<uint8_t>(other.text.span8())) };
    // Replies whether the file has had just so many bytes.
    if (name == "fill") {
        int fd = open(path.c_str(), O_RDONLY | O_NOCTTY | O_CLOEXEC);
        if (fd < 0)
            return success(0);
        Bytes rest = other.bytes;
        for (int64_t count; !rest.empty() && (count = checked([&] { return pread(fd, rest.data(), rest.size(), other.bytes.size() - rest.size()); })) > 0;)
            rest = rest.subspan(count);
        char more;
        bool isWhole = rest.empty() && !pread(fd, &more, 1, other.bytes.size());
        return close(fd), success(isWhole);
    }
    if (name != "stat" && name != "lstat" && name != "readSmall" && name != "writeRegular")
        return fileJob(name, file, other, a, b, 0, 0);
    struct statx s;
    int error = checked([&] { return syscall(SYS_statx, AT_FDCWD, path.c_str(), name == "lstat" ? AT_SYMLINK_NOFOLLOW : 0, STATX_BASIC_STATS | STATX_BTIME, &s); });
    bool isRegular = !error && S_ISREG(s.stx_mode);
    // This one makes the directories.
    if (name == "writeRegular" && error)
        return fileJob("writeBlob", file, other, true, true, 0, 0);
    if (name == "writeRegular")
        return isRegular ? fileJob("writeFile", file, other, O_WRONLY | O_CREAT | O_TRUNC, 0666, 0, 0) : failure("open"_s, path, -EINVAL);
    if (name != "readSmall")
        return error ? failure(StringView::fromLatin1(name.c_str()), path, error) : success(Buffer(asByteSpan(s)));
    // In place of the content, it replies with three items for a huge file, which are its size, and for an unusual one if "a" says so.
    if (error == -ENOENT)
        return failure("open"_s, path, error);
    if (isRegular ? s.stx_size > maxLength / 2 : a)
        return List { isRegular ? s.stx_size : 0, 0, 0 };
    SetForScope scope(leavesDecoding, true);
    Value reply = isRegular && s.stx_blocks && s.stx_size ? knownContent(file, other.text, s.stx_size) : Value();
    return reply.held.index() ? std::move(reply) : fileJob("readFile", file, { 0, "buffer"_s, {} }, 0, 0, 0, 0);
}

static int fileDuplicate(int fd)
{
    return checked([&] { return fcntl(fd, F_DUPFD_CLOEXEC, 3); });
}
// Returns the new position.
static int64_t fileSkip(int fd, size_t count)
{
    return checked([&] { return lseek(fd, count, SEEK_CUR); });
}

static int notifierOpen()
{
    return checked([] { return inotify_init1(IN_CLOEXEC | IN_NONBLOCK); });
}
static int notifierAdd(int fd, std::string path, uint32_t mask)
{
    return checked([&] { return inotify_add_watch(fd, path.c_str(), mask); });
}
static void notifierRemove(int fd, int watch) { inotify_rm_watch(fd, watch); }

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(fileJob), STATIC_NATIVE(fileCall), STATIC_NATIVE(fileTry), STATIC_NATIVE(fileIsAtHand), STATIC_NATIVE(fileIsDone), STATIC_NATIVE(fileDuplicate), STATIC_NATIVE(fileSkip),
        STATIC_NATIVE(notifierOpen), STATIC_NATIVE(notifierAdd), STATIC_NATIVE(notifierRemove), STATIC_NATIVE(fileOfferRead), STATIC_NATIVE(fileTakeRead), STATIC_NATIVE(fileBurstFits),
        STATIC_NATIVE(filesAreInline), STATIC_NATIVE(fileIsCached), STATIC_NATIVE(filePlainJob) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Files

#endif
