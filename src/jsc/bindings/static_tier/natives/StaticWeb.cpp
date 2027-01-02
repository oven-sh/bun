// The types of blobs, and forms.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include <sys/mman.h>
#include <wtf/UUID.h>
#include <wtf/text/MakeString.h>
#include <wtf/unicode/UTF8Conversion.h>

namespace Bun::StaticTier::Natives::Web {

// These give undefined for a lack of memory.

template<typename Character> static Value tryString(auto units)
{
    std::span<Character> copy;
    String text = StringImpl::tryCreateUninitialized(units.size(), copy);
    if (text.isNull())
        return {};
    if (!units.empty())
        StringImpl::copyCharacters(copy, units);
    return text;
}
static Value tryUnits(std::span<const char16_t> units)
{
    return WTF::charactersAreAllLatin1(units) ? tryString<Latin1Character>(units) : tryString<char16_t>(units);
}
static Value tryDecode(std::span<const char> utf8)
{
    if (auto bytes = byteCast<Latin1Character>(utf8); charactersAreAllASCII(bytes))
        return tryString<Latin1Character>(bytes);
    Vector<char16_t, 1024> room;
    if (!room.tryGrow(utf8.size()))
        return {};
    return tryString<char16_t>(std::span<const char16_t>(WTF::Unicode::convertReplacingInvalidSequences(byteCast<char8_t>(utf8), room.mutableSpan()).buffer));
}
static Value tryBytes(std::span<const uint8_t> bytes)
{
    Buffer copy;
    return copy.tryReserveInitialCapacity(bytes.size()) ? (copy.append(bytes), Value(std::move(copy))) : Value();
}
// Near a limit on memory, the system gets back each piece that has been copied.
static Value trySpentBytes(std::span<uint8_t> bytes)
{
    constexpr size_t step = 2 << 20;
    if (bytes.size() < 2 * step)
        return tryBytes(bytes);
    if (auto level = Memory::measure(bytes.size()); !level.reserve || level.hasMoreThan(2 * bytes.size()))
        return tryBytes(bytes);
    Buffer copy;
    if (!copy.tryReserveInitialCapacity(bytes.size()))
        return {};
    for (size_t size; (size = std::min(bytes.size(), step - reinterpret_cast<uintptr_t>(bytes.data()) % step)); bytes = bytes.subspan(size)) {
        if (copy.append(bytes.first(size)); size == step)
            madvise(bytes.data(), size, MADV_DONTNEED);
    }
    return copy;
}
static Value ifComplete(List&& list)
{
    return std::ranges::any_of(list, [](auto& x) { return std::holds_alternative<std::monostate>(x.held); }) ? Value() : Value(std::move(list));
}

// As in src/runtime/webcore/static_tier.rs.

struct Lent {
    Lent(const std::string& text)
        : data(text.data())
        , length(text.size())
    {
    }
    template<typename Byte> Lent(std::span<Byte> bytes)
        : data(bytes.empty() ? "" : byteCast<char>(bytes.data()))
        , length(bytes.size())
    {
    }
    const char* data;
    size_t length;
};
// Calls "use" with the text as UTF-8. It gives undefined for a lack of memory.
static Value withUTF8(StringView text, auto use)
{
    if (text.is8Bit() && charactersAreAllASCII(text.span8()))
        return use(byteCast<uint8_t>(text.span8()));
    size_t size = 0, at = 0;
    for (char32_t c : text.codePoints())
        size += U_IS_SURROGATE(c) ? 3 : U8_LENGTH(c);
    Buffer room;
    if (!room.tryGrow(size))
        return {};
    for (char32_t c : text.codePoints())
        U8_APPEND_UNSAFE(room, at, U_IS_SURROGATE(c) ? 0xfffd : c);
    return use(room.span());
}
struct Results {
    List* list;
    void (*number)(List*, size_t) = [](List* list, size_t x) { list->emplace_back(x); };
    void (*text)(List*, const char*, size_t) = [](List* list, const char* data, size_t length) { list->emplace_back(decode({ data, length })); };
    void (*bytes)(List*, const char*, size_t) = [](List* list, const char* data, size_t length) { list->emplace_back(tryBytes({ byteCast<uint8_t>(data), length })); };
    void (*units)(List*, const char16_t*, size_t) = [](List* list, const char16_t* data, size_t length) { list->emplace_back(tryUnits({ data, length })); };
    void (*spentBytes)(List*, uint8_t*, size_t) = [](List* list, uint8_t* data, size_t length) { list->emplace_back(trySpentBytes({ data, length })); };
};
// For a list in which a text may be as long as the input.
static Results longResults(List& list)
{
    return { .list = &list, .text = [](List* list, const char* data, size_t length) { list->emplace_back(tryDecode({ data, length })); } };
}
extern "C" {
void Bun__StaticWeb__typeOfText(const Lent&, bool isHeader, const Results&);
void Bun__StaticWeb__typeOfPath(const Lent&, const Results&);
bool Bun__StaticWeb__formEncoding(const Lent&, const Results&);
bool Bun__StaticWeb__formPairs(const Lent&, const Results&);
bool Bun__StaticWeb__formParts(const Lent&, const Lent& boundary, const Results&);
void Bun__StaticWeb__encodingOfLabel(const Lent&, const Results&);
void* Bun__StaticWeb__decoderOpen(const Lent& label);
void Bun__StaticWeb__decoderClose(void*);
void Bun__StaticWeb__decoderUndo(void*);
bool Bun__StaticWeb__decoderStep(void*, const Lent& input, bool isFatal, bool isLast, const Results&);
void* Bun__StaticWeb__coderOpen(uint8_t format, bool decompresses, size_t highWaterMark, int level);
void Bun__StaticWeb__coderClose(void*);
bool Bun__StaticWeb__coderStep(void*, const Lent& input, bool isLast, const Results&);
bool Bun__StaticWeb__contentOfDataURL(const Lent&, const Results&);
}

// How a program sees it, how a header has it, and whether it is none of Bun's own.
static List typeOfText(std::string text, bool isHeader)
{
    List list;
    Bun__StaticWeb__typeOfText(text, isHeader, { &list });
    return list;
}
// Of a text in ASCII. Undefined is a lack of memory.
static Value typeInLowerCase(StringView text)
{
    std::span<Latin1Character> copy;
    String lower = StringImpl::tryCreateUninitialized(text.length(), copy);
    if (lower.isNull())
        return {};
    auto fill = [&](auto units) { std::ranges::transform(units, copy.data(), [](auto c) { return static_cast<Latin1Character>(toASCIILower(static_cast<char16_t>(c))); }); };
    text.is8Bit() ? fill(text.span8()) : fill(text.span16());
    return lower;
}
static String typeOfPath(std::string path)
{
    List list;
    Bun__StaticWeb__typeOfPath(path, { &list });
    return std::get<String>(list[0].held);
}
// The boundary, or else whether it is the type of a form.
static Value formEncoding(StringView type)
{
    return withUTF8(type, [](Lent text) {
        List list;
        bool isOfForm = Bun__StaticWeb__formEncoding(text, { &list });
        return list.empty() ? Value(isOfForm) : list[0];
    });
}
constexpr size_t usualForm = 48;
// Undefined is a lack of memory.
static Value formPairs(Bytes input)
{
    List list;
    list.reserve(usualForm);
    return Bun__StaticWeb__formPairs(input, longResults(list)) ? ifComplete(std::move(list)) : Value();
}
// The same, or what is wrong.
static Value formParts(Bytes input, std::string boundary)
{
    List list;
    list.reserve(usualForm);
    return Bun__StaticWeb__formParts(input, boundary, longResults(list)) ? ifComplete(std::move(list)) : list.back();
}
// Its type and its bytes, or nothing.
static Value contentOfDataURL(StringView href)
{
    return withUTF8(href, [](Lent text) {
        List list;
        return Bun__StaticWeb__contentOfDataURL(text, longResults(list)) ? ifComplete(std::move(list)) : Value();
    });
}

// The name, or nothing.
static List encodingOfLabel(std::string label)
{
    List list;
    Bun__StaticWeb__encodingOfLabel(label, { &list });
    return list;
}
struct Decoder {
    void* state;
    ~Decoder() { Bun__StaticWeb__decoderClose(state); }
};
static uint64_t decoderOpen(std::string encoding)
{
    void* state = Bun__StaticWeb__decoderOpen(encoding);
    return state ? Handles<Decoder>::add(std::make_unique<Decoder>(state)) : 0;
}
static void decoderClose(uint64_t id) { Handles<Decoder>::remove(id); }
// The text, or nothing. A number in place of the list is a lack of memory, here or in "refuses_result".
static Value decoderStep(uint64_t id, Bytes input, bool isFatal, bool isLast)
{
    List list;
    if (auto* decoder = Handles<Decoder>::get(id); decoder && input.size() < String::MaxLength / 2) {
        if (!Bun__StaticWeb__decoderStep(decoder->state, input, isFatal, isLast, { &list }) || (!list.empty() && !std::holds_alternative<String>(list[0].held)))
            return -ENOMEM;
    }
    return list;
}
// Takes back the last step.
static void decoderUndo(uint64_t id)
{
    if (auto* decoder = Handles<Decoder>::get(id))
        Bun__StaticWeb__decoderUndo(decoder->state);
}

// Of a compression stream. Any thread may use one, which leaves null in the table meanwhile.
struct Coder {
    void* state;
    ~Coder() { Bun__StaticWeb__coderClose(state); }
};
static std::mutex coderLock;
static uint64_t coderOpen(uint8_t format, bool decompresses, size_t highWaterMark, int level)
{
    void* state = Bun__StaticWeb__coderOpen(format, decompresses, highWaterMark, level);
    std::lock_guard locker(coderLock);
    return state ? Handles<Coder>::add(std::make_unique<Coder>(state)) : 0;
}
static void coderClose(uint64_t id)
{
    std::lock_guard locker(coderLock);
    Handles<Coder>::remove(id);
}
// The output and whether there is more, or the message and the code of an error.
static List coderStep(uint64_t id, Bytes input, bool isLast)
{
    Coder coder {};
    auto swap = [&] {
        std::lock_guard locker(coderLock);
        if (auto* entry = Handles<Coder>::get(id))
            std::swap(entry->state, coder.state);
    };
    List list;
    if (swap(), !coder.state)
        return list;
    bool hasMore = Bun__StaticWeb__coderStep(coder.state, input, isLast, { &list });
    list.emplace_back(hasMore);
    swap();
    return list;
}

static String formBoundary()
{
    return makeString("----WebKitFormBoundary"_s, makeStringByReplacingAll(createVersion4UUIDString(), "-"_s, ""_s));
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(typeOfText), STATIC_NATIVE(typeInLowerCase), STATIC_NATIVE(typeOfPath), STATIC_NATIVE(formEncoding),
        STATIC_NATIVE(formPairs), STATIC_NATIVE(formParts), STATIC_NATIVE(formBoundary), STATIC_NATIVE(contentOfDataURL),
        STATIC_NATIVE(encodingOfLabel), STATIC_NATIVE(decoderOpen), STATIC_NATIVE(decoderClose), STATIC_NATIVE(decoderStep), STATIC_NATIVE(decoderUndo),
        STATIC_NATIVE(coderOpen), STATIC_NATIVE(coderClose), STATIC_NATIVE(coderStep) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Web

#endif
