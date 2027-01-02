// The functions that packages/bun-static/runtime/system calls as "$sys.name(...)". They know neither the engine nor the static heap.
#pragma once

#include "root.h"

#if OS(LINUX) && defined(__GLIBC__) && !defined(BUN_HARDENED) && __has_include(<JavaScriptCore/AOTStaticCode.h>)
#define HAS_STATIC_TIER 1

#include <fcntl.h>
#include <unistd.h>
#include <variant>
#include <wtf/BitVector.h>
#include <wtf/text/CString.h>

struct statx;
struct us_loop_t;
struct us_socket_t;

namespace Bun::StaticTier::Natives {

using Bytes = std::span<uint8_t>;
using Buffer = Vector<uint8_t>;

class Password;

// Each kind converts to every parameter type, so that a wrong one is 0 or empty and never a wild pointer.
struct Argument {
    double number { 0 };
    StringView text;
    Bytes bytes;

    template<typename T> T as() const
    {
        if constexpr (std::is_same_v<std::decay_t<T>, Argument> || std::is_same_v<T, Password>)
            return *this;
        else if constexpr (std::is_same_v<T, StringView>)
            return text;
        else if constexpr (std::is_same_v<T, Bytes>)
            return bytes;
        else if constexpr (std::is_same_v<T, std::string>)
            return utf8();
        else if constexpr (std::is_same_v<T, double>)
            return number;
        else
            return static_cast<T>(fabs(number) < 0x1p63 ? static_cast<int64_t>(number) : 0);
    }
    // Of a string or of bytes. It may have a NUL.
    std::string utf8() const;
};
// Bytes, or a string as UTF-8. If that takes a copy, it is wiped.
class Password : public std::span<const uint8_t> {
    WTF_MAKE_NONCOPYABLE(Password);

public:
    Password(const Argument&);
    ~Password();

private:
    std::unique_ptr<uint8_t[]> m_copy;
};
using Arguments = std::span<const Argument>;
// Whether one of them begins among those bytes.
inline bool has(Arguments given, Bytes bytes)
{
    return std::ranges::any_of(given, [&](auto& x) { return reinterpret_cast<uintptr_t>(x.bytes.data()) - reinterpret_cast<uintptr_t>(bytes.data()) < bytes.size(); });
}

// Bytes from another allocator, which would take long to copy. Nothing else has them.
struct Block {
    // Or a room in the heap, which can become that as it is. See rooms.h.
    enum Kind : size_t {
        Foreign,
        Room,
        ASCII,
        UTF8,
    };
    std::shared_ptr<uint8_t> start;
    size_t size : 62;
    Kind kind : 2 = Foreign;
};

// An array of many small items in one block, for programs in parts. Each is its kind, a number, and that many bytes if it has any.
struct Items {
    // A group is an array of that many items before it.
    enum Kind : uint8_t {
        Number,
        Bytes,
        Latin1,
        Group,
    };
    Vector<uint64_t, 0, CrashOnOverflow, 128> words;

    static size_t wordsFor(size_t size) { return 2 + (size + 7) / 8; }
    void add(Kind kind, double number, std::span<const uint8_t> bytes = {})
    {
        size_t at = words.size();
        words.grow(at + wordsFor(bytes.size()));
        uint64_t* item = &words[at];
        item[0] = kind, item[1] = kind == Number ? std::bit_cast<uint64_t>(number) : static_cast<uint32_t>(number) + bytes.size();
        if (!bytes.empty())
            memcpy(item + 2, bytes.data(), bytes.size());
    }
};

// Undefined, a boolean, a number, a string, a Buffer or an array.
struct Value {
    using List = std::vector<Value>;
    std::variant<std::monostate, bool, double, String, Buffer, Block, List, Items> held;

    Value() = default;
    template<typename T>
        requires(!std::is_same_v<std::decay_t<T>, Value>)
    Value(T&& x)
        : held(static_cast<std::conditional_t<std::is_arithmetic_v<std::decay_t<T>> && !std::is_same_v<std::decay_t<T>, bool>, double, T&&>>(x))
    {
    }
    std::optional<std::span<const uint8_t>> bytes() const
    {
        if (auto* x = std::get_if<Block>(&held))
            return std::span(x->start.get(), x->size);
        if (auto* x = std::get_if<Buffer>(&held))
            return x->span();
        return std::nullopt;
    }
};
using List = Value::List;
String decode(std::string_view utf8);

struct Native {
    const char* name;
    Value (*call)(Arguments);
    const char* result;
};
// For the proofs about a program. No function gets a reference to what it is passed, so this is all of its signature.
template<typename Result, typename... Parameters> constexpr const char* kindOfResult(Result (*)(Parameters...))
{
    if constexpr (std::is_arithmetic_v<Result>)
        return std::is_same_v<Result, bool> ? "boolean" : "number";
    if constexpr (std::is_void_v<Result>)
        return "undefined";
    if constexpr (std::is_same_v<Result, String>)
        return "string";
    return std::is_same_v<Result, List> || std::is_same_v<Result, Items> ? "array" : "unknown";
}
template<typename Result, typename... Parameters> ALWAYS_INLINE Value callNative(Result (*f)(Parameters...), Arguments given)
{
    return [&]<size_t... n>(std::index_sequence<n...>) -> Value {
        const Argument absent;
        auto call = [&] { return f((n < given.size() ? given[n].template as<Parameters>() : absent.template as<Parameters>())...); };
        if constexpr (std::is_void_v<Result>)
            return call(), Value();
        else
            return call();
    }(std::index_sequence_for<Parameters...>());
}
template<typename Result> ALWAYS_INLINE Value callNative(Result (*f)(Arguments), Arguments given) { return f(given); }
#define STATIC_NATIVE(name)                                                                \
    Native                                                                                 \
    {                                                                                      \
        #name, [](Arguments given) { return callNative(name, given); }, kindOfResult(name) \
    }

// Retries after a signal, and returns a failure as a negative errno.
inline int64_t checked(auto call)
{
    for (;;) {
        if (int64_t result = call(); result >= 0 || errno != EINTR)
            return result < 0 ? -errno : result;
    }
}

// As bun_sys::move_above_stdio. A program that has closed one of the three would print to this descriptor, and a child would inherit it.
inline int aboveStdio(int fd)
{
    int moved = fd < 0 || fd > STDERR_FILENO ? -1 : fcntl(fd, F_DUPFD_CLOEXEC, STDERR_FILENO + 1);
    return moved < 0 ? fd : (close(fd), moved);
}

// Objects that JavaScript knows by a number, which is never reused. For the main thread only.
template<typename T> struct Handles {
    static auto& all()
    {
        static NeverDestroyed<std::unordered_map<uint64_t, std::unique_ptr<T>>> table;
        return table.get();
    }
    static uint64_t add(std::unique_ptr<T> o)
    {
        static uint64_t count;
        return all().emplace(++count, std::move(o)), count;
    }
    static T* get(uint64_t id)
    {
        auto found = all().find(id);
        return found == all().end() ? nullptr : found->second.get();
    }
    static void remove(uint64_t id) { all().erase(id); }
};

// Gives native state to the engine. Its operation "offered" takes the number, and returns what the function makes.
using Offer = Function<JSC::JSValue(JSC::JSGlobalObject*)>;
inline uint64_t offer(Offer&& make) { return Handles<Offer>::add(std::make_unique<Offer>(WTF::move(make))); }

#define STATIC_NATIVE_AREAS(X) X(Loop) X(Files) X(Compression) X(Processes) X(Network) X(Utilities) X(Services) X(Servers) X(Web) X(Console) X(Modules) X(Intl) X(Databases) X(Crypto) X(KeyObjects) X(WebCrypto) X(Input)
#define X(area)                    \
    namespace area {               \
    std::span<const Native> all(); \
    }
STATIC_NATIVE_AREAS(X)
#undef X

// Static code has a stack of its own, which a check against the bounds of the thread takes for an overflow. For the main thread only.
void onThreadStack(void (*)(void*), void*);
template<typename Run> void onThreadStack(Run run)
{
    onThreadStack([](void* given) { (*static_cast<Run*>(given))(); }, &run);
}

// While "$sys.callingBack(f, $sys.name, [...])" runs, this calls "f" and gives the number or boolean that it returns.
// Otherwise, or if that throws, it gives NaN. The first error is thrown again when the native returns. Not for onThreadStack.
// With "$sys.callingFromSQL(f, $sys.name, a, b, c)" it is not called again once it has thrown, and the native has to return.
// A text or bytes among the arguments of the native may have moved after a call.
// "f" gets the values, and then copies of what is lent, which must not be in the static heap. Bytes with a number are a Uint8Array, not a Buffer.
// With "mayRefuse", it gives "noRoom" instead of ending the process if those do not fit.
inline double (*callback)(std::span<const Value>, Arguments, bool mayRefuse);
inline double callBack(std::span<const Value> values, Arguments lent = {}, bool mayRefuse = false) { return callback ? callback(values, lent, mayRefuse) : NAN; }
constexpr double noRoom = -INFINITY;

// For the length of one call on the main thread. Its address is much harder to guess than one on the stack of static code.
std::span<uint8_t> roomForInput();

namespace Memory {
struct Level {
    // In bytes. Memory is short once the first is below the second.
    int64_t left, reserve;
    // Whether this process ends if nothing is left.
    bool isFatal;
    // Of what is used: the part that is not this process's, and this process's.
    int64_t others { 0 }, own { 0 };
    // How much more it gets once nothing is left, but slowly, as from swap.
    int64_t beyond { 0 };
    // How much more would be left if nothing ran outside of its group.
    int64_t crowding { 0 };
    bool isScarce() const { return left < std::clamp<int64_t>(own, 1ll << 30, 4ll << 30); }
    // For precautions long before the limit. It is normal for a machine to be mostly in use.
    bool hasMoreThan(int64_t bytes) const { return left + crowding > bytes && !isScarce(); }
    // What is left until the next limit. It is negative beyond all that are known.
    int64_t room() const { return left < 0 ? left + beyond : left; }
    // To the nearest limit, on either side.
    int64_t distance() const { return std::min(std::abs(left), std::abs(room())); }
};
// Takes the bytes that are about to be used.
Level measure(int64_t coming = 0);
// After that, if they are not only asked about.
void noteComing(int64_t bytes);
// Memory of its own that the kernel lists as shared.
inline int64_t sharedBytes;
// Whether addresses or data have a limit. See lean.h.
inline bool isLimited;
int64_t ownBytes();
// Those of files that are resident, and those that are swapped out.
std::pair<int64_t, int64_t> pagedBytes();
// After EMFILE: another thread may have had the last descriptor for a moment, to measure. Returns whether to try again. Only the loop waits for that.
bool awaitReport(unsigned tries);
size_t ramSize();
// The size of memory and the like must be looked up while there are descriptors. The last is for each call that may take some.
void lookUpMachine();
void planLookup(int64_t freeDescriptors);
void countCall();
// Whether it is time to measure again.
bool isStale();
// Far beyond the limit, that is evidently none.
inline bool isNearLimit(const Level& level) { return level.left < 2 * level.reserve && level.left > -level.reserve; }
// See budget.h.
extern "C" void mi_grant_credit(size_t) noexcept;
extern "C" void mi_set_gate(void (*const*)(size_t)) noexcept;
// See addresses.h.
extern "C" void mi_set_on_failure(bool (*const*)(size_t, unsigned)) noexcept;
extern "C" size_t mi_unmap_free_groups(bool onlyCounts) noexcept;
inline pthread_t threadOfProgram;
inline std::atomic<bool> hasServed;
// BUN_STATIC_MEMORY_MB at that time. Other threads cannot call getenv, since foreign code may be changing the environment.
inline const char* givenLimit;
inline void noteServing() { givenLimit = getenv("BUN_STATIC_MEMORY_MB"), hasServed = true; }
// Other threads may let the process grow to this many bytes without asking.
inline std::atomic<int64_t> granted;
// Otherwise that is low only because the program has yet to look for its limit. Under stress it never does, and threads should wait.
inline std::atomic<bool> isGrantFirm;
// For those threads: has_little_memory, and whether a collection is under way that is the first since a job of the engine has begun or ended.
inline std::atomic<bool> isLittleLeft, isCollectingAfterJobs;
inline bool hadJobsSinceCollection;
void renewCreditOfThread(int64_t coming);
// See pressure.h.
inline const struct Runtime {
    Level (*levelOfHeap)();
    // Of a text or of bytes.
    size_t (*mostLength)();
    // It may collect.
    bool (*hasRoomForBytes)(size_t);
    void (*check)();
    void (*relieve)();
    std::shared_ptr<uint8_t> (*lendRoom)(size_t, bool isForText);
    // See handover.h.
    void (*handOver)(char* to, char* from, size_t bytes, size_t all);
    void (*checkAndCollect)();
    void (*collectIfPressed)();
    void (*runParser)(size_t length, const std::function<void()>&);
    double (*collectInLull)();
    // For runtime/system/descriptors.js.
    void (*tellOfDescriptors)();
    size_t (*sizeOfEngine)();
    void (*makeRoomForThreads)(int64_t coming);
    bool (*haveChunksPiledUp)();
    void (*releaseChunks)(int waiting);
    // What the system would still map, with "isLimited".
    size_t (*stillAllowed)();
}* runtime;
}
namespace Loop {
void start();
// In milliseconds.
uint64_t coarseTime();
// See StaticRelief.h. Both may collect.
void beforeInput();
void reviewTurn();
// Whether clients would wait for a slow call. A listening socket, this thread's own or the engine's, counts for 100 ms after traffic.
// Without unref(), it always does after its first second. So does a worker of node:cluster.
bool isServing();
bool isHeldByServer();
// Whether the files that threads read could pile up. That includes a server that is new, or whose clients are silent.
bool hasServer();
// How many calls on files are on their way, outside servers.
inline unsigned pacedJobs;
// Whether those of a server have ever waited for memory.
inline std::atomic<bool> hasHeldReads;
inline bool readsMayWait() { return pacedJobs || hasHeldReads.load(std::memory_order_relaxed); }
// If so, this comes before a synchronous call. It takes the arguments of fileJob.
void finishReadsBefore(Arguments call);
// Whether a server may read so much from the caches before it deals with any of it.
bool hasRoomForBurst(size_t);
// How long the engine's threads may still pause for the loop, which they do together. That has to be earned first, so they go on even if the loop waits for them.
class Patience {
public:
    constexpr Patience(Seconds step, Seconds most)
        : m_step(step)
        , m_most(most)
    {
    }
    void earn(Seconds time)
    {
        for (Seconds left = m_left; !m_left.compare_exchange_weak(left, std::min(left + time, m_most));) {
        }
    }
    void reset(Seconds time) { m_left.store(time, std::memory_order_relaxed); }
    // The rest of the pause, which this may begin. It is 0 if too little is left for one.
    Seconds spend()
    {
        MonotonicTime now = MonotonicTime::now(), end = m_end;
        if (now < end)
            return end - now;
        if (m_left.load() < m_step)
            return 0_s;
        if (m_end.compare_exchange_strong(end, now + m_step))
            earn(-m_step);
        return m_step;
    }

private:
    const Seconds m_step, m_most;
    std::atomic<Seconds> m_left;
    std::atomic<MonotonicTime> m_end;
};
// While little memory is left: when the program may have started jobs of the engine, and when it gets so many bytes that may be the result of one. See awaitEarlierResults.
void noteNewJobs();
void noteResultOfEngine(size_t);
// For those that it takes in another way.
void noteCopyOfResult(size_t);
// Before a file that is not small is read.
void noteRead(size_t);
// For a job that is about to read a large file. Null unless the loop answers soon.
std::shared_ptr<uint8_t> askForRoom(size_t, bool isForText);
// The same for any native that knows how many bytes it is going to make, whether or not it runs as a job. It may collect. Null if they are few.
std::shared_ptr<uint8_t> roomForResult(size_t);
// For a job that has found no descriptor. Returns whether another may have closed one since.
bool awaitDescriptor(MonotonicTime lastTry);
// In place of WTF::numberOfProcessorCores().
int processorCount();
// At an exit without the engine.
inline void (*beforeExit)();
void noteClient(int fd);
// Once there has been a job. With true before the spare descriptors are closed, and with false when the engine has taken its own.
inline void (*noteEngineStart)(bool isUnderWay);
// Before the engine's loop first runs.
void followEngine();
bool sendBehind(int fd, std::span<const uint8_t>);
void awaitOutbox(int fd);
// Since the runtime has last cleared it.
inline bool hasHadEvents;
// Whether the engine's loop has begun a turn since static code last ran.
inline bool isNewTurn;
// Only a job has the characters of a string beyond the call that gets them. They must not move.
void eachTextOfJobs(const std::function<void(const void*)>&);
// Also if there are more jobs than those bytes are worth searching.
bool someJobMayHave(Bytes);
}
namespace Network {
// Whether the program has had a client.
inline bool hasAccepted;
// The loop of the engine, once that has listened.
inline us_loop_t* servingInEngine;
bool hasFreeDescriptors(int count);
}
namespace Files {
// For "--file-calls inline", in parts.
inline bool areInline;
// Whether this thread runs a job that was started while the main thread was serving. Without "areInline", any job counts.
inline thread_local bool worksForServer;
// Whether this thread takes turns with the loop on one core.
inline thread_local bool sharesCore;
// Whether a seccomp filter might kill for a call that Bun would not make.
bool mayBeFiltered();
// Of a local file whose name the kernel has in memory. Returns 0, -ENOENT, or -EAGAIN if a thread has to ask.
int cachedStatus(const char* path, bool follows, struct statx&);
struct LentPath {
    const char* data;
    size_t count;
};
extern "C" bool Bun__StaticFiles__isOnlyOnDisk(LentPath);
extern "C" void Bun__StaticFiles__prepare(bool isEmbedded);
extern "C" int64_t Bun__StaticFiles__read(int fd, LentPath room);
// A descriptor, if that is a small local file which the kernel seems to have in memory. Otherwise an error as above, and perhaps still the size.
int openCached(const char* path, size_t& size);
// Whether it has had just so many bytes at hand. Closes it.
bool readCached(int fd, Bytes);
}
namespace Utilities {
uint64_t quickHash(uint32_t kind, const Argument& input, uint64_t seed);
// The tree of one of Bun's parsers, for documents.h. The characters of a text have to stay where they are.
class Document {
    WTF_MAKE_NONCOPYABLE(Document);

public:
    // As in static_tier_formats.rs.
    struct Node {
        enum Kind : uint8_t {
            Unknown,
            Error,
            Null,
            Boolean,
            Number,
            Latin1,
            UTF8,
            UTF16,
            Alias,
            Sequence,
            Mapping,
        } kind;
        uint64_t size;
        const uint8_t* text;
    };
    Document(size_t format, const Argument&);
    ~Document();
    Node next();
    bool hasAliases;

private:
    std::string m_copy;
    void* m_tree { nullptr };
};
}
namespace Processes {
// What Bun does to the process when the engine starts and when it exits.
void start();
void beforeEngine();
void afterEngineStarted();
// As in Bun, this is the one that the process last entered, even if that is gone. Null if it is unknown.
extern "C" const char* Bun__StaticTier__workingDirectory();
// The same, except that the first read after a change asks the system.
const char* directoryForProgram();
// Bun has its own copy of the environment, which "setenv" and "clearenv" do not reach. This one is only made before foreign code can run.
inline char** keptEnvironment;
inline void keepEnvironment()
{
    if (keptEnvironment)
        return;
    size_t count = 0;
    while (environ && environ[count])
        count++;
    std::copy_n(environ, count, keptEnvironment = new char*[count + 1]());
}
ALWAYS_INLINE char** startupEnvironment() { return keptEnvironment ?: environ; }
void finish();
inline void (*closeDatabases)();
size_t heapSize();
}

constexpr unsigned maxArguments = 16;
// The number of a function is 256 times its area, plus its position.
Value call(unsigned number, Arguments);
std::string_view nameOf(unsigned number);
void describe();

namespace Input {
// The bytes of the last "readInput", if it was given no room.
Bytes untaken();
void dropUntaken();
// As "claimInput" and "lendInput" in runtime/open/system.js.
JSC::JSValue claim(JSC::JSGlobalObject*);
JSC::JSValue lend(JSC::JSGlobalObject*, JSC::JSValue getStream);
// Its "$bunNativePtr".
JSC::JSValue handleOf(JSC::JSValue stream);
// Takes a new native stream, whether it is disturbed, and the chunks that come before its own. Returns its handle.
JSC::JSValue continueStream(JSC::JSGlobalObject*, JSC::CallFrame*);
}

// The static event loop as a guest of the engine's. Times are milliseconds of the monotonic clock.
namespace Guest {
void join(JSC::JSGlobalObject*, JSC::JSValue takeTurn, JSC::JSValue runTimer, bool polls);
enum News : unsigned {
    KeepsAlive = 1,
    ExpectsEvents = 2,
    HasDueImmediates = 4,
    HasNewImmediates = 8,
    // The program has returned after a job, so the other jobs come before the ticks.
    IsAmongJobs = 16,
    // The engine has taken the lead in an immediate, so its first turn is the rest of that one.
    IsAmongImmediates = 32,
    // See careful_switches in heap.h.
    HasAskedToCollect = 64,
    IsDraining = 128,
    // The program has returned in the middle of its turn, and goes on when the engine has run the ticks and the jobs.
    Pauses = 256,
    // These four are the arguments of Bun__StaticTier__noteEnding.
    HasFailed = 512,
    HasPrintedError = 1024,
    HasDrained = 2048,
    IsCommonJS = 4096,
    // The program has started the engine in a batch of tasks.
    IsAmongTasks = 8192,
    HasNewTasks = 16384,
    // The tasks so far do not wait for the immediates.
    HasPosted = 32768,
    // The tasks are to run before the timeout that is due.
    PutsTasksFirst = 65536,
    // A poll has found what would come from another thread in Bun, and so may be older than a timeout that is due.
    HasArrivals = 131072,
};
// StaticTurn in src/jsc/event_loop.rs.
extern struct RestOfTurn {
    uint8_t steps, refills;
    uint32_t immediates;
} restOfTurn;
// Whether the outermost request comes straight from the engine's loop. Only that one may pause.
extern bool isCalledByLoop;
// Whether the engine runs the ticks and the jobs of such a pause.
bool isPaused();
void wakeAt(double due, unsigned news);
// For a program without the system library. The function runs its first task. "isDue" is for all so far.
void addTask(JSC::JSGlobalObject*, JSC::JSValue runTask, bool isDue);
void finishJobs();
// The program runs ticks, or jobs that have followed one.
bool isDraining();
// Whether the engine has nothing that could come between the ticks and jobs of the program.
bool isIdle();
// Whether it also has nothing to do at the end of a turn, except for "passCheckpoint". Neither runs any script.
bool isQuiet();
void passCheckpoint();
}

} // namespace Bun::StaticTier::Natives

#endif
