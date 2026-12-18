// For runtime/system/files.js and watchers.js. The operations are those of node:fs, in src/runtime/node/node_fs_static_tier.rs.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "headers-handwritten.h"
#include <fcntl.h>
#include <sys/inotify.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>

namespace Bun::StaticTier::Natives::Files {

struct Request {
    struct {
        const void* data;
        size_t count;
    } name, path, other;
    double numbers[4];
    int fd;
};
// The static heap has no longer sequence, so nothing stands in its place.
constexpr size_t maxLength = 1 << 29;
struct Reply {
    List* list;
    void (*addNumber)(List*, double) = [](List* to, double x) { to->emplace_back(x); };
    void (*addText)(List*, const BunString&) = [](List* to, const BunString& given) {
        String text = given.toWTFString();
        to->push_back(text.length() < maxLength ? Value(std::move(text)) : Value());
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
extern "C" void Bun__StaticFiles__prepare(bool isEmbedded);

static bool isDescriptor(const Argument& file) { return file.text.isNull() && !file.bytes.data(); }
static void prepare(const Argument& file)
{
    constexpr auto root = "/$bunfs"_s;
    Bun__StaticFiles__prepare(file.text.startsWith(root) || spanHasPrefix(file.bytes, byteCast<uint8_t>(root.span())));
}

// The results and 0. Or the name of a call, two paths and an errno.
static Value fileJob(std::string name, Argument file, Argument other, double a, double b, double c, double d)
{
    std::string path = file.utf8(), text = other.text.isNull() ? "" : other.utf8();
    Bytes bytes = other.text.isNull() ? other.bytes : Bytes(reinterpret_cast<uint8_t*>(text.data()), text.size());
    Request request { { name.data(), name.size() }, { path.data(), path.size() }, { bytes.data(), bytes.size() }, { a, b, c, d }, isDescriptor(file) ? file.as<int>() : -1 };
    List list;
    list.reserve(20);
    int error = Bun__StaticFiles__call(request, { &list });
    // Bun raises the limit when the engine starts.
    if (rlimit limit; error == -EMFILE && !getrlimit(RLIMIT_NOFILE, &limit) && std::exchange(limit.rlim_cur, limit.rlim_max) < limit.rlim_max && !setrlimit(RLIMIT_NOFILE, &limit))
        error = (list.clear(), Bun__StaticFiles__call(request, { &list }));
    return list.emplace_back(error), std::move(list);
}
static Value fileCall(Arguments given)
{
    if (given.size() > 1)
        prepare(given[1]);
    return callNative(fileJob, given);
}

// A thread costs several times as much as most calls, so it only gets those that can wait for something other than a local disk.

struct Mounts {
    // Any call on the first can wait, and a read or a write on the second.
    std::vector<dev_t> remote, generated;
    time_t expiry = 0;
    bool isKnown = false;
};
static const Mounts& mounts()
{
    static NeverDestroyed<Mounts> found;
    timespec now;
    clock_gettime(CLOCK_MONOTONIC_COARSE, &now);
    if (now.tv_sec < found->expiry)
        return found;
    std::string table;
    char chunk[4096];
    if (int fd = open("/proc/self/mountinfo", O_RDONLY | O_CLOEXEC); fd >= 0) {
        for (ssize_t count; (count = read(fd, chunk, sizeof chunk)) > 0;)
            table.append(chunk, count);
        close(fd);
    }
    found.get() = { {}, {}, now.tv_sec + 5, !table.empty() };
    for (char *rest = table.data(), *line; (line = strsep(&rest, "\n"));) {
        const char *type = strstr(line, " - "), *device = strchr(line, ':');
        if (!type || !device)
            continue;
        while (device > line && *device != ' ')
            device--;
        char* colon;
        unsigned high = strtoul(device, &colon, 10);
        auto isOneOf = [&](std::string_view names) { return names.contains(std::string_view(type + 2, strcspn(type + 3, " ") + 2)); };
        if (isOneOf(" ext2 ext3 ext4 xfs btrfs f2fs zfs bcachefs overlay tmpfs ramfs rootfs devtmpfs devpts squashfs erofs vfat "))
            continue;
        // Nearly every machine with systemd has this one, which only leads to binfmt_misc.
        bool isGenerated = (isOneOf(" autofs ") && strstr(line, " / /proc/sys/fs/binfmt_misc ")) || isOneOf(" proc sysfs cgroup cgroup2 debugfs tracefs securityfs selinuxfs configfs pstore efivarfs bpf mqueue hugetlbfs nsfs fusectl binfmt_misc ");
        (isGenerated ? found->generated : found->remote).push_back(makedev(high, strtoul(colon + 1, nullptr, 10)));
    }
    return found;
}

// As in files.js.
enum Use { Name,
    TwoNames,
    Opening,
    Part,
    Whole,
    Waiting };
static bool mayWaitAt(int fd, const char* path, int use)
{
    struct statx s;
    if (syscall(SYS_statx, fd, path, AT_EMPTY_PATH | AT_STATX_DONT_SYNC, STATX_TYPE | STATX_SIZE, &s))
        return errno != ENOENT && errno != ENOTDIR;
    auto isOn = [&](const std::vector<dev_t>& devices) { return std::ranges::count(devices, makedev(s.stx_dev_major, s.stx_dev_minor)); };
    if (S_ISLNK(s.stx_mode) || isOn(mounts().remote))
        return true;
    if (use < Opening)
        return false;
    return !(S_ISREG(s.stx_mode) || S_ISDIR(s.stx_mode)) || (use > Opening && isOn(mounts().generated)) || (use == Whole && s.stx_size > 1 << 20);
}
static bool mayWait(const Argument& file, int use, bool onlyReads = false)
{
    if (use == Waiting || !mounts().isKnown)
        return true;
    if (use < Opening && mounts().remote.empty())
        return false;
    if (isDescriptor(file))
        return mayWaitAt(file.as<int>(), "", use);
    std::string path = file.utf8();
    if (mounts().remote.empty())
        return mayWaitAt(AT_FDCWD, path.c_str(), use);
    // A link can lead anywhere, so this asks the kernel's cache of names, which never waits. Nor does a search that stays on a local mount.
    constexpr long openat2 = 437, onSameMount = 1, inCache = 0x20;
    auto find = [](int from, const char* name, uint64_t where) -> int {
        uint64_t how[] = { O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, where };
        return checked([&] { return syscall(openat2, from, name, how, sizeof how); });
    };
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
static bool fileIsAtHand(Argument path) { return !mayWait(path, Name, true); }
// Takes the use in front of the arguments of fileJob, and returns nothing if that has to be given to a thread.
static Value fileTry(Arguments given)
{
    RELEASE_ASSERT(given.size() > 3);
    int use = given[0].as<int>();
    prepare(given[2]);
    auto name = given[1].text;
    bool onlyReads = name == "stat"_s || name == "lstat"_s || name == "access"_s || name == "readdir"_s || name == "readlink"_s
        || ((name == "readFile"_s || name == "open"_s) && given.size() > 4 && !(given[4].as<int>() & O_CREAT));
    return mayWait(given[2], use, onlyReads) || (use == TwoNames && mayWait(given[3], use)) ? Value() : callNative(fileJob, given.subspan(1));
}

static int fileDuplicate(int fd)
{
    return checked([&] { return fcntl(fd, F_DUPFD_CLOEXEC, 3); });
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
    static constexpr Native natives[] = { STATIC_NATIVE(fileJob), STATIC_NATIVE(fileCall), STATIC_NATIVE(fileTry), STATIC_NATIVE(fileIsAtHand), STATIC_NATIVE(fileDuplicate),
        STATIC_NATIVE(notifierOpen), STATIC_NATIVE(notifierAdd), STATIC_NATIVE(notifierRemove) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Files

#endif
