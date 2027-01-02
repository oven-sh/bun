// Bun.serve and cookies. This only converts the values for src/runtime/server/static_tier, which has the functions.
#include "Natives.h"

#include "helpers.h"

namespace Bun::StaticTier::Natives::Servers {

#if OS(LINUX) && defined(__GLIBC__)

// "Lent" of calls.rs.
struct Lent {
    enum Kind : uint32_t {
        Number,
        Bytes,
        Latin1,
        Utf16,
        Utf8,
    } kind;
    double number;
    const void* data;
    size_t length;
};

#ifndef HAS_STATIC_TIER

extern "C" double Bun__StaticServer__callBack(const Lent*, size_t, bool) { return NAN; }
extern "C" void Bun__StaticServer__give(void*, const Lent*) {}
extern "C" void Bun__StaticServer__handOver(char*, char*, size_t, size_t) {}
extern "C" bool Bun__StaticTier__lodge(void*, int) { return false; }
extern "C" void Bun__StaticTier__runLodger(void*) {}
extern "C" void* Bun__StaticTier__tlsContext(uint64_t) { return nullptr; }

#else

static Lent lend(const Argument& given)
{
    if (!given.text.isNull())
        return { given.text.is8Bit() ? Lent::Latin1 : Lent::Utf16, 0, given.text.rawCharacters(), given.text.length() };
    return { given.bytes.data() ? Lent::Bytes : Lent::Number, given.number, given.bytes.data(), given.bytes.size() };
}

// It refers to the same bytes.
static Value borrow(const Lent& lent)
{
    switch (lent.kind) {
    case Lent::Bytes:
        return Block { { std::shared_ptr<uint8_t>(), static_cast<uint8_t*>(const_cast<void*>(lent.data)) }, lent.length };
    case Lent::Latin1:
        return String(std::span(static_cast<const Latin1Character*>(lent.data), lent.length));
    case Lent::Utf16:
        return String(std::span(static_cast<const char16_t*>(lent.data), lent.length));
    case Lent::Utf8:
        return decode({ static_cast<const char*>(lent.data), lent.length });
    case Lent::Number:
        break;
    }
    return lent.number;
}

extern "C" void Bun__StaticServer__handOver(char* to, char* from, size_t count, size_t all) { Memory::runtime->handOver(to, from, count, all); }

extern "C" double Bun__StaticServer__callBack(const Lent* lent, size_t count, bool mayRefuse)
{
    bool isRefused = false;
    // A long message may leave no memory for a list.
    Vector<String, 1> decoded;
    Vector<Argument, maxArguments> views(count, [&](size_t n) -> Argument {
        auto [kind, number, data, length] = lent[n];
        std::span bytes(static_cast<uint8_t*>(const_cast<void*>(data)), length);
        if (kind == Lent::Number)
            return { number, {}, {} };
        if (kind == Lent::Bytes)
            return { number, {}, bytes };
        std::span narrow(static_cast<const Latin1Character*>(data), length);
        if (kind == Lent::Latin1 || (kind == Lent::Utf8 && charactersAreAllASCII(narrow)))
            return { 0, narrow, {} };
        // "decode" goes through a Vector, which cannot have 2 GB.
        auto text = kind == Lent::Utf8 ? Zig::convertUTF8ToString(bytes) : String();
        if (text.isNull() && mayRefuse) {
            isRefused = true;
            return {};
        }
        decoded.append(text.isNull() ? std::get<String>(borrow(lent[n]).held) : WTF::move(text));
        return { 0, decoded.last(), {} };
    });
    return isRefused ? noRoom : callBack({}, views.span(), mayRefuse);
}

extern "C" void Bun__StaticServer__give(List* results, const Lent* lent) { results->push_back(borrow(*lent)); }

using InRust = double(const Lent*, size_t, List*);

// The result is an array if the function has given any values, and its number otherwise.
static NEVER_INLINE Value callRust(InRust* function, Arguments given)
{
    Lent lent[maxArguments];
    std::ranges::transform(given, lent, lend);
    List results;
    double number = function(lent, given.size(), &results);
    return results.empty() ? Value(number) : Value(std::move(results));
}

// clang-format off
#define SERVER_NATIVES(X) \
    X(serverLoop) X(serverTick) X(serverFlush) \
    X(serverNew) X(serverAddName) X(serverListen) X(serverAddress) X(serverLend) X(serverStop) X(serverCloseIdle) X(serverPendingRequests) X(serverFree) \
    X(serverWebSockets) X(serverHandlerRoute) X(serverInfoRoute) X(serverBytesRoute) X(serverFileRoute) X(serverDirectoryRoute) X(serverUseRoutes) \
    X(serverField) X(serverRange) X(serverPublish) X(serverSubscribers) X(serverWelcomePage) X(serverErrorPage) X(serverVariable) \
    X(exchangeAnswer) X(exchangeGoOn) X(exchangeKeep) X(exchangeWrite) X(exchangeFlush) X(exchangeEnd) X(exchangeClose) X(exchangeDemand) \
    X(exchangeTimeout) X(exchangeAddress) X(exchangeOpen) X(exchangeSendFile) X(exchangeCanUpgrade) X(exchangeUpgrade) \
    X(uploadSize) X(uploadTake) X(uploadFree) \
    X(peerSend) X(peerEnd) X(peerClose) X(peerCork) X(peerPause) X(peerIsPaused) X(peerBuffered) X(peerAddress) \
    X(peerSubscribe) X(peerUnsubscribe) X(peerIsSubscribed) X(peerSubscriptions) \
    X(decodeComponent) X(cookieDate) X(serverSocketURL)
// clang-format on

#define X(name) extern "C" InRust Bun__StaticServer__##name;
SERVER_NATIVES(X)
#undef X

std::span<const Native> all()
{
#define X(name) { #name, [](Arguments given) { return callRust(Bun__StaticServer__##name, given); }, "unknown" },
    static constexpr Native list[] = { SERVER_NATIVES(X) };
#undef X
    return list;
}

#endif
#endif

}
