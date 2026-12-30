#include "root.h"
#include "BunString.h"
#include "headers-handwritten.h"
#include "helpers.h"
#include <JavaScriptCore/Options.h>
#include <JavaScriptCore/RegExp.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/YarrFlags.h>
#include <JavaScriptCore/YarrInterpreter.h>
#include <wtf/BumpPointerAllocator.h>

namespace Bun {

// Yarr's bytecode interpreter, which runs without a VM. JavaScriptCore/RegularExpression.h takes only the flags i, m and v, and gives no groups.
struct RegularExpression {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(RegularExpression);
    WTF_MAKE_NONCOPYABLE(RegularExpression);

    // Mirrors `Error` in src/yarr/lib.rs.
    enum class Refusal : uint8_t {
        None = 0,
        TooLarge = 1,
        UnknownProperty = 2,
        Syntax = 3,
    };

    RegularExpression(WTF::StringView source, uint16_t flags)
    {
        // TODO: Remove this, we technically are accessing options before we finalize them.
        // This means you cannot use BUN_JSC_dumpCompiledRegExpPatterns on the flag passed to `bun test -t`
        // NOLINTBEGIN
        JSC::Options::AllowUnfinalizedAccessScope scope {};
        // NOLINTEND
        JSC::Yarr::YarrPattern pattern(source, OptionSet<JSC::Yarr::Flags>::fromRaw(flags), error);
        if (!JSC::Yarr::hasError(error))
            bytecode = JSC::Yarr::byteCompile(pattern, &allocator, error);
    }

    // Where the match starts, or JSC::Yarr::offsetNoMatch. `offsets` has room for `bytecode->m_offsetsSize`.
    unsigned exec(WTF::StringView input, unsigned start, unsigned* offsets)
    {
        return JSC::Yarr::interpret(bytecode.get(), input, start, offsets);
    }

    Refusal refusal() const
    {
        using JSC::Yarr::ErrorCode;
        switch (error) {
        case ErrorCode::NoError:
            return Refusal::None;
        case ErrorCode::PatternTooLarge:
        case ErrorCode::QuantifierTooLarge:
        case ErrorCode::OffsetTooLarge:
        case ErrorCode::TooManyCaptures:
        case ErrorCode::FrameTooLarge:
        case ErrorCode::TooManyDisjunctions:
            return Refusal::TooLarge;
        case ErrorCode::InvalidUnicodePropertyExpression:
            return Refusal::UnknownProperty;
        default:
            return Refusal::Syntax;
        }
    }

    // A match keeps what it needs to backtrack in the allocator, which is not reentrant: one match at a time.
    WTF::BumpPointerAllocator allocator;
    JSC::Yarr::ErrorCode error { JSC::Yarr::ErrorCode::NoError };
    std::unique_ptr<JSC::Yarr::BytecodePattern> bytecode;
};

}

extern "C" Bun::RegularExpression* Yarr__RegularExpression__init(const BunString* pattern, uint16_t flags)
{
    return new Bun::RegularExpression(pattern->toWTFString(BunString::ZeroCopy), flags);
}
extern "C" void Yarr__RegularExpression__deinit(Bun::RegularExpression* re)
{
    delete re;
}
extern "C" bool Yarr__RegularExpression__isValid(Bun::RegularExpression* re)
{
    return !!re->bytecode;
}
extern "C" int Yarr__RegularExpression__matches(Bun::RegularExpression* re, const BunString* string)
{
    auto input = string->toWTFString(BunString::ZeroCopy);
    if (!re->bytecode || input.isNull())
        return -1;
    WTF::Vector<unsigned, 32> offsets;
    offsets.grow(re->bytecode->m_offsetsSize);
    return static_cast<int>(re->exec(input, 0, offsets.mutableSpan().data()));
}

// `characters` is Latin-1 if `is8Bit`, otherwise UTF-16.

// Null if Yarr refuses the pattern: then `refusal` is set, otherwise `offsetsSize`.
extern "C" Bun::RegularExpression* Yarr__RegularExpression__compile(const void* characters, uint32_t length, bool is8Bit, uint16_t flags, uint32_t* offsetsSize, uint8_t* refusal)
{
    auto re = std::make_unique<Bun::RegularExpression>(WTF::StringView(characters, length, is8Bit), flags);
    if (!re->bytecode) {
        *refusal = static_cast<uint8_t>(re->refusal());
        return nullptr;
    }
    *offsetsSize = re->bytecode->m_offsetsSize;
    return re.release();
}

// `offsets` has room for the `offsetsSize` of `compile`. What a match leaves there: `Compiled::exec` in src/yarr/lib.rs.
extern "C" bool Yarr__RegularExpression__exec(Bun::RegularExpression* re, const void* characters, uint32_t length, bool is8Bit, uint32_t start, uint32_t* offsets)
{
    return re->exec(WTF::StringView(characters, length, is8Bit), start, offsets) != JSC::Yarr::offsetNoMatch;
}

// Calls `add` with the first and the last character of each range. False unless the pattern is one class of single characters.
extern "C" bool Yarr__CharacterClass__ranges(const void* characters, uint32_t length, bool is8Bit, uint16_t flags, bool* isInverted, void* context, void (*add)(void*, uint32_t, uint32_t))
{
    using namespace JSC::Yarr;
    ErrorCode error = ErrorCode::NoError;
    YarrPattern pattern(WTF::StringView(characters, length, is8Bit), OptionSet<Flags>::fromRaw(flags), error);
    if (hasError(error) || pattern.m_body->m_alternatives.size() != 1)
        return false;
    auto& terms = pattern.m_body->m_alternatives[0]->m_terms;
    if (terms.size() != 1 || terms[0].type != PatternTerm::Type::CharacterClass || terms[0].characterClass->hasStrings())
        return false;

    const auto& set = *terms[0].characterClass;
    for (auto* matches : { &set.m_matches8, &set.m_matches32 }) {
        for (char32_t character : *matches)
            add(context, character, character);
    }
    for (auto* ranges : { &set.m_ranges8, &set.m_ranges32 }) {
        for (auto& range : *ranges)
            add(context, range.begin, range.end);
    }
    *isInverted = terms[0].invert();
    return true;
}

// The three below are for src/jsc/bindgen/reg_exp.rs.

// Empty if the pattern is not valid.
extern "C" JSC::EncodedJSValue JSC__RegExp__create(JSC::JSGlobalObject* globalObject, const BunString* pattern, uint8_t flags)
{
    auto string = pattern->toWTFString();
    auto* regExp = JSC::RegExp::create(JSC::getVM(globalObject), string.isNull() ? emptyString() : string, OptionSet<JSC::Yarr::Flags>::fromRaw(flags));
    return regExp->isValid() ? JSC::JSValue::encode(regExp) : JSC::encodedJSValue();
}

extern "C" bool JSC__RegExp__test(JSC::EncodedJSValue cell, JSC::JSGlobalObject* globalObject, const EncodedSlice* input)
{
    auto* regExp = uncheckedDowncast<JSC::RegExp>(JSC::JSValue::decode(cell).asCell());
    return !!regExp->match(globalObject, Zig::toStringView(*input), 0);
}

// Null without a match. Otherwise the start and the end of each of `count` groups, until the next match.
extern "C" const int* JSC__RegExp__exec(JSC::EncodedJSValue cell, JSC::JSGlobalObject* globalObject, const EncodedSlice* input, uint32_t* count)
{
    auto* regExp = uncheckedDowncast<JSC::RegExp>(JSC::JSValue::decode(cell).asCell());
    auto offsets = regExp->ovectorSpan();
    if (regExp->match(globalObject, Zig::toStringView(*input), 0, offsets) < 0)
        return nullptr;
    *count = regExp->numSubpatterns();
    return offsets.subspan(2).data();
}

extern "C" BunString JSC__RegExpObject__pattern(JSC::RegExpObject* object) { return Bun::toStringRef(object->regExp()->pattern()).leak(); }

extern "C" size_t JSC__RegExpObject__flags(JSC::RegExpObject* object, std::array<Latin1Character, 16>& flags)
{
    auto letters = JSC::Yarr::flagsString(object->regExp()->flags());
    memcpySpan(std::span { flags }, letters.span());
    return letters.span().size();
}

extern "C" JSC::RegExpObject* JSC__RegExpObject__copy(JSC::RegExpObject* object, JSC::JSGlobalObject* globalObject)
{
    return JSC::RegExpObject::create(JSC::getVM(globalObject), globalObject->regExpStructure(), object->regExp());
}

extern "C" JSC::RegExpObject* JSC__RegExpObject__tryCreate(JSC::JSGlobalObject* globalObject, JSC::JSString* pattern, JSC::JSString* flags)
{
    auto& vm = JSC::getVM(globalObject);
    auto parsedFlags = JSC::Yarr::parseFlags(flags->tryGetValue().data);
    if (!parsedFlags)
        return nullptr;
    auto* regExp = JSC::RegExp::create(vm, pattern->tryGetValue()->get(), *parsedFlags);
    return regExp->isValid() ? JSC::RegExpObject::create(vm, globalObject->regExpStructure(), regExp) : nullptr;
}
