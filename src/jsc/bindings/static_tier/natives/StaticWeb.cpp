// The types of blobs, and forms.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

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
    Lent(Bytes bytes)
        : data(bytes.empty() ? "" : byteCast<char>(bytes.data()))
        , length(bytes.size())
    {
    }
    const char* data;
    size_t length;
};
struct Results {
    List* list;
    void (*number)(List*, size_t) = [](List* list, size_t x) { list->emplace_back(x); };
    void (*text)(List*, const char*, size_t) = [](List* list, const char* data, size_t length) { list->emplace_back(decode({ data, length })); };
    void (*bytes)(List*, const char*, size_t) = [](List* list, const char* data, size_t length) { list->emplace_back(tryBytes({ byteCast<uint8_t>(data), length })); };
    void (*units)(List*, const char16_t*, size_t) = [](List* list, const char16_t* data, size_t length) { list->emplace_back(tryUnits({ data, length })); };
};
// A text in it may be as long as the body.
static Results resultsOfForm(List& list)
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
void Bun__StaticWeb__contentOfDataURL(const Lent&, const Results&);
}

// How a program sees it, how a header has it, and whether it is none of Bun's own.
static List typeOfText(std::string text, bool isHeader)
{
    List list;
    Bun__StaticWeb__typeOfText(text, isHeader, { &list });
    return list;
}
static String typeOfPath(std::string path)
{
    List list;
    Bun__StaticWeb__typeOfPath(path, { &list });
    return std::get<String>(list[0].held);
}
// The boundary, or else whether it is the type of a form.
static Value formEncoding(std::string type)
{
    List list;
    bool isOfForm = Bun__StaticWeb__formEncoding(type, { &list });
    return list.empty() ? Value(isOfForm) : list[0];
}
constexpr size_t usualForm = 48;
// Undefined is a lack of memory.
static Value formPairs(Bytes input)
{
    List list;
    list.reserve(usualForm);
    return Bun__StaticWeb__formPairs(input, resultsOfForm(list)) ? ifComplete(std::move(list)) : Value();
}
// The same, or what is wrong.
static Value formParts(Bytes input, std::string boundary)
{
    List list;
    list.reserve(usualForm);
    return Bun__StaticWeb__formParts(input, boundary, resultsOfForm(list)) ? ifComplete(std::move(list)) : list.back();
}
// Its type and its bytes, or nothing.
static List contentOfDataURL(std::string href)
{
    List list;
    Bun__StaticWeb__contentOfDataURL(href, { &list });
    return list;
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
    static constexpr Native natives[] = { STATIC_NATIVE(typeOfText), STATIC_NATIVE(typeOfPath), STATIC_NATIVE(formEncoding),
        STATIC_NATIVE(formPairs), STATIC_NATIVE(formParts), STATIC_NATIVE(formBoundary), STATIC_NATIVE(contentOfDataURL),
        STATIC_NATIVE(encodingOfLabel), STATIC_NATIVE(decoderOpen), STATIC_NATIVE(decoderClose), STATIC_NATIVE(decoderStep), STATIC_NATIVE(decoderUndo),
        STATIC_NATIVE(coderOpen), STATIC_NATIVE(coderClose), STATIC_NATIVE(coderStep) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Web

#endif
