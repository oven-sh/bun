// crypto.subtle. This only converts the arguments and the results of static_tier_webcrypto.rs.
// Each function is done when it returns, and all but the last may run on any thread.
#include "SealedKeys.h"
#include "StaticCrypto.h"

#ifdef HAS_STATIC_TIER

#include "headers-handwritten.h"
#include <openssl/err.h>

namespace Bun::StaticTier::Natives::WebCrypto {

struct Given {
    double number;
    FfiSlice<uint8_t> bytes;
    FfiSlice<char16_t> utf16;
};

enum class Item : uint8_t {
    Undefined,
    Boolean,
    Number,
    Latin1,
    Bytes,
    List,
};
using Stack = Vector<Value, 8>;

static void pushItem(Stack* items, Item item, double number, FfiSlice<uint8_t> bytes)
{
    switch (item) {
    case Item::Undefined:
        return items->append(Value());
    case Item::Boolean:
        return items->append(Value(number != 0));
    case Item::Number:
        return items->append(Value(number));
    case Item::Latin1:
        return items->append(Value(String(byteCast<Latin1Character>(bytes.span()))));
    case Item::Bytes:
        return items->append(Value(Buffer(bytes.span())));
    case Item::List:
        RELEASE_ASSERT(number <= items->size());
        size_t from = items->size() - static_cast<size_t>(number);
        List list(std::make_move_iterator(items->begin() + from), std::make_move_iterator(items->end()));
        items->shrink(from);
        return items->append(Value(WTF::move(list)));
    }
}

struct Caller {
    Stack* items;
    decltype(&pushItem) push = pushItem;
    uint64_t (*nextSerial)() = SealedKeys::nextSerial;
    void (*applyCipher)(uint8_t*, size_t, uint64_t) = [](uint8_t* bytes, size_t size, uint64_t serial) { SealedKeys::applyCipher({ bytes, size }, serial); };
};

extern "C" {
using InRust = void(const Caller&, FfiSlice<Given>);
InRust Bun__StaticTier__subtleAlgorithm;
InRust Bun__StaticTier__subtleGenerate;
InRust Bun__StaticTier__subtleImport;
InRust Bun__StaticTier__subtleExport;
InRust Bun__StaticTier__subtleContents;
InRust Bun__StaticTier__subtleUnseal;
InRust Bun__StaticTier__subtleKeyLength;
InRust Bun__StaticTier__subtleUse;
void Bun__StaticTier__subtleKeep(uint64_t serial, FfiSlice<uint8_t>);
JSC::EncodedJSValue Bun__StaticTier__cryptoKey(JSC::JSGlobalObject*, const Caller&, FfiSlice<uint8_t> sealed);
}

// Never null.
template<typename T> static FfiSlice<T> lend(std::span<const T> all)
{
    return { all.data() ?: reinterpret_cast<const T*>(alignof(T)), all.size() };
}

static NEVER_INLINE Value run(InRust* function, Arguments arguments)
{
    Vector<Given, maxArguments> given;
    for (auto& [number, text, bytes] : arguments) {
        std::span<const uint8_t> narrow = bytes;
        std::span<const char16_t> wide;
        if (!text.is8Bit())
            wide = text.span16();
        else if (!text.isEmpty())
            narrow = byteCast<uint8_t>(text.span8());
        given.append(Given { number, lend(narrow), lend(wide) });
    }
    Stack items;
    function(Caller { &items }, lend(given.span()));
    if (ERR_peek_last_error())
        ERR_clear_error();
    return items.takeLast();
}

static Value asSecret(Value result)
{
    auto* bytes = std::get_if<Buffer>(&result.held);
    return bytes ? Value(Crypto::asSecret(WTF::move(*bytes))) : WTF::move(result);
}

static List subtleAlgorithm(Arguments given) { return std::get<List>(run(Bun__StaticTier__subtleAlgorithm, given).held); }
static Value subtleGenerate(Arguments given) { return run(Bun__StaticTier__subtleGenerate, given); }
static Value subtleImport(Arguments given) { return run(Bun__StaticTier__subtleImport, given); }
static Value subtleExport(Arguments given) { return asSecret(run(Bun__StaticTier__subtleExport, given)); }
static Value subtleContents(Arguments given) { return asSecret(run(Bun__StaticTier__subtleContents, given)); }
static Value subtleUnseal(Arguments given) { return asSecret(run(Bun__StaticTier__subtleUnseal, given)); }
static Value subtleKeyLength(Arguments given) { return run(Bun__StaticTier__subtleKeyLength, given); }

static uint64_t subtleKeep(Bytes data)
{
    auto serial = SealedKeys::nextSerial();
    Bun__StaticTier__subtleKeep(serial, lend<uint8_t>(data));
    return serial;
}

static Value subtleUse(Arguments given)
{
    auto result = run(Bun__StaticTier__subtleUse, given);
    // It may be too late for the engine.
    return result.held.index() ? WTF::move(result) : Value(String("OperationError:"_s));
}

static uint64_t subtleOffer(Bytes sealed)
{
    return offer([copy = Buffer(sealed)](JSC::JSGlobalObject* realm) { return JSC::JSValue::decode(Bun__StaticTier__cryptoKey(realm, Caller { nullptr }, lend(copy.span()))); });
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(subtleAlgorithm), STATIC_NATIVE(subtleGenerate), STATIC_NATIVE(subtleImport),
        STATIC_NATIVE(subtleExport), STATIC_NATIVE(subtleContents), STATIC_NATIVE(subtleKeyLength), STATIC_NATIVE(subtleKeep), STATIC_NATIVE(subtleUse), STATIC_NATIVE(subtleOffer), STATIC_NATIVE(subtleUnseal) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::WebCrypto

#endif
