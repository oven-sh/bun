// The functions that packages/bun-static/runtime/system calls as "$sys.name(...)". They know neither the engine nor the static heap.
#pragma once

#include "root.h"

#if OS(LINUX) && defined(__GLIBC__) && !defined(BUN_HARDENED) && __has_include(<JavaScriptCore/AOTStaticCode.h>)
#define HAS_STATIC_TIER 1

#include <variant>
#include <wtf/text/CString.h>

namespace Bun::StaticTier::Natives {

using Bytes = std::span<uint8_t>;
using Buffer = Vector<uint8_t>;

// Each kind converts to every parameter type, so that a wrong one is 0 or empty and never a wild pointer.
struct Argument {
    double number { 0 };
    StringView text;
    Bytes bytes;

    template<typename T> T as() const
    {
        if constexpr (std::is_same_v<T, Argument>)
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
using Arguments = std::span<const Argument>;

// Bytes from another allocator, which would take long to copy. Nothing else has them.
struct Block {
    std::shared_ptr<uint8_t> start;
    size_t size;
};

// Undefined, a boolean, a number, a string, a Buffer or an array.
struct Value {
    using List = std::vector<Value>;
    std::variant<std::monostate, bool, double, String, Buffer, Block, List> held;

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
    return std::is_same_v<Result, List> ? "array" : "unknown";
}
template<typename Result, typename... Parameters> ALWAYS_INLINE Value callNative(Result (*f)(Parameters...), Arguments given)
{
    return [&]<size_t... n>(std::index_sequence<n...>) -> Value {
        auto call = [&] { return f((n < given.size() ? given[n] : Argument()).template as<Parameters>()...); };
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

#define STATIC_NATIVE_AREAS(X) X(Loop) X(Files) X(Compression) X(Processes) X(Network) X(Utilities) X(Services) X(Servers) X(Web) X(Console) X(Modules) X(Intl) X(Databases) X(Crypto) X(KeyObjects) X(WebCrypto)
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
inline double (*callback)(std::span<const Value>);
inline double callBack(std::span<const Value> values) { return callback ? callback(values) : NAN; }

// For the length of one call on the main thread. Its address is much harder to guess than one on the stack of static code.
std::span<uint8_t> roomForInput();

namespace Loop {
void start();
// Only a job has the characters of a string beyond the call that gets them. They must not move.
void eachTextOfJobs(const std::function<void(const void*)>&);
}
namespace Files {
struct LentPath {
    const char* data;
    size_t count;
};
extern "C" bool Bun__StaticFiles__isOnlyOnDisk(LentPath);
}
namespace Processes {
// What Bun does to the process when the engine starts and when it exits.
void start();
void beforeEngine();
// As in Bun, this is the one that the process last entered, even if that is gone. Null if it is unknown.
extern "C" const char* Bun__StaticTier__workingDirectory();
// The same, except that the first read after a change asks the system.
const char* directoryForProgram();
void finish();
inline void (*closeDatabases)();
size_t heapSize();
}

constexpr unsigned maxArguments = 16;
// The number of a function is 256 times its area, plus its position.
Value call(unsigned number, Arguments);
void describe();

// The static event loop as a guest of the engine's. Times are milliseconds of the monotonic clock.
namespace Guest {
void join(JSC::JSGlobalObject*, JSC::JSValue takeTurn, bool polls);
enum News : unsigned {
    KeepsAlive = 1,
    ExpectsEvents = 2,
    HasDueImmediates = 4,
    HasNewImmediates = 8,
    // The program has returned after a job, so the other jobs come before the ticks.
    IsAmongJobs = 16,
    // The engine has taken the lead in an immediate, so its first turn is the rest of that one.
    IsAmongImmediates = 32,
    IsDraining = 128,
};
void wakeAt(double due, unsigned news);
void finishJobs();
// The program runs ticks, or jobs that have followed one.
bool isDraining();
// Whether the engine has nothing that could come between the ticks and jobs of the program.
bool isIdle();
}

} // namespace Bun::StaticTier::Natives

#endif
